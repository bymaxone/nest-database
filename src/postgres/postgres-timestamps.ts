/**
 * The conversion of the timestamps the server reports.
 *
 * Layer: PostgreSQL adapter. The driver parses a `timestamptz` column to a `Date`; every timestamp
 * of a result is ISO 8601, and a moment the server did not report is `null`, never an invented
 * one.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

/**
 * Converts a timestamp the server must report.
 *
 * @param value - The column's value: a valid `Date`.
 * @returns The ISO 8601 string.
 * @throws DatabaseException `database.admin_read_failed` for any other value. The value is never
 * echoed.
 */
export function toIsoTimestamp(value: unknown): string {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  }
  return value.toISOString()
}

/**
 * Converts a timestamp the server may not report: `null` stays `null`.
 *
 * @param value - The column's value: a valid `Date`, or `null`.
 * @returns The ISO 8601 string, or `null` when the server reported none.
 * @throws DatabaseException `database.admin_read_failed` as {@link toIsoTimestamp}.
 */
export function toIsoTimestampOrNull(value: unknown): string | null {
  return value === null ? null : toIsoTimestamp(value)
}
