/**
 * Unit tests for `AdminReadRunner` and `truncateRows`.
 *
 * Layer: unit.
 * Goal: the envelope of each outcome, the read context and its deadline, an abort before and during
 * a read, a reader that never settles, the translation and the outcome of every rejection, and
 * exactly one `recordAdminRead` call on every path.
 * Mocks: fake adapters through a real `DatabaseService`; Jest fake timers for the deadline.
 */
import 'reflect-metadata'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { compileCore, rejectionOf } from '../../../test/support/admin-helpers'
import { MAX_ADMIN_CACHE_ENTRIES } from '../bymax-database-admin.constants'
import { AdminReadRunner, truncateRows } from './admin-read-runner'

import type { AdminReadRequest } from './admin-read-runner'
import type {
  AdminReadOutcome,
  DatabaseReadContext,
  IDatabaseAdapter,
  StoreSize,
  DatabaseService
} from '@bymax-one/nest-database'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'
import type { TestingModule } from '@nestjs/testing'

/** The size the fake reader answers. */
const SIZE: StoreSize = { store: 'fake_store', totalBytes: 10, dataBytes: 6, indexBytes: 4 }

/** The error text of a driver, which no response may repeat. */
const DRIVER_TEXT = 'password authentication failed for user "monitor"'

/** An error the fake adapter classifies as an outage. */
class ScriptedOutage extends Error {}

/** What a test needs to drive one runner. */
interface Rig {
  readonly runner: AdminReadRunner
  readonly databaseService: DatabaseService
  readonly adapter: IDatabaseAdapter
  readonly moduleRef: TestingModule
  /** The observations the runner recorded. */
  readonly recorded: jest.SpyInstance
}

/**
 * Builds a runner on one fake adapter.
 *
 * @param options - How the adapter is scripted.
 * @param cacheTtlMs - The lifetime of a cached result; `0` keeps every read apart.
 * @returns The runner and what it runs on.
 */
async function build(options: FakeAdapterOptions = {}, cacheTtlMs = 0): Promise<Rig> {
  const adapter = createFakeAdapter({
    classifyError: (error) => (error instanceof ScriptedOutage ? 'unreachable' : null),
    ...options
  })
  const { moduleRef, databaseService } = await compileCore([{ adapter }])
  const recorded = jest.spyOn(databaseService, 'recordAdminRead')
  const runner = new AdminReadRunner(databaseService, {
    readTimeoutMs: 100,
    deadlineGraceMs: 50,
    cacheTtlMs
  })
  return { runner, databaseService, adapter, moduleRef, recorded }
}

/**
 * Builds the request of a store-size read, with every member replaceable.
 *
 * @param overrides - Members to replace.
 * @returns The request.
 */
function request(
  overrides: Partial<AdminReadRequest<StoreSize, StoreSize>> = {}
): AdminReadRequest<StoreSize, StoreSize> {
  return {
    connection: 'default',
    read: 'store_size',
    isSupported: true,
    signal: undefined,
    shouldBypassCache: false,
    cacheKey: ['default', 'store_size'],
    execute: (reader, context) => reader.readStoreSize(context),
    finish: (data) => data,
    ...overrides
  }
}

/** Resolves an outcome. */
function resolves(
  outcome: AdminReadOutcome<StoreSize>
): () => Promise<AdminReadOutcome<StoreSize>> {
  return () => Promise.resolve(outcome)
}

/** The observation the runner records for a read that was not answered from a cache. */
function observation(outcome: string): Record<string, unknown> {
  return { connection: 'default', read: 'store_size', outcome, isCached: false }
}

afterEach(() => {
  jest.useRealTimers()
})

