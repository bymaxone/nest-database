/**
 * Unit tests for `DatabaseService.ping` and `isHealthy`.
 *
 * Layer: unit.
 * Goal: validation before the adapter, the deadline and the caller's abort, the translation of an
 * outage, identity for every other failure, one `unavailable` event per new outage, and no timer or
 * listener left behind on any path.
 * Mocks: fake adapters and jest fake timers; every test ends with no timer pending.
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { buildService } from '../../../test/support/service-helpers'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'

import type { DatabaseReadContext } from '../interfaces/database-adapter.interface'
import type { DatabaseOutageClassifier } from '../outage/classify'

/** The error the fake adapter recognises as an outage. */
const DRIVER_OUTAGE = new Error('driver: connection reset')

/**
 * Builds a fake adapter whose ping runs a script, and that recognises `DRIVER_OUTAGE`.
 *
 * @param ping - What the adapter's ping does.
 * @returns The adapter.
 */
function scripted(
  ping: (context: DatabaseReadContext) => Promise<void>
): ReturnType<typeof createFakeAdapter> {
  return createFakeAdapter({
    ping,
    classifyError: (error) => (error === DRIVER_OUTAGE ? 'connection_lost' : null)
  })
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

/**
 * Builds a ping that rejects with any value, an error or not.
 *
 * @param reason - What the ping rejects with.
 * @returns The ping script.
 */
function rejecting(reason: unknown): () => Promise<void> {
  return () =>
    Promise.resolve().then(() => {
      throw reason
    })
}

/** A ping that never answers and ignores its signal. */
const NEVER_ANSWERS = (): Promise<void> =>
  new Promise<void>(() => {
    // Neither resolves nor rejects: only the core's deadline can end the call.
  })

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  expect(jest.getTimerCount()).toBe(0)
  jest.useRealTimers()
})

