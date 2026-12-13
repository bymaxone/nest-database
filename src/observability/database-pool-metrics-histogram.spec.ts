/**
 * Tests for `DatabasePoolMetrics`: the acquisition histogram.
 *
 * Layer: unit.
 * Goal: the histogram is registered with the fixed buckets, has every series from the first scrape,
 * is fed one observation per acquisition in seconds, and stops being fed at shutdown.
 * Mocks: none; the module runs on the fake adapter, whose observer a test calls.
 */
import { Registry } from '@prometheus-io/client'

import { DATABASE_ACQUIRE_OUTCOMES } from '@bymax-one/nest-database'

import { thrownBy } from '../../test/support/admin-helpers'
import {
  BUCKETS,
  closeCompiled,
  compile,
  named,
  scrape,
  valueOf
} from '../../test/support/metrics-helpers'
import { DATABASE_POOL_ACQUIRE_DURATION_METRIC } from './constants'

describe('DatabasePoolMetrics histogram', () => {
  afterEach(async () => {
    jest.useRealTimers()
    await closeCompiled()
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
