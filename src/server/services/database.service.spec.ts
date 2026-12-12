/**
 * Unit tests for `DatabaseService`: names, adapter and handle, pool snapshot and the outage
 * methods.
 *
 * Layer: unit.
 * Goal: name resolution, the not-ready states, the snapshot shape, and each outage method on the
 * default and on a named connection, with identity for every error that is not an outage.
 * Mocks: fake adapters; no timer, no socket.
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { buildService } from '../../../test/support/service-helpers'
import { closeConnections } from '../connection/connection-lifecycle'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'

import type { DatabaseOutageReason } from '../../shared'
import type { DatabaseOutageClassifier } from '../outage/classify'

/** The handle of the connection named `replica`. */
const REPLICA_HANDLE = Object.freeze({ kind: 'replica-handle' })

/** The error a fake adapter recognises as an outage. */
const DRIVER_OUTAGE = new Error('driver: no route')

/**
 * Builds a fake adapter that recognises `DRIVER_OUTAGE` only.
 *
 * @param reason - What it answers for it.
 * @param engine - The engine it reports.
 * @returns The adapter.
 */
function recognisingOutage(
  reason: DatabaseOutageReason = 'unreachable',
  engine = 'fake'
): ReturnType<typeof createFakeAdapter> {
  return createFakeAdapter({
    engine,
    classifyError: (error) => (error === DRIVER_OUTAGE ? reason : null)
  })
}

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
 * Awaits a promise and returns how it ended.
 *
 * @param promise - The promise.
 * @returns The rejection, or `undefined` when it resolved.
 */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error
  )
}

describe('connection names', () => {
  /** The names come in declaration order, in a frozen array. */
  it('lists the names in declaration order in a frozen array', async () => {
    // Arrange
    const { service } = await buildService([
      { name: 'default' },
      { name: 'replica' },
      { name: 'a' }
    ])

    // Act
    const names = service.connectionNames()

    // Assert
    expect(names).toStrictEqual(['default', 'replica', 'a'])
    expect(Object.isFrozen(names)).toBe(true)
  })

  /** Freezing the answer must not freeze the registry's own list. */
  it('returns a new array each call', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act / Assert
    expect(service.connectionNames()).not.toBe(service.connectionNames())
  })

  /** A registered name is found, an unknown one is not. */
  it('tells whether a name is registered', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }, { name: 'replica' }])

    // Act / Assert
    expect(service.hasConnection('replica')).toBe(true)
    expect(service.hasConnection('missing')).toBe(false)
  })

  /** A value that is not a string is never found and never throws. */
  it.each([[undefined], [null], [5], [{}], [['default']]])(
    'does not throw for hasConnection(%p)',
    async (name: unknown) => {
      // Arrange
      const { service } = await buildService([{ name: 'default' }])

      // Act / Assert
      expect(service.hasConnection(name as string)).toBe(false)
    }
  )
})

describe('name resolution', () => {
  /** An omitted name is `default`. */
  it('resolves an omitted name to default', async () => {
    // Arrange
    const { service, registry } = await buildService([
      { name: 'replica', adapter: createFakeAdapter({ engine: 'mysql' }) },
      { name: 'default', adapter: createFakeAdapter({ engine: 'postgres' }) }
    ])

    // Act / Assert
    expect(service.engineOf()).toBe('postgres')
    expect(service.engineOf('replica')).toBe('mysql')
    expect(service.adapter()).toBe(registry.resolve('default').adapter)
    expect(service.adapter('replica')).toBe(registry.resolve('replica').adapter)
  })

  /** Every method that takes a name refuses an unknown one the same way. */
  it('refuses an unknown name with connection_not_found and no details', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act
    const errors = [
      thrownBy(() => service.engineOf('missing')),
      thrownBy(() => service.adapter('missing')),
      thrownBy(() => service.handle('missing')),
      thrownBy(() => service.poolSnapshot('missing')),
      thrownBy(() => service.tallySnapshot('missing')),
      thrownBy(() => service.isUnavailableError(new Error('x'), 'missing')),
      thrownBy(() => service.toUnavailable(new Error('x'), 'missing'))
    ]

    // Assert
    for (const error of errors) {
      expect(error).toBeInstanceOf(DatabaseException)
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
      expect((error as DatabaseException).details).toBeNull()
    }
  })

  /** Several connections and none named `default`: an omitted name is not a guess. */
  it('refuses an omitted name when no connection is named default', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'primary' }, { name: 'replica' }])

    // Act
    const error = thrownBy(() => service.engineOf())

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
    expect(service.engineOf('primary')).toBe('fake')
  })
})

