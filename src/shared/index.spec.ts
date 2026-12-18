/**
 * Export-surface tests for the `@bymax-one/nest-database/shared` entry.
 *
 * Layer: unit.
 * Goal: the entry loads and its runtime export list equals the expected list, so a name cannot
 * be exported by accident.
 * Mocks: none.
 */
import * as entry from '@bymax-one/nest-database/shared'

/** The runtime export names the entry publishes: the eleven constants, nothing else. */
const EXPECTED_EXPORTS: readonly string[] = [
  'DATABASE_ACQUIRE_OUTCOMES',
  'DATABASE_ADMIN_READ_NAMES',
  'DATABASE_ADMIN_READ_OUTCOMES',
  'DATABASE_CANCEL_NOT_SENT_REASONS',
  'DATABASE_ENGINES',
  'DATABASE_ERROR_CODES',
  'DATABASE_EVENT_NAMES',
  'DATABASE_OUTAGE_REASONS',
  'DATABASE_POOL_EVENT_NAMES',
  'DATASET_KINDS',
  'OPERATION_TEXT_WITHHELD_REASONS',
  'SESSION_STATES'
]

describe('@bymax-one/nest-database/shared entry', () => {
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
   * Export identity.
   *
   * Every published constant is frozen, so the entry cannot be used to add a member to a closed
   * set.
   */
  it('publishes only frozen constants', () => {
    // Arrange
    const values = Object.values(entry)

    // Act
    const mutable = values.filter((value) => !Object.isFrozen(value))

    // Assert
    expect(values).toHaveLength(EXPECTED_EXPORTS.length)
    expect(mutable).toEqual([])
  })
})
