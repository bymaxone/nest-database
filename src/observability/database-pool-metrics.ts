/**
 * `DatabasePoolMetrics`: the pool gauges, the tally counters and the acquisition histogram of every
 * registered connection.
 *
 * Layer: observability. Every collector is registered on the registry the metrics contract hands
 * over, never on a global default registry, and is declared with its label names, because the
 * client's collectors accept no label when declared bare. A scrape performs no I/O: the gauges
 * are set in their `collect` function from `DatabaseService.poolSnapshot()` and the counters are
 * brought to `DatabaseService.tallySnapshot()` there, both synchronous reads of numbers the core
 * already holds. Every label value comes from a closed set (a registered connection name, an
 * engine the adapter reports, a pool, or a set of the shared constants), never from a received
 * object's keys. The histogram is the one metric that is not set from totals: the client's
 * `Histogram` takes observations one at a time, so it is fed by `observeAcquisitions`.
 */
import { BymaxMetricsContributor } from '@bymax-one/nest-core/metrics'
import { Inject, Injectable } from '@nestjs/common'
import { Counter, Gauge, Histogram } from '@prometheus-io/client'

import {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_POOL_EVENT_NAMES,
  DatabaseService
} from '@bymax-one/nest-database'

import {
  DATABASE_ADMIN_CACHE_HITS_METRIC,
  DATABASE_ADMIN_READS_METRIC,
  DATABASE_POOL_ACQUIRE_DURATION_METRIC,
  DATABASE_POOL_CONNECTIONS_METRIC,
  DATABASE_POOL_EVENTS_METRIC,
  DATABASE_POOL_LIMIT_METRIC,
  DATABASE_POOL_WAITING_METRIC
} from './constants'

import type { IMetricsContributor, MetricsRegistry } from '@bymax-one/nest-core/metrics'
import type {
  DatabasePoolFigures,
  DatabasePoolName,
  DatabaseTallySnapshot
} from '@bymax-one/nest-database'
import type { OnApplicationShutdown } from '@nestjs/common'

/** The two pools of every connection, in the order their series are written. */
const POOL_NAMES: readonly DatabasePoolName[] = Object.freeze(['application', 'admin'])

/** The label names every series carries. */
type SeriesLabel = 'connection' | 'engine'

/** The label names of the gauges and counters that address one pool. */
type PoolLabel = SeriesLabel | 'pool'

/** The label names of `bymax_database_pool_connections`. */
type ConnectionStateLabel = PoolLabel | 'state'

/** The label names of `bymax_database_pool_events_total`. */
type PoolEventLabel = PoolLabel | 'event'

/** The label names of `bymax_database_admin_reads_total`. */
type AdminReadLabel = SeriesLabel | 'read' | 'outcome'

/** The label names of `bymax_database_admin_cache_hits_total`. */
type AdminCacheHitLabel = SeriesLabel | 'read'

/** The label names of `bymax_database_pool_acquire_duration_seconds`. */
type AcquireDurationLabel = PoolLabel | 'outcome'

/**
 * The upper bounds of the acquisition histogram, in seconds, from 1 ms to 10 s. The top bucket
 * equals the default `acquireTimeoutMs`, so a wait that ends at the limit lands in it.
 */
const ACQUIRE_DURATION_BUCKETS_SECONDS: readonly number[] = Object.freeze([
  0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10
])

/** The labels of one series: every label name, each with a closed-set value. */
type Series<TLabel extends string> = Readonly<Record<TLabel, string>>

/** The description of one metric. */
interface MetricDefinition<TLabel extends string> {
  /** The public metric name. */
  readonly name: string
  /** A fixed English sentence. */
  readonly help: string
  /** The label names; a collector declared without them accepts no label. */
  readonly labelNames: readonly TLabel[]
}

/**
 * Registers a gauge that is filled each time the registry renders it.
 *
 * @param registry - The registry to register on; never the client's default registry.
 * @param definition - The metric's name, help and label names.
 * @param fill - Sets the gauge's samples from the core's synchronous reads.
 */
function registerGauge<TLabel extends string>(
  registry: MetricsRegistry,
  definition: MetricDefinition<TLabel>,
  fill: (gauge: Gauge<TLabel>) => void
): void {
  new Gauge<TLabel>({
    ...definition,
    registers: [registry],
    collect(): void {
      fill(this)
    }
  })
}

/**
 * Registers a counter that is brought to the tally each time the registry renders it.
 *
 * The client's counters cannot be set, so the value last published for each series is kept and
 * the difference is added. A difference of zero still creates the series, which is how every
 * combination exists from the first scrape. The record of published values belongs to this
 * registration, so a second registration on another registry starts from zero.
 *
 * @param registry - The registry to register on; never the client's default registry.
 * @param definition - The metric's name, help and label names.
 * @param publish - Reports, for every series, the value the tally holds now through `advance`.
 */