describe('handle', () => {
  /** Each connection gives its own adapter's handle, by identity. */
  it('returns the handle of the default and of a named connection', async () => {
    // Arrange
    const defaultHandle = { kind: 'default-handle' }
    const { service } = await buildService([
      { name: 'default', adapter: createFakeAdapter({ handle: defaultHandle }) },
      { name: 'replica', adapter: createFakeAdapter({ handle: REPLICA_HANDLE }) }
    ])

    // Act / Assert
    expect(service.handle()).toBe(defaultHandle)
    expect(service.handle('replica')).toBe(REPLICA_HANDLE)
    expect(service.handle<{ kind: string }>('replica').kind).toBe('replica-handle')
  })

  /** Before the connections opened: `not_open`, and the adapter is not asked. */
  it('refuses with not_ready and reason not_open before the connection opened', async () => {
    // Arrange
    const adapter = createFakeAdapter()
    const handle = jest.spyOn(adapter, 'handle')
    const { service } = await buildService([{ name: 'default', adapter }], false)

    // Act
    const error = thrownBy(() => service.handle())

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.NOT_READY)
    expect((error as DatabaseException).details).toStrictEqual({ reason: 'not_open' })
    expect(handle).not.toHaveBeenCalled()
  })

  /** From the moment shutdown began: `closed`. */
  it.each([['closing'], ['closed']] as const)(
    'refuses with not_ready and reason closed while the state is %s',
    async (state) => {
      // Arrange
      const adapter = createFakeAdapter()
      const handle = jest.spyOn(adapter, 'handle')
      const { service, registry } = await buildService([{ name: 'default', adapter }])
      registry.setState(state)

      // Act
      const error = thrownBy(() => service.handle())

      // Assert
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.NOT_READY)
      expect((error as DatabaseException).details).toStrictEqual({ reason: 'closed' })
      expect(handle).not.toHaveBeenCalled()
    }
  )

  /** After the real shutdown. */
  it('refuses with reason closed after the connections were closed', async () => {
    // Arrange
    const { service, registry } = await buildService([{ name: 'default' }])
    await closeConnections(registry)

    // Act
    const error = thrownBy(() => service.handle())

    // Assert
    expect((error as DatabaseException).details).toStrictEqual({ reason: 'closed' })
  })

  /** The name is checked before the state: an unknown name is not a not-ready connection. */
  it('refuses an unknown name before the state', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }], false)

    // Act
    const error = thrownBy(() => service.handle('missing'))

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
  })
})

describe('poolSnapshot', () => {
  /** The connection name, the engine and the figures of both pools, from the adapter. */
  it('names the connection and reports the adapter figures', async () => {
    // Arrange
    const application = { limit: 10, open: 4, inUse: 1, idle: 3, waiting: 0 }
    const admin = { limit: 2, open: 0, inUse: 0, idle: 0, waiting: null }
    const { service } = await buildService([
      { name: 'default' },
      {
        name: 'replica',
        adapter: createFakeAdapter({ engine: 'mysql', poolFigures: () => ({ application, admin }) })
      }
    ])

    // Act
    const snapshot = service.poolSnapshot('replica')

    // Assert
    expect(snapshot).toStrictEqual({ connection: 'replica', engine: 'mysql', application, admin })
    expect(service.poolSnapshot().connection).toBe('default')
  })

  /** Only the four members of the shape leave: the registered name is the service's. */
  it('does not forward members the adapter added or a name it chose', async () => {
    // Arrange
    const fake = createFakeAdapter()
    const adapter = {
      ...fake,
      poolSnapshot: (): ReturnType<typeof fake.poolSnapshot> => ({
        ...fake.poolSnapshot(),
        ...{ connection: 'other', extra: 1 }
      })
    }
    const { service } = await buildService([{ name: 'main', adapter }])

    // Act
    const snapshot = service.poolSnapshot('main')

    // Assert
    expect(Object.keys(snapshot).sort()).toStrictEqual([
      'admin',
      'application',
      'connection',
      'engine'
    ])
    expect(snapshot.connection).toBe('main')
  })
})

