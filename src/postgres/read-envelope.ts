/**
 * The executor every PostgreSQL admin read runs through.
 *
 * Layer: driver integration. {@link runInReadEnvelope} takes one connection of the admin pool,
 * runs a read between the statements of the read envelope (a read-only transaction with
 * transaction-local limits), and bounds the read in time on the client as well as on the server.
 * It receives the admin pool and nothing else, so a read cannot reach the application pool.
 *
 * The server's own limits end a read with SQLSTATE `57014` (`statement_timeout`) or `55P03`
 * (`lock_timeout`), which become `database.read_timeout`. The client's deadline, set a grace
 * period after the server's, and the caller's abort destroy the connection: a connection whose
 * state is unknown never returns to the pool. `pg` is imported as a type only.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  READ_ENVELOPE_BEGIN,
  READ_ENVELOPE_COMMIT,
  READ_ENVELOPE_ROLLBACK,
  READ_ENVELOPE_SET_LIMITS
} from './sql/read-envelope.sql'

import type { DatabaseReadContext } from '@bymax-one/nest-database'
import type { Pool, PoolClient } from 'pg'

/**
 * How long after the server's own time limit the client's deadline fires, in milliseconds.
 *
 * It is the largest `deadlineGraceMs` the admin options allow. The adapter receives only
 * `DatabaseReadContext.timeoutMs`, so it cannot know the grace the service chose; using the
 * largest guarantees the server never ends the session before the client's deadline would have
 * destroyed the connection.
 */
export const ENVELOPE_DEADLINE_GRACE_MS = 5000

/** The longest `lock_timeout` of an admin read, in milliseconds. */
const MAX_LOCK_TIMEOUT_MS = 1000

/** SQLSTATE `query_canceled`: the envelope's `statement_timeout` expired. */
const QUERY_CANCELED = '57014'

/** SQLSTATE `lock_not_available`: the envelope's `lock_timeout` expired. */
const LOCK_NOT_AVAILABLE = '55P03'

/** What ended a wait before the awaited work did. */
interface Interruption {
  readonly isInterrupted: true
  /** The rejection reason to give the caller. */
  readonly error: unknown
}

/** What the awaited work produced, when nothing interrupted it. */
interface Completion<V> {
  readonly isInterrupted: false
  readonly value: V
}

/** Something that can end a wait, and the means to stop it. */
interface Interrupter {
  /** Settles with the interruption, never rejects. */
  readonly interruption: Promise<Interruption>
  /** Removes the timer or the listener. Safe to call more than once. */
  readonly dispose: () => void
}

/** What the statements of one read produced: its value, or its failure after the rollback. */
type Exchange<T> =
  | { readonly isFailed: false; readonly value: T }
  | { readonly isFailed: true; readonly error: unknown; readonly isRolledBack: boolean }

/**
 * Reads the SQLSTATE of an error without ever throwing.
 *
 * @param error - Any value a driver call rejected with.
 * @returns The string `code` of an object, or `null` when it has none or reading it throws.
 */
export function sqlStateOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) {
    return null
  }
  try {
    const code: unknown = Reflect.get(error, 'code')
    return typeof code === 'string' ? code : null
  } catch {
    return null
  }
}

/**
 * Builds an interrupter that fires after a delay.
 *
 * @param delayMs - The delay in milliseconds.
 * @param makeError - Builds the rejection reason when the timer fires.
 * @returns The interrupter; its timer is cleared by `dispose`.
 */
function afterDelay(delayMs: number, makeError: () => unknown): Interrupter {
  const { promise, resolve } = Promise.withResolvers<Interruption>()
  const timer = setTimeout(() => {
    resolve({ isInterrupted: true, error: makeError() })
  }, delayMs)
  return {
    interruption: promise,
    dispose: (): void => {
      clearTimeout(timer)
    }
  }
}

/**
 * Builds an interrupter that fires when a signal aborts.
 *
 * @param signal - The caller's signal; it must not be aborted yet.
 * @returns The interrupter; its listener is removed by `dispose`.
 */
function onAbort(signal: AbortSignal): Interrupter {
  const { promise, resolve } = Promise.withResolvers<Interruption>()
  const listener = (): void => {
    resolve({ isInterrupted: true, error: signal.reason })
  }
  signal.addEventListener('abort', listener)
  return {
    interruption: promise,
    dispose: (): void => {
      signal.removeEventListener('abort', listener)
    }
  }
}

/**
 * Waits for a task, or for the first of two interruptions, and stops the one that did not fire.
 *
 * @param task - The awaited work.
 * @param limit - The time limit of this wait.
 * @param abort - The caller's abort, shared by every wait of a read.
 * @returns The task's value, or the interruption that came first. A task that rejects rejects.
 */
async function waitFor<V>(
  task: Promise<V>,
  limit: Interrupter,
  abort: Interrupter
): Promise<Completion<V> | Interruption> {
  try {
    const done = task.then((value): Completion<V> => ({ isInterrupted: false, value }))
    return await Promise.race([done, limit.interruption, abort.interruption])
  } finally {
    limit.dispose()
  }
}

/**
 * Sends `ROLLBACK` and reports whether it succeeded.
 *
 * @param client - The connection inside the failed transaction.
 * @returns `true` when the server acknowledged the rollback.
 */
async function rollBack(client: PoolClient): Promise<boolean> {
  try {
    await client.query(READ_ENVELOPE_ROLLBACK)
    return true
  } catch {
    return false
  }
}

