/**
 * Unit tests for the pools of a connection.
 *
 * Layer: unit.
 * Goal: both pools are built from the resolved options with an `error` listener each and open no
 * socket; their figures come from the driver's counters, or are zeros when no pool exists; and a
 * close ends both pools, waits for checked-out clients until the deadline, then destroys and
 * counts them, never rejecting and never waiting beyond a bound.
 * Mocks: the `pg` double stands in for the driver's pool; time is advanced with fake timers.
 */
import { ClientDouble, poolDoubleClass } from '../../test/doubles/pg.double'
import { asPoolDouble } from '../../test/support/casts'
import { stubPoolEnd } from '../../test/support/pg-adapter-helpers'
import { resolvePostgresOptions } from './postgres-options'
import { buildPools, closePools, livePoolFigures, noPoolFigures } from './postgres-pools'

import type { PoolDouble } from '../../test/doubles/pg.double'
import type { PoolPair } from './postgres-pools'
import type { IDatabaseAdapterObserver } from '@bymax-one/nest-database'
import type { PoolClient } from 'pg'

/** An observer that records the events it is told. */
function recordingObserver(): {
  observer: IDatabaseAdapterObserver
  events: Parameters<IDatabaseAdapterObserver['event']>[0][]
} {
  const events: Parameters<IDatabaseAdapterObserver['event']>[0][] = []
  return {
    observer: {
      acquire: (): void => undefined,
      event: (observation): void => {
        events.push(observation)
      }
    },
    events
  }
}

/** The two pools of an adapter with default options, over the double. */
function build(overrides: { max?: number; adminMax?: number } = {}): {
  pools: PoolPair
  application: PoolDouble
  admin: PoolDouble
  events: ReturnType<typeof recordingObserver>['events']
} {
  const { observer, events } = recordingObserver()
  const resolved = resolvePostgresOptions({
    host: 'db.example.test',
    pool: { max: overrides.max ?? 7 },
    admin: { maxConnections: overrides.adminMax ?? 3 }
  })
  const pools = buildPools(poolDoubleClass(), resolved, observer)
  return {
    pools,
    application: asPoolDouble(pools.application),
    admin: asPoolDouble(pools.admin),
    events
  }
}

/** Takes a client from a pool and returns it as the driver's type. */
async function checkOut(pool: PoolDouble): Promise<PoolClient> {
  return pool.connect()
}

describe('buildPools', () => {
  /** Each pool receives its own resolved configuration. */
  it('builds both pools from the resolved configurations', () => {
    // Scenario: the application and the admin pool are two objects with their own settings.
    const { application, admin } = build()

    expect(application).not.toBe(admin)
    expect(application.options).toMatchObject({ max: 7, host: 'db.example.test' })
    expect(admin.options).toMatchObject({ max: 3, min: 0, application_name: 'nest-database:admin' })
  })

  /** Building a pool opens nothing. */
  it('opens no connection', () => {
    // Scenario: `pg` connects on the first checkout, never while the pools are built.
    const { application, admin } = build()

    expect(application.connectCalls).toBe(0)
    expect(admin.connectCalls).toBe(0)
  })

  /** Each pool has an `error` listener, so an idle failure never goes unhandled. */
  it.each(['application', 'admin'] as const)('listens for idle errors on the %s pool', (name) => {
    // Scenario: emitting `error` on an EventEmitter with no listener throws; here it is reported.
    const { pools, events } = build()
    const pool = asPoolDouble(pools[name])
    const failure = new Error('idle failure')

    expect(pool.listenerCount('error')).toBe(1)
    expect(() => {
      pool.emitIdleError(failure)
    }).not.toThrow()
    expect(events).toStrictEqual([{ pool: name, event: 'idle_error', error: failure }])
  })

  /** The reporter of an unsent cancel names the admin pool and carries the reason, nothing else. */
  it.each(['unsupported', 'failed'] as const)(
    'reports cancel_not_sent with %s on the admin pool',
    (reason) => {
      // Scenario: reads run on the admin pool only; the observer learns why no cancel was sent.
      const { pools, events } = build()

      pools.reportCancelNotSent(reason)

      expect(events).toStrictEqual([{ pool: 'admin', event: 'cancel_not_sent', reason }])
    }
  )

  /** Each pool reports its own name for the events it emits. */
  it('maps the connect and remove events to each pool by name', () => {
    // Scenario: the observer can tell the two pools apart.
    const { application, admin, events } = build()

    application.emitConnect()
    admin.emitRemove()

    expect(events).toStrictEqual([
      { pool: 'application', event: 'connection_opened' },
      { pool: 'admin', event: 'connection_closed' }
    ])
  })

  /** The limits are the resolved `max` of each pool. */
  it('records the resolved max of each pool as its limit', () => {
    // Scenario: figures report the budget, not what the driver happens to expose.
    const { pools } = build({ max: 12, adminMax: 4 })

    expect(pools.limits).toStrictEqual({ application: 12, admin: 4 })
  })

  /** Clients of a pool are recorded in that pool's own set. */
  it('records the clients of each pool apart', async () => {
    // Scenario: a client of the admin pool is not counted as the application's.
    const { pools, application, admin } = build()

    const first = await checkOut(application)
    const second = await checkOut(admin)

    expect([...pools.checkedOut.application.keys()]).toStrictEqual([first])
    expect([...pools.checkedOut.admin.keys()]).toStrictEqual([second])
  })
})

