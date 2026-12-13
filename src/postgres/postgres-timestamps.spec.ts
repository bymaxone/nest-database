/**
 * Unit tests for the conversion of the server's timestamps.
 *
 * Layer: unit.
 * Goal: a valid `Date` becomes an ISO 8601 string; `null` stays `null` and is never turned into a
 * moment; every other value fails with `database.admin_read_failed` and is never echoed.
 * Mocks: none.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { toIsoTimestamp, toIsoTimestampOrNull } from './postgres-timestamps'

/** The values both functions refuse. */
const REFUSED: readonly (readonly [label: string, value: unknown])[] = [
  ['an invalid date', new Date(Number.NaN)],
  ['an ISO string', '2026-12-01T10:00:00.000Z'],
  ['a number', 1_764_583_200_000],
  ['undefined', undefined],
  ['an object that looks like a date', { toISOString: () => '2026-12-01T10:00:00.000Z' }],
  ['a credential-shaped string', 'sk_live_5f2d9c7a1b3e4d6f8a0b']
]

/**
 * Runs a conversion that must fail and returns what it threw.
 *
 * @param convert - The conversion.
 * @returns The `DatabaseException` it threw.
 */
function failureOf(convert: () => unknown): DatabaseException {
  try {
    convert()
  } catch (error) {
    if (error instanceof DatabaseException) {
      return error
    }
  }
  throw new Error('The conversion did not throw a DatabaseException.')
}

describe('toIsoTimestamp', () => {
  it('converts a date to ISO 8601 in UTC', () => {
    // Scenario: the driver's `Date` is rendered with the `Z` suffix whatever the process zone.
    expect(toIsoTimestamp(new Date('2026-12-01T10:00:00.000Z'))).toBe('2026-12-01T10:00:00.000Z')
  })

  it.each(REFUSED)('refuses %s', (_label, value) => {
    // Scenario: anything but a valid date fails, with no detail and no echo of the value.
    const failure = failureOf(() => toIsoTimestamp(value))

    expect(failure.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(failure.details).toBeNull()
    expect(JSON.stringify(failure.getResponse())).not.toContain('sk_live')
  })

  it('refuses null', () => {
    // Scenario: a moment the server must report is never null.
    expect(failureOf(() => toIsoTimestamp(null)).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })
})

describe('toIsoTimestampOrNull', () => {
  it('keeps null as null', () => {
    // Scenario: a moment the server did not report stays unreported, not an epoch.
    expect(toIsoTimestampOrNull(null)).toBeNull()
  })

  it('converts a date', () => {
    // Scenario: a reported moment is converted as above.
    expect(toIsoTimestampOrNull(new Date('2026-12-01T10:00:00.000Z'))).toBe(
      '2026-12-01T10:00:00.000Z'
    )
  })

  it.each(REFUSED)('refuses %s', (_label, value) => {
    // Scenario: the same refusals as the strict conversion.
    expect(failureOf(() => toIsoTimestampOrNull(value)).code).toBe(
      DATABASE_ERROR_CODES.ADMIN_READ_FAILED
    )
  })
})