function registerCounter<TLabel extends string>(
  registry: MetricsRegistry,
  definition: MetricDefinition<TLabel>,
  publish: (advance: (series: Series<TLabel>, value: number) => void) => void
): void {
  const published = new Map<string, number>()
  // Typed over plain strings: the client's label type is conditional, and a conditional type over
  // an unresolved parameter accepts no value. `TLabel` still constrains every caller of `publish`.
  new Counter<string>({
    ...definition,
    registers: [registry],
    collect(): void {
      publish((series, value) => {
        // A series is identified by its label values, in label order: every value is a registered
        // connection name (which cannot contain the separator) or a closed-set word.
        const key = definition.labelNames.map((label) => series[label]).join('|')
        this.inc(series, value - (published.get(key) ?? 0))
        published.set(key, value)
      })
    }
  })
}

/**
 * Visits both pools of every registered connection.
 *
 * @param database - The core service to read the snapshots from.
 * @param visit - Called once per pool with the series' labels and the pool's figures.
 */
function eachPool(
  database: DatabaseService,
  visit: (labels: Series<PoolLabel>, figures: DatabasePoolFigures) => void
): void {
  for (const name of database.connectionNames()) {
    const snapshot = database.poolSnapshot(name)
    const { connection, engine } = snapshot
    for (const pool of POOL_NAMES) {
      visit({ connection, engine, pool }, snapshot[pool])
    }
  }
}

/**
 * Visits the tally of every registered connection.
 *
 * @param database - The core service to read the tallies from.
 * @param visit - Called once per connection with the series' labels and its tally.
 */
function eachTally(
  database: DatabaseService,
  visit: (labels: Series<SeriesLabel>, tally: DatabaseTallySnapshot) => void
): void {
  for (const name of database.connectionNames()) {
    const tally = database.tallySnapshot(name)
    const { connection, engine } = tally
    visit({ connection, engine }, tally)
  }
}

/**
 * Registers `bymax_database_pool_connections`, `bymax_database_pool_waiting` and
 * `bymax_database_pool_limit`.
 *
 * @param registry - The registry to register on.
 * @param database - The core service whose pool snapshots the gauges read.
 */
function registerPoolGauges(registry: MetricsRegistry, database: DatabaseService): void {
  registerGauge<ConnectionStateLabel>(
    registry,
    {
      name: DATABASE_POOL_CONNECTIONS_METRIC,
      help: 'Open connections of a pool, by state: in_use or idle.',
      labelNames: ['connection', 'engine', 'pool', 'state']
    },
    (gauge) => {
      eachPool(database, (labels, figures) => {
        gauge.set({ ...labels, state: 'in_use' }, figures.inUse)
        gauge.set({ ...labels, state: 'idle' }, figures.idle)
      })
    }
  )
  registerGauge<PoolLabel>(
    registry,
    {
      name: DATABASE_POOL_WAITING_METRIC,
      help: 'Callers queued for a connection. Absent when the driver cannot report it.',
      labelNames: ['connection', 'engine', 'pool']
    },
    (gauge) => {
      eachPool(database, (labels, { waiting }) => {
        if (waiting === null) {
          gauge.remove(labels)
        } else {
          gauge.set(labels, waiting)
        }
      })
    }
  )
  registerGauge<PoolLabel>(
    registry,
    {
      name: DATABASE_POOL_LIMIT_METRIC,
      help: 'The most connections the pool may open.',
      labelNames: ['connection', 'engine', 'pool']
    },
    (gauge) => {
      eachPool(database, (labels, { limit }) => {
        gauge.set(labels, limit)
      })
    }
  )
}

/**
 * Registers `bymax_database_pool_events_total`.
 *
 * @param registry - The registry to register on.
 * @param database - The core service whose tally the counter follows.
 */
function registerPoolEvents(registry: MetricsRegistry, database: DatabaseService): void {
  registerCounter<PoolEventLabel>(
    registry,
    {
      name: DATABASE_POOL_EVENTS_METRIC,
      help: 'Pool lifecycle events, by event: connection_opened, connection_closed, idle_error or cancel_not_sent.',
      labelNames: ['connection', 'engine', 'pool', 'event']
    },
    (advance) => {
      eachTally(database, (labels, tally) => {
        for (const pool of POOL_NAMES) {
          for (const event of DATABASE_POOL_EVENT_NAMES) {
            advance({ ...labels, pool, event }, tally[pool].events[event])
          }
        }
      })
    }
  )
}

