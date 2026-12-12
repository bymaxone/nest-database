/**
 * Unit tests for `DatabaseException`.
 *
 * Layer: unit.
 * Goal: the status, the response envelope, the held `details` and the `cause` behave as the
 * specification states, for every code and for a value outside the catalog.
 * Mocks: none.
 */
import { HttpException, HttpStatus } from '@nestjs/common'

import {
  DATABASE_ERROR_CODES,
  DATABASE_ERROR_MESSAGES,
  DATABASE_ERROR_STATUS
} from './database-error-codes'
import { DatabaseException } from './database.exception'

import type { DatabaseErrorCode } from './database-error-codes'

/** Every code of the catalog, in order, with the message and the status the table lists. */
const CODE_TABLE: readonly (readonly [DatabaseErrorCode, string, number])[] = [
  ['database.invalid_options', 'The database options are invalid.', 500],
  [
    'database.adapter_incompatible',
    'The database adapter was built for another contract version.',
    500
  ],
  ['database.driver_missing', 'The database driver is not installed.', 500],
  ['database.connection_not_found', 'No database connection is registered under that name.', 404],
  ['database.not_ready', 'The database connection is not open.', 503],
  ['database.unavailable', 'The database is unavailable.', 503],
  ['database.invalid_query', 'A database request parameter is invalid.', 400],
  ['database.limit_exceeded', 'The requested limit exceeds the maximum.', 400],
  ['database.unknown_section', 'The database section is unknown.', 404],
  ['database.read_timeout', 'The database read timed out.', 503],
  ['database.admin_busy', 'No admin database connection became free in time.', 503],
  ['database.admin_read_failed', 'The database read failed.', 500],
  ['database.shutdown_timeout', 'Closing the database connections exceeded the time limit.', 500]
]

/** A code that is not in the catalog, reached only through `unknown`. */
const UNKNOWN_CODE = 'database.not_in_the_catalog' as unknown as DatabaseErrorCode

describe('DatabaseException', () => {
  /**
   * Catalog table.
   *
   * Each of the thirteen codes answers the HTTP status of the code table and the envelope with its
   * fixed message and `details: null`.
   */
  it.each(CODE_TABLE)('answers %s with its message and status', (code, message, status) => {
    // Arrange / Act
    const exception = new DatabaseException(code)

    // Assert
    expect(exception.getStatus()).toBe(status)
    expect(exception.getResponse()).toEqual({ error: { code, message, details: null } })
    expect(exception.code).toBe(code)
    expect(exception.details).toBeNull()
  })

  /**
   * Table coverage.
   *
   * The table above spans the whole catalog and agrees with the maps, so a code added without a
   * row here fails.
   */
  it('has a table row for every code of the catalog', () => {
    // Arrange
    const expected = Object.values(DATABASE_ERROR_CODES)

    // Act
    const actual = CODE_TABLE.map(([code]) => code)

    // Assert
    expect(actual).toEqual(expected)
    expect(CODE_TABLE.map(([code, message]) => [code, message])).toEqual([
      ...DATABASE_ERROR_MESSAGES.entries()
    ])
    expect(CODE_TABLE.map(([code, , status]) => [code, status])).toEqual([
      ...DATABASE_ERROR_STATUS.entries()
    ])
  })

  /**
   * Framework contract.
   *
   * The exception is a NestJS `HttpException`, so the framework renders it without a filter.
   */
  it('is an HttpException', () => {
    // Arrange / Act
    const exception = new DatabaseException(DATABASE_ERROR_CODES.NOT_READY)

    // Assert
    expect(exception).toBeInstanceOf(HttpException)
    expect(exception).toBeInstanceOf(Error)
  })

  /**
   * Details held as given.
   *
   * The `details` member and the response body hold the caller's object itself, neither copied nor
   * frozen, as the specification writes it.
   */
  it('holds the given details object by identity in the member and in the body', () => {
    // Arrange
    const details = { option: 'pool.max', rule: 'must be an integer from 1 to 1000' }

    // Act
    const exception = new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, details)
    const body = exception.getResponse() as { error: { details: unknown } }

    // Assert
    expect(exception.details).toBe(details)
    expect(body.error.details).toBe(details)
    expect(Object.isFrozen(details)).toBe(false)
  })

  /**
   * Explicit status.
   *
   * A status given by the caller replaces the one the code maps to.
   */
  it('lets an explicit statusCode win over the code map', () => {
    // Arrange / Act
    const exception = new DatabaseException(
      DATABASE_ERROR_CODES.INVALID_OPTIONS,
      undefined,
      HttpStatus.BAD_GATEWAY
    )

    // Assert
    expect(exception.getStatus()).toBe(HttpStatus.BAD_GATEWAY)
  })

  /**
   * Cause.
   *
   * The original error is kept on `cause` by identity for a logger, and never written into the
   * response body or into `details`.
   */
  it('keeps the cause by identity and never serialises it', () => {
    // Arrange
    const cause = new Error('password authentication failed for user "app" at db.internal:5432')

    // Act
    const exception = new DatabaseException(
      DATABASE_ERROR_CODES.UNAVAILABLE,
      { reason: 'connection_refused' },
      undefined,
      { cause }
    )
    const serialised = JSON.stringify(exception.getResponse())

    // Assert
    expect(exception.cause).toBe(cause)
    expect(serialised).not.toContain('password')
    expect(serialised).not.toContain('db.internal')
    expect(exception.details).toEqual({ reason: 'connection_refused' })
  })

  /**
   * No cause.
   *
   * Without options the exception has no cause.
   */
  it('has no cause when none is given', () => {
    // Arrange / Act
    const exception = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE)

    // Assert
    expect(exception.cause).toBeUndefined()
  })

  /**
   * Fallback for an uncatalogued code.
   *
   * A value outside the catalog (reachable only through a cast) falls back to the generic message
   * and to status 500, as the specification writes it.
   */
  it('falls back to a generic message and status 500 for a code outside the catalog', () => {
    // Arrange / Act
    const exception = new DatabaseException(UNKNOWN_CODE)

    // Assert
    expect(exception.getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR)
    expect(exception.getResponse()).toEqual({
      error: { code: UNKNOWN_CODE, message: 'Database error', details: null }
    })
  })
})
