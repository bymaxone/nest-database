/**
 * Unit tests for `cachedRead`.
 *
 * Layer: unit.
 * Goal: a read is answered from the store, by joining an identical read in flight, or by one server
 * read; a caller that withdraws leaves a shared read without cancelling it for the others; only a
 * finished, storable result is stored; bypass and a lifetime of `0` behave as stated; and every
 * call is recorded exactly once.
 * Mocks: Jest modern fake timers drive the clock; the server read is a deferred promise settled by
 * hand.
 */
import { rejectionOf } from '../../../test/support/admin-helpers'
import { AdminReadCache } from './admin-read-cache'
import { cachedRead } from './cached-read'
import { InFlightReads } from './in-flight-reads'

import type {
  CachedReadAnswer,
  CachedReadDeps,
  CachedReadEnd,
  CachedReadRequest,
  SharedRead
} from './cached-read'

/** The lifetime of the stores of these tests, in milliseconds. */
const TTL_MS = 5000

/** A promise settled by hand. */
interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

/**
 * Builds a deferred promise.
 *
 * @returns The promise and the two ways to settle it.
 */
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

/** What the scripted reads resolve. */
interface Item {
  readonly name: string
  readonly nested: { readonly list: number[] }
}

/**
 * Builds a finished read.
 *
 * @param name - The name the result carries.
 * @returns The read, stamped now, 7 ms long.
 */
function finished(name: string): SharedRead<Item> {
  return { result: { name, nested: { list: [1] } }, readAtMs: Date.now(), durationMs: 7 }
}

/** The scripted flow of one test. */
interface Rig {
  readonly cache: AdminReadCache<unknown>
  readonly inFlight: InFlightReads<SharedRead<unknown>>
  readonly deps: CachedReadDeps<Item>
  readonly record: jest.Mock<void, [boolean, CachedReadEnd<Item>]>
  /** The server reads started, in order. */
  readonly reads: Deferred<SharedRead<Item>>[]
  /** The signal every server read was given, in order. */
  readonly signals: (AbortSignal | undefined)[]
  /** Starts a call. */
  call(options?: CallOptions): Promise<CachedReadAnswer<Item>>
}

/** What a call can change. */
interface CallOptions {
  readonly key?: string
  readonly signal?: AbortSignal
  readonly shouldBypassCache?: boolean
  readonly isStorable?: (result: Item) => boolean
}

/**
 * Builds the flow: a store, a registry and a scripted server read.
 *
 * @param ttlMs - The lifetime.
 * @returns The rig.
 */
function build(ttlMs = TTL_MS): Rig {
  const cache = new AdminReadCache<unknown>({
    ttlMs,
    maxEntries: 128,
    now: (): number => Date.now()
  })
  const inFlight = new InFlightReads<SharedRead<unknown>>()
  const record = jest.fn((...args: [boolean, CachedReadEnd<Item>]): void => {
    expect(args).toHaveLength(2)
  })
  const reads: Deferred<SharedRead<Item>>[] = []
  const signals: (AbortSignal | undefined)[] = []
  const deps: CachedReadDeps<Item> = { cache, inFlight, ttlMs, record }
  return {
    cache,
    inFlight,
    deps,
    record,
    reads,
    signals,
    call: (options: CallOptions = {}): Promise<CachedReadAnswer<Item>> => {
      const request: CachedReadRequest<Item> = {
        key: options.key ?? 'k',
        callerSignal: options.signal,
        shouldBypassCache: options.shouldBypassCache ?? false,
        isStorable: options.isStorable ?? ((): boolean => true),
        serverRead: (signal) => {
          const read = deferred<SharedRead<Item>>()
          reads.push(read)
          signals.push(signal)
          return read.promise
        }
      }
      return cachedRead(request, deps)
    }
  }
}

/**
 * Lets every promise callback that is ready run.
 *
 * @returns A promise that resolves after the microtask queue drained.
 */
