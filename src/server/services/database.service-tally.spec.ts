/**
 * Unit tests for the tally methods of `DatabaseService`: `tallySnapshot`, `recordAdminRead` and
 * `observeAcquisitions`.
 *
 * Layer: unit.
 * Goal: a snapshot that is frozen, complete from zero and stable; an admin read recorded only for a
 * registered connection and a member of each closed set, with the tally untouched by a refusal; a
 * cached read counted as a cache hit and nothing else; listeners that are announced to, absorbed
 * when they throw and removed idempotently.
 * Mocks: fake adapters; the observer an adapter reports into is driven directly.
 */
import { buildService } from '../../../test/support/service-helpers'
import {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_POOL_EVENT_NAMES
} from '../../shared'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'

import type { ServiceRig } from '../../../test/support/service-helpers'
import type { DatabaseAcquireObservation, DatabaseAdminReadObservation } from '../../shared'

/**
 * Returns what a call throws.
 *
 * @param run - The call.
 * @returns The thrown value, or `undefined`.
 */
function thrownBy(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

/**
 * Collects every object in a value, itself included.
 *
 * @param value - The value to walk.
 * @returns Every object reachable from it.
 */
function objectsIn(value: unknown): object[] {
  if (typeof value !== 'object' || value === null) {
    return []
  }
  return [value, ...Object.values(value).flatMap(objectsIn)]
}

/**
 * Reports an acquisition through the observer of a connection, the way its adapter does.
 *
 * @param rig - The service and its registry.
 * @param name - The connection.
 * @param durationMs - How long the acquisition took.
 */
function acquire(rig: ServiceRig, name: string, durationMs = 5): void {
  rig.registry
    .resolve(name)
    .observer.acquire({ pool: 'application', durationMs, outcome: 'acquired' })
}

/**
 * Builds a valid observation.
 *
 * @param overrides - Members to replace.
 * @returns The observation.
 */
function observation(
  overrides: Partial<DatabaseAdminReadObservation> = {}
): DatabaseAdminReadObservation {
  return { connection: 'default', read: 'sessions', outcome: 'ok', isCached: false, ...overrides }
}

describe('tallySnapshot', () => {
  /** From zero, every member of every closed set is present. */
  it('is complete from zero', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act
    const snapshot = service.tallySnapshot()

    // Assert
    expect(snapshot.connection).toBe('default')
    expect(snapshot.engine).toBe('fake')
    for (const pool of [snapshot.application, snapshot.admin]) {
      expect(Object.keys(pool.acquisitions)).toStrictEqual([...DATABASE_ACQUIRE_OUTCOMES])
      expect(Object.keys(pool.events)).toStrictEqual([...DATABASE_POOL_EVENT_NAMES])
      expect(Object.values(pool.acquisitions)).toStrictEqual(
        DATABASE_ACQUIRE_OUTCOMES.map(() => ({ count: 0, totalMs: 0 }))
      )
    }
    expect(Object.keys(snapshot.adminReads)).toStrictEqual([...DATABASE_ADMIN_READ_NAMES])
    for (const read of DATABASE_ADMIN_READ_NAMES) {
      expect(Object.keys(snapshot.adminReads[read])).toStrictEqual([
        ...DATABASE_ADMIN_READ_OUTCOMES
      ])
      expect(Object.values(snapshot.adminReads[read]).every((count) => count === 0)).toBe(true)
    }
    expect(Object.keys(snapshot.adminCacheHits)).toStrictEqual([...DATABASE_ADMIN_READ_NAMES])
  })

  /** Frozen at every depth. */
  it('is frozen at every depth', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act
    const snapshot = service.tallySnapshot()

    // Assert
    expect(objectsIn(snapshot).every((object) => Object.isFrozen(object))).toBe(true)
  })

  /** What an adapter reports shows up, by connection. */
  it('reflects the acquisitions each connection reported', async () => {
    // Arrange
    const rig = await buildService([{ name: 'default' }, { name: 'replica' }])
    acquire(rig, 'default', 4)
    acquire(rig, 'default', 6)
    acquire(rig, 'replica', 1)

    // Act
    const onDefault = rig.service.tallySnapshot()
    const onReplica = rig.service.tallySnapshot('replica')

    // Assert
    expect(onDefault.application.acquisitions.acquired).toStrictEqual({ count: 2, totalMs: 10 })
    expect(onReplica.application.acquisitions.acquired).toStrictEqual({ count: 1, totalMs: 1 })
    expect(onReplica.connection).toBe('replica')
  })

  /** A snapshot already returned does not follow the tally. */
  it('is not updated after it is returned', async () => {
    // Arrange
    const rig = await buildService([{ name: 'default' }])
    const before = rig.service.tallySnapshot()
    const copy = structuredClone(before)

    // Act
    acquire(rig, 'default')
    rig.service.recordAdminRead(observation())

    // Assert
    expect(before).toStrictEqual(copy)
    expect(rig.service.tallySnapshot()).not.toStrictEqual(copy)
  })

  /** Each call returns a new object. */
  it('returns a new object every call', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act / Assert
    expect(service.tallySnapshot()).not.toBe(service.tallySnapshot())
  })
})

