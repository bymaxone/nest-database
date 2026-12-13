/**
 * Unit tests for the helpers the conformance cases share.
 *
 * Layer: unit.
 * Goal: every helper behaves on each side of each of its decisions: pass and fail, bounded and
 * unbounded, listener added and removed.
 * Mocks: fake timers where a bound is longer than a test should wait; real timers elsewhere.
 */
import { AssertionError } from 'node:assert'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { createScriptedHarness } from '../../../test/support/scripted-harness'
import {
  CLOSE_DEADLINE_MS,
  CLOSE_SLACK_MS,
  MAX_CHAIN_LINKS,
  READ_TIMEOUT_MS,
  TRAP_SETTLE_MS,
  assertDatabaseError,
  attempt,
  classifyChain,
  closeEach,
  closeQuietly,
  openRecorded,
  poll,
  readContext,
  sampleDuring,
  settle,
  sleep,
  tolerate,
  turn,
  uniqueMarker,
  whileHolding,
  withProcessErrorTrap,
  withinTime
} from './support'

import type { DatabaseAdapterContext, DatabaseOutageReason } from '@bymax-one/nest-database'

/** An adapter whose classifier answers `unreachable` for the objects it is told about. */
function classifierOf(
  recognised: readonly unknown[],
  reason: DatabaseOutageReason = 'unreachable'
): ReturnType<typeof createFakeAdapter> {
  return createFakeAdapter({
    classifyError: (error): DatabaseOutageReason | null =>
      recognised.includes(error) ? reason : null
  })
}

/**
 * Builds a chain of errors, each the cause of the one before.
 *
 * @param length - The number of links.
 * @returns The links, outermost first.
 */
function chainOf(length: number): Error[] {
  const links = Array.from({ length }, (_unused, index) => new Error(`link ${String(index)}`))
  links.forEach((link, index) => {
    const cause = links[index + 1]
    if (cause !== undefined) {
      Object.defineProperty(link, 'cause', { value: cause })
    }
  })
  return links
}