describe('isUnavailableError', () => {
  /** What the adapter recognises is an outage, and nothing is emitted for the question. */
  it('is true for an error the adapter recognises and emits nothing', async () => {
    // Arrange
    const { service, events } = await buildService([
      { name: 'default', adapter: recognisingOutage() }
    ])

    // Act / Assert
    expect(service.isUnavailableError(DRIVER_OUTAGE)).toBe(true)
    expect(service.isUnavailableError(new Error('syntax error'))).toBe(false)
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([])
  })

  /** A link deeper in the cause chain is found. */
  it('is true when a deeper link of the cause chain is an outage', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default', adapter: recognisingOutage() }])
    const wrapped = new Error('orm wrapper', { cause: DRIVER_OUTAGE })

    // Act / Assert
    expect(service.isUnavailableError(wrapped)).toBe(true)
  })

  /** The connection's own classifiers are asked, on the connection named. */
  it('asks the classifiers of the connection named', async () => {
    // Arrange
    const orm = new Error('orm')
    const classifier: DatabaseOutageClassifier = (error) => (error === orm ? 'closed' : null)
    const { service } = await buildService([
      { name: 'default' },
      { name: 'replica', outageClassifiers: [classifier] }
    ])

    // Act / Assert
    expect(service.isUnavailableError(orm, 'replica')).toBe(true)
    expect(service.isUnavailableError(orm)).toBe(false)
  })

  /** The exceptions of the library: only the outage one is an outage. */
  it('is true for database.unavailable and false for any other DatabaseException', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default', adapter: recognisingOutage() }])

    // Act / Assert
    expect(
      service.isUnavailableError(new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE))
    ).toBe(true)
    expect(service.isUnavailableError(new DatabaseException(DATABASE_ERROR_CODES.NOT_READY))).toBe(
      false
    )
  })
})

describe('toUnavailable', () => {
  /** A recognised error becomes the exception, with the driver's error on `cause` and one event. */
  it('builds database.unavailable with one event for a recognised error', async () => {
    // Arrange
    const { service, events } = await buildService([
      { name: 'default', adapter: recognisingOutage('timeout', 'postgres') }
    ])

    // Act
    const exception = service.toUnavailable(DRIVER_OUTAGE)

    // Assert
    expect(exception?.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect(exception?.details).toStrictEqual({ connection: 'default', reason: 'timeout' })
    expect(exception?.cause).toBe(DRIVER_OUTAGE)
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([
      [
        'unavailable',
        { connection: 'default', engine: 'postgres', reason: 'timeout', error: DRIVER_OUTAGE }
      ]
    ])
  })

  /** An existing outage exception comes back by identity and nothing is emitted. */
  it('returns an unavailable exception by identity without an event', async () => {
    // Arrange
    const { service, events } = await buildService([{ name: 'default' }])
    const existing = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE)

    // Act
    const result = service.toUnavailable(existing)

    // Assert
    expect(result).toBe(existing)
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([])
  })

  /** Anything else is `null`. */
  it('returns null for an error that is not an outage', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default', adapter: recognisingOutage() }])

    // Act / Assert
    expect(service.toUnavailable(new Error('syntax error'))).toBeNull()
    expect(service.toUnavailable(new DatabaseException(DATABASE_ERROR_CODES.NOT_READY))).toBeNull()
  })

  /** The connection named is the one asked and the one in `details`. */
  it('names the connection it was asked about', async () => {
    // Arrange
    const { service } = await buildService([
      { name: 'default' },
      { name: 'replica', adapter: recognisingOutage() }
    ])

    // Act
    const exception = service.toUnavailable(DRIVER_OUTAGE, 'replica')

    // Assert
    expect(exception?.details).toStrictEqual({ connection: 'replica', reason: 'unreachable' })
    expect(service.toUnavailable(DRIVER_OUTAGE)).toBeNull()
  })
})