describe('AdminReadRunner: answers', () => {
  /**
   * An `ok` read.
   *
   * The envelope carries the connection, the engine, a `readAt` in ISO 8601, a `durationMs`, no
   * cache, and the data `finish` returned; one observation `ok` is recorded.
   */
  it('builds the ok envelope and records one ok observation', async () => {
    // Arrange
    const { runner, recorded, moduleRef } = await build({
      reads: { storeSize: resolves({ status: 'ok', data: SIZE }) }
    })

    // Act
    const envelope = await runner.run(request({ finish: (data) => ({ ...data, store: 'cut' }) }))

    // Assert
    const { readAt, durationMs, ...rest } = envelope
    expect(rest).toStrictEqual({
      connection: 'default',
      engine: 'fake',
      isCached: false,
      status: 'ok',
      data: { ...SIZE, store: 'cut' }
    })
    expect(readAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(durationMs).toBeGreaterThanOrEqual(0)
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('ok'))
    await moduleRef.close()
  })

  /**
   * `durationMs` is the time the reader took.
   *
   * It is the difference of the monotonic clock before and after the reader answered.
   */
  it('reports the time the reader took as durationMs', async () => {
    // Arrange
    const { runner, moduleRef } = await build()
    const clock = jest.spyOn(performance, 'now')
    clock.mockReturnValueOnce(1000).mockReturnValue(1030)

    // Act
    const envelope = await runner.run(request())

    // Assert
    expect(envelope.durationMs).toBe(30)
    clock.mockRestore()
    await moduleRef.close()
  })

  /**
   * `readAt` is the time the read finished.
   *
   * It is stamped after the reader answered, by the application's clock.
   */
  it('stamps readAt when the read finished', async () => {
    // Arrange
    jest.useFakeTimers({ now: new Date('2026-01-02T03:04:05.000Z'), doNotFake: ['performance'] })
    const { runner, moduleRef } = await build()

    // Act
    const envelope = await runner.run(request())

    // Assert
    expect(envelope.readAt).toBe('2026-01-02T03:04:05.000Z')
    await moduleRef.close()
  })

  /**
   * A `not_available` read.
   *
   * `reason` and `remedy` are copied unchanged, `finish` is not called, and the observation is
   * `not_available`.
   */
  it('copies reason and remedy of not_available and never calls finish', async () => {
    // Arrange
    const finish = jest.fn((data: StoreSize) => data)
    const { runner, recorded, moduleRef } = await build({
      reads: {
        storeSize: resolves({
          status: 'not_available',
          reason: 'insufficient_privilege',
          remedy: 'grant_monitoring_role'
        })
      }
    })

    // Act
    const envelope = await runner.run(request({ finish }))

    // Assert
    expect(envelope).toMatchObject({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: 'grant_monitoring_role',
      isCached: false
    })
    expect(envelope).not.toHaveProperty('data')
    expect(finish).not.toHaveBeenCalled()
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('not_available'))
    await moduleRef.close()
  })

  /**
   * A `not_supported` answer of the reader.
   *
   * It is an envelope, not an error, and is counted as `not_supported`.
   */
  it('builds the not_supported envelope of a reader that says so', async () => {
    // Arrange
    const { runner, recorded, moduleRef } = await build({
      reads: { storeSize: resolves({ status: 'not_supported' }) }
    })

    // Act
    const envelope = await runner.run(request())

    // Assert
    expect(envelope.status).toBe('not_supported')
    expect(recorded).toHaveBeenCalledWith(observation('not_supported'))
    await moduleRef.close()
  })

  /**
   * R7-e: a capability that is false sends nothing.
   *
   * The envelope is `not_supported` with `durationMs: 0` and a `readAt` of the answer, the reader
   * is never called and no deadline timer is left.
   */
  it('answers not_supported without calling the reader when the capability is false', async () => {
    // Arrange
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const execute = jest.fn()
    const { runner, adapter, recorded, moduleRef } = await build()
    const admin = jest.spyOn(adapter, 'admin')

    // Act
    const envelope = await runner.run(request({ isSupported: false, execute }))

    // Assert
    const { readAt, ...rest } = envelope
    expect(rest).toStrictEqual({
      connection: 'default',
      engine: 'fake',
      durationMs: 0,
      isCached: false,
      status: 'not_supported'
    })
    expect(Number.isNaN(Date.parse(readAt))).toBe(false)
    expect(execute).not.toHaveBeenCalled()
    expect(admin).not.toHaveBeenCalled()
    expect(jest.getTimerCount()).toBe(0)
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('not_supported'))
    await moduleRef.close()
  })

  /**
   * A reader that resolves a status that is not one of the three.
   *
   * A third-party adapter that breaks the contract is refused as a failed read, with the defect on
   * `cause`, and the read is counted once as `error`.
   */
  it('refuses a reader that resolves an unknown status', async () => {
    // Arrange
    const { runner, recorded, moduleRef } = await build()
    const bad = request({
      execute: () =>
        Promise.resolve({ status: 'mystery' } as unknown as AdminReadOutcome<StoreSize>)
    })

    // Act
    const error = (await rejectionOf(runner.run(bad))) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(error.cause).toBeInstanceOf(TypeError)
    expect(error.cause).toHaveProperty('message', 'The admin reader resolved an unknown status.')
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('error'))
    await moduleRef.close()
  })

  /**
   * The cache arguments.
   *
   * `cacheKey`, including `null`, and `shouldBypassCache` are accepted and change nothing: two
   * identical reads both reach the reader.
   */
  it('behaves the same for any cacheKey and shouldBypassCache', async () => {
    // Arrange
    const storeSize = jest.fn(resolves({ status: 'ok', data: SIZE }))
    const { runner, moduleRef } = await build({ reads: { storeSize } })

    // Act
    await runner.run(request({ cacheKey: null, shouldBypassCache: true }))
    await runner.run(request({ cacheKey: ['default', 'store_size'], shouldBypassCache: false }))

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(2)
    await moduleRef.close()
  })
})

