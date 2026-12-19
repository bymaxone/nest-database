/**
 * Unit tests for the ping.
 *
 * Layer: unit.
 * Goal: the ping sends the constant statement on one client of the application pool and gives the
 * client back; the deadline and the caller's abort end it with the adapter's own timeout error and
 * a destroyed client, whether the client arrived or not; a driver failure passes through; and no
 * timer or listener outlives the call.
 * Mocks: the `pg` double stands in for the pool; time is advanced with fake timers.
 */
import { PoolDouble } from '../../test/doubles/pg.double'
import { asPool } from '../../test/support/casts'
import { PostgresPingTimeoutError, pingPool } from './postgres-ping'
import { PING } from './sql/ping.sql'

import type { ClientDouble } from '../../test/doubles/pg.double'
import type { DatabaseReadContext } from '@bymax-one/nest-database'
import type { Pool } from 'pg'

/** The time limit of a ping in these specs. */
const TIMEOUT_MS = 2000

/** A pool double and the same object typed as the driver's pool. */
interface Harness {
  readonly double: PoolDouble
  readonly pool: Pool
  readonly controller: AbortController
  readonly context: DatabaseReadContext
}

/**
 * Builds a pool and a context whose signal the test controls.
 *
 * @returns The harness.
 */
function harness(): Harness {
  const double = new PoolDouble()
  const controller = new AbortController()
  return {
    double,
    pool: asPool(double),
    controller,
    context: { timeoutMs: TIMEOUT_MS, signal: controller.signal }
  }
}

/**
 * Builds a client whose statement never answers.
 *
 * @param pool - The pool that will hand the client out.
 * @returns The client.
 */
function silentClient(pool: PoolDouble): ClientDouble {
  const client = pool.createClient()
  jest.spyOn(client, 'query').mockReturnValue(new Promise(() => undefined))
  return client
}

describe('PostgresPingTimeoutError', () => {
  /** The error has a fixed message and a name of its own, and carries nothing of the connection. */
  it('is an error with a fixed message and its own name', () => {
    // Scenario: the classifier matches the class; the message never varies.
    const error = new PostgresPingTimeoutError()

    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('PostgresPingTimeoutError')
    expect(error.message).toBe('The ping did not complete within its time limit.')
  })
})

