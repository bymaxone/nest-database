/**
 * Unit tests for the read envelope executor.
 *
 * Layer: unit.
 * Goal: every admin read goes out as BEGIN, the limits, the read and COMMIT on one connection of
 * the admin pool, with the limits as bind values; a failure is rolled back and rethrown by
 * identity, except the server's own time limits; a connection whose state is unknown is destroyed
 * (failed rollback, deadline, abort); and no timer or listener outlives the read.
 * Mocks: the `pg` double stands in for the admin pool; time is Jest's fake clock.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { PoolDouble } from '../../test/doubles/pg.double'
import { asClientDouble, asPool } from '../../test/support/casts'
import { createCancelFixture } from '../../test/support/fake-cancel-connection'
import { ENVELOPE_DEADLINE_GRACE_MS, runInReadEnvelope, sqlStateOf } from './read-envelope'
import { CANCEL_SETTLE_MS } from './server-cancel'
import {
  READ_ENVELOPE_BEGIN,
  READ_ENVELOPE_COMMIT,
  READ_ENVELOPE_ROLLBACK,
  READ_ENVELOPE_SET_LIMITS
} from './sql/read-envelope.sql'

import type { ClientDouble } from '../../test/doubles/pg.double'
import type { DatabaseCancelNotSentReason, DatabaseReadContext } from '@bymax-one/nest-database'
import type { Pool, PoolClient } from 'pg'

/** The text of the read these tests run inside the envelope. */
const READ_TEXT = 'SELECT 1 AS probe'

/** What a read function does with its connection. */
type Read<T> = (client: PoolClient) => Promise<T>

/** The default time limit of a read, as the service gives it. */
const TIMEOUT_MS = 30000

/** A pool double and the same object typed as the driver's pool. */
interface Harness {
  readonly double: PoolDouble
  readonly pool: Pool
}

/**
 * Builds an admin pool double.
 *
 * @returns The double and its driver-typed view.
 */
function harness(): Harness {
  const double = new PoolDouble()
  return { double, pool: asPool(double) }
}

/**
 * Builds a read context.
 *
 * @param timeoutMs - The read's time limit.
 * @param signal - The caller's signal; a fresh one that never aborts when omitted.
 * @returns The context.
 */
function contextOf(
  timeoutMs: number = TIMEOUT_MS,
  signal: AbortSignal = new AbortController().signal
): DatabaseReadContext {
  return { timeoutMs, signal }
}

/**
 * The statement texts a pool's clients received, in order.
 *
 * @param double - The pool double.
 * @returns The texts.
 */
function textsOf(double: PoolDouble): string[] {
  return double.board.statements.map((statement) => statement.text)
}

/**
 * A read that sends one statement and returns a value.
 *
 * @param value - What the read resolves with.
 * @returns The read.
 */
function probe<T>(value: T): Read<T> {
  return async (client) => {
    await client.query(READ_TEXT)
    return value
  }
}

/**
 * Turns a promise into one that never rejects, so a test can advance the clock first and look at
 * the outcome afterwards.
 *
 * @param promise - The promise of a read.
 * @returns A promise of how it ended.
 */
function settle<T>(
  promise: Promise<T>
): Promise<{ readonly value: T } | { readonly rejection: unknown }> {
  return promise.then(
    (value) => ({ value }),
    (rejection: unknown) => ({ rejection })
  )
}

/**
 * Builds an error that carries a SQLSTATE, as the driver's errors do.
 *
 * @param code - The SQLSTATE.
 * @returns The error.
 */
function stateError(code: string): Error {
  return Object.assign(new Error(`failed with ${code}`), { code })
}

