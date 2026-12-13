/**
 * The exact conversion of the 64-bit figures the server reports.
 *
 * Layer: PostgreSQL adapter. A size or a count is cast to `text` in the statement, so the driver
 * hands over the full digits instead of a rounded `number`. A figure is converted only when the
 * conversion is exact: above `Number.MAX_SAFE_INTEGER` the read fails, because a rounded size
 * would be a fabricated one (§6.5).
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

/** A non-negative decimal integer: digits only, no sign, no fraction, no space. */
const DECIMAL_INTEGER = /^[0-9]+$/

/** The largest integer a `number` holds exactly, as the `bigint` the comparison needs. */
const MAX_EXACT = BigInt(Number.MAX_SAFE_INTEGER)

/**
 * Converts the text of a non-negative integer to a `number`, exactly.
 *
 * @param value - The value of a column cast to `text`.
 * @returns The integer.
 * @throws DatabaseException `database.admin_read_failed` when the value is not a string of digits
 * or exceeds `Number.MAX_SAFE_INTEGER`. The value is never echoed.
 */
export function parseExactInteger(value: unknown): number {
  if (typeof value !== 'string' || !DECIMAL_INTEGER.test(value)) {
    throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  }
  const exact = BigInt(value)
  if (exact > MAX_EXACT) {
    throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  }
  return Number(exact)
}

/**
 * Converts a figure the server may not report: `null` stays `null`, never `0`.
 *
 * @param value - The value of a column cast to `text`, or `null`.
 * @returns The integer, or `null` when the server reported nothing.
 * @throws DatabaseException `database.admin_read_failed` as {@link parseExactInteger}.
 */
export function parseExactIntegerOrNull(value: unknown): number | null {
  return value === null ? null : parseExactInteger(value)
}