async function flush(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) {
    await Promise.resolve()
  }
}

/**
 * Reads a rig's read by index, failing the test when it was never started.
 *
 * @param rig - The rig.
 * @param index - The index of the server read.
 * @returns The deferred read.
 */
function readOf(rig: Rig, index: number): Deferred<SharedRead<Item>> {
  const read = rig.reads[index]
  if (read === undefined) {
    throw new Error(`server read ${String(index)} was never started`)
  }
  return read
}

beforeEach(() => {
  jest.useFakeTimers({ now: 2_000_000 })
})

afterEach(() => {
  expect(jest.getTimerCount()).toBe(0)
  jest.useRealTimers()
})

describe('cachedRead: the store', () => {
  /** The same read twice within the lifetime costs one server read; the second is a hit. */
  it('answers a second call within the lifetime from the store, with the first read figures', async () => {
    // Arrange
    const rig = build()
    const first = rig.call()
    readOf(rig, 0).resolve({ ...finished('one'), durationMs: 11 })
    const firstAnswer = await first
    jest.advanceTimersByTime(TTL_MS - 1)

    // Act
    const second = await rig.call()

    // Assert
    expect(rig.reads).toHaveLength(1)
    expect(firstAnswer.isCached).toBe(false)
    expect(second.isCached).toBe(true)
    expect(second.result).toBe(firstAnswer.result)
    expect(second.readAtMs).toBe(firstAnswer.readAtMs)
    expect(second.durationMs).toBe(11)
  })

  /** After the lifetime the entry is gone and the next call reads the server again. */
  it('reads the server again after the lifetime', async () => {
    // Arrange
    const rig = build()
    const first = rig.call()
    readOf(rig, 0).resolve(finished('one'))
    await first
    jest.advanceTimersByTime(TTL_MS)

    // Act
    const second = rig.call()
    readOf(rig, 1).resolve(finished('two'))
    const answer = await second

    // Assert
    expect(rig.reads).toHaveLength(2)
    expect(answer.isCached).toBe(false)
    expect(answer.result.name).toBe('two')
  })

  /** Different keys are different reads. */
  it('does not answer a read from the entry of another key', async () => {
    // Arrange
    const rig = build()
    const first = rig.call({ key: 'a' })
    readOf(rig, 0).resolve(finished('a'))
    await first

    // Act
    const second = rig.call({ key: 'b' })
    readOf(rig, 1).resolve(finished('b'))
    const answer = await second

    // Assert
    expect(rig.reads).toHaveLength(2)
    expect(answer.result.name).toBe('b')
  })

  /** A stored result is deeply frozen, so a caller cannot change what others will read. */
  it('hands out a result that is frozen at every depth', async () => {
    // Arrange
    const rig = build()
    const first = rig.call()
    readOf(rig, 0).resolve(finished('one'))
    const answer = await first

    // Act
    const write = (): void => {
      answer.result.nested.list.length = 0
    }

    // Assert
    expect(write).toThrow(TypeError)
    expect(Object.isFrozen(answer.result)).toBe(true)
    expect(Object.isFrozen(answer.result.nested)).toBe(true)
  })

  /** A result that is not stored is still shared by the callers that joined it, and frozen. */
  it('freezes a result that is not stored', async () => {
    // Arrange
    const rig = build()
    const first = rig.call({ isStorable: () => false })
    readOf(rig, 0).resolve(finished('one'))

    // Act
    const answer = await first

    // Assert
    expect(Object.isFrozen(answer.result.nested)).toBe(true)
  })

  /** The store holds the result after it resolved, with the figures of the server read. */
  it('stores the result with its read time and duration', async () => {
    // Arrange
    const rig = build()
    const first = rig.call()
    const read = finished('one')

    // Act
    readOf(rig, 0).resolve(read)
    await first

    // Assert
    expect(rig.cache.get('k')).toStrictEqual({
      value: read.result,
      readAtMs: read.readAtMs,
      durationMs: 7
    })
  })

  /** A hit is recorded once, as served from the store. */
  it('records a hit once with isCached true', async () => {
    // Arrange
    const rig = build()
    const first = rig.call()
    readOf(rig, 0).resolve(finished('one'))
    const firstAnswer = await first
    rig.record.mockClear()

    // Act
    await rig.call()

    // Assert
    expect(rig.record).toHaveBeenCalledTimes(1)
    expect(rig.record).toHaveBeenCalledWith(true, { isRejected: false, result: firstAnswer.result })
  })
})

