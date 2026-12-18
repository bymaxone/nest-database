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
 * period after the server's, and the caller's abort cancel the statement on the server, through the
 * protocol's cancel request, and destroy the connection: a connection whose state is unknown never
 * returns to the pool. `pg` is imported as a type only.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { giveBackClient, holdClient } from './held-client'
import { afterDelay, onAbort, waitFor } from './interrupters'
import { cancelOnServer } from './server-cancel'
import {
  READ_ENVELOPE_BEGIN,
  READ_ENVELOPE_COMMIT,
  READ_ENVELOPE_ROLLBACK,
  READ_ENVELOPE_SET_LIMITS
} from './sql/read-envelope.sql'

import type { Interrupter } from './interrupters'
import type { CancelOutcome } from './server-cancel'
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

/** SQLSTATE `insufficient_privilege`: on a connection attempt, the role holds no `CONNECT`. */
const INSUFFICIENT_PRIVILEGE = '42501'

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
 * Keeps a refused connection apart from a refused statement.
 *
 * A role without `CONNECT` on the database is refused when it connects, with the SQLSTATE that a
 * statement the role may not run is refused with. The reads turn that SQLSTATE into
 * `not_available`, which is right for a statement and wrong here: a role that cannot connect has
 * no read to be unavailable, so its failure is an admin read failure.
 *
 * @param error - What the pool's `connect` rejected with.
 * @returns `database.admin_read_failed` with the driver error on `cause` for SQLSTATE `42501`; the
 * error itself otherwise, so the service can classify it.
 */
function connectFailure(error: unknown): unknown {
  return sqlStateOf(error) === INSUFFICIENT_PRIVILEGE
    ? new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED, undefined, undefined, {
        cause: error
      })
    : error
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
 * reason when the caller aborted; `database.admin_read_failed` when the server refused the role
 * (SQLSTATE `42501`); the driver's error when the pool failed otherwise.
 */
async function acquire(pool: Pool, timeoutMs: number, abort: Interrupter): Promise<PoolClient> {
  const connecting = pool.connect().catch((error: unknown): never => {
    throw connectFailure(error)
  })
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
 * Reports a cancel the server was not asked to send, once the read was cut short.
 *
 * A callback that throws is absorbed: it must never replace the abort or deadline error the read
 * rejects with. Nothing is reported for a cancel that was sent.
 *
 * @param context - The read's context; its `onCancelNotSent` is called when set.
 * @param outcome - What became of the cancel.
 */
function reportUnsentCancel(context: DatabaseReadContext, outcome: CancelOutcome): void {
  if (outcome === 'sent') {
    return
  }
  try {
    context.onCancelNotSent?.(outcome)
  } catch {
    // A reporter that fails changes nothing about how the read ends.
  }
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
    holdClient(client)
    const deadline = afterDelay(
      context.timeoutMs + ENVELOPE_DEADLINE_GRACE_MS,
      () => new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT)
    )
    const outcome = await waitFor(exchange(client, context.timeoutMs, read), deadline, abort)
    if (outcome.isInterrupted) {
      // Destroying the socket does not stop a running statement: ask the server to.
      reportUnsentCancel(
        context,
        cancelOnServer(client, (): void => {
          reportUnsentCancel(context, 'failed')
        })
      )
      giveBackClient(client, true)
      throw outcome.error
    }
    const result = outcome.value
    if (result.isFailed) {
      giveBackClient(client, !result.isRolledBack)
      throw translateServerLimit(result.error)
    }
    giveBackClient(client, false)
    return result.value
  } finally {
    abort.dispose()
  }
}
