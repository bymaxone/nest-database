/**
 * Unit tests for `createReadDeadline`.
 *
 * Layer: unit.
 * Goal: the signal aborts at `timeoutMs + graceMs` and not before, or when the caller's does with
 * the caller's own reason; the first cause wins; `race` settles at the abort even when the work
 * never does; and `dispose` leaves no timer and no listener behind.
 * Mocks: Jest modern fake timers.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { rejectionOf } from '../../../test/support/admin-helpers'
import { createReadDeadline } from './deadline'

import type { ReadDeadline } from './deadline'

/**
 * Builds a deadline of 1000 ms plus 500 ms of grace.
 *
 * @param callerSignal - The caller's signal, when the test has one.
 * @returns The deadline.
 */
function build(callerSignal?: AbortSignal): ReadDeadline {
  return createReadDeadline({ timeoutMs: 1000, graceMs: 500, callerSignal, connection: 'main' })
}

/** A promise that never settles. */
const NEVER: Promise<never> = new Promise<never>(() => undefined)

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('createReadDeadline: the timer', () => {
  /**
   * R7-c: the deadline is `timeoutMs + graceMs`.
   *
   * One millisecond before it nothing has happened; at it the signal aborts and the deadline is
   * the cause.
   */
  it('aborts at timeoutMs plus graceMs and not before', () => {
    // Arrange
    const deadline = build()

    // Act
    jest.advanceTimersByTime(1499)
    const isEarlyAborted = deadline.signal.aborted
    jest.advanceTimersByTime(1)

    // Assert
    expect(isEarlyAborted).toBe(false)
    expect(deadline.signal.aborted).toBe(true)
    expect(deadline.isDeadlineReached()).toBe(true)
    expect(deadline.isCallerAbort()).toBe(false)
  })

  /**
   * The abort reason of the deadline.
   *
   * It is `database.read_timeout` carrying the connection and nothing else.
   */
  it('aborts with a read_timeout exception that names the connection', () => {
    // Arrange
    const deadline = build()

    // Act
    jest.advanceTimersByTime(1500)

    // Assert
    const reason = deadline.signal.reason as DatabaseException
    expect(reason).toBeInstanceOf(DatabaseException)
    expect(reason.code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
    expect(reason.details).toStrictEqual({ connection: 'main' })
  })

  /**
   * No grace.
   *
   * A grace of zero makes the deadline `timeoutMs` exactly.
   */
  it('aborts at timeoutMs when the grace is zero', () => {
    // Arrange
    const deadline = createReadDeadline({
      timeoutMs: 100,
      graceMs: 0,
      callerSignal: undefined,
      connection: 'main'
    })

    // Act
    jest.advanceTimersByTime(99)
    const isEarlyAborted = deadline.signal.aborted
    jest.advanceTimersByTime(1)

    // Assert
    expect(isEarlyAborted).toBe(false)
    expect(deadline.signal.aborted).toBe(true)
  })
})

describe('createReadDeadline: the caller', () => {
  /**
   * The caller aborts.
   *
   * The signal aborts at once with the caller's own reason, by identity, and the caller is the
   * cause.
   */
  it('propagates the abort of the caller with the caller reason', () => {
    // Arrange
    const caller = new AbortController()
    const deadline = build(caller.signal)
    const reason = new Error('the request was closed')

    // Act
    caller.abort(reason)

    // Assert
    expect(deadline.signal.aborted).toBe(true)
    expect(deadline.signal.reason).toBe(reason)
    expect(deadline.isCallerAbort()).toBe(true)
    expect(deadline.isDeadlineReached()).toBe(false)
  })

  /**
   * A caller that was aborted before the deadline was built.
   *
   * The deadline is aborted from the start with the caller's reason.
   */
  it('is aborted from the start when the caller already aborted', () => {
    // Arrange
    const caller = new AbortController()
    const reason = new Error('gone')
    caller.abort(reason)

    // Act
    const deadline = build(caller.signal)

    // Assert
    expect(deadline.signal.aborted).toBe(true)
    expect(deadline.signal.reason).toBe(reason)
    expect(deadline.isCallerAbort()).toBe(true)
  })

  /**
   * The caller first, the timer later.
   *
   * The first cause wins: the timer firing afterwards neither changes the reason nor makes the
   * deadline the cause.
   */
  it('keeps the caller as the cause when the timer fires after', () => {
    // Arrange
    const caller = new AbortController()
    const deadline = build(caller.signal)
    const reason = new Error('gone')
    caller.abort(reason)

    // Act
    jest.advanceTimersByTime(5000)

    // Assert
    expect(deadline.signal.reason).toBe(reason)
    expect(deadline.isCallerAbort()).toBe(true)
    expect(deadline.isDeadlineReached()).toBe(false)
  })

  /**
   * The timer first, the caller later.
   *
   * The deadline stays the cause when the caller aborts after it.
   */
  it('keeps the deadline as the cause when the caller aborts after', () => {
    // Arrange
    const caller = new AbortController()
    const deadline = build(caller.signal)
    jest.advanceTimersByTime(1500)

    // Act
    caller.abort(new Error('late'))

    // Assert
    expect(deadline.isDeadlineReached()).toBe(true)
    expect(deadline.isCallerAbort()).toBe(false)
    expect(deadline.signal.reason).toBeInstanceOf(DatabaseException)
  })
})

describe('createReadDeadline: dispose', () => {
  /**
   * R7-c: no timer outlives a read.
   *
   * After `dispose` no timer is pending, and the deadline never fires.
   */
  it('leaves no timer pending', () => {
    // Arrange
    const deadline = build()
    const pending = jest.getTimerCount()

    // Act
    deadline.dispose()
    jest.advanceTimersByTime(10_000)

    // Assert
    expect(pending).toBe(1)
    expect(jest.getTimerCount()).toBe(0)
    expect(deadline.signal.aborted).toBe(false)
  })

  /**
   * The listener is removed.
   *
   * A caller that aborts after `dispose` does not reach the deadline.
   */
  it('stops following the caller', () => {
    // Arrange
    const caller = new AbortController()
    const deadline = build(caller.signal)
    deadline.dispose()

    // Act
    caller.abort(new Error('late'))

    // Assert
    expect(deadline.signal.aborted).toBe(false)
    expect(deadline.isCallerAbort()).toBe(false)
  })

  /** Calling `dispose` twice, or with no caller signal, is harmless. */
  it('is harmless to call twice and without a caller signal', () => {
    // Arrange
    const deadline = build()

    // Act / Assert
    expect(() => {
      deadline.dispose()
      deadline.dispose()
    }).not.toThrow()
  })
})

describe('createReadDeadline: race', () => {
  /** The work resolves first: its value is returned. */
  it('resolves with the value of the work', async () => {
    // Arrange
    const deadline = build()

    // Act
    const value = await deadline.race(Promise.resolve('answer'))

    // Assert
    expect(value).toBe('answer')
  })

  /** The work rejects first: its rejection is passed on by identity. */
  it('rejects with the rejection of the work', async () => {
    // Arrange
    const deadline = build()
    const failure = new Error('driver')

    // Act
    const error = await rejectionOf(deadline.race(Promise.reject(failure)))

    // Assert
    expect(error).toBe(failure)
  })

  /**
   * A reader that never settles.
   *
   * The race rejects with the deadline's reason when the timer fires.
   */
  it('rejects at the deadline when the work never settles', async () => {
    // Arrange
    const deadline = build()
    const raced = rejectionOf(deadline.race(NEVER))

    // Act
    jest.advanceTimersByTime(1500)
    const error = await raced

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
  })

  /** A caller that aborts while the work is pending: the race rejects with the caller's reason. */
  it('rejects with the caller reason when the caller aborts mid-read', async () => {
    // Arrange
    const caller = new AbortController()
    const deadline = build(caller.signal)
    const reason = new Error('closed')
    const raced = rejectionOf(deadline.race(NEVER))

    // Act
    caller.abort(reason)

    // Assert
    expect(await raced).toBe(reason)
  })

  /**
   * An abort that happened before the race began.
   *
   * The race still settles: the interruption was armed when the deadline was built.
   */
  it('rejects at once when the signal aborted before the race', async () => {
    // Arrange
    const caller = new AbortController()
    const reason = new Error('before')
    caller.abort(reason)
    const deadline = build(caller.signal)

    // Act
    const error = await rejectionOf(deadline.race(NEVER))

    // Assert
    expect(error).toBe(reason)
  })

  /**
   * The work that loses the race.
   *
   * Its late rejection is observed by the race, so no rejection is left unhandled.
   */
  it('absorbs the late rejection of work that lost the race', async () => {
    // Arrange
    const deadline = build()
    let fail: (error: Error) => void = () => undefined
    const work = new Promise<never>((_resolve, reject) => {
      fail = reject
    })
    const raced = rejectionOf(deadline.race(work))
    jest.advanceTimersByTime(1500)
    await raced

    // Act
    fail(new Error('late driver failure'))
    await Promise.resolve()

    // Assert
    expect(deadline.signal.aborted).toBe(true)
  })
})