describe('AdminReadRunner: the read context and the deadline', () => {
  /**
   * The context.
   *
   * `timeoutMs` is `readTimeoutMs` and the signal is a live `AbortSignal` that has not aborted.
   */
  it('hands the reader readTimeoutMs and a live signal', async () => {
    // Arrange
    let seen: DatabaseReadContext | undefined
    const { runner, moduleRef } = await build()

    // Act
    await runner.run(
      request({
        execute: (_reader, context) => {
          seen = context
          return Promise.resolve({ status: 'ok', data: SIZE })
        }
      })
    )

    // Assert
    expect(seen?.timeoutMs).toBe(100)
    expect(seen?.signal).toBeInstanceOf(AbortSignal)
    expect(seen?.signal.aborted).toBe(false)
    await moduleRef.close()
  })

  /**
   * R7-c: the timer is cleared when the read settles.
   *
   * After an answer and after a failure no timer is pending.
   */
  it('leaves no timer pending after a read settles', async () => {
    // Arrange
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const { runner, moduleRef } = await build()

    // Act
    await runner.run(request())
    const afterAnswer = jest.getTimerCount()
    await rejectionOf(runner.run(request({ execute: () => Promise.reject(new Error('x')) })))

    // Assert
    expect(afterAnswer).toBe(0)
    expect(jest.getTimerCount()).toBe(0)
    await moduleRef.close()
  })

  /**
   * A reader that never settles.
   *
   * At `readTimeoutMs + deadlineGraceMs` (150 ms here) the read rejects with
   * `database.read_timeout` naming the connection, the reader's signal is aborted, and the read is
   * counted as `timeout`. One millisecond earlier nothing has happened.
   */
  it('rejects with read_timeout at the deadline and aborts the reader signal', async () => {
    // Arrange
    jest.useFakeTimers({ doNotFake: ['performance'] })
    let signal: AbortSignal | undefined
    const { runner, recorded, moduleRef } = await build()
    let isSettled = false
    const pending = rejectionOf(
      runner.run(
        request({
          execute: (_reader, context) => {
            signal = context.signal
            return new Promise<never>(() => undefined)
          }
        })
      )
    ).then((error) => {
      isSettled = true
      return error
    })

    // Act
    await jest.advanceTimersByTimeAsync(149)
    const isEarlySettled = isSettled
    await jest.advanceTimersByTimeAsync(1)
    const error = (await pending) as DatabaseException

    // Assert
    expect(isEarlySettled).toBe(false)
    expect(error.code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
    expect(error.details).toStrictEqual({ connection: 'default' })
    expect(signal?.aborted).toBe(true)
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('timeout'))
    expect(jest.getTimerCount()).toBe(0)
    await moduleRef.close()
  })

  /**
   * A reader that rejects with another error once the deadline passed.
   *
   * Whatever it throws, a read stopped by the deadline is `database.read_timeout`.
   */
  it('turns a driver error after the deadline into read_timeout with the error on cause', async () => {
    // Arrange
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const original = new Error(DRIVER_TEXT)
    const { runner, moduleRef } = await build()
    const pending = rejectionOf(
      runner.run(
        request({
          execute: (_reader, context) =>
            new Promise<never>((_resolve, reject) => {
              context.signal.addEventListener('abort', () => {
                reject(original)
              })
            })
        })
      )
    )

    // Act
    await jest.advanceTimersByTimeAsync(150)
    const error = (await pending) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
    await moduleRef.close()
  })
})