describe('ping', () => {
  /** The adapter is asked once, with the default deadline and a signal. */
  it('pings the default connection with a 2000 ms deadline', async () => {
    // Arrange
    const contexts: DatabaseReadContext[] = []
    const adapter = scripted((context) => {
      contexts.push(context)
      return Promise.resolve()
    })
    const { service } = await buildService([{ name: 'default', adapter }])

    // Act
    await service.ping()

    // Assert
    expect(contexts).toHaveLength(1)
    expect(contexts[0]?.timeoutMs).toBe(2000)
    expect(contexts[0]?.signal).toBeInstanceOf(AbortSignal)
    expect(contexts[0]?.signal.aborted).toBe(false)
  })

  /** A named connection is pinged and no other. */
  it('pings only the connection named, with the deadline given', async () => {
    // Arrange
    const pinged: string[] = []
    const adapterFor = (name: string): ReturnType<typeof createFakeAdapter> =>
      scripted((context) => {
        pinged.push(`${name}:${String(context.timeoutMs)}`)
        return Promise.resolve()
      })
    const { service } = await buildService([
      { name: 'default', adapter: adapterFor('default') },
      { name: 'replica', adapter: adapterFor('replica') }
    ])

    // Act
    await service.ping({ connection: 'replica', timeoutMs: 750 })

    // Assert
    expect(pinged).toStrictEqual(['replica:750'])
  })

  /** The extremes of the deadline are accepted. */
  it.each([[100], [60_000]])('accepts a deadline of %p ms', async (timeoutMs: number) => {
    // Arrange
    const contexts: DatabaseReadContext[] = []
    const { service } = await buildService([
      {
        name: 'default',
        adapter: scripted((context) => {
          contexts.push(context)
          return Promise.resolve()
        })
      }
    ])

    // Act
    await service.ping({ timeoutMs })

    // Assert
    expect(contexts[0]?.timeoutMs).toBe(timeoutMs)
  })

  /**
   * Validation.
   *
   * A bad argument rejects with `database.invalid_query` naming the parameter, and the adapter is
   * not called.
   */
  it.each([
    [{ timeoutMs: 99 }, 'timeoutMs'],
    [{ timeoutMs: 60_001 }, 'timeoutMs'],
    [{ timeoutMs: 100.5 }, 'timeoutMs'],
    [{ timeoutMs: Number.NaN }, 'timeoutMs'],
    [{ timeoutMs: '2000' }, 'timeoutMs'],
    [{ connection: 3 }, 'connection'],
    [{ signal: {} }, 'signal'],
    [{ unknown: true }, 'options'],
    [null, 'options']
  ])(
    'rejects %p with invalid_query on %s without calling the adapter',
    async (options, parameter) => {
      // Arrange
      const ping = jest.fn(() => Promise.resolve())
      const { service } = await buildService([{ name: 'default', adapter: scripted(ping) }])

      // Act
      const error = await rejectionOf(service.ping(options as never))

      // Assert
      expect(error).toBeInstanceOf(DatabaseException)
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
      expect((error as DatabaseException).details).toMatchObject({ parameter })
      expect(ping).not.toHaveBeenCalled()
    }
  )

  /** An unknown connection rejects and the adapter is not called. */
  it('rejects an unknown connection with connection_not_found', async () => {
    // Arrange
    const ping = jest.fn(() => Promise.resolve())
    const { service } = await buildService([{ name: 'default', adapter: scripted(ping) }])

    // Act
    const error = await rejectionOf(service.ping({ connection: 'missing' }))

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
    expect(ping).not.toHaveBeenCalled()
  })

  /** A signal that was aborted before the call: its reason, the adapter untouched, no timer. */
  it('rejects with the reason of a signal already aborted without calling the adapter', async () => {
    // Arrange
    const ping = jest.fn(() => Promise.resolve())
    const { service } = await buildService([{ name: 'default', adapter: scripted(ping) }])
    const reason = new Error('caller gave up')
    const controller = new AbortController()
    controller.abort(reason)

    // Act
    const error = await rejectionOf(service.ping({ signal: controller.signal }))

    // Assert
    expect(error).toBe(reason)
    expect(ping).not.toHaveBeenCalled()
  })

  /** The caller aborts while the adapter waits: its reason, by identity, and the adapter is told. */
  it('rejects with the caller reason when the caller aborts mid-ping', async () => {
    // Arrange
    const contexts: DatabaseReadContext[] = []
    const { service, events } = await buildService([
      {
        name: 'default',
        adapter: scripted((context) => {
          contexts.push(context)
          return NEVER_ANSWERS()
        })
      }
    ])
    const reason = new Error('request cancelled')
    const controller = new AbortController()
    const outcome = rejectionOf(service.ping({ signal: controller.signal }))

    // Act
    controller.abort(reason)
    const error = await outcome

    // Assert
    expect(error).toBe(reason)
    expect(contexts[0]?.signal.aborted).toBe(true)
    expect(contexts[0]?.signal.reason).toBe(reason)
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([])
  })

  /** A caller reason that a classifier would call an outage is still the caller's reason. */
  it('does not ask a classifier about the reason of the caller abort', async () => {
    // Arrange
    const classifier: DatabaseOutageClassifier = () => 'timeout'
    const { service, events } = await buildService([
      { name: 'default', adapter: scripted(NEVER_ANSWERS), outageClassifiers: [classifier] }
    ])
    const reason = new Error('cancelled')
    const controller = new AbortController()
    const outcome = rejectionOf(service.ping({ signal: controller.signal }))

    // Act
    controller.abort(reason)

    // Assert
    expect(await outcome).toBe(reason)
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([])
  })

  /**
   * The deadline.
   *
   * The adapter classifies every error as "no" and ignores its signal; the core's own deadline
   * ends the call with `database.unavailable`, reason `timeout`, a `TimeoutError` on `cause`, and
   * exactly one event.
   */
  it('rejects with unavailable and reason timeout at the deadline', async () => {
    // Arrange
    const contexts: DatabaseReadContext[] = []
    const adapter = createFakeAdapter({
      engine: 'postgres',
      ping: (context) => {
        contexts.push(context)
        return NEVER_ANSWERS()
      },
      classifyError: () => null
    })
    const { service, events } = await buildService([{ name: 'default', adapter }])
    const outcome = rejectionOf(service.ping({ timeoutMs: 5000 }))

    // Act
    await jest.advanceTimersByTimeAsync(4999)
    const isTimerPending = jest.getTimerCount() === 1
    await jest.advanceTimersByTimeAsync(1)
    const error = await outcome

    // Assert
    expect(isTimerPending).toBe(true)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect((error as DatabaseException).details).toStrictEqual({
      connection: 'default',
      reason: 'timeout'
    })
    const cause = (error as DatabaseException).cause as DOMException
    expect(cause).toBeInstanceOf(DOMException)
    expect(cause.name).toBe('TimeoutError')
    expect(cause.message).toBe('The database did not answer within 5000 ms.')
    expect(contexts[0]?.signal.aborted).toBe(true)
    expect(contexts[0]?.signal.reason).toBe(cause)
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([
      [
        'unavailable',
        { connection: 'default', engine: 'postgres', reason: 'timeout', error: cause }
      ]
    ])
  })

  /** The default deadline is 2000 ms. */
  it('times out at 2000 ms when no deadline was given', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default', adapter: scripted(NEVER_ANSWERS) }])
    const outcome = rejectionOf(service.ping())

    // Act
    await jest.advanceTimersByTimeAsync(1999)
    const timersAt1999 = jest.getTimerCount()
    await jest.advanceTimersByTimeAsync(1)
    const error = await outcome

    // Assert
    expect(timersAt1999).toBe(1)
    expect((error as DatabaseException).details).toStrictEqual({
      connection: 'default',
      reason: 'timeout'
    })
  })

  /** The longest deadline is honoured to the millisecond. */
  it('times out at 60000 ms for the longest deadline', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default', adapter: scripted(NEVER_ANSWERS) }])
    const outcome = rejectionOf(service.ping({ timeoutMs: 60_000 }))

    // Act
    await jest.advanceTimersByTimeAsync(59_999)
    const timersBefore = jest.getTimerCount()
    await jest.advanceTimersByTimeAsync(1)
    const error = await outcome

    // Assert
    expect(timersBefore).toBe(1)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
  })

  /** An adapter that honours the signal and rejects with an error of its own: still one event. */
  it('emits one event when the adapter rejects as soon as the deadline aborts it', async () => {
    // Arrange
    const adapter = scripted(
      (context) =>
        new Promise<void>((_resolve, reject) => {
          context.signal.addEventListener('abort', () => {
            reject(new Error('aborted by the adapter'))
          })
        })
    )
    const { service, events } = await buildService([{ name: 'default', adapter }])
    const outcome = rejectionOf(service.ping({ timeoutMs: 100 }))

    // Act
    await jest.advanceTimersByTimeAsync(100)
    const error = await outcome

    // Assert
    expect((error as DatabaseException).details).toStrictEqual({
      connection: 'default',
      reason: 'timeout'
    })
    expect(events.filter(([event]) => event === 'unavailable')).toHaveLength(1)
  })

  /** An outage the adapter recognises: translated, the driver's error on `cause`, one event. */
  it('translates an outage the adapter rejected with', async () => {
    // Arrange
    const { service, events } = await buildService([
      { name: 'default', adapter: scripted(() => Promise.reject(DRIVER_OUTAGE)) }
    ])

    // Act
    const error = await rejectionOf(service.ping())

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect((error as DatabaseException).details).toStrictEqual({
      connection: 'default',
      reason: 'connection_lost'
    })
    expect((error as DatabaseException).cause).toBe(DRIVER_OUTAGE)
    expect(events.filter(([event]) => event === 'unavailable')).toHaveLength(1)
  })

  /** An outage a connection's classifier recognises. */
  it('translates an outage the connection classifier recognises', async () => {
    // Arrange
    const orm = new Error('orm: pool is gone')
    const classifier: DatabaseOutageClassifier = (error) => (error === orm ? 'closed' : null)
    const { service } = await buildService([
      {
        name: 'default',
        adapter: scripted(() => Promise.reject(orm)),
        outageClassifiers: [classifier]
      }
    ])

    // Act
    const error = await rejectionOf(service.ping())

    // Assert
    expect((error as DatabaseException).details).toStrictEqual({
      connection: 'default',
      reason: 'closed'
    })
  })

  /** `database.not_ready` from the adapter is the adapter's own answer: identity. */
  it('rejects with the not_ready exception of the adapter by identity', async () => {
    // Arrange
    const notReady = new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, { reason: 'closed' })
    const { service, events } = await buildService([
      { name: 'default', adapter: scripted(() => Promise.reject(notReady)) }
    ])

    // Act
    const error = await rejectionOf(service.ping())

    // Assert
    expect(error).toBe(notReady)
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([])
  })

  /** An outage exception the adapter built itself passes by identity, silently. */
  it('rejects with an unavailable exception of the adapter by identity', async () => {
    // Arrange
    const unavailable = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, {
      reason: 'closed'
    })
    const { service, events } = await buildService([
      { name: 'default', adapter: scripted(() => Promise.reject(unavailable)) }
    ])

    // Act
    const error = await rejectionOf(service.ping())

    // Assert
    expect(error).toBe(unavailable)
    expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([])
  })

  /** An authentication failure is not an outage: it leaves unchanged, whatever its type. */
  it.each([[new Error('password authentication failed')], ['text'], [null], [42]])(
    'rejects with the non-outage failure %p by identity',
    async (failure: unknown) => {
      // Arrange
      const { service, events } = await buildService([
        { name: 'default', adapter: scripted(rejecting(failure)) }
      ])

      // Act
      const error = await rejectionOf(service.ping())

      // Assert
      expect(error).toBe(failure)
      expect(events.filter(([event]) => event === 'unavailable')).toStrictEqual([])
    }
  )

  /** An adapter that throws before it returns a promise is a rejection like any other. */
  it('rejects with what the adapter threw synchronously', async () => {
    // Arrange
    const failure = new Error('bug in the adapter')
    const adapter = createFakeAdapter()
    jest.spyOn(adapter, 'ping').mockImplementation(() => {
      throw failure
    })
    const { service } = await buildService([{ name: 'default', adapter }])

    // Act
    const error = await rejectionOf(service.ping())

    // Assert
    expect(error).toBe(failure)
  })

  /** After a success, the caller's later abort reaches nothing: its listener is gone. */
  it('removes its listener from the caller signal after a success', async () => {
    // Arrange
    const contexts: DatabaseReadContext[] = []
    const { service } = await buildService([
      {
        name: 'default',
        adapter: scripted((context) => {
          contexts.push(context)
          return Promise.resolve()
        })
      }
    ])
    const controller = new AbortController()
    await service.ping({ signal: controller.signal })

    // Act
    controller.abort(new Error('late'))

    // Assert
    expect(contexts[0]?.signal.aborted).toBe(false)
  })

  /** After a failure the listener is gone too. */
  it('removes its listener from the caller signal after a failure', async () => {
    // Arrange
    const contexts: DatabaseReadContext[] = []
    const { service } = await buildService([
      {
        name: 'default',
        adapter: scripted((context) => {
          contexts.push(context)
          return Promise.reject(new Error('refused'))
        })
      }
    ])
    const controller = new AbortController()
    await rejectionOf(service.ping({ signal: controller.signal }))

    // Act
    controller.abort(new Error('late'))

    // Assert
    expect(contexts[0]?.signal.aborted).toBe(false)
  })

  /** No timer is left pending on a success (asserted after every test as well). */
  it('clears its deadline timer on success', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act
    await service.ping()

    // Assert
    expect(jest.getTimerCount()).toBe(0)
  })

  /** No timer is left pending on a failure of the adapter. */
  it('clears its deadline timer on a rejection', async () => {
    // Arrange
    const { service } = await buildService([
      { name: 'default', adapter: scripted(() => Promise.reject(DRIVER_OUTAGE)) }
    ])

    // Act
    await rejectionOf(service.ping())

    // Assert
    expect(jest.getTimerCount()).toBe(0)
  })

  /** No timer is left pending when the caller aborts. */
  it('clears its deadline timer when the caller aborts', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default', adapter: scripted(NEVER_ANSWERS) }])
    const controller = new AbortController()
    const outcome = rejectionOf(service.ping({ signal: controller.signal }))

    // Act
    controller.abort()
    await outcome

    // Assert
    expect(jest.getTimerCount()).toBe(0)
  })
})

