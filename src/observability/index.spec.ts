/**
 * Export-surface tests for the `@bymax-one/nest-database/observability` entry.
 *
 * Layer: unit.
 * Goal: the entry loads and its runtime export list equals the expected list, so a name cannot
 * be exported by accident.
 * Mocks: none.
 */
import * as entry from '@bymax-one/nest-database/observability'

/** The runtime export names the entry publishes. */
const EXPECTED_EXPORTS: readonly string[] = []

describe('@bymax-one/nest-database/observability entry', () => {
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
})