/**
 * Registers `bymax_database_admin_reads_total` and `bymax_database_admin_cache_hits_total`.
 *
 * @param registry - The registry to register on.
 * @param database - The core service whose tally the counters follow.
 */
function registerAdminReads(registry: MetricsRegistry, database: DatabaseService): void {
  registerCounter<AdminReadLabel>(
    registry,
    {
      name: DATABASE_ADMIN_READS_METRIC,
      help: 'Admin reads not answered from the cache, by read and outcome.',
      labelNames: ['connection', 'engine', 'read', 'outcome']
    },
    (advance) => {
      eachTally(database, (labels, tally) => {
        for (const read of DATABASE_ADMIN_READ_NAMES) {
          for (const outcome of DATABASE_ADMIN_READ_OUTCOMES) {
            advance({ ...labels, read, outcome }, tally.adminReads[read][outcome])
          }
        }
      })
    }
  )
  registerCounter<AdminCacheHitLabel>(
    registry,
    {
      name: DATABASE_ADMIN_CACHE_HITS_METRIC,
      help: 'Admin reads answered from the cache, with no statement sent.',
      labelNames: ['connection', 'engine', 'read']
    },
    (advance) => {
      eachTally(database, (labels, tally) => {
        for (const read of DATABASE_ADMIN_READ_NAMES) {
          advance({ ...labels, read }, tally.adminCacheHits[read])
        }
      })
    }
  )
}

/**
 * Registers `bymax_database_pool_acquire_duration_seconds` and feeds it from the core.
 *
 * The histogram counts the acquisitions that end after this call: one that ended earlier, such as
 * the boot ping's, is in `tallySnapshot().application.acquisitions` and not here. Every series is
 * created at zero, so every combination of connection, pool and outcome exists from the first
 * scrape.
 *
 * @param registry - The registry to register on.
 * @param database - The core service that reports each acquisition.
 * @returns Removes the listener; calling it twice is harmless.
 */
function registerAcquireHistogram(
  registry: MetricsRegistry,
  database: DatabaseService
): () => void {
  const histogram = new Histogram<AcquireDurationLabel>({
    name: DATABASE_POOL_ACQUIRE_DURATION_METRIC,
    help: 'Time from asking a pool for a connection to the outcome, in seconds.',
    labelNames: ['connection', 'engine', 'pool', 'outcome'],
    buckets: [...ACQUIRE_DURATION_BUCKETS_SECONDS],
    registers: [registry]
  })
  for (const connection of database.connectionNames()) {
    const engine = database.engineOf(connection)
    for (const pool of POOL_NAMES) {
      for (const outcome of DATABASE_ACQUIRE_OUTCOMES) {
        histogram.zero({ connection, engine, pool, outcome })
      }
    }
  }
  return database.observeAcquisitions(({ connection, engine, pool, outcome, durationMs }) => {
    histogram.observe({ connection, engine, pool, outcome }, durationMs / 1000)
  })
}

/**
 * Publishes the pool figures and the tally of every registered connection as Prometheus metrics.
 *
 * The class is a singleton with no request-scoped dependency. Provide it in a module the
 * application's metrics module discovers; it is called once, at bootstrap, with the registry the
 * scrape endpoint serves.
 */
@BymaxMetricsContributor()
@Injectable()
export class DatabasePoolMetrics implements IMetricsContributor, OnApplicationShutdown {
  readonly #database: DatabaseService

  #stopObserving: (() => void) | undefined

  /**
   * Builds the contributor.
   *
   * @param database - The core service whose snapshots the collectors read.
   */
  constructor(@Inject(DatabaseService) database: DatabaseService) {
    this.#database = database
  }

  /**
   * Registers the three gauges, the three counters and the histogram on the registry.
   *
   * Each gauge is set, and each counter is brought to the tally, when the registry renders, so a
   * counter is exact from the first scrape however late this call was made. The histogram counts
   * the acquisitions that end after this call. A metric name another component already claimed
   * makes the registry throw, which fails the boot. A second call replaces the listener of the
   * first.
   *
   * @param registry - The registry the scrape endpoint serves.
   */
  registerMetrics(registry: MetricsRegistry): void {
    registerPoolGauges(registry, this.#database)
    registerPoolEvents(registry, this.#database)
    registerAdminReads(registry, this.#database)
    this.#stopObserving?.()
    this.#stopObserving = registerAcquireHistogram(registry, this.#database)
  }

  /**
   * Stops feeding the histogram, so no acquisition is observed once shutdown has begun. Calling it
   * again, or before any registration, does nothing: removing a listener twice is harmless.
   */
  onApplicationShutdown(): void {
    this.#stopObserving?.()
  }
}