describe('recordAdminRead', () => {
  /** A read that went to the server is counted under its outcome. */
  it('counts a read under its read and outcome', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act
    service.recordAdminRead(observation({ read: 'datasets', outcome: 'timeout' }))
    service.recordAdminRead(observation({ read: 'datasets', outcome: 'timeout' }))

    // Assert
    const snapshot = service.tallySnapshot()
    expect(snapshot.adminReads.datasets.timeout).toBe(2)
    expect(snapshot.adminReads.datasets.ok).toBe(0)
    expect(snapshot.adminCacheHits.datasets).toBe(0)
  })

  /** A cached read adds to the cache hits of its read and to nothing else. */
  it('counts a cached read as a cache hit and nothing else', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])
    const before = service.tallySnapshot()

    // Act
    service.recordAdminRead(observation({ read: 'store_size', outcome: 'ok', isCached: true }))

    // Assert
    const after = service.tallySnapshot()
    expect(after.adminCacheHits.store_size).toBe(1)
    expect(after.adminReads).toStrictEqual(before.adminReads)
    expect(after.application).toStrictEqual(before.application)
    expect(after.admin).toStrictEqual(before.admin)
  })

  /** Each connection has its own counts. */
  it('records on the connection named', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }, { name: 'replica' }])

    // Act
    service.recordAdminRead(observation({ connection: 'replica' }))

    // Assert
    expect(service.tallySnapshot('replica').adminReads.sessions.ok).toBe(1)
    expect(service.tallySnapshot().adminReads.sessions.ok).toBe(0)
  })

  /** Every member of both closed sets is accepted. */
  it('accepts every read and every outcome of the closed sets', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act
    for (const read of DATABASE_ADMIN_READ_NAMES) {
      for (const outcome of DATABASE_ADMIN_READ_OUTCOMES) {
        service.recordAdminRead(observation({ read, outcome }))
      }
    }

    // Assert
    const { adminReads } = service.tallySnapshot()
    for (const read of DATABASE_ADMIN_READ_NAMES) {
      expect(Object.values(adminReads[read])).toStrictEqual(
        DATABASE_ADMIN_READ_OUTCOMES.map(() => 1)
      )
    }
  })

  /**
   * An observation outside a closed set.
   *
   * It is refused with `database.invalid_query` naming the member, and the tally is untouched.
   */
  it.each([
    ['read', { read: 'free text' }],
    ['read', { read: undefined }],
    ['read', { read: 'SESSIONS' }],
    ['outcome', { outcome: 'success' }],
    ['outcome', { outcome: 7 }],
    ['isCached', { isCached: 'true' }],
    ['isCached', { isCached: undefined }],
    ['isCached', { isCached: 1 }]
  ])('refuses a bad %s (%p) and leaves the tally untouched', async (parameter, overrides) => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])
    const before = service.tallySnapshot()

    // Act
    const error = thrownBy(() => {
      service.recordAdminRead(observation(overrides as Partial<DatabaseAdminReadObservation>))
    })

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
    expect((error as DatabaseException).details).toStrictEqual({ parameter })
    expect(service.tallySnapshot()).toStrictEqual(before)
  })

  /** What is not an object at all. */
  it.each([[null], [undefined], ['sessions'], [7]])(
    'refuses the observation %p',
    async (value: unknown) => {
      // Arrange
      const { service } = await buildService([{ name: 'default' }])

      // Act
      const error = thrownBy(() => {
        service.recordAdminRead(value as DatabaseAdminReadObservation)
      })

      // Assert
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
      expect((error as DatabaseException).details).toStrictEqual({ parameter: 'observation' })
    }
  )

  /** A connection that is not registered, however it is wrong. */
  it.each([['missing'], [undefined], [null], [5], ['']])(
    'refuses the connection %p with connection_not_found',
    async (connection: unknown) => {
      // Arrange
      const { service } = await buildService([{ name: 'default' }])
      const before = service.tallySnapshot()

      // Act
      const error = thrownBy(() => {
        service.recordAdminRead(observation({ connection: connection as string }))
      })

      // Assert
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
      expect((error as DatabaseException).details).toBeNull()
      expect(service.tallySnapshot()).toStrictEqual(before)
    }
  )

  /** The connection is checked before the closed sets. */
  it('reports an unknown connection before a bad read', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act
    const error = thrownBy(() => {
      service.recordAdminRead(observation({ connection: 'missing', read: 'nope' as never }))
    })

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
  })

  /** Each member is read once: a getter cannot pass the check and then count something else. */
  it('reads each member of the observation once', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])
    let reads = 0
    const hostile = {
      connection: 'default',
      outcome: 'ok',
      isCached: false,
      get read(): string {
        reads += 1
        return reads === 1 ? 'sessions' : 'free text'
      }
    }

    // Act
    service.recordAdminRead(hostile as DatabaseAdminReadObservation)

    // Assert
    expect(reads).toBe(1)
    expect(service.tallySnapshot().adminReads.sessions.ok).toBe(1)
  })
})