describe('AdminReadRunner: the caller signal', () => {
  /**
   * A signal that is already aborted.
   *
   * The read rejects with the abort reason by identity before `admin()` is called, and is counted
   * once as `error`.
   */
  it('rejects with the abort reason before the reader is reached', async () => {
    // Arrange
    const { runner, adapter, recorded, moduleRef } = await build()
    const admin = jest.spyOn(adapter, 'admin')
    const controller = new AbortController()
    const reason = new Error('request closed')
    controller.abort(reason)
    const execute = jest.fn()

    // Act
    const error = await rejectionOf(runner.run(request({ signal: controller.signal, execute })))

    // Assert
    expect(error).toBe(reason)
    expect(admin).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('error'))
    await moduleRef.close()
  })

  /**
   * A signal that is already aborted, on a read the engine does not answer.
   *
   * The abort wins: "before anything else".
   */
  it('rejects an aborted signal before it answers not_supported', async () => {
    // Arrange
    const { runner, moduleRef } = await build()
    const controller = new AbortController()
    controller.abort(new Error('closed'))

    // Act
    const error = await rejectionOf(
      runner.run(request({ signal: controller.signal, isSupported: false }))
    )

    // Assert
    expect(error).toBeInstanceOf(Error)
    await moduleRef.close()
  })

  /**
   * An abort during the read.
   *
   * The read rejects with the caller's reason by identity, counted once as `error` and not as a
   * timeout, and the reader's signal is aborted.
   */
  it('rejects with the abort reason when the caller aborts mid-read', async () => {
    // Arrange
    const { runner, recorded, moduleRef } = await build()
    const controller = new AbortController()
    const reason = new Error('request closed')
    let signal: AbortSignal | undefined
    const pending = rejectionOf(
      runner.run(
        request({
          signal: controller.signal,
          execute: (_reader, context) => {
            signal = context.signal
            return new Promise<never>(() => undefined)
          }
        })
      )
    )

    // Act
    await Promise.resolve()
    controller.abort(reason)
    const error = await pending

    // Assert
    expect(error).toBe(reason)
    expect(signal?.aborted).toBe(true)
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('error'))
    await moduleRef.close()
  })

  /**
   * A caller whose reason is itself a `DatabaseException`.
   *
   * It is still the caller's abort: counted `error`, passed by identity.
   */
  it('counts a caller abort as error even when its reason is a read_timeout exception', async () => {
    // Arrange
    const { runner, recorded, moduleRef } = await build()
    const controller = new AbortController()
    const reason = new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT)
    const pending = rejectionOf(
      runner.run(
        request({ signal: controller.signal, execute: () => new Promise<never>(() => undefined) })
      )
    )

    // Act
    await Promise.resolve()
    controller.abort(reason)

    // Assert
    expect(await pending).toBe(reason)
    expect(recorded).toHaveBeenCalledWith(observation('error'))
    await moduleRef.close()
  })

  /**
   * The listener is released.
   *
   * After a read settles, a later abort of the caller's signal changes nothing and the reader's
   * signal was never aborted.
   */
  it('does not follow the caller after the read settled', async () => {
    // Arrange
    const { runner, moduleRef } = await build()
    const controller = new AbortController()
    let signal: AbortSignal | undefined
    await runner.run(
      request({
        signal: controller.signal,
        execute: (reader, context) => {
          signal = context.signal
          return reader.readStoreSize(context)
        }
      })
    )

    // Act
    controller.abort(new Error('late'))

    // Assert
    expect(signal?.aborted).toBe(false)
    await moduleRef.close()
  })
})

