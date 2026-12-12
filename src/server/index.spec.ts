/**
 * Export-surface tests for the `@bymax-one/nest-database` entry.
 *
 * Layer: unit.
 * Goal: the entry loads and its runtime export list equals the expected list, so a name cannot
 * be exported by accident.
 * Mocks: none.
 */
import * as entry from '@bymax-one/nest-database'
import * as shared from '@bymax-one/nest-database/shared'

/** The runtime export names the entry publishes. */
const EXPECTED_EXPORTS: readonly string[] = [
  'BYMAX_DATABASE_EVENTS',
  'BYMAX_DATABASE_OPTIONS',
  'DATABASE_ACQUIRE_OUTCOMES',
  'DATABASE_ADAPTER_CONTRACT_VERSION',
  'DATABASE_ADMIN_READ_NAMES',
  'DATABASE_ADMIN_READ_OUTCOMES',
  'DATABASE_ENGINES',
  'DATABASE_ERROR_CODES',
  'DATABASE_ERROR_MESSAGES',
  'DATABASE_EVENT_NAMES',
  'DATABASE_OUTAGE_REASONS',
  'DATABASE_POOL_EVENT_NAMES',
  'DEFAULT_DATABASE_CONNECTION',
  'DatabaseException',
  'MAX_DATABASE_CONNECTIONS',
  'validatePoolOptions'
]

describe('@bymax-one/nest-database entry', () => {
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

  /**
   * Shared constants.
   *
   * The constants the core re-exports from `./shared` deep-equal the ones the shared entry
   * publishes; they are plain frozen data, never compared by identity.
   */
  it('re-exports shared constants equal to the shared entry', () => {
    // Arrange / Act / Assert
    expect(entry.DATABASE_ENGINES).toEqual(shared.DATABASE_ENGINES)
    expect(entry.DATABASE_OUTAGE_REASONS).toEqual(shared.DATABASE_OUTAGE_REASONS)
    expect(entry.DATABASE_ERROR_CODES).toEqual(shared.DATABASE_ERROR_CODES)
  })
})
