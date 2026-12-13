/**
 * The translation of whatever an admin read threw, and the outcome it is counted under.
 *
 * Layer: service support. The rules are those of the error step of the read pipeline: the caller's
 * own abort and a `DatabaseException` pass through by identity, the client deadline becomes
 * `database.read_timeout`, an outage becomes `database.unavailable`, and anything else becomes
 * `database.admin_read_failed` with the original on `cause` and nothing of it in the message or
 * the `details`.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import type { ReadDeadline } from '../utils/deadline'
import type { DatabaseAdminReadOutcome, DatabaseService } from '@bymax-one/nest-database'

/** What the translation needs to know about the read that failed. */
export interface AdminErrorContext {
  /** The registered connection the read addressed. */
  readonly connection: string
  /** The deadline of the read, which says whether the caller or the timer stopped it. */
  readonly deadline: Pick<ReadDeadline, 'isCallerAbort' | 'isDeadlineReached' | 'signal'>
  /** Asked whether the error is an outage of the connection. */
  readonly databaseService: Pick<DatabaseService, 'toUnavailable'>
}

/**
 * Translates what a read threw.
 *
 * @param error - Whatever the reader, or the deadline, threw.
 * @param context - The connection, the deadline and the service that recognises an outage.
 * @returns The value to throw: the caller's abort reason when the caller aborted; `error` itself
 *   when it is a `DatabaseException`; `database.read_timeout` when the client deadline was reached;
 *   `database.unavailable` for an outage; `database.admin_read_failed` otherwise.
 */
export function translateAdminError(error: unknown, context: AdminErrorContext): unknown {
  const { connection, deadline, databaseService } = context
  if (deadline.isCallerAbort()) {
    return deadline.signal.reason
  }
  if (error instanceof DatabaseException) {
    return error
  }
  if (deadline.isDeadlineReached()) {
    return new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT, { connection }, undefined, {
      cause: error
    })
  }
  return (
    databaseService.toUnavailable(error, connection) ??
    new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED, { connection }, undefined, {
      cause: error
    })
  )
}

/**
 * Maps what a failed read threw to the outcome it is counted under.
 *
 * @param error - The value the read rejects with, after translation.
 * @param isCallerAbort - Whether the caller's own abort stopped the read.
 * @returns `timeout` for `database.read_timeout`, `busy` for `database.admin_busy`, `unavailable`
 *   for `database.unavailable`, and `error` for every other rejection, a caller's abort and
 *   `database.not_ready` included.
 */
export function toReadOutcome(error: unknown, isCallerAbort: boolean): DatabaseAdminReadOutcome {
  if (isCallerAbort || !(error instanceof DatabaseException)) {
    return 'error'
  }
  switch (error.code) {
    case DATABASE_ERROR_CODES.READ_TIMEOUT:
      return 'timeout'
    case DATABASE_ERROR_CODES.ADMIN_BUSY:
      return 'busy'
    case DATABASE_ERROR_CODES.UNAVAILABLE:
      return 'unavailable'
    default:
      return 'error'
  }
}