describe('isHealthy', () => {
  /** A ping that answers. */
  it('resolves true when the ping answers', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act / Assert
    await expect(service.isHealthy()).resolves.toBe(true)
  })

  /** An outage, a non-outage failure, a not-ready connection: all resolve false. */
  it.each<[string, Error]>([
    ['an outage', DRIVER_OUTAGE],
    ['an authentication failure', new Error('password authentication failed')],
    ['a not_ready exception', new DatabaseException(DATABASE_ERROR_CODES.NOT_READY)]
  ])('resolves false for %s', async (_label, failure) => {
    // Arrange
    const { service } = await buildService([
      { name: 'default', adapter: scripted(rejecting(failure)) }
    ])

    // Act / Assert
    await expect(service.isHealthy()).resolves.toBe(false)
  })

  /** The deadline resolves false and leaves no timer. */
  it('resolves false at the deadline', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default', adapter: scripted(NEVER_ANSWERS) }])
    const outcome = service.isHealthy({ timeoutMs: 100 })

    // Act
    await jest.advanceTimersByTimeAsync(100)

    // Assert
    await expect(outcome).resolves.toBe(false)
  })

  /** A signal already aborted resolves false without calling the adapter. */
  it('resolves false for a signal already aborted', async () => {
    // Arrange
    const ping = jest.fn(() => Promise.resolve())
    const { service } = await buildService([{ name: 'default', adapter: scripted(ping) }])
    const controller = new AbortController()
    controller.abort()

    // Act
    const isHealthy = await service.isHealthy({ signal: controller.signal })

    // Assert
    expect(isHealthy).toBe(false)
    expect(ping).not.toHaveBeenCalled()
  })

  /** A named connection is the one asked. */
  it('asks the connection named', async () => {
    // Arrange
    const { service } = await buildService([
      { name: 'default' },
      { name: 'replica', adapter: scripted(() => Promise.reject(DRIVER_OUTAGE)) }
    ])

    // Act / Assert
    await expect(service.isHealthy({ connection: 'replica' })).resolves.toBe(false)
    await expect(service.isHealthy()).resolves.toBe(true)
  })

  /** A bad argument is a programming error: it still rejects. */
  it.each([[{ timeoutMs: 99 }], [{ timeoutMs: 60_001 }], [{ extra: 1 }], [{ connection: 1 }]])(
    'still rejects with invalid_query for %p',
    async (options: unknown) => {
      // Arrange
      const { service } = await buildService([{ name: 'default' }])

      // Act
      const error = await rejectionOf(service.isHealthy(options as never))

      // Assert
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
    }
  )

  /** An unknown connection is a bad argument too. */
  it('still rejects with connection_not_found for an unknown name', async () => {
    // Arrange
    const { service } = await buildService([{ name: 'default' }])

    // Act
    const error = await rejectionOf(service.isHealthy({ connection: 'missing' }))

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
  })
})