describe('cachedRead: reads in flight', () => {
  /** Two identical calls at the same instant cause one server read. */
  it('lets a second identical call join the read in flight', async () => {
    // Arrange
    const rig = build()
    const initiator = rig.call()
    const joiner = rig.call()

    // Act
    readOf(rig, 0).resolve(finished('one'))
    const [initiated, joined] = await Promise.all([initiator, joiner])

    // Assert
    expect(rig.reads).toHaveLength(1)
    expect(initiated.isCached).toBe(false)
    expect(joined.isCached).toBe(true)
    expect(joined.result).toBe(initiated.result)
    expect(joined.readAtMs).toBe(initiated.readAtMs)
    expect(joined.durationMs).toBe(initiated.durationMs)
  })

  /** The initiator is recorded as a server read and the joiner as a join, once each. */
  it('records the initiator with isCached false and the joiner with isCached true', async () => {
    // Arrange
    const rig = build()
    const initiator = rig.call()
    const joiner = rig.call()
    readOf(rig, 0).resolve(finished('one'))

    // Act
    const [initiated] = await Promise.all([initiator, joiner])

    // Assert
    expect(rig.record.mock.calls).toStrictEqual([
      [false, { isRejected: false, result: initiated.result }],
      [true, { isRejected: false, result: initiated.result }]
    ])
  })

  /** A read that is bypassing still joins an identical read already in flight. */
  it('lets a bypassing call join the read in flight', async () => {
    // Arrange
    const rig = build()
    const initiator = rig.call()
    const bypassing = rig.call({ shouldBypassCache: true })

    // Act
    readOf(rig, 0).resolve(finished('one'))
    const [, answer] = await Promise.all([initiator, bypassing])

    // Assert
    expect(rig.reads).toHaveLength(1)
    expect(answer.isCached).toBe(true)
  })

  /** A result that cannot be stored is still shared by every call that waited on it. */
  it('shares a result that is not storable with the joiner and stores nothing', async () => {
    // Arrange
    const rig = build()
    const isStorable = (): boolean => false
    const initiator = rig.call({ isStorable })
    const joiner = rig.call({ isStorable })

    // Act
    readOf(rig, 0).resolve(finished('one'))
    const [initiated, joined] = await Promise.all([initiator, joiner])

    // Assert
    expect(joined.result).toBe(initiated.result)
    expect(rig.cache.size).toBe(0)
  })

  /** The call that follows a resolved read finds the store, never a gap between store and registry. */
  it('answers from the store a call made in the continuation of the first caller', async () => {
    // Arrange
    const rig = build()
    const second: { answer?: Awaited<ReturnType<Rig['call']>> } = {}
    const first = rig.call().then(async (answer) => {
      second.answer = await rig.call()
      return answer
    })

    // Act
    readOf(rig, 0).resolve(finished('one'))
    await first

    // Assert
    expect(rig.reads).toHaveLength(1)
    expect(second.answer?.isCached).toBe(true)
  })
})

