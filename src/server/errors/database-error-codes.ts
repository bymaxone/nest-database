/**
 * The error-code catalog of the core: the codes, their default messages and their HTTP statuses.
 *
 * Layer: constants. The codes are defined once in `./shared`; this file re-exports them and adds
 * what only the core knows, the English message and the HTTP status of each code.
 */
import { HttpStatus } from '@nestjs/common'

import { DATABASE_ERROR_CODES } from '../../shared'

import type { DatabaseErrorCode } from '../../shared'

export { DATABASE_ERROR_CODES }
export type { DatabaseErrorCode }

/**
 * The default English message of each code.
 *
 * Every message is one fixed sentence: none names an engine, a host or an option value, and none
 * interpolates anything, so a message can be shown to a client as written.
 */
export const DATABASE_ERROR_MESSAGES: ReadonlyMap<DatabaseErrorCode, string> = new Map([
  [DATABASE_ERROR_CODES.INVALID_OPTIONS, 'The database options are invalid.'],
  [
    DATABASE_ERROR_CODES.ADAPTER_INCOMPATIBLE,
    'The database adapter was built for another contract version.'
  ],
  [DATABASE_ERROR_CODES.DRIVER_MISSING, 'The database driver is not installed.'],
  [
    DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND,
    'No database connection is registered under that name.'
  ],
  [DATABASE_ERROR_CODES.NOT_READY, 'The database connection is not open.'],
  [DATABASE_ERROR_CODES.UNAVAILABLE, 'The database is unavailable.'],
  [DATABASE_ERROR_CODES.INVALID_QUERY, 'A database request parameter is invalid.'],
  [DATABASE_ERROR_CODES.LIMIT_EXCEEDED, 'The requested limit exceeds the maximum.'],
  [DATABASE_ERROR_CODES.UNKNOWN_SECTION, 'The database section is unknown.'],
  [DATABASE_ERROR_CODES.READ_TIMEOUT, 'The database read timed out.'],
  [DATABASE_ERROR_CODES.ADMIN_BUSY, 'No admin database connection became free in time.'],
  [DATABASE_ERROR_CODES.ADMIN_READ_FAILED, 'The database read failed.'],
  [
    DATABASE_ERROR_CODES.SHUTDOWN_TIMEOUT,
    'Closing the database connections exceeded the time limit.'
  ]
])

/**
 * The HTTP status of each code, as the code table of the specification lists them.
 *
 * Internal to the package: the core entry does not export it.
 */
export const DATABASE_ERROR_STATUS: ReadonlyMap<DatabaseErrorCode, HttpStatus> = new Map([
  [DATABASE_ERROR_CODES.INVALID_OPTIONS, HttpStatus.INTERNAL_SERVER_ERROR],
  [DATABASE_ERROR_CODES.ADAPTER_INCOMPATIBLE, HttpStatus.INTERNAL_SERVER_ERROR],
  [DATABASE_ERROR_CODES.DRIVER_MISSING, HttpStatus.INTERNAL_SERVER_ERROR],
  [DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND, HttpStatus.NOT_FOUND],
  [DATABASE_ERROR_CODES.NOT_READY, HttpStatus.SERVICE_UNAVAILABLE],
  [DATABASE_ERROR_CODES.UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE],
  [DATABASE_ERROR_CODES.INVALID_QUERY, HttpStatus.BAD_REQUEST],
  [DATABASE_ERROR_CODES.LIMIT_EXCEEDED, HttpStatus.BAD_REQUEST],
  [DATABASE_ERROR_CODES.UNKNOWN_SECTION, HttpStatus.NOT_FOUND],
  [DATABASE_ERROR_CODES.READ_TIMEOUT, HttpStatus.SERVICE_UNAVAILABLE],
  [DATABASE_ERROR_CODES.ADMIN_BUSY, HttpStatus.SERVICE_UNAVAILABLE],
  [DATABASE_ERROR_CODES.ADMIN_READ_FAILED, HttpStatus.INTERNAL_SERVER_ERROR],
  [DATABASE_ERROR_CODES.SHUTDOWN_TIMEOUT, HttpStatus.INTERNAL_SERVER_ERROR]
])
