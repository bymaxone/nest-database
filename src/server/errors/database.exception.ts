/**
 * The one exception class of the library.
 *
 * Layer: error. It carries the family's envelope, `{ error: { code, message, details } }`, as its
 * response body, and keeps the original error on `cause`, which a logger reads and the serialiser
 * does not write.
 */
import { HttpException, HttpStatus } from '@nestjs/common'

import { DATABASE_ERROR_MESSAGES, DATABASE_ERROR_STATUS } from './database-error-codes'

import type { DatabaseErrorCode } from './database-error-codes'

/**
 * An error raised by the library, identified by a `database.*` code.
 *
 * `details` is serialised verbatim into the response, so it is held to the allowlist of keys of
 * `DatabaseExceptionDetails`; it never carries a connection string, a host, a port, a user name, a
 * database name, statement text, a server message or any part of the original error.
 */
export class DatabaseException extends HttpException {
  /** The `database.*` code of the error. */
  readonly code: DatabaseErrorCode

  /** The allowlisted details given to the constructor, or `null` when there were none. */
  readonly details: Record<string, unknown> | null

  /**
   * Builds the exception.
   *
   * @param code - The catalog code; it selects the default message and the default status.
   * @param details - Allowlisted context, held as given and written into the response body.
   * @param statusCode - An HTTP status that replaces the one the code maps to.
   * @param options - `cause` keeps the original error for logs; it is never serialised.
   */
  constructor(
    code: DatabaseErrorCode,
    details?: Record<string, unknown>,
    statusCode?: HttpStatus,
    options?: {
      /** The original error, kept for logs and never serialised. */
      cause?: unknown
    }
  ) {
    super(
      {
        error: {
          code,
          message: DATABASE_ERROR_MESSAGES.get(code) ?? 'Database error',
          details: details ?? null
        }
      },
      statusCode ?? DATABASE_ERROR_STATUS.get(code) ?? HttpStatus.INTERNAL_SERVER_ERROR,
      options
    )
    this.code = code
    this.details = details ?? null
  }
}