describe('cachedRead: what is stored', () => {
  /** A rejection is never stored: the next identical read goes to the server. */
  it('stores nothing when the read rejects, and the next call reaches the server', async () => {
    // Arrange
    const rig = build()
    const failing = rejectionOf(rig.call())
    const failure = new Error('failed')
    readOf(rig, 0).reject(failure)

    // Act
    const error = await failing
    const next = rig.call()
    readOf(rig, 1).resolve(finished('two'))
    const answer = await next

    // Assert
    expect(error).toBe(failure)
    expect(rig.reads).toHaveLength(2)
    expect(answer.isCached).toBe(false)
  })

  /** The initiator of a read that rejects is recorded as a server read that failed. */
  it('records the rejection of the initiator with isCached false', async () => {
    // Arrange
    const rig = build()
    const failing = rejectionOf(rig.call())
    const failure = new Error('failed')

    // Act
    readOf(rig, 0).reject(failure)
    await failing

    // Assert
    expect(rig.record.mock.calls).toStrictEqual([
      [false, { isRejected: true, error: failure, isAbort: false }]
    ])
  })

  /** A joiner of a read that rejects is rejected with it and recorded as a join (R9-a). */
  it('rejects a joiner with the shared rejection and records it with isCached true', async () => {
    // Arrange
    const rig = build()
    const initiator = rejectionOf(rig.call())
    const joiner = rejectionOf(rig.call())
    const failure = new Error('failed')

    // Act
    readOf(rig, 0).reject(failure)
    const errors = await Promise.all([initiator, joiner])

    // Assert
    expect(errors).toStrictEqual([failure, failure])
    expect(rig.record.mock.calls).toStrictEqual([
      [false, { isRejected: true, error: failure, isAbort: false }],
      [true, { isRejected: true, error: failure, isAbort: false }]
    ])
  })

  /** `isStorable` decides: a result it refuses is returned but never stored. */
  it('does not store a result that is not storable', async () => {
    // Arrange
    const rig = build()
    const isStorable = jest.fn(() => false)
    const first = rig.call({ isStorable })
    readOf(rig, 0).resolve(finished('one'))

    // Act
    const answer = await first
    const next = rig.call({ isStorable })
    readOf(rig, 1).resolve(finished('two'))
    await next

    // Assert
    expect(isStorable).toHaveBeenCalledWith(answer.result)
    expect(rig.cache.size).toBe(0)
    expect(rig.reads).toHaveLength(2)
  })

  /** `isStorable` receives the finished result and nothing else. */
  it('asks isStorable about the finished result once', async () => {
    // Arrange
    const rig = build()
    const isStorable = jest.fn(() => true)
    const first = rig.call({ isStorable })
    const read = finished('one')

    // Act
    readOf(rig, 0).resolve(read)
    await first

    // Assert
    expect(isStorable.mock.calls).toStrictEqual([[read.result]])
  })
})

describe('cachedRead: bypass', () => {
  /** A bypassing call skips the lookup, reads the server and replaces the entry. */
  it('reads the server and replaces the entry when bypassing', async () => {
    // Arrange
    const rig = build()
    const first = rig.call()
    readOf(rig, 0).resolve(finished('old'))
    await first
    const get = jest.spyOn(rig.cache, 'get')

    // Act
    const bypassing = rig.call({ shouldBypassCache: true })
    readOf(rig, 1).resolve(finished('new'))
    const answer = await bypassing
    const after = await rig.call()

    // Assert
    expect(get).not.toHaveBeenCalledWith('k', expect.anything())
    expect(rig.reads).toHaveLength(2)
    expect(answer.isCached).toBe(false)
    expect(answer.result.name).toBe('new')
    expect(after.isCached).toBe(true)
    expect(after.result.name).toBe('new')
  })

  /** A bypassing call does not consult the store at all. */
  it('does not look the store up when bypassing', async () => {
    // Arrange
    const rig = build()
    const get = jest.spyOn(rig.cache, 'get')
    const bypassing = rig.call({ shouldBypassCache: true })
    readOf(rig, 0).resolve(finished('new'))

    // Act
    await bypassing

    // Assert
    expect(get).not.toHaveBeenCalled()
  })

  /** A bypassing read that rejects returns the rejection and leaves the entry for its own time. */
  it('keeps the existing entry when a bypassing read rejects', async () => {
    // Arrange
    const rig = build()
    const first = rig.call()
    readOf(rig, 0).resolve(finished('old'))
    await first
    const failure = new Error('failed')
    const bypassing = rejectionOf(rig.call({ shouldBypassCache: true }))
    readOf(rig, 1).reject(failure)

    // Act
    const error = await bypassing
    const after = await rig.call()

    // Assert
    expect(error).toBe(failure)
    expect(after.isCached).toBe(true)
    expect(after.result.name).toBe('old')
    expect(rig.reads).toHaveLength(2)
  })
})

