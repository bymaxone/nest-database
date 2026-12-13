/**
 * Export-surface tests for the `@bymax-one/nest-database/admin` entry.
 *
 * Layer: unit.
 * Goal: the entry loads and its runtime export list equals the expected list, so a name cannot
 * be exported by accident.
 * Mocks: none.
 */
import * as entry from '@bymax-one/nest-database/admin'

/** The runtime export names the entry publishes. */
const EXPECTED_EXPORTS: readonly string[] = [
  'BUILT_IN_SENSITIVE_PATTERNS',
  'BYMAX_DATABASE_ADMIN_OPTIONS',
  'BymaxDatabaseAdminModule',
  'DatabaseAdminService',
  'MAX_ADDITIONAL_SENSITIVE_PATTERNS',
  'MAX_ADMIN_CACHE_ENTRIES',
  'engineSectionKey'
]

describe('@bymax-one/nest-database/admin entry', () => {
  /**
   * Export surface.
   *
   * The entry publishes exactly the listed runtime names: anything else is an unreviewed public
   * addition.
   */
  it('exports exactly the expected runtime names', () => {
    // Arrange
    const expected = [...EXPECTED_EXPORTS].sort()

    // Act
    const actual = Object.keys(entry).sort()

    // Assert
    expect(actual).toEqual(expected)
  })

  /**
   * Resolved exports.
   *
   * Every exported name resolves to a value, so no re-export points at a missing binding.
   */
  it('resolves every exported name to a value', () => {
    // Arrange
    const values = Object.values(entry)

    // Act
    const kinds = values.map((value) => typeof value)

    // Assert
    expect(values).toHaveLength(EXPECTED_EXPORTS.length)
    expect(kinds).not.toContain('undefined')
  })
})
