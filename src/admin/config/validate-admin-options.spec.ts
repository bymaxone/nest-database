/**
 * Unit tests for `validateAdminOptions`.
 *
 * Layer: unit.
 * Goal: every bound of the admin options is refused on its outer side and accepted on its edge,
 * every rule of `additionalSensitivePatterns` is refused with its path and a fixed rule, and no
 * value a caller gave ever reaches the exception.
 * Mocks: none.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { validateAdminOptions } from './validate-admin-options'

/** One numeric option: its name, its inclusive range and the sentence of its refusal. */
type Ranged = [name: string, minimum: number, maximum: number, rule: string]

/** The numeric options with a fixed range. */
const RANGED: readonly Ranged[] = [
  ['maxLimit', 1, 500, 'must be an integer from 1 to 500'],
  ['readTimeoutMs', 100, 30000, 'must be an integer from 100 to 30000'],
  ['deadlineGraceMs', 0, 5000, 'must be an integer from 0 to 5000'],
  ['statementTextMaxLength', 0, 10000, 'must be an integer from 0 to 10000'],
  ['clientLimit', 0, 50, 'must be an integer from 0 to 50'],
  ['clientAddressLimit', 1, 10000, 'must be an integer from 1 to 10000'],
  ['cacheTtlMs', 0, 60000, 'must be an integer from 0 to 60000'],
  ['minCallsDefault', 1, 1000000, 'must be an integer from 1 to 1000000']
]

/** The rule of a `defaultLimit` that is not an integer from 1 to `maxLimit`. */
const DEFAULT_LIMIT_RULE = 'must be an integer from 1 to maxLimit'

/** The rule of an `additionalSensitivePatterns` that is not a short enough array. */
const LIST_RULE = 'must be an array of at most 50 strings'

/** The rule of a pattern that is not a string. */
const STRING_RULE = 'must be a string'

/** The rule of a pattern of the wrong length. */
const LENGTH_RULE = 'must have 3 to 64 UTF-16 units'

/** A word no rule of the library would ever print on its own. */
const SENTINEL = 'zq-sentinel-pattern'

/**
 * Returns what validation throws.
 *
 * @param options - The options to validate.
 * @returns The thrown value, or `undefined` when the options are accepted.
 */
function thrownFor(options: unknown): unknown {
  try {
    validateAdminOptions(options)
  } catch (error) {
    return error
  }
  return undefined
}

/**
 * Asserts that the options are refused with `database.invalid_options`.
 *
 * @param options - The options to validate.
 * @param option - The expected path.
 * @param rule - The expected rule.
 * @returns The exception, for the assertions that look inside it.
 */