describe('guard', () => {
  /** The work runs once and its value is returned. */
  it('calls work exactly once and returns what it resolved', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])
    const work = jest.fn(() => Promise.resolve({ rows: 3 }))

    // Act
    const result = await service.guard(work)

    // Assert
    expect(result).toStrictEqual({ rows: 3 })
    expect(work).toHaveBeenCalledTimes(1)
  })

  /** An outage becomes the exception, with one event; the work is not retried. */
  it('translates an outage and calls work once', async () => {
    // Arrange
    const { service, events } = await buildService([
      { name: 'default', adapter: recognisingOutage() }
    ])
    const work = jest.fn(() => Promise.reject(DRIVER_OUTAGE))

    // Act
    const error = await rejectionOf(service.guard(work))

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect((error as DatabaseException).cause).toBe(DRIVER_OUTAGE)
    expect(work).toHaveBeenCalledTimes(1)
    expect(events.filter(([event]) => event === 'unavailable')).toHaveLength(1)
  })

  /** Anything that is not an outage leaves by identity: errors and values that are not errors. */
  it.each([[new Error('syntax error')], ['text'], [7], [null], [undefined], [{ code: 'x' }]])(
    'rethrows %p by identity',
    async (thrown: unknown) => {
      // Arrange
      const { service, events } = await buildService([
        { name: 'default', adapter: recognisingOutage() }
      ])

      // Act
      const error = await rejectionOf(service.guard(() => Promise.reject(thrown as Error)))

      // Assert
      expect(error).toBe(thrown)
      expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([])
    }
  )

  /** A work function that throws before returning a promise is handled the same way. */
  it('translates a synchronous throw of the work', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default', adapter: recognisingOutage() }])

    // Act
    const error = await rejectionOf(
      service.guard((): Promise<never> => {
        throw DRIVER_OUTAGE
      })
    )

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
  })

  /** An outage the work already translated passes by identity, silently. */
  it('rethrows an unavailable exception by identity without an event', async () => {
    // Arrange
    const { service, events } = await buildService([{ name: 'default' }])
    const translated = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE)

    // Act
    const error = await rejectionOf(service.guard(() => Promise.reject(translated)))

    // Assert
    expect(error).toBe(translated)
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([])
  })

  /** An unknown name is refused before the work runs. */
  it('refuses an unknown name without calling work', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])
    const work = jest.fn(() => Promise.resolve(1))

    // Act
    const error = await rejectionOf(service.guard(work, 'missing'))

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
    expect(work).not.toHaveBeenCalled()
  })

  /** The connection named is the one that classifies. */
  it('classifies on the connection named', async () => {
    // Arrange
    const { service } = await buildService([
      { name: 'default' },
      { name: 'replica', adapter: recognisingOutage() }
    ])

    // Act
    const onReplica = await rejectionOf(
      service.guard(() => Promise.reject(DRIVER_OUTAGE), 'replica')
    )
    const onDefault = await rejectionOf(service.guard(() => Promise.reject(DRIVER_OUTAGE)))

    // Assert
    expect((onReplica as DatabaseException).details).toStrictEqual({
      connection: 'replica',
      reason: 'unreachable'
    })
    expect(onDefault).toBe(DRIVER_OUTAGE)
  })
})

describe('translateOutage', () => {
  /** Zero recognising connections. */
  it('returns null when no connection recognises the error', async () => {
    // Arrange
    const { service, events } = await buildService([{ name: 'a' }, { name: 'b' }])

    // Act / Assert
    expect(service.translateOutage(new Error('x'))).toBeNull()
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([])
  })

  /** One recognising connection is named. */
  it('names the connection when exactly one recognises the error', async () => {
    // Arrange
    const { service } = await buildService([
      { name: 'a' },
      { name: 'b', adapter: recognisingOutage('timeout') }
    ])

    // Act
    const exception = service.translateOutage(DRIVER_OUTAGE)

    // Assert
    expect(exception?.details).toStrictEqual({ connection: 'b', reason: 'timeout' })
    expect(exception?.cause).toBe(DRIVER_OUTAGE)
  })

  /** Two recognising connections: the first reason, no connection, an event without either. */
  it('omits the connection when two connections recognise the error', async () => {
    // Arrange
    const { service, events } = await buildService([
      { name: 'a', adapter: recognisingOutage('closed') },
      { name: 'b', adapter: recognisingOutage('unreachable') }
    ])

    // Act
    const exception = service.translateOutage(DRIVER_OUTAGE)

    // Assert
    expect(exception?.details).toStrictEqual({ reason: 'closed' })
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([
      ['unavailable', { reason: 'closed', error: DRIVER_OUTAGE }]
    ])
  })

  /** A classifier that throws on one connection does not stop the others or the call. */
  it('does not throw when a classifier throws', async () => {
    // Arrange
    const throwing: DatabaseOutageClassifier = () => {
      throw new Error('classifier bug')
    }
    const { service } = await buildService([
      { name: 'a', outageClassifiers: [throwing] },
      { name: 'b', adapter: recognisingOutage() }
    ])

    // Act
    const exception = service.translateOutage(DRIVER_OUTAGE)

    // Assert
    expect(exception?.details).toStrictEqual({ connection: 'b', reason: 'unreachable' })
  })

  /** An unavailable exception comes back by identity. */
  it('returns an unavailable exception by identity', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'a', adapter: recognisingOutage() }])
    const existing = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE)

    // Act / Assert
    expect(service.translateOutage(existing)).toBe(existing)
  })

  /** Whatever fails inside, the answer is `null`. */
  it('returns null when reading the registry throws', async () => {
    // Arrange
    const { service, registry } = await buildService([{ name: 'a' }])
    Object.defineProperty(registry, 'entries', {
      get: (): never => {
        throw new Error('registry bug')
      }
    })

    // Act / Assert
    expect(service.translateOutage(new Error('x'))).toBeNull()
  })
})
