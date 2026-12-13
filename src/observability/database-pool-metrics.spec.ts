/**
 * Tests for `DatabasePoolMetrics`.
 *
 * Layer: unit.
 * Goal: the contributor registers its three gauges and three counters on the registry it is
 * handed, sets them at scrape time from the core's two synchronous snapshots, shows a sample for
 * every label combination from the first scrape, and uses only values of closed sets as labels.
 * Mocks: none for the module (it runs on the fake adapter); methods are spied only to prove what a
 * scrape does not call.
 */
import { BYMAX_METRICS_CONTRIBUTOR_METADATA } from '@bymax-one/nest-core/metrics'
import { Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { Registry, register } from '@prometheus-io/client'

import {
  BymaxDatabaseModule,
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_POOL_EVENT_NAMES,
  DatabaseService
} from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { thrownBy } from '../../test/support/admin-helpers'
import {
  DATABASE_ADMIN_CACHE_HITS_METRIC,
  DATABASE_ADMIN_READS_METRIC,
  DATABASE_POOL_ACQUIRE_DURATION_METRIC,
  DATABASE_POOL_CONNECTIONS_METRIC,
  DATABASE_POOL_EVENTS_METRIC,
  DATABASE_POOL_LIMIT_METRIC,
  DATABASE_POOL_WAITING_METRIC
} from './constants'
import { DatabasePoolMetrics } from './database-pool-metrics'

import type {
  DatabasePoolName,
  DatabasePoolSnapshot,
  IDatabaseAdapterObserver
} from '@bymax-one/nest-database'
import type { TestingModule } from '@nestjs/testing'

/** One rendered sample: a metric name, its labels and its value. */
interface Sample {
  readonly name: string
  readonly labels: Readonly<Record<string, string>>
  readonly value: number
}

/** The pool figures a test scripts for one connection. */
type Figures = Pick<DatabasePoolSnapshot, 'application' | 'admin'>

/** The contributor with the module it lives in, the registry it fills and the scripted fakes. */
interface Rig {
  readonly moduleRef: TestingModule
  readonly database: DatabaseService
  readonly contributor: DatabasePoolMetrics
  readonly registry: Registry
  readonly observers: ReadonlyMap<string, IDatabaseAdapterObserver>
  readonly figures: Map<string, Figures>
}

/** The names and engines of the two connections every test registers. */
const CONNECTIONS = [
  { name: 'default', engine: 'fake' },
  { name: 'replica', engine: 'replica_engine' }
] as const

/** The upper bounds of the acquisition histogram, in seconds. */
const BUCKETS = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]

/** The pools of a connection. */
const POOLS: readonly DatabasePoolName[] = ['application', 'admin']

/** The modules a test compiled, closed after it. */
const compiled: TestingModule[] = []

/**
 * Builds the pool figures of one connection.
 *
 * @param application - The application pool's in-use count and waiting count.
 * @returns Figures with an idle count of two and a limit of ten, for both pools.
 */
function figuresOf(application: { inUse: number; waiting: number | null }): Figures {
  return {
    application: { limit: 10, open: application.inUse + 2, idle: 2, ...application },
    admin: { limit: 2, open: 1, inUse: 1, idle: 0, waiting: 0 }
  }
}

/**
 * Compiles the core on two fake connections and a contributor over them.
 *
 * The `replica` connection reports no queue length on its application pool.
 *
 * @returns The rig; the contributor has not registered anything yet.
 */