describe('pingPool', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('an answered ping', () => {
    /** The ping sends the constant statement with no bind value and returns the client. */
    it('sends the ping statement and releases the client without destroying it', async () => {
      // Scenario: the connection is healthy, so it goes back to the pool.
      const { double, pool, context } = harness()

      await pingPool(pool, context)

      expect(double.board.statements).toStrictEqual([{ text: PING, values: undefined }])
      expect(double.board.releases).toStrictEqual([{ isDestroyed: false }])
      expect(double.connectCalls).toBe(1)
    })

    /** Nothing is left behind: no timer, no abort listener. */
    it('leaves no timer and no abort listener behind', async () => {
      // Scenario: a ping on a long-lived signal must not accumulate listeners.
      const { pool, controller, context } = harness()
      const add = jest.spyOn(controller.signal, 'addEventListener')
      const remove = jest.spyOn(controller.signal, 'removeEventListener')

      await pingPool(pool, context)

      expect(jest.getTimerCount()).toBe(0)
      expect(add).toHaveBeenCalledTimes(1)
      expect(remove).toHaveBeenCalledTimes(1)
      expect(remove.mock.calls[0]?.[1]).toBe(add.mock.calls[0]?.[1])
    })
  })

  describe('a failure of the driver', () => {
    /** A connection failure is the driver's own error, and there is no client to release. */
    it('rejects with the connect error by identity', async () => {
      // Scenario: the server refuses the connection; the core translates this error.
      const { double, pool, context } = harness()
      const refusal = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
      double.queueConnect({ kind: 'error', error: refusal })

      const failure = await pingPool(pool, context).catch((error: unknown) => error)

      expect(failure).toBe(refusal)
      expect(double.board.releases).toStrictEqual([])
      expect(jest.getTimerCount()).toBe(0)
    })

    /** A statement failure is the driver's own error and the client is destroyed. */
    it('rejects with the statement error by identity and destroys the client', async () => {
      // Scenario: the connection broke mid-ping; it must not return to the pool.
      const { double, pool, context } = harness()
      const failure = new Error('Connection terminated unexpectedly')
      double.scriptStatement(PING, { error: failure })

      const outcome = await pingPool(pool, context).catch((error: unknown) => error)

      expect(outcome).toBe(failure)
      expect(double.board.releases).toStrictEqual([{ isDestroyed: true }])
    })
  })

  describe('the error events of the held client', () => {
    /** An `error` event while the statement is in flight is absorbed and the statement's error wins. */
    it('absorbs an error event of the held client and rejects with the statement error', async () => {
      // Scenario: the socket drops mid-ping; with no listener the event would be uncaught.
      const { double, pool, context } = harness()
      const statement = Promise.withResolvers<never>()
      const heldClient = double.createClient()
      jest.spyOn(heldClient, 'query').mockReturnValue(statement.promise)
      double.queueConnect({ kind: 'client', client: heldClient })
      const outcome = pingPool(pool, context).catch((error: unknown) => error)
      await jest.advanceTimersByTimeAsync(0)
      const failure = new Error('Connection terminated unexpectedly')

      const emitting = (): boolean => heldClient.emit('error', failure)
      expect(emitting).not.toThrow()
      statement.reject(failure)

      expect(await outcome).toBe(failure)
      expect(double.board.releases).toStrictEqual([{ isDestroyed: true }])
      expect(heldClient.listenerCount('error')).toBe(0)
    })

    /** The listener is held while the statement is in flight and gone after every outcome. */
    it.each([
      ['an answered ping', 'answered'],
      ['a failed statement', 'failed'],
      ['a ping that timed out', 'timed_out'],
      ['an aborted ping', 'aborted']
    ] as const)('leaves no error listener behind after %s', async (_label, kind) => {
      // Scenario: the pool's own listener is the only one left on a client that goes back.
      const { double, pool, controller, context } = harness()
      const heldClient = double.createClient()
      if (kind === 'failed') {
        jest.spyOn(heldClient, 'query').mockRejectedValue(new Error('Connection terminated'))
      }
      if (kind === 'timed_out' || kind === 'aborted') {
        jest.spyOn(heldClient, 'query').mockReturnValue(new Promise(() => undefined))
      }
      double.queueConnect({ kind: 'client', client: heldClient })
      const outcome = pingPool(pool, context).catch((error: unknown) => error)
      await jest.advanceTimersByTimeAsync(0)
      const heldListeners = heldClient.listenerCount('error')
      if (kind === 'timed_out') {
        await jest.advanceTimersByTimeAsync(TIMEOUT_MS)
      }
      if (kind === 'aborted') {
        controller.abort()
      }
      await outcome

      expect(heldListeners).toBe(kind === 'answered' || kind === 'failed' ? 0 : 1)
      expect(heldClient.listenerCount('error')).toBe(0)
    })

    /** A client that arrives after the wait ended is released at once with no listener. */
    it('puts no listener on a client that arrives after the deadline', async () => {
      // Scenario: the late client is destroyed on arrival, so nothing needs to absorb its events.
      const { double, pool, context } = harness()
      const lateClient = double.createClient()
      const add = jest.spyOn(lateClient, 'on')
      double.queueConnect({ kind: 'client', client: lateClient, delayMs: TIMEOUT_MS + 500 })
      const pinging = pingPool(pool, context).catch(() => undefined)

      await jest.advanceTimersByTimeAsync(TIMEOUT_MS + 500)
      await pinging

      expect(add).not.toHaveBeenCalled()
      expect(lateClient.listenerCount('error')).toBe(0)
    })
  })

  describe('the deadline', () => {
    /** A connect that outlasts the limit rejects with the ping timeout, exactly at the limit. */
    it('rejects with the ping timeout when no client arrives in time', async () => {
      // Scenario: the pool is saturated; the ping stops waiting at timeoutMs and not before.
      const { double, pool, context } = harness()
      double.queueConnect({ kind: 'client', delayMs: TIMEOUT_MS + 500 })
      let outcome: unknown
      const pinging = pingPool(pool, context).catch((error: unknown) => {
        outcome = error
      })

      await jest.advanceTimersByTimeAsync(TIMEOUT_MS - 1)
      const earlyOutcome = outcome
      await jest.advanceTimersByTimeAsync(1)
      await pinging

      expect(earlyOutcome).toBeUndefined()
      expect(outcome).toBeInstanceOf(PostgresPingTimeoutError)
    })

    /** A client that arrives after the deadline is destroyed the moment it arrives. */
    it('destroys a client that arrives after the deadline', async () => {
      // Scenario: the late client is never kept by a ping that gave up.
      const { double, pool, context } = harness()
      double.queueConnect({ kind: 'client', delayMs: TIMEOUT_MS + 500 })
      const pinging = pingPool(pool, context).catch(() => undefined)

      await jest.advanceTimersByTimeAsync(TIMEOUT_MS)
      await pinging
      const releasesBefore = double.board.releases.length
      await jest.advanceTimersByTimeAsync(500)

      expect(releasesBefore).toBe(0)
      expect(double.board.releases).toStrictEqual([{ isDestroyed: true }])
      expect(double.board.statements).toStrictEqual([])
    })

    /** A statement that outlasts the limit destroys the client that holds it. */
    it('destroys the client when the statement does not answer in time', async () => {
      // Scenario: an unanswered ping never keeps a connection of the application pool.
      const { double, pool, context } = harness()
      double.queueConnect({ kind: 'client', client: silentClient(double) })
      const outcome = pingPool(pool, context).catch((error: unknown) => error)

      await jest.advanceTimersByTimeAsync(TIMEOUT_MS)

      expect(await outcome).toBeInstanceOf(PostgresPingTimeoutError)
      expect(double.board.releases).toStrictEqual([{ isDestroyed: true }])
      expect(jest.getTimerCount()).toBe(0)
    })

    /** A statement that fails after the deadline does not release the client a second time. */
    it('does not release twice when the statement fails after the deadline', async () => {
      // Scenario: the destroyed client's pending statement rejects; that must stay invisible.
      const { double, pool, context } = harness()
      const statement = Promise.withResolvers<never>()
      const heldClient = double.createClient()
      jest.spyOn(heldClient, 'query').mockReturnValue(statement.promise)
      double.queueConnect({ kind: 'client', client: heldClient })
      const outcome = pingPool(pool, context).catch((error: unknown) => error)
      await jest.advanceTimersByTimeAsync(TIMEOUT_MS)
      await outcome

      statement.reject(new Error('Connection terminated'))
      await jest.advanceTimersByTimeAsync(0)

      expect(double.board.releases).toStrictEqual([{ isDestroyed: true }])
    })

    /** A statement that succeeds after the deadline does not release the client a second time. */
    it('does not release twice when the statement answers after the deadline', async () => {
      // Scenario: the answer arrives late; the client was already destroyed.
      const { double, pool, context } = harness()
      const statement = Promise.withResolvers<never>()
      const heldClient = double.createClient()
      jest.spyOn(heldClient, 'query').mockReturnValue(statement.promise)
      double.queueConnect({ kind: 'client', client: heldClient })
      const outcome = pingPool(pool, context).catch((error: unknown) => error)
      await jest.advanceTimersByTimeAsync(TIMEOUT_MS)
      await outcome

      statement.resolve(undefined as never)
      await jest.advanceTimersByTimeAsync(0)

      expect(double.board.releases).toStrictEqual([{ isDestroyed: true }])
    })
  })

  describe('the caller abort', () => {
    /** A signal that is aborted before the call rejects at once and takes no connection. */
    it('rejects with the ping timeout without connecting when already aborted', async () => {
      // Scenario: the caller gave up before the ping began.
      const { double, pool, controller, context } = harness()
      controller.abort(new Error('caller gave up'))

      const failure = await pingPool(pool, context).catch((error: unknown) => error)

      expect(failure).toBeInstanceOf(PostgresPingTimeoutError)
      expect(double.connectCalls).toBe(0)
      expect(jest.getTimerCount()).toBe(0)
    })

    /** An abort while waiting for a connection rejects with the ping timeout. */
    it('rejects with the ping timeout when aborted while connecting', async () => {
      // Scenario: the caller stops waiting; whatever arrives later is destroyed.
      const { double, pool, controller, context } = harness()
      double.queueConnect({ kind: 'client', delayMs: 500 })
      const outcome = pingPool(pool, context).catch((error: unknown) => error)

      controller.abort(new Error('caller gave up'))
      const failure = await outcome
      await jest.advanceTimersByTimeAsync(500)

      expect(failure).toBeInstanceOf(PostgresPingTimeoutError)
      expect(double.board.releases).toStrictEqual([{ isDestroyed: true }])
      expect(jest.getTimerCount()).toBe(0)
    })

    /** An abort while the statement runs destroys the client. */
    it('destroys the client when aborted while the statement runs', async () => {
      // Scenario: an abort mid-ping never returns a connection of unknown state to the pool.
      const { double, pool, controller, context } = harness()
      double.queueConnect({ kind: 'client', client: silentClient(double) })
      const outcome = pingPool(pool, context).catch((error: unknown) => error)
      await jest.advanceTimersByTimeAsync(10)

      controller.abort(new Error('caller gave up'))

      expect(await outcome).toBeInstanceOf(PostgresPingTimeoutError)
      expect(double.board.releases).toStrictEqual([{ isDestroyed: true }])
      expect(jest.getTimerCount()).toBe(0)
    })
  })
})