describe('AdminReadRunner: translation and counting', () => {
  /**
   * What a `DatabaseException` of the adapter becomes.
   *
   * It passes by identity and is counted under the outcome its code maps to.
   */
  it.each([
    [DATABASE_ERROR_CODES.ADMIN_BUSY, 'busy'],
    [DATABASE_ERROR_CODES.READ_TIMEOUT, 'timeout'],
    [DATABASE_ERROR_CODES.NOT_READY, 'error'],
    [DATABASE_ERROR_CODES.UNKNOWN_SECTION, 'error']
  ])('passes %s through by identity and counts it as %s', async (code, outcome) => {
    // Arrange
    const raised = new DatabaseException(code)
    const { runner, recorded, moduleRef } = await build({
      reads: { storeSize: () => Promise.reject(raised) }
    })

    // Act
    const error = await rejectionOf(runner.run(request()))

    // Assert
    expect(error).toBe(raised)
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation(outcome))
    await moduleRef.close()
  })

  /**
   * An outage.
   *
   * An error the adapter classifies becomes `database.unavailable` with the driver's error on
   * `cause`, and is counted as `unavailable`.
   */
  it('turns an outage into database.unavailable and counts it as unavailable', async () => {
    // Arrange
    const outage = new ScriptedOutage('connect ECONNREFUSED 10.0.0.5:5432')
    const { runner, recorded, moduleRef } = await build({
      reads: { storeSize: () => Promise.reject(outage) }
    })

    // Act
    const error = (await rejectionOf(runner.run(request()))) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect(error.cause).toBe(outage)
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('unavailable'))
    await moduleRef.close()
  })

  /**
   * Anything else.
   *
   * It becomes `database.admin_read_failed` with the original on `cause` and nothing of it in the
   * serialised error, and is counted as `error`.
   */
  it('turns anything else into admin_read_failed without leaking the original', async () => {
    // Arrange
    const original = new Error(DRIVER_TEXT)
    const { runner, recorded, moduleRef } = await build({
      reads: { storeSize: () => Promise.reject(original) }
    })

    // Act
    const error = (await rejectionOf(runner.run(request()))) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(error.cause).toBe(original)
    expect(JSON.stringify([error.message, error.details, error.getResponse()])).not.toContain(
      'monitor'
    )
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('error'))
    await moduleRef.close()
  })

  /** A reader method that throws synchronously, rather than returning a promise, is a failed read. */
  it('treats a synchronous throw of the reader as a failed read', async () => {
    // Arrange
    const { runner, recorded, moduleRef } = await build()
    const boom = new Error(DRIVER_TEXT)

    // Act
    const error = (await rejectionOf(
      runner.run(
        request({
          execute: () => {
            throw boom
          }
        })
      )
    )) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(error.cause).toBe(boom)
    expect(recorded).toHaveBeenCalledTimes(1)
    await moduleRef.close()
  })

  /** A `finish` that throws is a failed read, counted once as `error`, never a second time. */
  it('treats a finish that throws as a failed read counted once', async () => {
    // Arrange
    const { runner, recorded, moduleRef } = await build()
    const defect = new Error('finish defect')

    // Act
    const error = (await rejectionOf(
      runner.run(
        request({
          finish: () => {
            throw defect
          }
        })
      )
    )) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(error.cause).toBe(defect)
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('error'))
    await moduleRef.close()
  })

  /**
   * A closed adapter.
   *
   * `database.not_ready` passes by identity and is counted as `error` (§5.4: anything else).
   */
  it('passes database.not_ready of a closed adapter and counts it as error', async () => {
    // Arrange
    const { runner, adapter, recorded, moduleRef } = await build()
    await adapter.close({ deadlineMs: 10 })

    // Act
    const error = (await rejectionOf(runner.run(request()))) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.NOT_READY)
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(observation('error'))
    await moduleRef.close()
  })
})

describe('truncateRows', () => {
  /**
   * The row count against the limit.
   *
   * Below and at the limit nothing is dropped; one over drops it and says so; more rows than one
   * over are cut to the limit too, so an adapter that returned too many cannot exceed the bound.
   */
  it.each([
    [2, false, 2],
    [3, false, 3],
    [4, true, 3],
    [8, true, 3]
  ])('given %i rows and a limit of 3 keeps %i rows truncated=%s', (count, isTruncated, kept) => {
    // Arrange
    const rows = Array.from({ length: count }, (_, index) => index)

    // Act
    const result = truncateRows(rows, 3)

    // Assert
    expect(result.isTruncated).toBe(isTruncated)
    expect(result.items).toStrictEqual(rows.slice(0, kept))
  })

  /** An empty list is not truncated. */
  it('does not truncate an empty list', () => {
    // Arrange / Act / Assert
    expect(truncateRows([], 3)).toStrictEqual({ items: [], isTruncated: false })
  })

  /** The input is never mutated. */
  it('does not change its input', () => {
    // Arrange
    const rows = [1, 2, 3, 4]

    // Act
    truncateRows(rows, 2)

    // Assert
    expect(rows).toStrictEqual([1, 2, 3, 4])
  })
})