describe('cachedRead: a lifetime of 0', () => {
  /** Nothing is stored and nothing is shared: every call is its own server read. */
  it('runs every call as its own server read with isCached false', async () => {
    // Arrange
    const rig = build(0)
    const first = rig.call()
    const second = rig.call()

    // Act
    readOf(rig, 0).resolve(finished('one'))
    readOf(rig, 1).resolve(finished('two'))
    const answers = await Promise.all([first, second])
    const third = rig.call()
    readOf(rig, 2).resolve(finished('three'))
    await third

    // Assert
    expect(rig.reads).toHaveLength(3)
    expect(answers.map((answer) => answer.isCached)).toStrictEqual([false, false])
    expect(rig.cache.size).toBe(0)
  })

  /** The server read is given the caller's own signal, since nothing is shared. */
  it('hands the caller signal to the server read', async () => {
    // Arrange
    const rig = build(0)
    const controller = new AbortController()
    const call = rig.call({ signal: controller.signal })
    readOf(rig, 0).resolve(finished('one'))

    // Act
    await call

    // Assert
    expect(rig.signals[0]).toBe(controller.signal)
  })

  /** Without a caller signal the server read gets none. */
  it('hands no signal to the server read when the caller gave none', async () => {
    // Arrange
    const rig = build(0)
    const call = rig.call()
    readOf(rig, 0).resolve(finished('one'))

    // Act
    await call

    // Assert
    expect(rig.signals[0]).toBeUndefined()
  })

  /** The call is recorded once, as a server read. */
  it('records the call once with isCached false', async () => {
    // Arrange
    const rig = build(0)
    const call = rig.call()
    readOf(rig, 0).resolve(finished('one'))

    // Act
    const answer = await call

    // Assert
    expect(rig.record.mock.calls).toStrictEqual([
      [false, { isRejected: false, result: answer.result }]
    ])
  })

  /** A rejection is recorded once and returned as it is. */
  it('records a rejection that is not an abort once', async () => {
    // Arrange
    const rig = build(0)
    const call = rejectionOf(rig.call())
    const failure = new Error('failed')

    // Act
    readOf(rig, 0).reject(failure)
    const error = await call

    // Assert
    expect(error).toBe(failure)
    expect(rig.record.mock.calls).toStrictEqual([
      [false, { isRejected: true, error: failure, isAbort: false }]
    ])
  })

  /** A rejection with the reason of the caller's abort is recorded as an abort. */
  it('records a rejection with the abort reason of the caller as an abort', async () => {
    // Arrange
    const rig = build(0)
    const controller = new AbortController()
    const call = rejectionOf(rig.call({ signal: controller.signal }))
    const reason = new Error('closed')
    controller.abort(reason)

    // Act
    readOf(rig, 0).reject(reason)
    const error = await call

    // Assert
    expect(error).toBe(reason)
    expect(rig.record.mock.calls).toStrictEqual([
      [false, { isRejected: true, error: reason, isAbort: true }]
    ])
  })

  /** A rejection that is not the abort reason is not an abort, even when the signal aborted. */
  it('does not record another rejection as an abort when the signal aborted', async () => {
    // Arrange
    const rig = build(0)
    const controller = new AbortController()
    const call = rejectionOf(rig.call({ signal: controller.signal }))
    controller.abort(new Error('closed'))
    const failure = new Error('failed')

    // Act
    readOf(rig, 0).reject(failure)
    await call

    // Assert
    expect(rig.record.mock.calls).toStrictEqual([
      [false, { isRejected: true, error: failure, isAbort: false }]
    ])
  })

  /** A rejection that equals the reason of a signal that did not abort is not an abort. */
  it('does not record a rejection as an abort when the signal did not abort', async () => {
    // Arrange
    const rig = build(0)
    const controller = new AbortController()
    const call = rejectionOf(rig.call({ signal: controller.signal }))
    const failure = new Error('failed')

    // Act
    readOf(rig, 0).reject(failure)
    await call

    // Assert
    expect(rig.record.mock.calls).toStrictEqual([
      [false, { isRejected: true, error: failure, isAbort: false }]
    ])
  })
})

