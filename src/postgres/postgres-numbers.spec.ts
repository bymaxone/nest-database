/**
 * Unit tests for the exact conversion of the server's 64-bit figures.
 *
 * Layer: unit.
 * Goal: a string of digits up to `Number.MAX_SAFE_INTEGER` converts exactly; every other value
 * fails with `database.admin_read_failed`, and the failure never echoes the value; `null` stays
 * `null` and is never turned into `0`.
 * Mocks: none.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { parseExactInteger, parseExactIntegerOrNull } from './postgres-numbers'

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

/** The values both functions refuse. */
const REFUSED: readonly (readonly [label: string, value: unknown])[] = [
  ['the first integer above the safe range', '9007199254740992'],
  ['a very large figure', '18446744073709551616'],
  ['a negative figure', '-1'],
  ['a fraction', '1.5'],
  ['an empty string', ''],
  ['a leading space', ' 1'],
  ['a trailing space', '1 '],
  ['a trailing newline', '1\n'],
  ['an exponent', '1e3'],
  ['a plus sign', '+1'],
  ['a number', 1],
  ['undefined', undefined],
  ['an object', { toString: () => '1' }]
]

describe('parseExactInteger', () => {
  it.each([
    ['zero', '0', 0],
    ['a small figure', '42', 42],
    ['leading zeros', '007', 7],
    ['the largest safe integer', '9007199254740991', Number.MAX_SAFE_INTEGER]
  ])('converts %s', (_label, text, expected) => {
    // Scenario: a string of digits within the safe range converts without rounding.
    expect(parseExactInteger(text)).toBe(expected)
  })

  it.each(REFUSED)('refuses %s', (_label, value) => {
    // Scenario: a value that is not a string of digits, or that exceeds the safe range, fails
    // the read instead of being rounded or guessed.
    const failure = failureOf(() => parseExactInteger(value))

    expect(failure.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it('never echoes the value', () => {
    // Scenario: the refused figure appears in neither the details nor the response.
    const failure = failureOf(() => parseExactInteger('9007199254740993'))

    expect(failure.details).toBeNull()
    expect(JSON.stringify(failure.getResponse())).not.toContain('9007199254740993')
  })
})

describe('parseExactIntegerOrNull', () => {
  it('keeps null as null', () => {
    // Scenario: a figure the server did not report is `null`, never `0`.
    expect(parseExactIntegerOrNull(null)).toBeNull()
  })

  it.each([
    ['zero', '0', 0],
    ['the largest safe integer', '9007199254740991', Number.MAX_SAFE_INTEGER]
  ])('converts %s', (_label, text, expected) => {
    // Scenario: a reported figure converts as in `parseExactInteger`.
    expect(parseExactIntegerOrNull(text)).toBe(expected)
  })

  it.each(REFUSED)('refuses %s', (_label, value) => {
    // Scenario: every value `parseExactInteger` refuses is refused here too, `undefined`
    // included: a column that is missing is not a figure the server left out.
    const failure = failureOf(() => parseExactIntegerOrNull(value))

    expect(failure.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })
})