async function compile(): Promise<Rig> {
  const observers = new Map<string, IDatabaseAdapterObserver>()
  const figures = new Map<string, Figures>([
    ['default', figuresOf({ inUse: 3, waiting: 1 })],
    ['replica', figuresOf({ inUse: 0, waiting: null })]
  ])
  const adapter = (name: string, engine: string): ReturnType<typeof createFakeAdapter> =>
    createFakeAdapter({
      engine,
      onOpen: (context) => {
        observers.set(name, context.observer)
      },
      poolFigures: () => figures.get(name) ?? figuresOf({ inUse: 0, waiting: 0 })
    })
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxDatabaseModule.forRoot({
        connections: CONNECTIONS.map(({ name, engine }) => ({
          name,
          adapter: adapter(name, engine)
        }))
      })
    ],
    providers: [DatabasePoolMetrics]
  }).compile()
  compiled.push(moduleRef)
  return {
    moduleRef,
    database: moduleRef.get(DatabaseService),
    contributor: moduleRef.get(DatabasePoolMetrics),
    registry: new Registry(),
    observers,
    figures
  }
}

/**
 * Renders a registry and parses its samples.
 *
 * @param registry - The registry to render.
 * @returns Every sample line, comments excluded.
 */
async function scrape(registry: Registry): Promise<Sample[]> {
  const text = await registry.metrics()
  return text
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const match = /^([a-z_]+)\{(.*)\} (\S+)$/.exec(line)
      if (match === null) {
        throw new Error(`unparsable sample line: ${line}`)
      }
      const labels = Object.fromEntries(
        [...(match[2] ?? '').matchAll(/([a-z_]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])
      ) as Record<string, string>
      return { name: match[1] ?? '', labels, value: Number(match[3]) }
    })
}

/**
 * Finds the samples of one metric.
 *
 * @param samples - The parsed samples.
 * @param name - The metric name.
 * @returns The samples whose name is `name`.
 */
function named(samples: readonly Sample[], name: string): Sample[] {
  return samples.filter((sample) => sample.name === name)
}

/**
 * Reads the one sample of a metric that matches the given labels.
 *
 * @param samples - The parsed samples.
 * @param name - The metric name.
 * @param labels - The labels the sample must carry.
 * @returns Its value; the test fails when there is not exactly one such sample.
 */
function valueOf(
  samples: readonly Sample[],
  name: string,
  labels: Readonly<Record<string, string>>
): number {
  const found = named(samples, name).filter((sample) =>
    Object.entries(labels).every(([key, value]) => sample.labels[key] === value)
  )
  expect(found).toHaveLength(1)
  return found[0]?.value ?? Number.NaN
}