describe('cachedRead: a signal that is already aborted', () => {
  /** The call is rejected with the reason before the store is consulted or a read started. */
  it('rejects before the lookup, the registry and the server', async () => {
    // Arrange
    const rig = build()
    const get = jest.spyOn(rig.cache, 'get')
    const join = jest.spyOn(rig.inFlight, 'join')
    const controller = new AbortController()
    const reason = new Error('closed')
    controller.abort(reason)

    // Act
    const error = await rejectionOf(rig.call({ signal: controller.signal }))

    // Assert
    expect(error).toBe(reason)
    expect(get).not.toHaveBeenCalled()
    expect(join).not.toHaveBeenCalled()
    expect(rig.reads).toHaveLength(0)
  })

  /** The call is recorded once, as the caller's own abort. */
  it('records the call once as an abort with isCached false', async () => {
    // Arrange
    const rig = build()
    const controller = new AbortController()
    const reason = new Error('closed')
    controller.abort(reason)

    // Act
    await rejectionOf(rig.call({ signal: controller.signal }))

    // Assert
    expect(rig.record.mock.calls).toStrictEqual([
      [false, { isRejected: true, error: reason, isAbort: true }]
    ])
  })

  /** An entry in the store does not rescue a call whose signal is already aborted. */
  it('rejects even when the store holds the entry', async () => {
    // Arrange
    const rig = build()
    const first = rig.call()
    readOf(rig, 0).resolve(finished('one'))
    await first
    const controller = new AbortController()
    controller.abort(new Error('closed'))

    // Act
    const error = await rejectionOf(rig.call({ signal: controller.signal }))

    // Assert
    expect(error).toBeInstanceOf(Error)
  })

  /** With a lifetime of 0 the abort is still checked first. */
  it('rejects before the server read when the lifetime is 0', async () => {
    // Arrange
    const rig = build(0)
    const controller = new AbortController()
    controller.abort(new Error('closed'))

    // Act
    const error = await rejectionOf(rig.call({ signal: controller.signal }))

    // Assert
    expect(error).toBeInstanceOf(Error)
    expect(rig.reads).toHaveLength(0)
  })
})