describe('runInReadEnvelope', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] })
  })

  afterEach(() => {
    // Scenario: whatever the outcome, no timer of the executor stays pending.
    expect(jest.getTimerCount()).toBe(0)
    jest.useRealTimers()
  })

  describe('a successful read', () => {
    it.each([
      [30000, ['30000', '1000', '35000']],
      [500, ['500', '500', '5500']],
      [1000, ['1000', '1000', '6000']]
    ])('sends the four steps with the limits of a %d ms read', async (timeoutMs, limits) => {
      // Scenario: BEGIN, the limits as text (the smaller of the time and 1000 for the lock), the
      // read, COMMIT; the connection goes back to the pool undestroyed.
      const { double, pool } = harness()
      const value = await runInReadEnvelope(pool, contextOf(timeoutMs), probe('rows'))

      expect(value).toBe('rows')
      expect(double.board.statements).toEqual([
        { text: READ_ENVELOPE_BEGIN, values: undefined },
        { text: READ_ENVELOPE_SET_LIMITS, values: limits },
        { text: READ_TEXT, values: undefined },
        { text: READ_ENVELOPE_COMMIT, values: undefined }
      ])
      expect(double.board.releases).toEqual([{ isDestroyed: false }])
      expect(double.connectCalls).toBe(1)
    })

    it('sets no limit at session level', async () => {
      // Scenario: nothing but the transaction-local `set_config` carries a limit, which keeps the
      // envelope correct behind a transaction-mode pooler.
      const { double, pool } = harness()

      await runInReadEnvelope(pool, contextOf(), probe(1))

      expect(textsOf(double).filter((text) => text.startsWith('SET'))).toEqual([])
      expect(textsOf(double)).not.toContain('SET statement_timeout')
    })

    it('runs the read on the connection the envelope opened', async () => {
      // Scenario: BEGIN and the read share one connection, or the transaction would cover nothing.
      const { double, pool } = harness()
      const client = double.createClient()
      double.queueConnect({ kind: 'client', client })
      const seen: PoolClient[] = []

      await runInReadEnvelope(pool, contextOf(), (given) => {
        seen.push(given)
        return Promise.resolve(null)
      })

      expect(seen).toEqual([client])
    })

    it('adds the grace to the server limit and not to the lock limit', () => {
      // Scenario: the grace is the largest `deadlineGraceMs` the admin options allow.
      expect(ENVELOPE_DEADLINE_GRACE_MS).toBe(5000)
    })
  })

  describe('a failing read', () => {
    it('rolls back and rethrows the error by identity', async () => {
      // Scenario: the read fails with an error of no special class; ROLLBACK follows the read, no
      // COMMIT is sent, and the connection is returned undestroyed.
      const { double, pool } = harness()
      const failure = stateError('40001')

      const outcome = await settle(
        runInReadEnvelope(pool, contextOf(), async (client) => {
          await client.query(READ_TEXT)
          throw failure
        })
      )

      expect(outcome).toEqual({ rejection: failure })
      expect((outcome as { rejection: unknown }).rejection).toBe(failure)
      expect(textsOf(double)).toEqual([
        READ_ENVELOPE_BEGIN,
        READ_ENVELOPE_SET_LIMITS,
        READ_TEXT,
        READ_ENVELOPE_ROLLBACK
      ])
      expect(double.board.releases).toEqual([{ isDestroyed: false }])
    })

    it.each([
      ['a string', 'plain failure'],
      ['null', null],
      ['an object with a numeric code', { code: 40001 }]
    ])('rethrows %s unchanged', async (_label, thrown) => {
      // Scenario: a value that is not an error is rethrown as it came, not wrapped.
      const { pool } = harness()

      const outcome = await settle(
        runInReadEnvelope(
          pool,
          contextOf(),
          jest.fn<Promise<never>, []>().mockRejectedValue(thrown)
        )
      )

      expect((outcome as { rejection: unknown }).rejection).toBe(thrown)
    })

    it('rethrows a DatabaseException the read raised', async () => {
      // Scenario: an error of the library passes through the envelope as it is.
      const { pool } = harness()
      const failure = new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)

      const outcome = await settle(
        runInReadEnvelope(pool, contextOf(), () => Promise.reject(failure))
      )

      expect((outcome as { rejection: unknown }).rejection).toBe(failure)
    })

    it('rolls back when the read throws before returning a promise', async () => {
      // Scenario: a read that is not async and throws is rolled back like any other failure.
      const { double, pool } = harness()
      const failure = new Error('thrown at once')
      const read = (): Promise<never> => {
        throw failure
      }

      const outcome = await settle(runInReadEnvelope(pool, contextOf(), read))

      expect((outcome as { rejection: unknown }).rejection).toBe(failure)
      expect(textsOf(double).at(-1)).toBe(READ_ENVELOPE_ROLLBACK)
    })

    it.each([
      ['BEGIN', READ_ENVELOPE_BEGIN, [READ_ENVELOPE_BEGIN, READ_ENVELOPE_ROLLBACK]],
      [
        'the limits',
        READ_ENVELOPE_SET_LIMITS,
        [READ_ENVELOPE_BEGIN, READ_ENVELOPE_SET_LIMITS, READ_ENVELOPE_ROLLBACK]
      ],
      [
        'COMMIT',
        READ_ENVELOPE_COMMIT,
        [
          READ_ENVELOPE_BEGIN,
          READ_ENVELOPE_SET_LIMITS,
          READ_TEXT,
          READ_ENVELOPE_COMMIT,
          READ_ENVELOPE_ROLLBACK
        ]
      ]
    ])('rolls back when %s fails', async (_label, failing, expected) => {
      // Scenario: any error before the commit completed is followed by a rollback.
      const { double, pool } = harness()
      const failure = stateError('08006')
      double.scriptStatement(failing, { error: failure })

      const outcome = await settle(runInReadEnvelope(pool, contextOf(), probe(1)))

      expect((outcome as { rejection: unknown }).rejection).toBe(failure)
      expect(textsOf(double)).toEqual(expected)
      expect(double.board.releases).toEqual([{ isDestroyed: false }])
    })

    it('destroys the connection when the rollback fails', async () => {
      // Scenario: a connection that cannot roll back is in an unknown state and never returns to
      // the pool; the read's own error, not the rollback's, reaches the caller.
      const { double, pool } = harness()
      const failure = new Error('read failed')
      double.scriptStatement(READ_ENVELOPE_ROLLBACK, { error: new Error('rollback failed') })

      const outcome = await settle(
        runInReadEnvelope(pool, contextOf(), () => Promise.reject(failure))
      )

      expect((outcome as { rejection: unknown }).rejection).toBe(failure)
      expect(double.board.releases).toEqual([{ isDestroyed: true }])
    })
  })

  describe('the server time limits', () => {
    it.each([
      ['57014', 'statement_timeout'],
      ['55P03', 'lock_timeout']
    ])('turns SQLSTATE %s (%s) into database.read_timeout', async (code) => {
      // Scenario: a limit the envelope itself set ended the read; the driver error rides on
      // `cause`, and the connection is returned after a clean rollback.
      const { double, pool } = harness()
      const failure = stateError(code)
      double.scriptStatement(READ_TEXT, { error: failure })

      const outcome = await settle(runInReadEnvelope(pool, contextOf(), probe(1)))

      const rejection = (outcome as { rejection: unknown }).rejection
      expect(rejection).toBeInstanceOf(DatabaseException)
      expect((rejection as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
      expect((rejection as DatabaseException).cause).toBe(failure)
      expect((rejection as DatabaseException).details).toBeNull()
      expect(double.board.releases).toEqual([{ isDestroyed: false }])
    })

    it.each(['57015', '55P02', '40001', '40P01', '42501', '57P01', ''])(
      'does not touch SQLSTATE %p',
      async (code) => {
        // Scenario: only the two limits the envelope sets are translated; the neighbouring codes
        // and a recovery-conflict cancellation reach the service as they are.
        const { double, pool } = harness()
        const failure = stateError(code)
        double.scriptStatement(READ_TEXT, { error: failure })

        const outcome = await settle(runInReadEnvelope(pool, contextOf(), probe(1)))

        expect((outcome as { rejection: unknown }).rejection).toBe(failure)
      }
    )
  })

  describe('acquiring the connection', () => {
    it('rejects with admin_busy when no connection is free in time', async () => {
      // Scenario: the pool hands out nothing within `timeoutMs`; the read fails at that instant,
      // not before, and sends nothing.
      const { double, pool } = harness()
      double.queueConnect({ kind: 'client', delayMs: TIMEOUT_MS + 10000 })
      const result = settle(runInReadEnvelope(pool, contextOf(), probe(1)))
      let isSettled = false
      void result.then(() => {
        isSettled = true
      })

      await jest.advanceTimersByTimeAsync(TIMEOUT_MS - 1)
      expect(isSettled).toBe(false)
      await jest.advanceTimersByTimeAsync(1)
      const outcome = await result

      const rejection = (outcome as { rejection: unknown }).rejection
      expect(rejection).toBeInstanceOf(DatabaseException)
      expect((rejection as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_BUSY)
      expect(double.board.statements).toEqual([])

      // The client that arrives later goes back to the pool and is not destroyed.
      await jest.advanceTimersByTimeAsync(10000)
      expect(double.board.releases).toEqual([{ isDestroyed: false }])
    })

    it('swallows a pool failure that arrives after the wait ended', async () => {
      // Scenario: the late `connect` rejects; nobody is listening any more, and the rejection must
      // not surface as an unhandled one.
      const { double, pool } = harness()
      double.queueConnect({ kind: 'error', error: new Error('late failure'), delayMs: 40000 })
      const unhandled: unknown[] = []
      const record = (reason: unknown): void => {
        unhandled.push(reason)
      }
      process.on('unhandledRejection', record)
      try {
        const result = settle(runInReadEnvelope(pool, contextOf(), probe(1)))
        await jest.advanceTimersByTimeAsync(TIMEOUT_MS)
        await result
        await jest.advanceTimersByTimeAsync(10000)
        await new Promise<void>((resolve) => {
          setImmediate(resolve)
        })
      } finally {
        process.off('unhandledRejection', record)
      }

      expect(unhandled).toEqual([])
    })

    it('rethrows the pool error by identity', async () => {
      // Scenario: the pool's own failure (a refused connection, an ended pool) reaches the
      // caller untouched, so the service can classify it; no release happens.
      const { double, pool } = harness()
      const failure = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })
      double.queueConnect({ kind: 'error', error: failure })

      const outcome = await settle(runInReadEnvelope(pool, contextOf(), probe(1)))

      expect((outcome as { rejection: unknown }).rejection).toBe(failure)
      expect(double.board.releases).toEqual([])
    })

    it('turns a refusal of the role at connect time into admin_read_failed', async () => {
      // Scenario: a role without CONNECT is refused with SQLSTATE 42501 while connecting. The reads
      // map that SQLSTATE to not_available when a statement raises it, so the executor must not
      // hand it over as it is: no read ran, and the failure is an admin read failure with the
      // driver error on `cause` and nothing of it in `details`.
      const { double, pool } = harness()
      const failure = stateError('42501')
      double.queueConnect({ kind: 'error', error: failure })

      const outcome = await settle(runInReadEnvelope(pool, contextOf(), probe(1)))

      const rejection = (outcome as { rejection: unknown }).rejection
      expect(rejection).toBeInstanceOf(DatabaseException)
      expect((rejection as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
      expect((rejection as DatabaseException).cause).toBe(failure)
      expect((rejection as DatabaseException).details).toBeNull()
      expect(double.board.statements).toEqual([])
      expect(double.board.releases).toEqual([])
    })

    it('rejects before taking a connection when the signal is already aborted', async () => {
      // Scenario: the caller stopped waiting before the read began; nothing is sent and no
      // connection is taken.
      const { double, pool } = harness()
      const reason = new Error('caller left')
      const outcome = await settle(
        runInReadEnvelope(pool, contextOf(TIMEOUT_MS, AbortSignal.abort(reason)), probe(1))
      )

      expect((outcome as { rejection: unknown }).rejection).toBe(reason)
      expect(double.connectCalls).toBe(0)
      expect(double.board.statements).toEqual([])
    })

    it('rejects with the signal reason when the caller aborts while waiting', async () => {
      // Scenario: the abort ends the wait at once; the client that arrives later is returned to
      // the pool, not destroyed and not kept.
      const { double, pool } = harness()
      double.queueConnect({ kind: 'client', delayMs: 5000 })
      const controller = new AbortController()
      const reason = new Error('caller left')
      const result = settle(
        runInReadEnvelope(pool, contextOf(TIMEOUT_MS, controller.signal), probe(1))
      )

      await jest.advanceTimersByTimeAsync(1000)
      controller.abort(reason)
      const outcome = await result

      expect((outcome as { rejection: unknown }).rejection).toBe(reason)
      expect(double.board.statements).toEqual([])
      await jest.advanceTimersByTimeAsync(5000)
      expect(double.board.releases).toEqual([{ isDestroyed: false }])
    })
  })

  describe('the cancel on the server', () => {
    /**
     * Opens a read whose connection carries the fake driver connection of the cancel fixture.
     *
     * @param signal - The caller's signal.
     * @returns The pool double, the fixture and the settled read.
     */
    function cancellable(signal: AbortSignal): {
      readonly double: PoolDouble
      readonly fixture: ReturnType<typeof createCancelFixture>
      readonly result: ReturnType<typeof settle>
      readonly pending: PromiseWithResolvers<null>
    } {
      const { double, pool } = harness()
      const fixture = createCancelFixture()
      const client = double.createClient()
      Object.assign(client, {
        connection: Reflect.get(fixture.client, 'connection'),
        processID: 4242,
        secretKey: 99,
        host: 'db.example.test',
        port: 5432
      })
      double.queueConnect({ kind: 'client', client })
      const pending = Promise.withResolvers<null>()
      const result = settle(
        runInReadEnvelope(pool, contextOf(TIMEOUT_MS, signal), () => pending.promise)
      )
      return { double, fixture, result, pending }
    }

    it('sends the cancel request when the caller aborts, before the connection is destroyed', async () => {
      // Scenario: destroying the socket leaves the statement running on the server; the cancel
      // request is what stops it.
      const controller = new AbortController()
      const { double, fixture, result, pending } = cancellable(controller.signal)
      await jest.advanceTimersByTimeAsync(1)

      controller.abort(new Error('caller left'))
      await result
      await jest.advanceTimersByTimeAsync(0)

      expect(fixture.connections).toHaveLength(1)
      expect(fixture.connections[0]?.calls.map((call) => call.method)).toStrictEqual([
        'connect',
        'cancel'
      ])
      expect(double.board.releases).toEqual([{ isDestroyed: true }])
      pending.resolve(null)
    })

    it('sends the cancel request when the client deadline passes', async () => {
      // Scenario: the deadline ends the wait; the statement is stopped on the server too.
      const { fixture, result, pending } = cancellable(new AbortController().signal)

      await jest.advanceTimersByTimeAsync(TIMEOUT_MS + ENVELOPE_DEADLINE_GRACE_MS)
      await result

      expect(fixture.connections).toHaveLength(1)
      expect(fixture.connections[0]?.calls.map((call) => call.method)).toStrictEqual([
        'connect',
        'cancel'
      ])
      pending.resolve(null)
    })

    /**
     * Opens a read the caller aborts, on a client given `members`, with a recording callback.
     *
     * @param members - What to assign to the client; a client with no driver connection when empty.
     * @param onCancelNotSent - The callback the context carries.
     * @param reason - What the caller aborts with.
     * @returns How the read ended.
     */
    async function abortedWith(
      members: Record<string, unknown>,
      onCancelNotSent: (reason: DatabaseCancelNotSentReason) => void,
      reason: Error
    ): Promise<{ readonly value: unknown } | { readonly rejection: unknown }> {
      const { double, pool } = harness()
      const client = double.createClient()
      Object.assign(client, members)
      double.queueConnect({ kind: 'client', client })
      const controller = new AbortController()
      const result = settle(
        runInReadEnvelope(
          pool,
          { ...contextOf(TIMEOUT_MS, controller.signal), onCancelNotSent },
          () => new Promise<null>(() => undefined)
        )
      )
      await jest.advanceTimersByTimeAsync(1)
      controller.abort(reason)
      return result
    }

    it.each([
      ['unsupported', { processID: '1' }],
      ['failed', {}]
    ] as const)('reports %s when no cancel could be sent', async (expected, members) => {
      // Scenario: the statement keeps running on the server and the host is told so.
      const onCancelNotSent = jest.fn()
      const reason = new Error('caller left')
      const fixture = createCancelFixture()
      const connection = Reflect.get(fixture.client, 'connection') as unknown
      const given = expected === 'unsupported' ? { ...members, connection } : members

      const outcome = await abortedWith(given, onCancelNotSent, reason)

      expect(outcome).toEqual({ rejection: reason })
      expect(onCancelNotSent).toHaveBeenCalledTimes(1)
      expect(onCancelNotSent).toHaveBeenCalledWith(expected)
    })

    it('reports failed when the cancel connection fails before the request was written', async () => {
      // Scenario: the cancel was started, then refused; the statement keeps running on the server.
      const onCancelNotSent = jest.fn()
      const fixture = createCancelFixture({ isConnectHung: true })
      const reason = new Error('caller left')

      const outcome = await abortedWith(
        {
          connection: Reflect.get(fixture.client, 'connection'),
          processID: 1,
          secretKey: 1,
          host: 'db.example.test',
          port: 5432
        },
        onCancelNotSent,
        reason
      )
      fixture.connections[0]?.emit('error', new Error('refused'))
      await jest.advanceTimersByTimeAsync(CANCEL_SETTLE_MS)

      expect(outcome).toEqual({ rejection: reason })
      expect(onCancelNotSent).toHaveBeenCalledTimes(1)
      expect(onCancelNotSent).toHaveBeenCalledWith('failed')
    })

    it('reports nothing when the cancel was sent', async () => {
      // Scenario: a sent cancel is the ordinary path and emits no event.
      const fixture = createCancelFixture()
      const onCancelNotSent = jest.fn()

      const outcome = await abortedWith(
        {
          connection: Reflect.get(fixture.client, 'connection'),
          processID: 1,
          secretKey: 1,
          host: 'db.example.test',
          port: 5432
        },
        onCancelNotSent,
        new Error('caller left')
      )

      await jest.advanceTimersByTimeAsync(0)
      expect(outcome).toHaveProperty('rejection')
      expect(fixture.connections).toHaveLength(1)
      expect(onCancelNotSent).not.toHaveBeenCalled()
    })

    it('rejects with the original error by identity when the callback throws', async () => {
      // Scenario: a reporter that fails must not replace the abort error or leak a rejection.
      const unhandled = jest.fn()
      process.on('unhandledRejection', unhandled)
      const reason = new Error('caller left')
      const onCancelNotSent = jest.fn(() => {
        throw new Error('reporter failed')
      })

      const outcome = await abortedWith({}, onCancelNotSent, reason)
      await jest.advanceTimersByTimeAsync(0)
      process.off('unhandledRejection', unhandled)

      expect(onCancelNotSent).toHaveBeenCalledTimes(1)
      expect(outcome).toEqual({ rejection: reason })
      expect((outcome as { rejection: unknown }).rejection).toBe(reason)
      expect(unhandled).not.toHaveBeenCalled()
    })

    it('reports once when the deadline passes with no cancel to send', async () => {
      // Scenario: the client deadline, not the caller, ended the read.
      const { double, pool } = harness()
      double.queueConnect({ kind: 'client', client: double.createClient() })
      const onCancelNotSent = jest.fn()
      const result = settle(
        runInReadEnvelope(
          pool,
          { ...contextOf(), onCancelNotSent },
          () => new Promise<null>(() => undefined)
        )
      )

      await jest.advanceTimersByTimeAsync(TIMEOUT_MS + ENVELOPE_DEADLINE_GRACE_MS)
      await result

      expect(onCancelNotSent).toHaveBeenCalledTimes(1)
      expect(onCancelNotSent).toHaveBeenCalledWith('failed')
    })

    it('rejects as before when the context carries no callback', async () => {
      // Scenario: a caller outside the adapter's reader sets none.
      const reason = new Error('caller left')
      const { double, pool } = harness()
      double.queueConnect({ kind: 'client', client: double.createClient() })
      const controller = new AbortController()
      const result = settle(
        runInReadEnvelope(
          pool,
          contextOf(TIMEOUT_MS, controller.signal),
          () => new Promise<null>(() => undefined)
        )
      )
      await jest.advanceTimersByTimeAsync(1)
      controller.abort(reason)

      expect(await result).toEqual({ rejection: reason })
    })

    it('sends no cancel when the read failed on its own and was rolled back', async () => {
      // Scenario: the server already ended the statement; nothing is left to cancel.
      const { double, pool } = harness()
      const fixture = createCancelFixture()
      const client = double.createClient()
      Object.assign(client, {
        connection: Reflect.get(fixture.client, 'connection'),
        processID: 1,
        port: 1
      })
      double.queueConnect({ kind: 'client', client })

      await settle(runInReadEnvelope(pool, contextOf(), () => Promise.reject(new Error('failed'))))

      expect(fixture.connections).toHaveLength(0)
    })
  })

  describe('the read in flight', () => {
    it('destroys the connection and rejects with the signal reason on an abort', async () => {
      // Scenario: the caller aborts while the read runs; the connection is destroyed, because the
      // server may still be running the statement, and no rollback is attempted on it.
      const { double, pool } = harness()
      const controller = new AbortController()
      const reason = new Error('caller left')
      const pending = Promise.withResolvers<null>()
      const result = settle(
        runInReadEnvelope(pool, contextOf(TIMEOUT_MS, controller.signal), () => pending.promise)
      )
      await jest.advanceTimersByTimeAsync(1)

      controller.abort(reason)
      const outcome = await result

      expect((outcome as { rejection: unknown }).rejection).toBe(reason)
      expect(textsOf(double)).toEqual([READ_ENVELOPE_BEGIN, READ_ENVELOPE_SET_LIMITS])
      expect(double.board.releases).toEqual([{ isDestroyed: true }])
      pending.resolve(null)
    })

    it('destroys the connection and rejects with read_timeout at the client deadline', async () => {
      // Scenario: the read outlives the server's limit by the grace; the deadline fires exactly at
      // `timeoutMs + 5000`, not before.
      const { double, pool } = harness()
      const pending = Promise.withResolvers<null>()
      const result = settle(runInReadEnvelope(pool, contextOf(), () => pending.promise))
      let isSettled = false
      void result.then(() => {
        isSettled = true
      })

      await jest.advanceTimersByTimeAsync(TIMEOUT_MS + ENVELOPE_DEADLINE_GRACE_MS - 1)
      expect(isSettled).toBe(false)
      expect(double.board.releases).toEqual([])
      await jest.advanceTimersByTimeAsync(1)
      const outcome = await result

      const rejection = (outcome as { rejection: unknown }).rejection
      expect(rejection).toBeInstanceOf(DatabaseException)
      expect((rejection as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
      expect((rejection as DatabaseException).cause).toBeUndefined()
      expect(double.board.releases).toEqual([{ isDestroyed: true }])
      pending.resolve(null)
    })

    it('destroys the connection when the deadline passes during the rollback', async () => {
      // Scenario: the rollback hangs; the deadline still ends the read, and the connection is not
      // returned.
      const { double, pool } = harness()
      const client = double.createClient()
      const hung = Promise.withResolvers<Awaited<ReturnType<ClientDouble['query']>>>()
      const send = client.query.bind(client)
      jest
        .spyOn(client, 'query')
        .mockImplementation((text, values) =>
          text === READ_ENVELOPE_ROLLBACK ? hung.promise : send(text, values)
        )
      double.scriptStatement(READ_TEXT, { error: new Error('read failed') })
      double.queueConnect({ kind: 'client', client })
      const result = settle(runInReadEnvelope(pool, contextOf(), probe(1)))

      await jest.advanceTimersByTimeAsync(TIMEOUT_MS + ENVELOPE_DEADLINE_GRACE_MS)
      const outcome = await result

      const rejection = (outcome as { rejection: unknown }).rejection
      expect((rejection as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
      expect(double.board.releases).toEqual([{ isDestroyed: true }])
    })

    it('ignores the outcome of a read the deadline already ended', async () => {
      // Scenario: the read finally fails after the connection was destroyed; the late failure is
      // handled, releases nothing a second time and changes nothing the caller saw.
      const { double, pool } = harness()
      const pending = Promise.withResolvers<null>()
      const result = settle(runInReadEnvelope(pool, contextOf(), () => pending.promise))
      await jest.advanceTimersByTimeAsync(TIMEOUT_MS + ENVELOPE_DEADLINE_GRACE_MS)
      await result

      pending.reject(new Error('connection terminated'))
      await jest.advanceTimersByTimeAsync(1)

      expect(double.board.releases).toEqual([{ isDestroyed: true }])
    })
  })

  describe('listeners and timers', () => {
    it.each<[string, Read<number>]>([
      ['a successful read', (): Promise<number> => Promise.resolve(1)],
      ['a failing read', jest.fn<Promise<number>, []>().mockRejectedValue(new Error('failed'))]
    ])('removes the abort listener after %s', async (_label, read) => {
      // Scenario: the one listener the executor adds to the caller's signal is removed, so a
      // long-lived signal does not accumulate listeners across reads.
      const { pool } = harness()
      const signal = new AbortController().signal
      const added = jest.spyOn(signal, 'addEventListener')
      const removed = jest.spyOn(signal, 'removeEventListener')

      await settle(runInReadEnvelope(pool, contextOf(TIMEOUT_MS, signal), read))

      expect(added).toHaveBeenCalledTimes(1)
      expect(removed).toHaveBeenCalledTimes(1)
      expect(removed).toHaveBeenCalledWith('abort', added.mock.calls[0]?.[1])
    })

    it('absorbs an error event of the connection during the read and destroys it', async () => {
      // Scenario: the socket drops while a read runs. The driver emits `error` on the client and
      // rejects the statement; the event is absorbed instead of thrown, the read's error reaches
      // the caller, and the connection that cannot roll back is destroyed.
      const { double, pool } = harness()
      const dropped = new Error('Connection terminated unexpectedly')
      double.scriptStatement(READ_ENVELOPE_ROLLBACK, { error: dropped })

      const outcome = await settle(
        runInReadEnvelope(pool, contextOf(), (client) => {
          asClientDouble(client).emit('error', dropped)
          return Promise.reject(dropped)
        })
      )

      expect((outcome as { rejection: unknown }).rejection).toBe(dropped)
      expect(double.board.releases).toEqual([{ isDestroyed: true }])
    })

    it.each<[string, Read<number>]>([
      ['a successful read', (): Promise<number> => Promise.resolve(1)],
      ['a failing read', jest.fn<Promise<number>, []>().mockRejectedValue(new Error('failed'))]
    ])('takes its error listener off the connection after %s', async (_label, read) => {
      // Scenario: the listener lives only while the connection is checked out, so the pool's own
      // listener is the only one on a connection back in the pool.
      const { pool } = harness()
      let checkedOut: ClientDouble | undefined
      const outcome = await settle(
        runInReadEnvelope(pool, contextOf(), (client) => {
          checkedOut = asClientDouble(client)
          expect(checkedOut.listenerCount('error')).toBe(1)
          return read(client)
        })
      )

      expect(outcome).toBeDefined()
      expect(checkedOut?.listenerCount('error')).toBe(0)
    })

    it('takes its error listener off a connection the deadline destroyed', async () => {
      // Scenario: an interrupted read leaves no listener of the envelope on the connection.
      const { pool } = harness()
      let checkedOut: ClientDouble | undefined
      const pending = Promise.withResolvers<null>()
      const result = settle(
        runInReadEnvelope(pool, contextOf(), (client) => {
          checkedOut = asClientDouble(client)
          return pending.promise
        })
      )

      await jest.advanceTimersByTimeAsync(TIMEOUT_MS + ENVELOPE_DEADLINE_GRACE_MS)
      await result

      expect(checkedOut?.listenerCount('error')).toBe(0)
      pending.resolve(null)
    })

    it('removes the abort listener when the wait for a connection fails', async () => {
      // Scenario: a pool failure leaves no listener behind either.
      const { double, pool } = harness()
      double.queueConnect({ kind: 'error', error: new Error('refused') })
      const signal = new AbortController().signal
      const removed = jest.spyOn(signal, 'removeEventListener')

      await settle(runInReadEnvelope(pool, contextOf(TIMEOUT_MS, signal), probe(1)))

      expect(removed).toHaveBeenCalledTimes(1)
    })
  })
})

describe('sqlStateOf', () => {
  it.each([
    ['a five-character code', stateError('57014'), '57014'],
    ['an empty code', { code: '' }, '']
  ])('reads %s', (_label, error, expected) => {
    // Scenario: a string `code` is the SQLSTATE.
    expect(sqlStateOf(error)).toBe(expected)
  })

  it.each([
    ['a number code', { code: 57014 }],
    ['no code', new Error('plain')],
    ['null', null],
    ['undefined', undefined],
    ['a string', '57014'],
    ['a number', 57014]
  ])('returns null for %s', (_label, error) => {
    // Scenario: anything that is not an object with a string `code` has no SQLSTATE.
    expect(sqlStateOf(error)).toBeNull()
  })

  it('returns null when reading the code throws', () => {
    // Scenario: a hostile getter must not make the executor throw while it classifies a failure.
    const hostile = {
      get code(): string {
        throw new Error('getter failure')
      }
    }

    expect(sqlStateOf(hostile)).toBeNull()
  })
})