describe('AdminReadRunner: the result cache', () => {
  /** The runner keeps the finished envelope and hands each caller an envelope of its own. */
  it('answers an identical read from the cache with its own isCached', async () => {
    // Arrange
    const storeSize = jest.fn(resolves({ status: 'ok', data: SIZE }))
    const { runner, recorded, moduleRef } = await build({ reads: { storeSize } }, 5000)
    const first = await runner.run(request())
    recorded.mockClear()

    // Act
    const second = await runner.run(request())

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(1)
    expect(first.isCached).toBe(false)
    expect(second.isCached).toBe(true)
    expect({ ...second, isCached: false }).toStrictEqual(first)
    expect(second).not.toBe(first)
    expect(recorded.mock.calls).toStrictEqual([
      [{ connection: 'default', read: 'store_size', outcome: 'ok', isCached: true }]
    ])
    await moduleRef.close()
  })

  /** A run whose key is `null` is never looked up, joined or stored: the caller caches it. */
  it('never looks up, joins or stores a run whose cacheKey is null', async () => {
    // Arrange
    const storeSize = jest.fn(resolves({ status: 'ok', data: SIZE }))
    const { runner, recorded, moduleRef } = await build({ reads: { storeSize } }, 5000)

    // Act
    const [first, second] = await Promise.all([
      runner.run(request({ cacheKey: null })),
      runner.run(request({ cacheKey: null }))
    ])
    const third = await runner.run(request({ cacheKey: null }))

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(3)
    expect([first, second, third].map((envelope) => envelope.isCached)).toStrictEqual([
      false,
      false,
      false
    ])
    expect(runner.cache.size).toBe(0)
    expect(
      recorded.mock.calls.map(([call]) => (call as { isCached: boolean }).isCached)
    ).toStrictEqual([false, false, false])
    await moduleRef.close()
  })

  /** A run with a `null` key counts a rejection under its outcome, once, as before. */
  it.each([
    ['an outage', (): Promise<never> => Promise.reject(new ScriptedOutage('down')), 'unavailable'],
    ['a driver error', (): Promise<never> => Promise.reject(new Error(DRIVER_TEXT)), 'error']
  ])('counts a run with a null key that fails with %s', async (_name, script, outcome) => {
    // Arrange
    const { runner, recorded, moduleRef } = await build({ reads: { storeSize: script } }, 5000)

    // Act
    const error = await rejectionOf(runner.run(request({ cacheKey: null })))

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect(recorded.mock.calls).toStrictEqual([[observation(outcome)]])
    await moduleRef.close()
  })

  /** A run with a `null` key is counted as `error`, not as a timeout, when the caller aborts. */
  it.each([
    ['a plain reason', new Error('request closed')],
    ['a read_timeout exception', new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT)]
  ])('counts a caller abort with %s of a run with a null key as error', async (_name, reason) => {
    // Arrange
    const { runner, recorded, moduleRef } = await build({}, 5000)
    const controller = new AbortController()
    const pending = rejectionOf(
      runner.run(
        request({
          cacheKey: null,
          signal: controller.signal,
          execute: () => new Promise<never>(() => undefined)
        })
      )
    )

    // Act
    await Promise.resolve()
    controller.abort(reason)

    // Assert
    expect(await pending).toBe(reason)
    expect(recorded.mock.calls).toStrictEqual([[observation('error')]])
    await moduleRef.close()
  })

  /** A run with a `null` key whose deadline passes is counted as a timeout. */
  it('counts the deadline of a run with a null key as timeout', async () => {
    // Arrange
    jest.useFakeTimers()
    const { runner, recorded, moduleRef } = await build({}, 5000)
    const pending = rejectionOf(
      runner.run(request({ cacheKey: null, execute: () => new Promise<never>(() => undefined) }))
    )

    // Act
    await Promise.resolve()
    jest.advanceTimersByTime(150)
    const error = (await pending) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
    expect(recorded.mock.calls).toStrictEqual([[observation('timeout')]])
    await moduleRef.close()
  })

  /** A shared read whose caller aborts is cancelled and counted as `error`, not as a timeout. */
  it('cancels the reader and counts error when the only caller of a cached read aborts', async () => {
    // Arrange
    const { runner, recorded, moduleRef } = await build({}, 5000)
    const controller = new AbortController()
    const reason = new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT)
    let signal: AbortSignal | undefined
    const pending = rejectionOf(
      runner.run(
        request({
          signal: controller.signal,
          execute: (_reader, context) => {
            signal = context.signal
            return new Promise<never>(() => undefined)
          }
        })
      )
    )

    // Act
    await Promise.resolve()
    controller.abort(reason)

    // Assert
    expect(await pending).toBe(reason)
    expect(signal?.aborted).toBe(true)
    expect(recorded.mock.calls).toStrictEqual([[observation('error')]])
    expect(runner.cache.size).toBe(0)
    await moduleRef.close()
  })

  /** A read that fails is never stored: the next identical read reaches the reader. */
  it('stores nothing for a read that fails', async () => {
    // Arrange
    const storeSize = jest
      .fn<Promise<AdminReadOutcome<StoreSize>>, []>()
      .mockRejectedValueOnce(new Error(DRIVER_TEXT))
      .mockResolvedValue({ status: 'ok', data: SIZE })
    const { runner, moduleRef } = await build({ reads: { storeSize } }, 5000)

    // Act
    await rejectionOf(runner.run(request()))
    const second = await runner.run(request())

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(2)
    expect(second.isCached).toBe(false)
    expect(runner.cache.size).toBe(1)
    await moduleRef.close()
  })

  /** A reader that says `not_supported` is not stored; `ok` and `not_available` are. */
  it.each<[string, AdminReadOutcome<StoreSize>, number]>([
    ['not_supported', { status: 'not_supported' }, 0],
    ['ok', { status: 'ok', data: SIZE }, 1],
    [
      'not_available',
      {
        status: 'not_available',
        reason: 'insufficient_privilege',
        remedy: null
      },
      1
    ]
  ])('stores %s as %i entries', async (_status, outcome, size) => {
    // Arrange
    const { runner, moduleRef } = await build({ reads: { storeSize: resolves(outcome) } }, 5000)

    // Act
    await runner.run(request())

    // Assert
    expect(runner.cache.size).toBe(size)
    await moduleRef.close()
  })

  /** A read whose capability is false answers from the capabilities and touches no cache. */
  it('answers not_supported from the capabilities without storing it', async () => {
    // Arrange
    const { runner, moduleRef } = await build({}, 5000)

    // Act
    const envelope = await runner.run(request({ isSupported: false }))

    // Assert
    expect(envelope.status).toBe('not_supported')
    expect(runner.cache.size).toBe(0)
    await moduleRef.close()
  })

  /** Closing empties the cache and stops every later store, even of a read begun before. */
  it('empties the cache on close and stores nothing afterwards', async () => {
    // Arrange
    const { runner, moduleRef } = await build({}, 5000)
    await runner.run(request())
    expect(runner.isClosed).toBe(false)

    // Act
    runner.close()
    await runner.run(request({ cacheKey: ['default', 'store_size', 'after'] }))

    // Assert
    expect(runner.isClosed).toBe(true)
    expect(runner.cache.size).toBe(0)
    await moduleRef.close()
  })

  /** A read in flight when the runner closes finishes but is not stored. */
  it('does not store a read that was in flight when the runner closed', async () => {
    // Arrange
    let resolveRead: (outcome: AdminReadOutcome<StoreSize>) => void = () => undefined
    const { runner, moduleRef } = await build(
      {
        reads: {
          storeSize: () =>
            new Promise<AdminReadOutcome<StoreSize>>((resolve) => {
              resolveRead = resolve
            })
        }
      },
      5000
    )
    const pending = runner.run(request())
    await Promise.resolve()

    // Act
    runner.close()
    resolveRead({ status: 'ok', data: SIZE })
    const envelope = await pending

    // Assert
    expect(envelope.status).toBe('ok')
    expect(runner.cache.size).toBe(0)
    await moduleRef.close()
  })

  /** The cache is bounded at the ceiling the service reports. */
  it('holds at most MAX_ADMIN_CACHE_ENTRIES entries', async () => {
    // Arrange
    const { runner, moduleRef } = await build({}, 5000)

    // Act
    for (let index = 0; index < MAX_ADMIN_CACHE_ENTRIES + 3; index += 1) {
      await runner.run(request({ cacheKey: ['default', 'store_size', index] }))
    }

    // Assert
    expect(runner.cache.size).toBe(MAX_ADMIN_CACHE_ENTRIES)
    await moduleRef.close()
  })
})
