/**
 * Unit tests for the admin constants.
 *
 * Layer: unit.
 * Goal: the built-in sensitive patterns, the two limits and the token have the values the
 * specification gives, and the list cannot be changed.
 * Mocks: none.
 */
import {
  BUILT_IN_SENSITIVE_PATTERNS,
  BYMAX_DATABASE_ADMIN_OPTIONS,
  MAX_ADDITIONAL_SENSITIVE_PATTERNS,
  MAX_ADMIN_CACHE_ENTRIES
} from './bymax-database-admin.constants'

describe('admin constants', () => {
  /**
   * The built-in list of section 13.4.
   *
   * Exactly nine words, lower case, in the order the specification gives.
   */
  it('lists exactly the nine built-in sensitive patterns', () => {
    // Arrange / Act / Assert
    expect(BUILT_IN_SENSITIVE_PATTERNS).toStrictEqual([
      'password',
      'passwd',
      'secret',
      'token',
      'credential',
      'authorization',
      'private key',
      'api key',
      'apikey'
    ])
  })

  /**
   * The list is frozen.
   *
   * No option or caller can shorten it: removing a member throws in strict mode.
   */
  it('freezes the built-in list', () => {
    // Arrange
    const list = BUILT_IN_SENSITIVE_PATTERNS as string[]

    // Act / Assert
    expect(Object.isFrozen(list)).toBe(true)
    expect(() => list.pop()).toThrow(TypeError)
  })

  /**
   * The two limits.
   *
   * Fifty additional patterns and 128 cached results, the values of the table of bounds.
   */
  it('gives the limits of the specification', () => {
    // Arrange / Act / Assert
    expect(MAX_ADDITIONAL_SENSITIVE_PATTERNS).toBe(50)
    expect(MAX_ADMIN_CACHE_ENTRIES).toBe(128)
  })

  /**
   * The token is a symbol.
   *
   * A string token could collide with an application's own, so it is a `Symbol`.
   */
  it('names the options token with a symbol', () => {
    // Arrange / Act / Assert
    expect(typeof BYMAX_DATABASE_ADMIN_OPTIONS).toBe('symbol')
    expect(BYMAX_DATABASE_ADMIN_OPTIONS.description).toBe('BYMAX_DATABASE_ADMIN_OPTIONS')
  })
})
