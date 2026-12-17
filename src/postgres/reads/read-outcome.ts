/**
 * The shared tail of the common reads: the `not_available` outcome and the one-row check.
 *
 * Layer: PostgreSQL adapter. A read that the server refuses with SQLSTATE `42501` resolves as an
 * outcome and does not reject; every other failure reaches the caller untouched.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { sqlStateOf } from '../read-envelope'

import type { AdminReadOutcome } from '@bymax-one/nest-database'

/** SQLSTATE `insufficient_privilege`. */
const INSUFFICIENT_PRIVILEGE = '42501'

/**
 * Runs a read and shapes its result as an outcome.
 *
 * `remedy` is `null`: the remedy codes of the specification name steps for the slow-operation
 * source only, and the adapter names no remedy it has not been given.
 *
 * @param read - The read, normally one run through the read envelope.
 * @returns `ok` with the data, or `not_available` / `insufficient_privilege` when the server
 * refused the read with SQLSTATE `42501`.
 * @throws Whatever the read rejected with, by identity, for any other failure.
 */
export async function toOutcome<T>(read: () => Promise<T>): Promise<AdminReadOutcome<T>> {
  try {
    return { status: 'ok', data: await read() }
  } catch (error) {
    if (sqlStateOf(error) === INSUFFICIENT_PRIVILEGE) {
      return { status: 'not_available', reason: 'insufficient_privilege', remedy: null }
    }
    throw error
  }
}

/**
 * Returns the one row a statement must produce.
 *
 * @param rows - The rows the statement returned.
 * @returns The first row.
 * @throws DatabaseException `database.admin_read_failed` when there is none: a figure the server
 * did not report is never replaced by a default.
 */
export function onlyRow<R>(rows: readonly R[]): R {
  const [row] = rows
  if (row === undefined) {
    throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  }
  return row
}

/**
 * Returns a key only when the map holds it as its own member.
 *
 * A plain lookup also answers for the members every object inherits (`constructor`, `toString`,
 * `__proto__`), so a sort key that is not one of the map's would select a function instead of a
 * statement.
 *
 * @param map - The frozen map of statement constants.
 * @param key - The key as the caller gave it.
 * @returns The key, typed as a member of the map.
 * @throws DatabaseException `database.admin_read_failed`, with no details, when the map has no
 * such own member; the key is never repeated.
 */
export function ownKey<K extends string>(map: Readonly<Record<K, unknown>>, key: unknown): K {
  if (!isOwnKey(map, key)) {
    throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  }
  return key
}

/**
 * Tells whether a value is a string the map holds as its own member.
 *
 * @param map - The map to look in.
 * @param key - The value to test.
 * @returns `true` when `key` is an own key of `map`.
 */
function isOwnKey<K extends string>(map: Readonly<Record<K, unknown>>, key: unknown): key is K {
  return typeof key === 'string' && Object.hasOwn(map, key)
}