describe('DatabasePoolMetrics', () => {
  afterEach(async () => {
    jest.useRealTimers()
    await Promise.all(compiled.splice(0).map((moduleRef) => moduleRef.close()))
  })

  /**
   * Contributor contract.
   *
   * The class carries the discovery marker of the metrics module and is built with its one
   * dependency injected explicitly.
   */
  it('is marked as a metrics contributor and receives the core service', async () => {
    // Arrange
    const { contributor } = await compile()

    // Act
    const marker: unknown = new Reflector().get(
      BYMAX_METRICS_CONTRIBUTOR_METADATA,
      DatabasePoolMetrics
    )

    // Assert
    expect(marker).toBe(true)
    expect(contributor).toBeInstanceOf(DatabasePoolMetrics)
  })

  /**
   * Declarations.
   *
   * Each metric is registered with its public name, its type, its fixed help sentence and its
   * label names, and nothing else is registered.
   */
  it('registers seven metrics with their names, types and help', async () => {
    // Arrange
    const { contributor, registry } = await compile()

    // Act
    contributor.registerMetrics(registry)
    const text = (await registry.metrics()).split('\n').filter((line) => line.startsWith('#'))

    // Assert
    expect(text).toEqual([
      '# HELP bymax_database_pool_connections Open connections of a pool, by state: in_use or idle.',
      '# TYPE bymax_database_pool_connections gauge',
      '# HELP bymax_database_pool_waiting Callers queued for a connection. Absent when the driver cannot report it.',
      '# TYPE bymax_database_pool_waiting gauge',
      '# HELP bymax_database_pool_limit The most connections the pool may open.',
      '# TYPE bymax_database_pool_limit gauge',
      '# HELP bymax_database_pool_events_total Pool lifecycle events, by event: connection_opened, connection_closed or idle_error.',
      '# TYPE bymax_database_pool_events_total counter',
      '# HELP bymax_database_admin_reads_total Admin reads not answered from the cache, by read and outcome.',
      '# TYPE bymax_database_admin_reads_total counter',
      '# HELP bymax_database_admin_cache_hits_total Admin reads answered from the cache, with no statement sent.',
      '# TYPE bymax_database_admin_cache_hits_total counter',
      '# HELP bymax_database_pool_acquire_duration_seconds Time from asking a pool for a connection to the outcome, in seconds.',
      '# TYPE bymax_database_pool_acquire_duration_seconds histogram'
    ])
  })

  /**
   * First scrape.
   *
   * A sample exists for every combination of connection, pool, state, event, read and outcome
   * from the first scrape, and each counter is 0. Only the queue length of a pool that cannot
   * report it is absent.
   */
  it('shows every series of every combination on the first scrape', async () => {
    // Arrange
    const { contributor, registry } = await compile()
    contributor.registerMetrics(registry)

    // Act
    const samples = await scrape(registry)

    // Assert
    expect(named(samples, DATABASE_POOL_CONNECTIONS_METRIC)).toHaveLength(2 * 2 * 2)
    expect(named(samples, DATABASE_POOL_LIMIT_METRIC)).toHaveLength(2 * 2)
    expect(named(samples, DATABASE_POOL_WAITING_METRIC)).toHaveLength(2 * 2 - 1)
    const events = named(samples, DATABASE_POOL_EVENTS_METRIC)
    expect(events).toHaveLength(2 * 2 * DATABASE_POOL_EVENT_NAMES.length)
    const reads = named(samples, DATABASE_ADMIN_READS_METRIC)
    expect(reads).toHaveLength(
      2 * DATABASE_ADMIN_READ_NAMES.length * DATABASE_ADMIN_READ_OUTCOMES.length
    )
    const hits = named(samples, DATABASE_ADMIN_CACHE_HITS_METRIC)
    expect(hits).toHaveLength(2 * DATABASE_ADMIN_READ_NAMES.length)
    for (const sample of [...events, ...reads, ...hits]) {
      expect(sample.value).toBe(0)
    }
  })

  /**
   * Gauges.
   *
   * The gauges carry the adapter's figures: in use and idle by state, the limit, and the queue
   * length, for both pools of every connection and with the engine the adapter reports.
   */
  it('sets the gauges from the pool snapshot of every connection', async () => {
    // Arrange
    const { contributor, registry } = await compile()
    contributor.registerMetrics(registry)

    // Act
    const samples = await scrape(registry)

    // Assert
    const application = { connection: 'default', engine: 'fake', pool: 'application' }
    expect(
      valueOf(samples, DATABASE_POOL_CONNECTIONS_METRIC, { ...application, state: 'in_use' })
    ).toBe(3)
    expect(
      valueOf(samples, DATABASE_POOL_CONNECTIONS_METRIC, { ...application, state: 'idle' })
    ).toBe(2)
    expect(valueOf(samples, DATABASE_POOL_LIMIT_METRIC, application)).toBe(10)
    expect(valueOf(samples, DATABASE_POOL_WAITING_METRIC, application)).toBe(1)
    const admin = { connection: 'default', engine: 'fake', pool: 'admin' }
    expect(valueOf(samples, DATABASE_POOL_CONNECTIONS_METRIC, { ...admin, state: 'in_use' })).toBe(
      1
    )
    expect(valueOf(samples, DATABASE_POOL_CONNECTIONS_METRIC, { ...admin, state: 'idle' })).toBe(0)
    expect(valueOf(samples, DATABASE_POOL_LIMIT_METRIC, admin)).toBe(2)
    expect(valueOf(samples, DATABASE_POOL_WAITING_METRIC, admin)).toBe(0)
    const replica = { connection: 'replica', engine: 'replica_engine', pool: 'application' }
    expect(valueOf(samples, DATABASE_POOL_LIMIT_METRIC, replica)).toBe(10)
  })

  /**
   * Live figures.
   *
   * A changed snapshot is visible at the next scrape.
   */
  it('follows a changed pool snapshot on the next scrape', async () => {
    // Arrange
    const { contributor, registry, figures } = await compile()
    contributor.registerMetrics(registry)
    const labels = { connection: 'default', pool: 'application' }
    const before = await scrape(registry)

    // Act
    figures.set('default', figuresOf({ inUse: 7, waiting: 4 }))
    const after = await scrape(registry)

    // Assert
    expect(valueOf(before, DATABASE_POOL_CONNECTIONS_METRIC, { ...labels, state: 'in_use' })).toBe(
      3
    )
    expect(valueOf(after, DATABASE_POOL_CONNECTIONS_METRIC, { ...labels, state: 'in_use' })).toBe(7)
    expect(valueOf(before, DATABASE_POOL_WAITING_METRIC, labels)).toBe(1)
    expect(valueOf(after, DATABASE_POOL_WAITING_METRIC, labels)).toBe(4)
  })

  /**
   * Absent queue length.
   *
   * A pool that cannot report its queue has no sample, and a sample it had is removed when the
   * figure turns `null`; it returns when the figure does.
   */
  it('drops the waiting sample of a pool whose queue is unknown and restores it later', async () => {
    // Arrange
    const { contributor, registry, figures } = await compile()
    contributor.registerMetrics(registry)
    const labels = { connection: 'default', pool: 'application' }
    await scrape(registry)

    // Act
    figures.set('default', figuresOf({ inUse: 3, waiting: null }))
    const unknown = await scrape(registry)
    figures.set('default', figuresOf({ inUse: 3, waiting: 5 }))
    const known = await scrape(registry)

    // Assert
    expect(named(unknown, DATABASE_POOL_WAITING_METRIC)).toHaveLength(2 * 2 - 2)
    expect(valueOf(known, DATABASE_POOL_WAITING_METRIC, labels)).toBe(5)
  })

  /**
   * Counters after registration.
   *
   * Events, admin reads and cache hits recorded after the registration are what the next scrape
   * shows, per connection, pool, event, read and outcome.
   */
  it('counts what the tally records after registration', async () => {
    // Arrange
    const { contributor, registry, observers, database } = await compile()
    contributor.registerMetrics(registry)
    await scrape(registry)

    // Act
    const observer = observers.get('default')
    observer?.event({ pool: 'application', event: 'connection_opened' })
    observer?.event({ pool: 'application', event: 'connection_opened' })
    observer?.event({ pool: 'admin', event: 'idle_error' })
    database.recordAdminRead({
      connection: 'default',
      read: 'sessions',
      outcome: 'ok',
      isCached: false
    })
    database.recordAdminRead({
      connection: 'default',
      read: 'sessions',
      outcome: 'busy',
      isCached: false
    })
    database.recordAdminRead({
      connection: 'replica',
      read: 'sessions',
      outcome: 'ok',
      isCached: true
    })
    const samples = await scrape(registry)

    // Assert
    const base = { connection: 'default', engine: 'fake' }
    expect(
      valueOf(samples, DATABASE_POOL_EVENTS_METRIC, {
        ...base,
        pool: 'application',
        event: 'connection_opened'
      })
    ).toBe(2)
    expect(
      valueOf(samples, DATABASE_POOL_EVENTS_METRIC, { ...base, pool: 'admin', event: 'idle_error' })
    ).toBe(1)
    expect(
      valueOf(samples, DATABASE_POOL_EVENTS_METRIC, {
        ...base,
        pool: 'admin',
        event: 'connection_opened'
      })
    ).toBe(0)
    expect(
      valueOf(samples, DATABASE_ADMIN_READS_METRIC, { ...base, read: 'sessions', outcome: 'ok' })
    ).toBe(1)
    expect(
      valueOf(samples, DATABASE_ADMIN_READS_METRIC, { ...base, read: 'sessions', outcome: 'busy' })
    ).toBe(1)
    expect(
      valueOf(samples, DATABASE_ADMIN_CACHE_HITS_METRIC, {
        connection: 'replica',
        engine: 'replica_engine',
        read: 'sessions'
      })
    ).toBe(1)
    expect(
      valueOf(samples, DATABASE_ADMIN_READS_METRIC, {
        connection: 'replica',
        engine: 'replica_engine',
        read: 'sessions',
        outcome: 'ok'
      })
    ).toBe(0)
  })

  /**
   * Late registration.
   *
   * What the tally recorded before the contributor registered is shown exactly at the first
   * scrape.
   */
  it('shows the tally recorded before registration at the first scrape', async () => {
    // Arrange
    const { contributor, registry, observers, database } = await compile()
    observers.get('default')?.event({ pool: 'application', event: 'connection_closed' })
    observers.get('default')?.event({ pool: 'application', event: 'connection_closed' })
    observers.get('default')?.event({ pool: 'application', event: 'connection_closed' })
    database.recordAdminRead({
      connection: 'default',
      read: 'datasets',
      outcome: 'timeout',
      isCached: false
    })
    database.recordAdminRead({
      connection: 'default',
      read: 'datasets',
      outcome: 'ok',
      isCached: true
    })
    database.recordAdminRead({
      connection: 'default',
      read: 'datasets',
      outcome: 'ok',
      isCached: true
    })
    contributor.registerMetrics(registry)

    // Act
    const samples = await scrape(registry)

    // Assert
    const base = { connection: 'default', engine: 'fake' }
    expect(
      valueOf(samples, DATABASE_POOL_EVENTS_METRIC, {
        ...base,
        pool: 'application',
        event: 'connection_closed'
      })
    ).toBe(3)
    expect(
      valueOf(samples, DATABASE_ADMIN_READS_METRIC, {
        ...base,
        read: 'datasets',
        outcome: 'timeout'
      })
    ).toBe(1)
    expect(valueOf(samples, DATABASE_ADMIN_CACHE_HITS_METRIC, { ...base, read: 'datasets' })).toBe(
      2
    )
  })

  /**
   * No double counting.
   *
   * Scraping again without a change leaves every counter where it was.
   */
  it('does not count twice when nothing changed between scrapes', async () => {
    // Arrange
    const { contributor, registry, observers } = await compile()
    contributor.registerMetrics(registry)
    observers.get('default')?.event({ pool: 'application', event: 'connection_opened' })
    const first = await scrape(registry)

    // Act
    const second = await scrape(registry)
    const third = await scrape(registry)

    // Assert
    expect(second).toEqual(first)
    expect(third).toEqual(first)
  })

  /**
   * Independent registrations.
   *
   * A second registration on another registry is exact from its own first scrape, so the published
   * values of the first registration do not leak into it.
   */
  it('brings a second registry to the tally from its own first scrape', async () => {
    // Arrange
    const { contributor, registry, observers } = await compile()
    contributor.registerMetrics(registry)
    observers.get('default')?.event({ pool: 'admin', event: 'connection_opened' })
    await scrape(registry)
    const second = new Registry()

    // Act
    contributor.registerMetrics(second)
    const samples = await scrape(second)

    // Assert
    expect(
      valueOf(samples, DATABASE_POOL_EVENTS_METRIC, {
        connection: 'default',
        pool: 'admin',
        event: 'connection_opened'
      })
    ).toBe(1)
  })

  /**
   * Registries.
   *
   * Nothing is registered on the client's default registry, and a name another component already
   * claimed makes the registration throw instead of replacing it.
   */
  it('registers on the given registry only and refuses a name already claimed', async () => {
    // Arrange
    const { contributor, registry } = await compile()

    // Act
    contributor.registerMetrics(registry)
    const names = [
      DATABASE_POOL_ACQUIRE_DURATION_METRIC,
      DATABASE_POOL_CONNECTIONS_METRIC,
      DATABASE_POOL_WAITING_METRIC,
      DATABASE_POOL_LIMIT_METRIC,
      DATABASE_POOL_EVENTS_METRIC,
      DATABASE_ADMIN_READS_METRIC,
      DATABASE_ADMIN_CACHE_HITS_METRIC
    ]

    // Assert
    for (const name of names) {
      expect(register.getSingleMetric(name)).toBeUndefined()
      expect(registry.getSingleMetric(name)).toBeDefined()
    }
    expect(() => {
      contributor.registerMetrics(registry)
    }).toThrow()
  })

  /**
   * No I/O.
   *
   * A scrape reads the two snapshots and nothing else: no ping, no admin read, no handle, no
   * timer.
   */
  it('performs no ping, no read and arms no timer during a scrape', async () => {
    // Arrange
    const { contributor, registry, database } = await compile()
    contributor.registerMetrics(registry)
    const adapters = CONNECTIONS.map(({ name }) => database.adapter(name))
    const spied = adapters.flatMap((adapter) => [
      jest.spyOn(adapter, 'ping'),
      jest.spyOn(adapter, 'handle'),
      jest.spyOn(adapter, 'admin'),
      jest.spyOn(adapter, 'close')
    ])
    const ping = jest.spyOn(database, 'ping')
    const snapshots = adapters.map((adapter) => jest.spyOn(adapter, 'poolSnapshot'))
    jest.useFakeTimers()

    // Act
    await scrape(registry)
    const timers = jest.getTimerCount()

    // Assert
    expect(timers).toBe(0)
    expect(ping).not.toHaveBeenCalled()
    for (const spy of spied) {
      expect(spy).not.toHaveBeenCalled()
    }
    for (const snapshot of snapshots) {
      expect(snapshot).toHaveBeenCalled()
    }
  })

  /**
   * Closed label sets.
   *
   * Every label value of every sample is a registered connection name, an engine one of them
   * reports, a pool, or a member of the closed set its label names.
   */
  it('uses only closed-set values as label values', async () => {
    // Arrange
    const { contributor, registry } = await compile()
    contributor.registerMetrics(registry)
    const allowed: Record<string, readonly string[]> = {
      connection: CONNECTIONS.map(({ name }) => name),
      engine: CONNECTIONS.map(({ engine }) => engine),
      pool: POOLS,
      state: ['in_use', 'idle'],
      outcome: [...DATABASE_ACQUIRE_OUTCOMES, ...DATABASE_ADMIN_READ_OUTCOMES],
      le: ['+Inf', ...BUCKETS.map(String)],
      event: DATABASE_POOL_EVENT_NAMES,
      read: DATABASE_ADMIN_READ_NAMES
    }

    // Act
    const samples = await scrape(registry)

    // Assert
    expect(samples.length).toBeGreaterThan(0)
    for (const sample of samples) {
      for (const [label, value] of Object.entries(sample.labels)) {
        expect(allowed[label]).toContain(value)
      }
    }
  })

  /**
   * Histogram series.
   *
   * Every combination of connection, pool and outcome exists from the first scrape with a count
   * of 0, a sum of 0 and every bucket of the fixed set, the last being 10 seconds.
   */
  it('creates every histogram series at zero with the twelve buckets', async () => {
    // Arrange
    const { contributor, registry } = await compile()
    contributor.registerMetrics(registry)

    // Act
    const samples = await scrape(registry)

    // Assert
    const counts = named(samples, `${DATABASE_POOL_ACQUIRE_DURATION_METRIC}_count`)
    expect(counts).toHaveLength(2 * 2 * DATABASE_ACQUIRE_OUTCOMES.length)
    expect(counts.map((sample) => sample.value)).toEqual(counts.map(() => 0))
    expect(named(samples, `${DATABASE_POOL_ACQUIRE_DURATION_METRIC}_sum`)).toHaveLength(
      counts.length
    )
    const buckets = named(samples, `${DATABASE_POOL_ACQUIRE_DURATION_METRIC}_bucket`)
    expect(buckets).toHaveLength(counts.length * (BUCKETS.length + 1))
    const one = buckets.filter(
      (sample) =>
        sample.labels.connection === 'default' &&
        sample.labels.pool === 'admin' &&
        sample.labels.outcome === 'timeout'
    )
    expect(one.map((sample) => sample.labels.le)).toEqual([...BUCKETS.map(String), '+Inf'])
  })

  /**
   * One observation.
   *
   * An acquisition of 7 ms is observed once, in seconds, with the labels of the observation: it
   * lands in the 0.01 bucket and not the 0.005, and the sum is 0.007.
   */
  it('observes an acquisition of 7 ms as 0.007 seconds in the 0.01 bucket', async () => {
    // Arrange
    const { contributor, registry, observers } = await compile()
    contributor.registerMetrics(registry)
    const labels = {
      connection: 'default',
      engine: 'fake',
      pool: 'application',
      outcome: 'acquired'
    }

    // Act
    observers.get('default')?.acquire({ pool: 'application', durationMs: 7, outcome: 'acquired' })
    const samples = await scrape(registry)

    // Assert
    const name = DATABASE_POOL_ACQUIRE_DURATION_METRIC
    expect(valueOf(samples, `${name}_count`, labels)).toBe(1)
    expect(valueOf(samples, `${name}_sum`, labels)).toBeCloseTo(0.007, 12)
    expect(valueOf(samples, `${name}_bucket`, { ...labels, le: '0.005' })).toBe(0)
    expect(valueOf(samples, `${name}_bucket`, { ...labels, le: '0.01' })).toBe(1)
    expect(valueOf(samples, `${name}_bucket`, { ...labels, le: '10' })).toBe(1)
    expect(
      valueOf(samples, `${name}_count`, {
        ...labels,
        connection: 'replica',
        engine: 'replica_engine'
      })
    ).toBe(0)
  })

  /**
   * Outcomes.
   *
   * A timeout and an error are observed under their own outcome, in the pool they happened on, and
   * a wait above the top bucket is counted only by `+Inf`.
   */
  it('observes a timeout and an error under their own outcome', async () => {
    // Arrange
    const { contributor, registry, observers } = await compile()
    contributor.registerMetrics(registry)
    const observer = observers.get('replica')

    // Act
    observer?.acquire({ pool: 'admin', durationMs: 12_000, outcome: 'timeout' })
    observer?.acquire({ pool: 'application', durationMs: 250, outcome: 'error' })
    const samples = await scrape(registry)

    // Assert
    const name = DATABASE_POOL_ACQUIRE_DURATION_METRIC
    const timeout = {
      connection: 'replica',
      engine: 'replica_engine',
      pool: 'admin',
      outcome: 'timeout'
    }
    expect(valueOf(samples, `${name}_count`, timeout)).toBe(1)
    expect(valueOf(samples, `${name}_bucket`, { ...timeout, le: '10' })).toBe(0)
    expect(valueOf(samples, `${name}_bucket`, { ...timeout, le: '+Inf' })).toBe(1)
    const failure = {
      connection: 'replica',
      engine: 'replica_engine',
      pool: 'application',
      outcome: 'error'
    }
    expect(valueOf(samples, `${name}_count`, failure)).toBe(1)
    expect(valueOf(samples, `${name}_sum`, failure)).toBeCloseTo(0.25, 12)
    expect(valueOf(samples, `${name}_count`, { ...failure, outcome: 'acquired' })).toBe(0)
  })

  /**
   * Acquisitions before registration.
   *
   * An acquisition that ended before the contributor registered is in the tally and not in the
   * histogram.
   */
  it('leaves an acquisition that ended before registration to the tally', async () => {
    // Arrange
    const { contributor, registry, observers, database } = await compile()
    observers.get('default')?.acquire({ pool: 'application', durationMs: 3, outcome: 'acquired' })
    contributor.registerMetrics(registry)

    // Act
    const samples = await scrape(registry)

    // Assert
    const labels = { connection: 'default', pool: 'application', outcome: 'acquired' }
    expect(valueOf(samples, `${DATABASE_POOL_ACQUIRE_DURATION_METRIC}_count`, labels)).toBe(0)
    expect(database.tallySnapshot('default').application.acquisitions.acquired.count).toBe(1)
  })

  /**
   * Shutdown.
   *
   * After `onApplicationShutdown` a new acquisition is not observed; calling it again, or before
   * any registration, does not throw.
   */
  it('stops observing at shutdown and tolerates a second shutdown', async () => {
    // Arrange
    const { contributor, registry, observers } = await compile()
    expect(() => {
      contributor.onApplicationShutdown()
    }).not.toThrow()
    contributor.registerMetrics(registry)
    observers.get('default')?.acquire({ pool: 'application', durationMs: 1, outcome: 'acquired' })

    // Act
    contributor.onApplicationShutdown()
    observers.get('default')?.acquire({ pool: 'application', durationMs: 1, outcome: 'acquired' })
    const act = (): void => {
      contributor.onApplicationShutdown()
    }
    const samples = await scrape(registry)

    // Assert
    expect(act).not.toThrow()
    const labels = { connection: 'default', pool: 'application', outcome: 'acquired' }
    expect(valueOf(samples, `${DATABASE_POOL_ACQUIRE_DURATION_METRIC}_count`, labels)).toBe(1)
  })

  /**
   * Second registration.
   *
   * A second registration removes the listener of the first, so one acquisition is observed once,
   * by the histogram of the registry registered last.
   */
  it('replaces the listener of an earlier registration', async () => {
    // Arrange
    const { contributor, registry, observers } = await compile()
    contributor.registerMetrics(registry)
    const second = new Registry()
    contributor.registerMetrics(second)

    // Act
    observers.get('default')?.acquire({ pool: 'admin', durationMs: 2, outcome: 'acquired' })
    const first = await scrape(registry)
    const latest = await scrape(second)

    // Assert
    const labels = { connection: 'default', pool: 'admin', outcome: 'acquired' }
    const name = `${DATABASE_POOL_ACQUIRE_DURATION_METRIC}_count`
    expect(valueOf(first, name, labels)).toBe(0)
    expect(valueOf(latest, name, labels)).toBe(1)
  })

  /**
   * Faulty listeners.
   *
   * A listener that throws, registered before the histogram's, does not stop the observation and
   * does not reach the acquisition: the core absorbs it.
   */
  it('keeps observing when another acquisition listener throws', async () => {
    // Arrange
    const { contributor, registry, observers, database } = await compile()
    database.observeAcquisitions(() => {
      throw new Error('faulty listener')
    })
    contributor.registerMetrics(registry)

    // Act
    const thrown = thrownBy(() => {
      observers.get('default')?.acquire({ pool: 'application', durationMs: 4, outcome: 'acquired' })
    })
    const samples = await scrape(registry)

    // Assert
    expect(thrown).toBeUndefined()
    const labels = { connection: 'default', pool: 'application', outcome: 'acquired' }
    expect(valueOf(samples, `${DATABASE_POOL_ACQUIRE_DURATION_METRIC}_count`, labels)).toBe(1)
  })
})