describe('observeAcquisitions', () => {
  /** A listener hears the acquisitions that end after it registered, with the connection. */
  it('calls the listener for each acquisition after registration', async () => {
    // Arrange
    const rig = await buildService([{ name: 'default' }, { name: 'replica' }])
    acquire(rig, 'default', 1)
    const heard: DatabaseAcquireObservation[] = []

    // Act
    rig.service.observeAcquisitions((entry) => heard.push(entry))
    acquire(rig, 'replica', 3)
    acquire(rig, 'default', 7)

    // Assert
    expect(heard).toStrictEqual([
      {
        connection: 'replica',
        engine: 'fake',
        pool: 'application',
        durationMs: 3,
        outcome: 'acquired'
      },
      {
        connection: 'default',
        engine: 'fake',
        pool: 'application',
        durationMs: 7,
        outcome: 'acquired'
      }
    ])
  })

  /** A listener that throws is absorbed; the others still run and the tally still counts. */
  it('absorbs a throwing listener and still runs the others', async () => {
    // Arrange
    const rig = await buildService([{ name: 'default' }])
    const heard: number[] = []
    rig.service.observeAcquisitions(() => {
      throw new Error('listener bug')
    })
    rig.service.observeAcquisitions((entry) => heard.push(entry.durationMs))

    // Act
    acquire(rig, 'default', 9)

    // Assert
    expect(heard).toStrictEqual([9])
    expect(rig.service.tallySnapshot().application.acquisitions.acquired.count).toBe(1)
  })

  /** The remover stops the listener, and calling it twice is harmless. */
  it('removes the listener, idempotently', async () => {
    // Arrange
    const rig = await buildService([{ name: 'default' }])
    const heard: number[] = []
    const other: number[] = []
    const remove = rig.service.observeAcquisitions((entry) => heard.push(entry.durationMs))
    rig.service.observeAcquisitions((entry) => other.push(entry.durationMs))

    // Act
    remove()
    remove()
    acquire(rig, 'default', 2)

    // Assert
    expect(heard).toStrictEqual([])
    expect(other).toStrictEqual([2])
  })
})