describe('cachedRead: callers that withdraw', () => {
  /** A joiner that aborts leaves with its reason; the read finishes and is stored for the rest. */
  it('lets a joiner abort without cancelling the read', async () => {
    // Arrange
    const rig = build()
    const initiator = rig.call()
    const controller = new AbortController()
    const joiner = rejectionOf(rig.call({ signal: controller.signal }))
    const reason = new Error('left')

    // Act
    controller.abort(reason)
    const error = await joiner
    readOf(rig, 0).resolve(finished('one'))
    const answer = await initiator

    // Assert
    expect(error).toBe(reason)
    expect(rig.signals[0]?.aborted).toBe(false)
    expect(answer.isCached).toBe(false)
    expect(rig.cache.get('k')?.value).toBe(answer.result)
  })

  /** The joiner that left is recorded once as an abort of a call that sent no statement. */
  it('records a joiner that aborted once with isCached true', async () => {
    // Arrange
    const rig = build()
    const initiator = rig.call()
    const controller = new AbortController()
    const joiner = rejectionOf(rig.call({ signal: controller.signal }))
    const reason = new Error('left')
    controller.abort(reason)
    await joiner

    // Act
    readOf(rig, 0).resolve(finished('one'))
    await initiator

    // Assert
    expect(rig.record.mock.calls).toHaveLength(2)
    expect(rig.record.mock.calls[0]).toStrictEqual([
      true,
      { isRejected: true, error: reason, isAbort: true }
    ])
  })

  /** The initiator that aborts while a joiner remains does not cancel the read. */
  it('does not cancel the read when the initiator aborts and a joiner remains', async () => {
    // Arrange
    const rig = build()
    const controller = new AbortController()
    const initiator = rejectionOf(rig.call({ signal: controller.signal }))
    const joiner = rig.call()
    const reason = new Error('left')

    // Act
    controller.abort(reason)
    const error = await initiator
    readOf(rig, 0).resolve(finished('one'))
    const answer = await joiner

    // Assert
    expect(error).toBe(reason)
    expect(rig.signals[0]?.aborted).toBe(false)
    expect(answer.isCached).toBe(true)
    expect(rig.cache.get('k')?.value).toBe(answer.result)
  })

  /** The initiator that left is recorded once as an abort of a call that did send a statement. */
  it('records an initiator that aborted once with isCached false', async () => {
    // Arrange
    const rig = build()
    const controller = new AbortController()
    const initiator = rejectionOf(rig.call({ signal: controller.signal }))
    const joiner = rig.call()
    const reason = new Error('left')
    controller.abort(reason)
    await initiator

    // Act
    readOf(rig, 0).resolve(finished('one'))
    await joiner

    // Assert
    expect(rig.record.mock.calls[0]).toStrictEqual([
      false,
      { isRejected: true, error: reason, isAbort: true }
    ])
  })

  /** When every waiter has left, the shared read is cancelled and nothing is stored. */
  it('cancels the read and stores nothing when every waiter has left', async () => {
    // Arrange
    const rig = build()
    const first = new AbortController()
    const second = new AbortController()
    const initiator = rejectionOf(rig.call({ signal: first.signal }))
    const joiner = rejectionOf(rig.call({ signal: second.signal }))

    // Act
    first.abort(new Error('one left'))
    second.abort(new Error('two left'))
    await Promise.all([initiator, joiner])
    const cancelled = readOf(rig, 0)
    cancelled.reject(rig.signals[0]?.reason)
    await flush()

    // Assert
    expect(rig.signals[0]?.aborted).toBe(true)
    expect(rig.cache.size).toBe(0)
  })

  /** A cancelled read that resolves anyway, with no other read of the key started, stores nothing. */
  it('stores nothing when a cancelled read resolves despite the abort', async () => {
    // Arrange
    const rig = build()
    const controller = new AbortController()
    const only = rejectionOf(rig.call({ signal: controller.signal }))
    controller.abort(new Error('left'))
    await only

    // Act
    readOf(rig, 0).resolve(finished('late'))
    await flush()

    // Assert
    expect(rig.cache.size).toBe(0)
    expect(rig.inFlight.join('k')).toBeUndefined()
  })

  /**
   * A key requested again before the cancelled read settles starts a fresh read; the late end of
   * the first neither removes it nor writes over its result.
   */
  it.each([['resolves'], ['rejects']])(
    'starts a fresh read after a cancellation and keeps it when the first one %s late',
    async (ending) => {
      // Arrange
      const rig = build()
      const set = jest.spyOn(rig.cache, 'set')
      const controller = new AbortController()
      const first = rejectionOf(rig.call({ signal: controller.signal }))
      controller.abort(new Error('left'))
      await first

      // Act
      const second = rig.call()
      readOf(rig, 1).resolve(finished('second'))
      const answer = await second
      if (ending === 'resolves') {
        readOf(rig, 0).resolve(finished('first, late'))
      } else {
        readOf(rig, 0).reject(new Error('late'))
      }
      await flush()

      // Assert
      expect(rig.reads).toHaveLength(2)
      expect(rig.signals[1]?.aborted).toBe(false)
      expect(answer.result.name).toBe('second')
      expect(answer.isCached).toBe(false)
      expect(set).toHaveBeenCalledTimes(1)
      expect(rig.cache.get('k')?.value).toBe(answer.result)
    }
  )

  /** A joiner that arrives while a second read is running joins the second, not the cancelled one. */
  it('lets a joiner reach the fresh read, not the cancelled one', async () => {
    // Arrange
    const rig = build()
    const controller = new AbortController()
    const first = rejectionOf(rig.call({ signal: controller.signal }))
    controller.abort(new Error('left'))
    await first
    const second = rig.call()

    // Act
    const joiner = rig.call()
    readOf(rig, 1).resolve(finished('second'))
    const [initiated, joined] = await Promise.all([second, joiner])

    // Assert
    expect(rig.reads).toHaveLength(2)
    expect(joined.result).toBe(initiated.result)
  })

  /** After a call settled, a later abort of its signal changes nothing. */
  it('removes the listener of a call that settled', async () => {
    // Arrange
    const rig = build()
    const leave = jest.spyOn(rig.inFlight, 'leave')
    const controller = new AbortController()
    const call = rig.call({ signal: controller.signal })
    readOf(rig, 0).resolve(finished('one'))
    await call

    // Act
    controller.abort(new Error('late'))
    await flush()

    // Assert
    expect(leave).not.toHaveBeenCalled()
    expect(rig.record).toHaveBeenCalledTimes(1)
  })

  /** After a call withdrew, the read ending later records nothing more for it. */
  it('records a call that withdrew only once', async () => {
    // Arrange
    const rig = build()
    const controller = new AbortController()
    const call = rejectionOf(rig.call({ signal: controller.signal }))
    controller.abort(new Error('left'))
    await call

    // Act
    readOf(rig, 0).resolve(finished('late'))
    await flush()

    // Assert
    expect(rig.record).toHaveBeenCalledTimes(1)
  })

  /** A signal that never aborts changes nothing and leaves no listener behind. */
  it('answers a call whose signal never aborts', async () => {
    // Arrange
    const rig = build()
    const controller = new AbortController()
    const add = jest.spyOn(controller.signal, 'addEventListener')
    const remove = jest.spyOn(controller.signal, 'removeEventListener')
    const call = rig.call({ signal: controller.signal })
    readOf(rig, 0).resolve(finished('one'))

    // Act
    const answer = await call

    // Assert
    expect(answer.result.name).toBe('one')
    expect(add).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove.mock.calls[0]?.[1]).toBe(add.mock.calls[0]?.[1])
  })

  /** The listener of a rejected call is removed as well. */
  it('removes the listener of a call whose read rejected', async () => {
    // Arrange
    const rig = build()
    const controller = new AbortController()
    const remove = jest.spyOn(controller.signal, 'removeEventListener')
    const call = rejectionOf(rig.call({ signal: controller.signal }))

    // Act
    readOf(rig, 0).reject(new Error('failed'))
    await call

    // Assert
    expect(remove).toHaveBeenCalledTimes(1)
  })
})

describe('cachedRead: no timer', () => {
  /** The flow starts no timer on any path. */
  it('leaves no timer pending after reads, joins, hits and aborts', async () => {
    // Arrange
    const rig = build()
    const controller = new AbortController()
    const first = rig.call()
    const joiner = rig.call()
    const leaver = rejectionOf(rig.call({ signal: controller.signal }))
    controller.abort(new Error('left'))
    await leaver
    readOf(rig, 0).resolve(finished('one'))
    await Promise.all([first, joiner])

    // Act
    await rig.call()

    // Assert
    expect(jest.getTimerCount()).toBe(0)
  })
})