function expectRefused(options: unknown, option: string, rule: string): DatabaseException {
  const error = thrownFor(options)
  expect(error).toBeInstanceOf(DatabaseException)
  const exception = error as DatabaseException
  expect(exception.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
  expect(exception.details).toStrictEqual({ option, rule })
  return exception
}

describe('validateAdminOptions: accepted options', () => {
  /**
   * No options.
   *
   * `forRoot()` passes none and every option has a default, so nothing is refused.
   */
  it('accepts no options at all', () => {
    // Arrange / Act / Assert
    expect(thrownFor(undefined)).toBeUndefined()
  })

  /**
   * Empty options.
   *
   * An empty object takes every default.
   */
  it('accepts an empty object', () => {
    // Arrange / Act / Assert
    expect(thrownFor({})).toBeUndefined()
  })

  /**
   * Members given as `undefined`.
   *
   * A controller that spreads a query passes `undefined` for what the caller left out, and that is
   * the same as absent.
   */
  it('treats a member whose value is undefined as absent', () => {
    // Arrange
    const options = {
      defaultLimit: undefined,
      maxLimit: undefined,
      isGlobal: undefined,
      additionalSensitivePatterns: undefined
    }

    // Act / Assert
    expect(thrownFor(options)).toBeUndefined()
  })

  /**
   * Every member at its upper edge.
   *
   * The edges are inclusive: the largest value of each bound is accepted.
   */
  it('accepts every option at its largest value', () => {
    // Arrange
    const options = {
      defaultLimit: 500,
      maxLimit: 500,
      readTimeoutMs: 30000,
      deadlineGraceMs: 5000,
      statementTextMaxLength: 10000,
      clientLimit: 50,
      clientAddressLimit: 10000,
      cacheTtlMs: 60000,
      minCallsDefault: 1000000,
      isGlobal: true
    }

    // Act / Assert
    expect(thrownFor(options)).toBeUndefined()
  })

  /**
   * Every member at its lower edge.
   *
   * The smallest value of each bound is accepted.
   */
  it('accepts every option at its smallest value', () => {
    // Arrange
    const options = {
      defaultLimit: 1,
      maxLimit: 1,
      readTimeoutMs: 100,
      deadlineGraceMs: 0,
      statementTextMaxLength: 0,
      clientLimit: 0,
      clientAddressLimit: 1,
      cacheTtlMs: 0,
      minCallsDefault: 1,
      isGlobal: false,
      additionalSensitivePatterns: []
    }

    // Act / Assert
    expect(thrownFor(options)).toBeUndefined()
  })
})

describe('validateAdminOptions: the options object', () => {
  /**
   * An options value that is not an object.
   *
   * A string, a number, `null` and an array are mistakes, and none of them is repeated.
   */
  it.each([['text'], [42], [null], [[]], [true]])('refuses %j as the options', (value) => {
    // Arrange / Act
    const error = expectRefused(value, 'options', 'must be an object')

    // Assert
    expect(JSON.stringify([error.message, error.getResponse()])).not.toContain('text')
  })
})

describe('validateAdminOptions: numeric bounds', () => {
  describe.each(RANGED)('%s', (name, minimum, maximum, rule) => {
    /**
     * The inclusive edges.
     *
     * The smallest and the largest value are accepted.
     */
    it('accepts both edges of its range', () => {
      // Arrange: a ceiling of 1 needs a default of 1 beside it.
      const base = name === 'maxLimit' ? { defaultLimit: 1 } : {}

      // Act / Assert
      expect(thrownFor({ ...base, [name]: minimum })).toBeUndefined()
      expect(thrownFor({ ...base, [name]: maximum })).toBeUndefined()
    })

    /**
     * One step outside the range.
     *
     * A value one below the minimum and one above the maximum is refused with its path.
     */
    it('refuses a value one step outside each side', () => {
      // Arrange / Act / Assert
      expectRefused({ [name]: minimum - 1 }, name, rule)
      expectRefused({ [name]: maximum + 1 }, name, rule)
    })

    /**
     * A value that is not an integer.
     *
     * A fraction, a numeric string, `NaN`, an infinity, `null`, a boolean and an object are refused:
     * nothing is coerced.
     */
    it.each([
      [minimum + 0.5],
      [String(maximum)],
      [NaN],
      [Infinity],
      [-Infinity],
      [null],
      [true],
      [{}]
    ])('refuses %j', (value) => {
      // Arrange / Act / Assert
      expectRefused({ [name]: value }, name, rule)
    })
  })

  /**
   * `defaultLimit` against `maxLimit`.
   *
   * The default may equal the ceiling and may not exceed it.
   */
  it('accepts a defaultLimit equal to maxLimit and refuses one above it', () => {
    // Arrange / Act / Assert
    expect(thrownFor({ defaultLimit: 20, maxLimit: 20 })).toBeUndefined()
    expectRefused({ defaultLimit: 30, maxLimit: 20 }, 'defaultLimit', DEFAULT_LIMIT_RULE)
  })

  /**
   * `defaultLimit` against the default ceiling.
   *
   * An omitted `maxLimit` is 100, so a default of 101 is refused and 100 is accepted.
   */
  it('compares defaultLimit with the default ceiling when maxLimit is omitted', () => {
    // Arrange / Act / Assert
    expect(thrownFor({ defaultLimit: 100 })).toBeUndefined()
    expectRefused({ defaultLimit: 101 }, 'defaultLimit', DEFAULT_LIMIT_RULE)
  })

  /**
   * An omitted `defaultLimit` against a small `maxLimit`.
   *
   * The omitted default is 20, which `maxLimit: 10` would exceed, so the pair is refused and the
   * ceiling at 20 is not.
   */
  it('compares the default defaultLimit with a given maxLimit', () => {
    // Arrange / Act / Assert
    expectRefused({ maxLimit: 10 }, 'defaultLimit', DEFAULT_LIMIT_RULE)
    expect(thrownFor({ maxLimit: 20 })).toBeUndefined()
  })

  /**
   * `defaultLimit` below its minimum.
   *
   * Zero, a negative number, a fraction and a string are refused.
   */
  it.each([[0], [-1], [1.5], ['5']])('refuses defaultLimit %j', (value) => {
    // Arrange / Act / Assert
    expectRefused({ defaultLimit: value }, 'defaultLimit', DEFAULT_LIMIT_RULE)
  })

  /**
   * The rule of a refusal never holds the value.
   *
   * A number nobody would print on its own must not appear in the exception.
   */
  it('never repeats the refused number', () => {
    // Arrange / Act
    const error = expectRefused(
      { readTimeoutMs: 987654321 },
      'readTimeoutMs',
      'must be an integer from 100 to 30000'
    )

    // Assert
    expect(JSON.stringify([error.message, error.getResponse()])).not.toContain('987654321')
  })
})

describe('validateAdminOptions: isGlobal', () => {
  /**
   * A value that is not a boolean.
   *
   * `'true'`, `1` and `null` are refused: nothing is coerced.
   */
  it.each([['true'], [1], [null], [{}]])('refuses isGlobal %j', (value) => {
    // Arrange / Act / Assert
    expectRefused({ isGlobal: value }, 'isGlobal', 'must be a boolean')
  })
})

describe('validateAdminOptions: additionalSensitivePatterns', () => {
  /**
   * The entry count.
   *
   * Fifty entries are accepted and fifty-one are refused.
   */
  it('accepts 50 entries and refuses 51', () => {
    // Arrange
    const entries = (count: number): string[] =>
      Array.from({ length: count }, (_, index) => `word${String(index).padStart(3, '0')}`)

    // Act / Assert
    expect(thrownFor({ additionalSensitivePatterns: entries(50) })).toBeUndefined()
    expectRefused(
      { additionalSensitivePatterns: entries(51) },
      'additionalSensitivePatterns',
      LIST_RULE
    )
  })

  /**
   * A value that is not an array.
   *
   * A string, an object, `null` and a number are refused, and a string is not iterated as a list.
   */
  it.each([['password'], [{ length: 1 }], [null], [7]])('refuses %j as the list', (value) => {
    // Arrange / Act / Assert
    expectRefused({ additionalSensitivePatterns: value }, 'additionalSensitivePatterns', LIST_RULE)
  })

  /**
   * An entry that is not a string.
   *
   * A number, `null`, `undefined` (a hole) and an object are refused, with the index in the path.
   */
  it.each([[42], [null], [undefined], [{}]])('refuses the entry %j', (value) => {
    // Arrange / Act / Assert
    expectRefused(
      { additionalSensitivePatterns: ['abc', 'def', value] },
      'additionalSensitivePatterns[2]',
      STRING_RULE
    )
  })

  /**
   * The length of an entry.
   *
   * Three and 64 UTF-16 units are accepted; two and 65 are refused, with the index in the path.
   */
  it('accepts 3 and 64 units and refuses 2 and 65', () => {
    // Arrange / Act / Assert
    expect(thrownFor({ additionalSensitivePatterns: ['abc', 'a'.repeat(64)] })).toBeUndefined()
    expectRefused(
      { additionalSensitivePatterns: ['ab'] },
      'additionalSensitivePatterns[0]',
      LENGTH_RULE
    )
    expectRefused(
      { additionalSensitivePatterns: ['abc', 'a'.repeat(65)] },
      'additionalSensitivePatterns[1]',
      LENGTH_RULE
    )
  })

  /**
   * The length is counted in UTF-16 units.
   *
   * Two emoji are four units and are accepted; one emoji is two units and is refused.
   */
  it('counts UTF-16 units, not code points', () => {
    // Arrange / Act / Assert
    expect(thrownFor({ additionalSensitivePatterns: ['\u{1F600}\u{1F600}'] })).toBeUndefined()
    expectRefused(
      { additionalSensitivePatterns: ['\u{1F600}'] },
      'additionalSensitivePatterns[0]',
      LENGTH_RULE
    )
  })

  /**
   * White space at either end.
   *
   * A leading and a trailing space (and a tab, which the control rule would also refuse) are
   * refused by the white-space rule first.
   */
  it.each([[' ssn'], ['ssn '], [' ssn'], ['ssn ']])('refuses the entry %j', (entry) => {
    // Arrange / Act / Assert
    expectRefused(
      { additionalSensitivePatterns: [entry] },
      'additionalSensitivePatterns[0]',
      'must have no leading or trailing white space'
    )
  })

  /**
   * Control characters.
   *
   * U+0007 and U+007F inside an entry are refused, and so are U+0000 and U+001F; U+0020 and U+0080
   * are not control characters of the rule.
   */
  it.each([['s\u0007n'], ['s\u007fn'], ['s\u0000n'], ['s\u001fn']])(
    'refuses the entry %j',
    (entry) => {
      // Arrange / Act / Assert
      expectRefused(
        { additionalSensitivePatterns: [entry] },
        'additionalSensitivePatterns[0]',
        'must contain no control character'
      )
    }
  )

  /**
   * The edges of the control range.
   *
   * A space (U+0020) inside an entry and U+0080 are accepted.
   */
  it('accepts a space and U+0080 inside an entry', () => {
    // Arrange / Act / Assert
    expect(thrownFor({ additionalSensitivePatterns: ['a b', 'a\u0080b'] })).toBeUndefined()
  })

  /**
   * Duplicates.
   *
   * An entry equal to another, or to a built-in pattern, without regard to case, is accepted.
   */
  it('accepts duplicates of other entries and of built-in patterns', () => {
    // Arrange / Act / Assert
    expect(
      thrownFor({ additionalSensitivePatterns: ['SSN', 'ssn', 'Password', 'PASSWORD'] })
    ).toBeUndefined()
  })

  /**
   * AC-38: the refused entry is nowhere in the exception.
   *
   * Every rule is exercised with a sentinel entry, and the message, the details and the response
   * body are searched for it.
   */
  it.each([
    ['too short', 'a'.repeat(2)],
    ['too long', `${SENTINEL}${'x'.repeat(65)}`],
    ['leading white space', ` ${SENTINEL}`],
    ['trailing white space', `${SENTINEL} `],
    ['control character', `${SENTINEL}\u0007`],
    ['delete character', `${SENTINEL}\u007f`]
  ])('never repeats the entry refused as %s', (_label, entry) => {
    // Arrange / Act
    const error = thrownFor({ additionalSensitivePatterns: ['abc', entry] }) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    const everything = JSON.stringify([error.message, error.details, error.getResponse()])
    expect(everything).not.toContain(SENTINEL)
    expect(everything).not.toContain(entry.trim())
    expect(error.cause).toBeUndefined()
  })

  /**
   * The list itself never reaches the exception.
   *
   * A list of 51 sentinel entries is refused without any of them in the exception.
   */
  it('never repeats the entries of a list that is too long', () => {
    // Arrange
    const list = Array.from({ length: 51 }, () => SENTINEL)

    // Act
    const error = thrownFor({ additionalSensitivePatterns: list }) as DatabaseException

    // Assert
    expect(JSON.stringify([error.message, error.details, error.getResponse()])).not.toContain(
      SENTINEL
    )
  })
})