describe('the figures', () => {
  /** With no pool every figure is zero, the limit included, and each call gives fresh objects. */
  it('reports zeros, limit included, when no pool exists', () => {
    // Scenario: before open and after close the snapshot is zeros (§6.6).
    const first = noPoolFigures()
    first.application.limit = 99

    expect(noPoolFigures()).toStrictEqual({
      application: { limit: 0, open: 0, inUse: 0, idle: 0, waiting: 0 },
      admin: { limit: 0, open: 0, inUse: 0, idle: 0, waiting: 0 }
    })
  })

  /** Live figures come from the counters and the resolved limits. */
  it('reads the live figures from the counters of each pool', () => {
    // Scenario: open = total, idle = idle, inUse = total - idle, waiting = waiting (§7.5).
    const { pools, application, admin } = build({ max: 10, adminMax: 2 })
    application.setCounts({ total: 5, idle: 2, waiting: 1 })
    admin.setCounts({ total: 1, idle: 0, waiting: 0 })

    expect(livePoolFigures(pools)).toStrictEqual({
      application: { limit: 10, open: 5, inUse: 3, idle: 2, waiting: 1 },
      admin: { limit: 2, open: 1, inUse: 1, idle: 0, waiting: 0 }
    })
  })
})

describe('closePools', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  /** Nothing is checked out: both pools end at once and the close is graceful. */
  it('ends both pools and is graceful when nothing is checked out', async () => {
    // Scenario: an idle adapter closes without waiting for the deadline.
    const { pools, application, admin } = build()

    const result = await closePools(pools, 5000)

    expect(result).toStrictEqual({ isGraceful: true, destroyedConnections: 0 })
    expect(application.ended).toBe(true)
    expect(admin.ended).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
  })

  /** A client released before the deadline lets the close finish gracefully. */
  it('waits for a held client that comes back before the deadline', async () => {
    // Scenario: a request finishes during shutdown; its connection is not destroyed.
    const { pools, application } = build()
    const client = await checkOut(application)
    let result: unknown
    const closing = closePools(pools, 5000).then((value) => {
      result = value
    })

    await jest.advanceTimersByTimeAsync(4000)
    const resultWhileHeld = result
    client.release()
    await closing

    expect(resultWhileHeld).toBeUndefined()
    expect(result).toStrictEqual({ isGraceful: true, destroyedConnections: 0 })
    expect(application.board.releases).toStrictEqual([{ isDestroyed: false }])
  })

  /** Past the deadline every held client of both pools is destroyed and counted. */
  it('destroys what is still checked out at the deadline and counts it', async () => {
    // Scenario: two clients of the application pool and one of the admin pool never come back.
    const { pools, application, admin } = build()
    await checkOut(application)
    await checkOut(application)
    await checkOut(admin)
    const closing = closePools(pools, 5000)

    await jest.advanceTimersByTimeAsync(4999)
    const releasesBefore = application.board.releases.length + admin.board.releases.length
    await jest.advanceTimersByTimeAsync(1)
    const result = await closing

    expect(releasesBefore).toBe(0)
    expect(result).toStrictEqual({ isGraceful: false, destroyedConnections: 3 })
    expect(application.board.releases).toStrictEqual([{ isDestroyed: true }, { isDestroyed: true }])
    expect(admin.board.releases).toStrictEqual([{ isDestroyed: true }])
    expect(application.ended).toBe(true)
    expect(admin.ended).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
  })

  /** A client the close destroyed is released by its owner without the driver's error. */
  it('absorbs the later release of a client it destroyed', async () => {
    // Scenario: pool.query releases its own client when the destroyed connection fails.
    const { pools, application } = build()
    const client = await checkOut(application)
    const closing = closePools(pools, 100)

    await jest.advanceTimersByTimeAsync(100 + 1000)
    const result = await closing

    expect(result).toStrictEqual({ isGraceful: false, destroyedConnections: 1 })
    expect(() => {
      client.release(new Error('Connection terminated'))
    }).not.toThrow()
    expect(application.board.releases).toStrictEqual([{ isDestroyed: true }])
  })

  /** A client whose release refuses is not counted, and the close still resolves. */
  it('does not count a client whose release refuses', async () => {
    // Scenario: the client was released by the application at the same instant.
    const { pools, application } = build()
    jest.spyOn(ClientDouble.prototype, 'release').mockImplementation(() => {
      throw new Error('Release called on client which has already been released to the pool.')
    })
    await checkOut(application)
    const closing = closePools(pools, 100)

    await jest.advanceTimersByTimeAsync(100 + 1000)
    const result = await closing

    expect(result).toStrictEqual({ isGraceful: false, destroyedConnections: 0 })
  })

  /** After the destroy the close waits for the pools, but only up to a bound. */
  it('stops waiting for the pools to end one second after the destroy', async () => {
    // Scenario: a socket that never answers must not hold the shutdown past the bound.
    const { pools, application } = build()
    stubPoolEnd(() => new Promise<void>(() => undefined))
    await checkOut(application)
    let isSettled = false
    const closing = closePools(pools, 100).then((value) => {
      isSettled = true
      return value
    })

    await jest.advanceTimersByTimeAsync(100 + 999)
    const isSettledEarly = isSettled
    await jest.advanceTimersByTimeAsync(1)
    const result = await closing

    expect(isSettledEarly).toBe(false)
    expect(result.isGraceful).toBe(false)
    expect(jest.getTimerCount()).toBe(0)
  })

  /** An `end` that rejects is absorbed. */
  it('absorbs an end that rejects', async () => {
    // Scenario: the pool was already ended outside the instrumented class; nothing may escape.
    const { pools } = build()
    stubPoolEnd(() => Promise.reject(new Error('Called end on pool more than once')))

    const result = await closePools(pools, 5000)

    expect(result).toStrictEqual({ isGraceful: true, destroyedConnections: 0 })
  })

  /** An `end` that throws before returning a promise is absorbed as well. */
  it('absorbs an end that throws', async () => {
    // Scenario: a driver that throws synchronously still cannot make the close reject.
    const { pools } = build()
    stubPoolEnd(() => {
      throw new Error('boom')
    })

    const result = await closePools(pools, 5000)

    expect(result.isGraceful).toBe(true)
  })

  /** A deadline beyond the longest timer is held to it instead of firing at once. */
  it('holds a deadline beyond the longest timer to the longest timer', async () => {
    // Scenario: 2^31 ms or more would overflow a timer and destroy clients immediately.
    const { pools, application } = build()
    const client = await checkOut(application)
    let isSettled = false
    const closing = closePools(pools, Number.MAX_SAFE_INTEGER).then((value) => {
      isSettled = true
      return value
    })

    await jest.advanceTimersByTimeAsync(60_000)
    const isSettledEarly = isSettled
    client.release()
    const result = await closing

    expect(isSettledEarly).toBe(false)
    expect(result.isGraceful).toBe(true)
  })
})
