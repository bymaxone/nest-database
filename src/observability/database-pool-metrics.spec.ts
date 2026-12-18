/**
 * Tests for `DatabasePoolMetrics`: the gauges and the counters.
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
import { Registry, register } from '@prometheus-io/client'

import {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_POOL_EVENT_NAMES
} from '@bymax-one/nest-database'

import {
  BUCKETS,
  CONNECTIONS,
  POOLS,
  closeCompiled,
  compile,
  figuresOf,
  named,
  scrape,
  valueOf
} from '../../test/support/metrics-helpers'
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

describe('DatabasePoolMetrics', () => {
  afterEach(async () => {
    jest.useRealTimers()
    await closeCompiled()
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
      '# HELP bymax_database_pool_events_total Pool lifecycle events, by event: connection_opened, connection_closed, idle_error or cancel_not_sent.',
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
   * Series identity.
   *
   * Two series whose label values read the same when joined without a separator stay apart: a
   * connection `a` on engine `bc` and a connection `ab` on engine `c` each count their own events.
   */
  it('keeps series apart whose label values concatenate to the same text', async () => {
    // Arrange
    const { contributor, registry, observers } = await compile([
      { name: 'a', engine: 'bc' },
      { name: 'ab', engine: 'c' }
    ])
    contributor.registerMetrics(registry)
    observers.get('a')?.event({ pool: 'application', event: 'connection_opened' })
    for (let count = 0; count < 3; count += 1) {
      observers.get('ab')?.event({ pool: 'application', event: 'connection_opened' })
    }

    // Act
    const samples = await scrape(registry)

    // Assert
    const labels = { pool: 'application', event: 'connection_opened' }
    expect(
      valueOf(samples, DATABASE_POOL_EVENTS_METRIC, { ...labels, connection: 'a', engine: 'bc' })
    ).toBe(1)
    expect(
      valueOf(samples, DATABASE_POOL_EVENTS_METRIC, { ...labels, connection: 'ab', engine: 'c' })
    ).toBe(3)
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
   * No secret.
   *
   * An idle error carries the driver's original error, which may name a host; the exposition holds
   * the count of the event and nothing of the error.
   */
  it('renders no part of the error an idle_error event carries', async () => {
    // Arrange
    const { contributor, registry, observers } = await compile()
    contributor.registerMetrics(registry)
    const sentinel = 'db-primary.internal.example:5432'
    observers.get('default')?.event({
      pool: 'application',
      event: 'idle_error',
      error: new Error(`connect ECONNREFUSED ${sentinel}`)
    })

    // Act
    const text = await registry.metrics()

    // Assert
    expect(text).not.toContain(sentinel)
    expect(text).not.toContain('ECONNREFUSED')
    expect(text).toContain(
      `${DATABASE_POOL_EVENTS_METRIC}{connection="default",engine="fake",pool="application",event="idle_error"} 1`
    )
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
})
