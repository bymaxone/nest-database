/**
 * Unit tests for `matchesSensitivePattern`.
 *
 * Layer: unit.
 * Goal: each built-in pattern matches in lower, upper and mixed case inside a longer text, an
 * additional pattern matches, a text one character short of a pattern does not, and an empty list
 * never matches.
 * Mocks: none.
 */
import { BUILT_IN_SENSITIVE_PATTERNS } from '../bymax-database-admin.constants'
import { matchesSensitivePattern } from './sensitive-patterns'

/**
 * Builds a statement text that carries a word.
 *
 * @param word - The word to embed.
 * @returns A text with the word in the middle.
 */
function around(word: string): string {
  return `UPDATE users SET ${word} = $1 WHERE id = $2`
}

/**
 * Mixes the case of a word: every other letter in upper case.
 *
 * @param word - A lower-case word.
 * @returns The word with alternating case.
 */
function mixed(word: string): string {
  return Array.from(word.matchAll(/./g), ([letter], index) =>
    index % 2 === 0 ? letter.toUpperCase() : letter
  ).join('')
}

describe('matchesSensitivePattern: the built-in patterns', () => {
  /** There are nine, and the table below covers each of them. */
  it('covers the nine built-in patterns', () => {
    // Arrange / Act / Assert
    expect(BUILT_IN_SENSITIVE_PATTERNS).toHaveLength(9)
  })

  /**
   * Every built-in pattern, in three letter cases.
   *
   * The test lower-cases the text, so the case of the word in the statement is irrelevant.
   */
  it.each(BUILT_IN_SENSITIVE_PATTERNS.map((pattern) => [pattern]))(
    'matches pattern %# in lower, upper and mixed case',
    (pattern) => {
      // Arrange
      const variants = [pattern, pattern.toUpperCase(), mixed(pattern)]

      // Act / Assert
      for (const variant of variants) {
        expect(matchesSensitivePattern(around(variant), BUILT_IN_SENSITIVE_PATTERNS)).toBe(true)
      }
    }
  )

  /** The example of the specification: a column named `password_hash`. */
  it('matches the password column of a statement', () => {
    // Arrange
    const text = 'UPDATE users SET password_hash = $1'

    // Act / Assert
    expect(matchesSensitivePattern(text, BUILT_IN_SENSITIVE_PATTERNS)).toBe(true)
  })

  /** A pattern with a space matches only with the space. */
  it('matches the two-word patterns with their space', () => {
    // Arrange / Act / Assert
    expect(matchesSensitivePattern('select Private Key from t', BUILT_IN_SENSITIVE_PATTERNS)).toBe(
      true
    )
    expect(matchesSensitivePattern('select API KEY from t', BUILT_IN_SENSITIVE_PATTERNS)).toBe(true)
    expect(matchesSensitivePattern('select private_key from t', BUILT_IN_SENSITIVE_PATTERNS)).toBe(
      false
    )
  })

  /** A text one character short of a pattern is not a match. */
  it('does not match a text one character short of a pattern', () => {
    // Arrange / Act / Assert
    expect(matchesSensitivePattern(around('passwor'), BUILT_IN_SENSITIVE_PATTERNS)).toBe(false)
  })

  /** A pattern at the very start and at the very end of the text is found. */
  it('matches at the start and at the end of the text', () => {
    // Arrange / Act / Assert
    expect(matchesSensitivePattern('token first', BUILT_IN_SENSITIVE_PATTERNS)).toBe(true)
    expect(matchesSensitivePattern('last secret', BUILT_IN_SENSITIVE_PATTERNS)).toBe(true)
  })
})

describe('matchesSensitivePattern: other lists', () => {
  /** An additional pattern is matched like a built-in one, in any case. */
  it('matches an additional pattern', () => {
    // Arrange
    const patterns = [...BUILT_IN_SENSITIVE_PATTERNS, 'ssn']

    // Act / Assert
    expect(matchesSensitivePattern('select SSN from people', patterns)).toBe(true)
    expect(matchesSensitivePattern('select ssn from people', patterns)).toBe(true)
    expect(matchesSensitivePattern('select ss from people', patterns)).toBe(false)
  })

  /** A pattern is a literal: regular-expression syntax in it has no special meaning. */
  it('treats a pattern as a literal', () => {
    // Arrange
    const patterns = ['a.c', '.*']

    // Act / Assert
    expect(matchesSensitivePattern('abc', patterns)).toBe(false)
    expect(matchesSensitivePattern('a.c', patterns)).toBe(true)
    expect(matchesSensitivePattern('plain text', patterns)).toBe(false)
  })

  /** An empty list never matches. */
  it('never matches an empty list', () => {
    // Arrange / Act / Assert
    expect(matchesSensitivePattern('UPDATE users SET password = $1', [])).toBe(false)
  })

  /** An empty text matches no pattern. */
  it('does not match an empty text', () => {
    // Arrange / Act / Assert
    expect(matchesSensitivePattern('', BUILT_IN_SENSITIVE_PATTERNS)).toBe(false)
  })

  /** A long text without a match is scanned to the end and returns `false`. */
  it('returns false for a 10000-unit text without a match', () => {
    // Arrange
    const text = 'select a from b '.repeat(625)

    // Act / Assert
    expect(text).toHaveLength(10_000)
    expect(matchesSensitivePattern(text, BUILT_IN_SENSITIVE_PATTERNS)).toBe(false)
  })

  /** A pattern that lies in the last unit of a long text is found. */
  it('finds a pattern at the end of a long text', () => {
    // Arrange
    const text = `${'x'.repeat(9_994)}secret`

    // Act / Assert
    expect(matchesSensitivePattern(text, BUILT_IN_SENSITIVE_PATTERNS)).toBe(true)
  })
})