describe('support helpers', () => {
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  describe('sleep and turn', () => {
    /**
     * Real delay.
     *
     * `sleep` resolves no earlier than the delay it was given.
     */
    it('sleeps at least the delay', async () => {
      // Arrange
      const started = Date.now()

      // Act
      await sleep(30)

      // Assert
      expect(Date.now() - started).toBeGreaterThanOrEqual(25)
    })

    /**
     * Event-loop turn.
     *
     * `turn` resolves after pending immediates, so a sampler sees the state between two callbacks.
     */
    it('resolves after the callbacks queued before it', async () => {
      // Arrange
      const order: string[] = []
      setImmediate(() => order.push('immediate'))

      // Act
      await turn()
      order.push('turn')

      // Assert
      expect(order).toEqual(['immediate', 'turn'])
    })
  })

  describe('openRecorded', () => {
    /**
     * Recording.
     *
     * Every `acquire` and `event` the adapter reports lands in the arrays, in order.
     */
    it('records what the observer receives', async () => {
      // Arrange
      let context: DatabaseAdapterContext | undefined
      const adapter = createFakeAdapter({
        onOpen: (given) => {
          context = given
        }
      })

      // Act
      const recording = await openRecorded(adapter)
      context?.observer.acquire({ pool: 'application', durationMs: 1, outcome: 'acquired' })
      context?.observer.event({ pool: 'admin', event: 'connection_opened' })

      // Assert
      expect(recording).toEqual({
        acquires: [{ pool: 'application', durationMs: 1, outcome: 'acquired' }],
        events: [{ pool: 'admin', event: 'connection_opened' }]
      })
    })

    /**
     * Connection name.
     *
     * The name given to `open` defaults to `conformance` and can be set.
     */
    it.each([
      [undefined, 'conformance'],
      ['named', 'named']
    ])('opens with the connection name %s', async (name, expected) => {
      // Arrange
      let seen: string | undefined
      const adapter = createFakeAdapter({
        onOpen: (context) => {
          seen = context.connectionName
        }
      })

      // Act
      await openRecorded(adapter, name)

      // Assert
      expect(seen).toBe(expected)
    })
  })

  describe('readContext', () => {
    /**
     * Defaults and overrides.
     *
     * The context carries the time limit and a signal that `abort` aborts.
     */
    it('builds a context with the default limit and an abortable signal', () => {
      // Arrange / Act
      const context = readContext()
      const custom = readContext(7)

      // Assert
      expect(context.timeoutMs).toBe(READ_TIMEOUT_MS)
      expect(custom.timeoutMs).toBe(7)
      expect(context.signal.aborted).toBe(false)
      context.abort()
      expect(context.signal.aborted).toBe(true)
      expect(custom.signal.aborted).toBe(false)
    })
  })

  describe('classifyChain', () => {
    /**
     * First link.
     *
     * The reason of the outermost link is returned without reading the others.
     */
    it('returns the reason of the first link', () => {
      // Arrange
      const [outer, inner] = chainOf(2)
      const adapter = classifierOf([outer, inner])

      // Act / Assert
      expect(classifyChain(adapter, outer)).toBe('unreachable')
    })

    /**
     * Cause link.
     *
     * A reason found only on a cause is returned.
     */
    it('walks to the cause when the error is not recognised', () => {
      // Arrange
      const [outer, inner] = chainOf(2)

      // Act / Assert
      expect(classifyChain(classifierOf([inner]), outer)).toBe('unreachable')
    })

    /**
     * Nothing recognised.
     *
     * Without a reason on any link the answer is `null`.
     */
    it('returns null when no link is recognised', () => {
      // Arrange
      const [outer] = chainOf(3)

      // Act / Assert
      expect(classifyChain(classifierOf([]), outer)).toBeNull()
    })

    /**
     * Bound.
     *
     * The walk asks about eight links: a reason on the eighth is found, on the ninth is not.
     */
    it('asks about at most eight links', () => {
      // Arrange
      const links = chainOf(MAX_CHAIN_LINKS + 2)

      // Act / Assert
      expect(MAX_CHAIN_LINKS).toBe(8)
      expect(classifyChain(classifierOf([links[7]]), links[0])).toBe('unreachable')
      expect(classifyChain(classifierOf([links[8]]), links[0])).toBeNull()
    })

    /**
     * Cycle.
     *
     * A chain that leads back to a value already asked about ends the walk.
     */
    it('stops at a cycle', () => {
      // Arrange
      const [first, second] = chainOf(2)
      Object.defineProperty(second, 'cause', { value: first })
      const classify = jest.fn((): null => null)
      const adapter = createFakeAdapter({ classifyError: classify })

      // Act
      const reason = classifyChain(adapter, first)

      // Assert
      expect(reason).toBeNull()
      expect(classify).toHaveBeenCalledTimes(2)
    })

    /**
     * Unreadable cause.
     *
     * A getter that throws ends the walk at the last value read and never throws.
     */
    it('ends the walk when reading the cause throws', () => {
      // Arrange
      const error = Object.defineProperty(new Error('x'), 'cause', {
        get: () => {
          throw new Error('getter')
        }
      })

      // Act / Assert
      expect(classifyChain(classifierOf([error]), error)).toBe('unreachable')
      expect(classifyChain(classifierOf([]), error)).toBeNull()
    })

    /**
     * Values without a cause.
     *
     * `null`, `undefined` and primitives have no cause and are asked about once.
     */
    it.each([[null], [undefined], [42], ['text']])('asks once about %s', (value) => {
      // Arrange
      const classify = jest.fn((): null => null)
      const adapter = createFakeAdapter({ classifyError: classify })

      // Act
      const reason = classifyChain(adapter, value)

      // Assert
      expect(reason).toBeNull()
      expect(classify).toHaveBeenCalledTimes(1)
    })

    /**
     * Null and undefined cause.
     *
     * A `cause` of `null` or `undefined` ends the walk after the error itself.
     */
    it.each([[null], [undefined]])('ends the walk at a cause of %s', (cause) => {
      // Arrange
      const classify = jest.fn((): null => null)
      const adapter = createFakeAdapter({ classifyError: classify })

      // Act
      classifyChain(adapter, { cause })

      // Assert
      expect(classify).toHaveBeenCalledTimes(1)
    })

    /**
     * Throwing classifier.
     *
     * A classifier that throws answers "no" for that link; the walk goes on and does not throw.
     */
    it('treats a throwing classifier as no answer and keeps walking', () => {
      // Arrange
      const [outer, inner] = chainOf(2)
      const adapter = {
        ...createFakeAdapter(),
        classifyError: (error: unknown): DatabaseOutageReason | null => {
          if (error === outer) {
            throw new Error('classifier')
          }
          return error === inner ? 'timeout' : null
        }
      }

      // Act / Assert
      expect(classifyChain(adapter, outer)).toBe('timeout')
    })
  })

  describe('assertDatabaseError', () => {
    const { NOT_READY } = DATABASE_ERROR_CODES

    /**
     * Matching exception.
     *
     * The code alone, or the code and the reason, are checked as given.
     */
    it('accepts an exception with the code and the reason', () => {
      // Arrange
      const error = new DatabaseException(NOT_READY, { reason: 'closed' })

      // Act / Assert
      expect(() => {
        assertDatabaseError(error, NOT_READY)
        assertDatabaseError(error, NOT_READY, 'closed')
      }).not.toThrow()
    })

    /**
     * Mismatches.
     *
     * A value that is not a `DatabaseException`, another code and another reason all fail.
     */
    it.each([
      ['a plain error', new Error('x'), NOT_READY, undefined],
      [
        'another code',
        new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE),
        NOT_READY,
        undefined
      ],
      [
        'another reason',
        new DatabaseException(NOT_READY, { reason: 'closed' }),
        NOT_READY,
        'not_open'
      ],
      ['no details', new DatabaseException(NOT_READY), NOT_READY, 'closed']
    ])('fails for %s', (_label, error, code, reason) => {
      // Act / Assert
      expect(() => {
        assertDatabaseError(error, code, reason)
      }).toThrow(AssertionError)
    })
  })

  describe('settle, attempt and tolerate', () => {
    /**
     * Settling.
     *
     * A resolved promise is a value and a rejected one a reason, never a throw.
     */
    it('settles a promise into a value or a reason', async () => {
      // Act / Assert
      expect(await settle(Promise.resolve(3))).toEqual({ isRejected: false, value: 3 })
      expect(await settle(Promise.reject(new Error('no')))).toEqual({
        isRejected: true,
        reason: new Error('no')
      })
    })

    /**
     * Attempting.
     *
     * A function's return, a synchronous throw and a returned rejection are told apart the same way.
     */
    it('settles a value, a synchronous throw and a rejection alike', async () => {
      // Act
      const value = await attempt(() => 1)
      const promised = await attempt(() => Promise.resolve(2))
      const thrown = await attempt(() => {
        throw new Error('sync')
      })
      const rejected = await attempt(() => Promise.reject(new Error('async')))

      // Assert
      expect(value).toEqual({ isRejected: false, value: 1 })
      expect(promised).toEqual({ isRejected: false, value: 2 })
      expect(thrown).toEqual({ isRejected: true, reason: new Error('sync') })
      expect(rejected).toEqual({ isRejected: true, reason: new Error('async') })
    })

    /**
     * Tolerated release.
     *
     * A release that resolves, rejects or throws never fails the caller.
     */
    it('tolerates a release that fails', async () => {
      // Act / Assert
      await expect(tolerate(() => Promise.resolve())).resolves.toBeUndefined()
      await expect(tolerate(() => Promise.reject(new Error('gone')))).resolves.toBeUndefined()
      await expect(
        tolerate(() => {
          throw new Error('gone')
        })
      ).resolves.toBeUndefined()
    })
  })

  describe('whileHolding', () => {
    /**
     * Hold and release.
     *
     * The connection is held while the function runs and released afterwards, whatever it does.
     */
    it('holds during the function and releases after it, also when it throws', async () => {
      // Arrange
      const harness = createScriptedHarness()
      const adapter = harness.createAdapter()
      await openRecorded(adapter)
      const inUse = (): number => adapter.poolSnapshot().application.inUse

      // Act
      const during = await whileHolding(harness, adapter, inUse)
      const afterReturn = inUse()
      const failure = await settle(
        whileHolding(harness, adapter, () => {
          throw new Error('inside')
        })
      )

      // Assert
      expect(during).toBe(1)
      expect(afterReturn).toBe(0)
      expect(failure).toEqual({ isRejected: true, reason: new Error('inside') })
      expect(inUse()).toBe(0)
      await closeQuietly(adapter)
    })
  })

  describe('withinTime', () => {
    /**
     * Settled in time.
     *
     * A promise that settles first gives its value or its rejection, and leaves no timer behind.
     */
    it('passes through a value and a rejection and clears its timer', async () => {
      // Arrange
      jest.useFakeTimers()

      // Act
      const value = await withinTime(Promise.resolve('done'), 1000, 'work')
      const failure = await settle(withinTime(Promise.reject(new Error('inside')), 1000, 'work'))

      // Assert
      expect(value).toBe('done')
      expect(failure).toEqual({ isRejected: true, reason: new Error('inside') })
      expect(jest.getTimerCount()).toBe(0)
    })

    /**
     * Bound passed.
     *
     * A promise that does not settle fails with an `AssertionError` naming the work and the bound.
     */
    it('fails with an AssertionError when the bound passes first', async () => {
      // Arrange
      jest.useFakeTimers()
      const outcome = settle(withinTime(new Promise<never>(() => undefined), 1000, 'close'))

      // Act
      await jest.advanceTimersByTimeAsync(999)
      const early = jest.getTimerCount()
      await jest.advanceTimersByTimeAsync(1)
      const settled = await outcome

      // Assert
      expect(early).toBe(1)
      expect(settled.isRejected).toBe(true)
      expect(settled.isRejected && settled.reason).toBeInstanceOf(AssertionError)
      expect(settled.isRejected && settled.reason).toMatchObject({
        message: 'close did not settle within 1000 ms'
      })
    })
  })

  describe('closeQuietly', () => {
    /**
     * Close result.
     *
     * The adapter's result is returned, with the default or the given deadline handed to `close`.
     */
    it('returns the result and passes the deadline', async () => {
      // Arrange
      const close = jest.fn(() => Promise.resolve({ isGraceful: true, destroyedConnections: 0 }))
      const adapter = { ...createFakeAdapter(), close }

      // Act
      const first = await closeQuietly(adapter)
      await closeQuietly(adapter, 300)

      // Assert
      expect(first).toEqual({ isGraceful: true, destroyedConnections: 0 })
      expect(close).toHaveBeenNthCalledWith(1, { deadlineMs: CLOSE_DEADLINE_MS })
      expect(close).toHaveBeenNthCalledWith(2, { deadlineMs: 300 })
    })

    /**
     * Bounded.
     *
     * A close that never settles fails the case after the deadline plus the slack, not before.
     */
    it('fails when close does not settle within the deadline plus the slack', async () => {
      // Arrange
      jest.useFakeTimers()
      const adapter = {
        ...createFakeAdapter(),
        close: (): Promise<never> => new Promise<never>(() => undefined)
      }
      const outcome = settle(closeQuietly(adapter, 300))

      // Act
      await jest.advanceTimersByTimeAsync(300 + CLOSE_SLACK_MS - 1)
      const early = jest.getTimerCount()
      await jest.advanceTimersByTimeAsync(1)

      // Assert
      expect(early).toBe(1)
      const settled = await outcome
      expect(settled.isRejected).toBe(true)
      expect(settled.isRejected && (settled.reason as Error).message).toBe(
        `close did not settle within ${String(300 + CLOSE_SLACK_MS)} ms`
      )
    })

    /**
     * Rejecting close.
     *
     * `close` never rejects by contract, so a rejection fails the case.
     */
    it('fails when close rejects', async () => {
      // Arrange
      const adapter = {
        ...createFakeAdapter(),
        close: (): Promise<never> => Promise.reject(new Error('broken'))
      }

      // Act / Assert
      await expect(closeQuietly(adapter)).rejects.toThrow('broken')
    })
  })

  describe('closeEach', () => {
    /**
     * All close.
     *
     * Every adapter is asked to close and the call resolves when all of them did.
     */
    it('closes every adapter and resolves when all close', async () => {
      // Arrange
      const closes = [0, 1, 2].map(() =>
        jest.fn(() => Promise.resolve({ isGraceful: true, destroyedConnections: 0 }))
      )
      const adapters = closes.map((close) => ({ ...createFakeAdapter(), close }))

      // Act
      await closeEach(...adapters)

      // Assert
      for (const close of closes) {
        expect(close).toHaveBeenCalledTimes(1)
        expect(close).toHaveBeenCalledWith({ deadlineMs: CLOSE_DEADLINE_MS })
      }
    })

    /**
     * One failure.
     *
     * An adapter whose close rejects does not keep the others open.
     */
    it('closes every adapter when the first close rejects', async () => {
      // Arrange
      const close = jest.fn(() => Promise.resolve({ isGraceful: true, destroyedConnections: 0 }))
      const failing = {
        ...createFakeAdapter(),
        close: (): Promise<never> => Promise.reject(new Error('first'))
      }
      const other = { ...createFakeAdapter(), close }

      // Act
      const outcome = await settle(closeEach(failing, other))

      // Assert
      expect(outcome.isRejected).toBe(true)
      expect(close).toHaveBeenCalledTimes(1)
    })

    /**
     * Which failure.
     *
     * The first rejection in argument order is the one rethrown.
     */
    it('rethrows the first rejection', async () => {
      // Arrange
      const rejecting = (message: string): ReturnType<typeof createFakeAdapter> => ({
        ...createFakeAdapter(),
        close: (): Promise<never> => Promise.reject(new Error(message))
      })

      // Act
      const outcome = await settle(
        closeEach(createFakeAdapter(), rejecting('first'), rejecting('second'))
      )

      // Assert
      expect(outcome).toEqual({ isRejected: true, reason: new Error('first') })
    })

    /**
     * Nothing to close.
     *
     * With no adapter the call resolves.
     */
    it('resolves when given no adapter', async () => {
      // Act / Assert
      await expect(closeEach()).resolves.toBeUndefined()
    })
  })

  describe('sampleDuring', () => {
    /**
     * Sampling.
     *
     * The sample runs before the first turn, on every turn while the work is pending and once after.
     */
    it('samples while the work is pending and once after it settled', async () => {
      // Arrange
      let isSettled = false
      const samples: boolean[] = []
      const work = sleep(30).then(() => {
        isSettled = true
        return 'result'
      })

      // Act
      const result = await sampleDuring(work, () => samples.push(isSettled))

      // Assert
      expect(result).toBe('result')
      expect(samples.length).toBeGreaterThan(2)
      expect(samples[0]).toBe(false)
      expect(samples.at(-1)).toBe(true)
    })

    /**
     * Failing sample.
     *
     * A sample that throws fails the call, after the work has settled, whichever way it settles.
     */
    it('rethrows a sample failure once the work has settled', async () => {
      // Arrange
      let isSettled = false
      const work = sleep(20).then(() => {
        isSettled = true
      })

      // Act
      const failure = await settle(
        sampleDuring(work, () => {
          throw new Error('sample')
        })
      )

      // Assert
      expect(failure).toEqual({ isRejected: true, reason: new Error('sample') })
      expect(isSettled).toBe(true)
    })

    /**
     * Rejecting work.
     *
     * Work that rejects while it is sampled rejects the call and raises no unhandled rejection.
     */
    it('rejects with the work failure', async () => {
      // Arrange
      const work = sleep(10).then(() => Promise.reject(new Error('work')))

      // Act
      const failure = await settle(sampleDuring(work, () => undefined))

      // Assert
      expect(failure).toEqual({ isRejected: true, reason: new Error('work') })
    })
  })

  describe('withProcessErrorTrap', () => {
    /**
     * Clean run.
     *
     * Work that raises no process-level error passes through its value, and the listeners are gone.
     */
    it('returns the value and removes its listeners', async () => {
      // Arrange
      const before = [
        process.listenerCount('uncaughtException'),
        process.listenerCount('unhandledRejection')
      ]
      let during: number[] = []

      // Act
      const value = await withProcessErrorTrap(() => {
        during = [
          process.listenerCount('uncaughtException'),
          process.listenerCount('unhandledRejection')
        ]
        return Promise.resolve('value')
      })

      // Assert
      expect(value).toBe('value')
      expect(during).toEqual(before.map((count) => count + 1))
      expect([
        process.listenerCount('uncaughtException'),
        process.listenerCount('unhandledRejection')
      ]).toEqual(before)
    })

    /**
     * Escaped errors.
     *
     * An uncaught exception or an unhandled rejection during the work fails the case, and the
     * listeners are removed all the same.
     */
    it.each([
      [
        'uncaughtException',
        (): boolean => process.emit('uncaughtException', new Error('late'), 'uncaughtException')
      ],
      [
        'unhandledRejection',
        (): boolean => process.emit('unhandledRejection', new Error('late'), Promise.resolve())
      ]
    ])('fails when %s fires during the work', async (_name, emit) => {
      // Arrange
      const before = process.listenerCount('uncaughtException')

      // Act
      const failure = await settle(
        withProcessErrorTrap(async () => {
          await sleep(1)
          emit()
        })
      )

      // Assert
      expect(failure.isRejected).toBe(true)
      expect(failure.isRejected && failure.reason).toBeInstanceOf(AssertionError)
      expect(process.listenerCount('uncaughtException')).toBe(before)
    })

    /**
     * Late error.
     *
     * An error that fires shortly after the work ended is still caught.
     */
    it('catches an error that fires just after the work ended', async () => {
      // Act
      const failure = await settle(
        withProcessErrorTrap(() => {
          setTimeout(
            () => process.emit('uncaughtException', new Error('late'), 'uncaughtException'),
            TRAP_SETTLE_MS / 2
          )
          return Promise.resolve()
        })
      )

      // Assert
      expect(failure.isRejected).toBe(true)
    })

    /**
     * Failing work.
     *
     * Work that rejects keeps its own failure and still leaves the process as it found it.
     */
    it('removes its listeners when the work rejects', async () => {
      // Arrange
      const before = process.listenerCount('unhandledRejection')

      // Act
      const failure = await settle(withProcessErrorTrap(() => Promise.reject(new Error('work'))))

      // Assert
      expect(failure).toEqual({ isRejected: true, reason: new Error('work') })
      expect(process.listenerCount('unhandledRejection')).toBe(before)
    })
  })

  describe('poll', () => {
    const options = { timeoutMs: 100, intervalMs: 50, description: 'the thing' }

    /**
     * Immediate success.
     *
     * A predicate that holds at once is tried once and no pause is taken.
     */
    it('resolves at once when the predicate holds', async () => {
      // Arrange
      const predicate = jest.fn(() => true)

      // Act
      await poll(predicate, options)

      // Assert
      expect(predicate).toHaveBeenCalledTimes(1)
    })

    /**
     * Later success.
     *
     * A predicate, sync or async, that holds on a later try resolves the wait.
     */
    it('resolves when the predicate holds on a later try', async () => {
      // Arrange
      jest.useFakeTimers()
      let tries = 0
      const outcome = poll(() => Promise.resolve(++tries === 3), options)

      // Act
      await jest.advanceTimersByTimeAsync(100)
      await outcome

      // Assert
      expect(tries).toBe(3)
    })

    /**
     * Bound.
     *
     * A predicate that holds only after the bound has passed fails the wait, naming what it waited
     * for; the last try is made at the bound, not after it.
     */
    it('fails naming the description when the bound passes first', async () => {
      // Arrange
      jest.useFakeTimers()
      let tries = 0
      const outcome = settle(poll(() => ++tries === 4, options))

      // Act
      await jest.advanceTimersByTimeAsync(500)
      const settled = await outcome

      // Assert
      expect(tries).toBe(3)
      expect(settled.isRejected && settled.reason).toBeInstanceOf(AssertionError)
      expect(settled.isRejected && settled.reason).toMatchObject({
        message: 'timed out waiting for the thing'
      })
    })

    /**
     * Failing predicate.
     *
     * A predicate that throws fails the wait with its own error.
     */
    it('propagates a predicate that throws', async () => {
      // Act / Assert
      await expect(
        poll(() => {
          throw new Error('predicate')
        }, options)
      ).rejects.toThrow('predicate')
    })
  })

  describe('uniqueMarker', () => {
    /**
     * Format and uniqueness.
     *
     * The marker is `conformance_` and 32 hexadecimal digits, different on every call.
     */
    it('builds a prefixed hexadecimal marker that differs on each call', () => {
      // Arrange / Act
      const markers = [uniqueMarker(), uniqueMarker()]

      // Assert
      for (const marker of markers) {
        expect(marker).toMatch(/^conformance_[0-9a-f]{32}$/)
      }
      expect(markers[0]).not.toBe(markers[1])
    })
  })
})
