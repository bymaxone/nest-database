/**
 * Unit tests for `resolveAdminOptions`.
 *
 * Layer: unit.
 * Goal: omitted options take the documented defaults, given options replace them, the sensitive
 * patterns are lower-cased and de-duplicated with the built-in ones first, the result is frozen at
 * every depth, and a malformed option is refused before anything is merged.
 * Mocks: none.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { asDouble } from '../../../test/support/casts'
import { BUILT_IN_SENSITIVE_PATTERNS } from '../bymax-database-admin.constants'
import { resolveAdminOptions } from './resolve-admin-options'

describe('resolveAdminOptions', () => {
  /**
   * Defaults.
   *
   * With no options every bound takes the value of the table of section 10.2 and the patterns are
   * the built-in nine.
   */
  it('resolves every default when no options are given', () => {
    // Arrange / Act
    const resolved = resolveAdminOptions()

    // Assert
    expect(resolved).toStrictEqual({
      defaultLimit: 20,
      maxLimit: 100,
      readTimeoutMs: 2000,
      deadlineGraceMs: 500,
      statementTextMaxLength: 1000,
      clientLimit: 10,
      clientAddressLimit: 1000,
      cacheTtlMs: 5000,
      minCallsDefault: 1,
      sensitivePatterns: BUILT_IN_SENSITIVE_PATTERNS
    })
  })

  /**
   * An empty object.
   *
   * It resolves exactly as no options do.
   */
  it('resolves an empty object as no options', () => {
    // Arrange / Act / Assert
    expect(resolveAdminOptions({})).toStrictEqual(resolveAdminOptions())
  })

  /**
   * Given options.
   *
   * Every member the application gave replaces its default, including the edges that are falsy
   * (`0`), which `||` would have replaced.
   */
  it('takes every given option, zero included', () => {
    // Arrange
    const options = {
      defaultLimit: 7,
      maxLimit: 9,
      readTimeoutMs: 111,
      deadlineGraceMs: 0,
      statementTextMaxLength: 0,
      clientLimit: 0,
      clientAddressLimit: 3,
      cacheTtlMs: 0,
      minCallsDefault: 4
    }

    // Act
    const resolved = resolveAdminOptions(options)

    // Assert
    expect(resolved).toStrictEqual({ ...options, sensitivePatterns: BUILT_IN_SENSITIVE_PATTERNS })
  })

  /**
   * Duplicates are counted once.
   *
   * `['SSN', 'ssn', 'Password']` resolves to the nine built-in patterns and `ssn` once, the
   * built-in ones first.
   */
  it('resolves the patterns lower-cased, without duplicates, built-ins first', () => {
    // Arrange / Act
    const resolved = resolveAdminOptions({
      additionalSensitivePatterns: ['SSN', 'ssn', 'Password']
    })

    // Assert
    expect(resolved.sensitivePatterns).toStrictEqual([...BUILT_IN_SENSITIVE_PATTERNS, 'ssn'])
    expect(resolved.sensitivePatterns).toHaveLength(10)
  })

  /**
   * Order of the additional patterns.
   *
   * New patterns follow the built-in ones in the order they were given.
   */
  it('keeps the additional patterns in the order given', () => {
    // Arrange / Act
    const resolved = resolveAdminOptions({ additionalSensitivePatterns: ['Zeta', 'alpha'] })

    // Assert
    expect(resolved.sensitivePatterns.slice(-2)).toStrictEqual(['zeta', 'alpha'])
  })

  /**
   * Deep freeze.
   *
   * Neither the options nor the pattern list can be changed after wiring: assigning throws in
   * strict mode.
   */
  it('freezes the options and the pattern list', () => {
    // Arrange
    const resolved = resolveAdminOptions({ additionalSensitivePatterns: ['ssn'] })
    const mutable = asDouble<{ maxLimit: number; sensitivePatterns: string[] }>(resolved)

    // Act / Assert
    expect(Object.isFrozen(resolved)).toBe(true)
    expect(Object.isFrozen(resolved.sensitivePatterns)).toBe(true)
    expect(() => {
      mutable.maxLimit = 1
    }).toThrow(TypeError)
    expect(() => mutable.sensitivePatterns.pop()).toThrow(TypeError)
  })

  /**
   * The built-in list is not changed by an additional pattern.
   *
   * The merge starts from a copy, so the constant stays what it was.
   */
  it('leaves the built-in constant untouched', () => {
    // Arrange
    const before = [...BUILT_IN_SENSITIVE_PATTERNS]

    // Act
    resolveAdminOptions({ additionalSensitivePatterns: ['ssn'] })

    // Assert
    expect(BUILT_IN_SENSITIVE_PATTERNS).toStrictEqual(before)
  })

  /**
   * Validation first.
   *
   * A malformed option is refused with `database.invalid_options` and nothing is returned.
   */
  it('refuses a malformed option', () => {
    // Arrange
    const run = (): unknown => resolveAdminOptions({ maxLimit: 0 })

    // Act
    let error: unknown
    try {
      run()
    } catch (thrown) {
      error = thrown
    }

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
  })
})