/**
 * Runs the statements of one read on a connection: begin, limits, the read, commit.
 *
 * It never rejects. A failure is rolled back and reported in the result, so the caller decides
 * whether the connection is still fit to return to the pool.
 *
 * @param client - The admin connection.
 * @param timeoutMs - The read's time limit; the server's three limits derive from it.
 * @param read - The read itself.
 * @returns The value, or the failure and whether the rollback succeeded.
 */
async function exchange<T>(
  client: PoolClient,
  timeoutMs: number,
  read: (client: PoolClient) => Promise<T>
): Promise<Exchange<T>> {
  try {
    await client.query(READ_ENVELOPE_BEGIN)
    await client.query(READ_ENVELOPE_SET_LIMITS, [
      String(timeoutMs),
      String(Math.min(timeoutMs, MAX_LOCK_TIMEOUT_MS)),
      String(timeoutMs + ENVELOPE_DEADLINE_GRACE_MS)
    ])
    const value = await read(client)
    await client.query(READ_ENVELOPE_COMMIT)
    return { isFailed: false, value }
  } catch (error) {
    return { isFailed: true, error, isRolledBack: await rollBack(client) }
  }
}

/**
 * Turns the server's own time limits into the library's error; any other failure is untouched.
 *
 * @param error - What the read rejected with.
 * @returns `database.read_timeout` with the driver error on `cause` for SQLSTATE `57014` and
 * `55P03`; the same value otherwise, so a `DatabaseException` and an outage pass through.
 */
function translateServerLimit(error: unknown): unknown {
  const state = sqlStateOf(error)
  if (state === QUERY_CANCELED || state === LOCK_NOT_AVAILABLE) {
    return new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT, undefined, undefined, {
      cause: error
    })
  }
  return error
}

/**
 * Takes one connection of the admin pool, bounded by the read's time and the caller's abort.
 *
 * A connection that arrives after the wait ended is released at once and never kept.
 *
 * @param pool - The admin pool.
 * @param timeoutMs - How long to wait for a connection.
 * @param abort - The caller's abort.
 * @returns The connection.
 * @throws DatabaseException `database.admin_busy` when none became free in time; the abort's
 * reason when the caller aborted; the driver's error when the pool failed.
 */
async function acquire(pool: Pool, timeoutMs: number, abort: Interrupter): Promise<PoolClient> {
  const connecting = pool.connect()
  const acquired = await waitFor(
    connecting,
    afterDelay(timeoutMs, () => new DatabaseException(DATABASE_ERROR_CODES.ADMIN_BUSY)),
    abort
  )
  if (acquired.isInterrupted) {
    connecting.then(
      (late) => {
        late.release()
      },
      () => undefined
    )
    throw acquired.error
  }
  return acquired.value
}

/**
 * Absorbs an `error` event of a checked-out connection.
 *
 * The pool removes its own listener while a connection is checked out, and the driver emits
 * `error` on the client when the socket drops; with no listener that event would be thrown as an
 * uncaught exception. The statement in flight already rejects with the same error, and a
 * connection that lost its socket cannot roll back, so the envelope destroys it.
 */
function absorbClientError(): void {
  // The statement in flight carries the error; the event adds nothing to it.
}

/**
 * Returns a connection to the pool, or destroys it, after taking off the envelope's listener so
 * the pool's own listener is the only one left.
 *
 * @param client - The connection the envelope checked out.
 * @param shouldDestroy - True to destroy the connection instead of returning it.
 */
function giveBack(client: PoolClient, shouldDestroy: boolean): void {
  client.removeListener('error', absorbClientError)
  client.release(shouldDestroy)
}

/**
 * Runs one admin read inside the read envelope, on one connection of the admin pool.
 *
 * The statements go out one at a time, never as one multi-statement string: BEGIN, the limits,
 * the read, COMMIT. A failure is rolled back and the original error is thrown by identity, except
 * the server's own time limits (SQLSTATE `57014`, `55P03`), which become `database.read_timeout`.
 * The connection is destroyed instead of returned when the rollback fails, when the caller aborts
 * and when the client's deadline passes; every timer and listener is removed on every path. An
 * `error` event of the connection while it is checked out is absorbed, never thrown.
 *
 * @param pool - The admin pool. The application pool never reaches this function.
 * @param context - The read's time limit and abort signal.
 * @param read - The read, given the connection it must use.
 * @returns What `read` resolved with.
 * @throws The signal's reason when it aborted; `database.admin_busy` when no connection became
 * free within `context.timeoutMs`; `database.read_timeout` for a time limit of the server or of
 * the client; any other error `read` or the driver raised, unchanged.
 */
export async function runInReadEnvelope<T>(
  pool: Pool,
  context: DatabaseReadContext,
  read: (client: PoolClient) => Promise<T>
): Promise<T> {
  context.signal.throwIfAborted()
  const abort = onAbort(context.signal)
  try {
    const client = await acquire(pool, context.timeoutMs, abort)
    client.on('error', absorbClientError)
    const deadline = afterDelay(
      context.timeoutMs + ENVELOPE_DEADLINE_GRACE_MS,
      () => new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT)
    )
    const outcome = await waitFor(exchange(client, context.timeoutMs, read), deadline, abort)
    if (outcome.isInterrupted) {
      giveBack(client, true)
      throw outcome.error
    }
    const result = outcome.value
    if (result.isFailed) {
      giveBack(client, !result.isRolledBack)
      throw translateServerLimit(result.error)
    }
    giveBack(client, false)
    return result.value
  } finally {
    abort.dispose()
  }
}
