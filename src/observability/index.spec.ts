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
const EXPECTED_EXPORTS: readonly string[] = [
  'DATABASE_ADMIN_CACHE_HITS_METRIC',
  'DATABASE_ADMIN_READS_METRIC',
  'DATABASE_HEALTH_INDICATOR_NAME',
  'DATABASE_LOG_EVENTS',
  'DATABASE_POOL_ACQUIRE_DURATION_METRIC',
  'DATABASE_POOL_CONNECTIONS_METRIC',
  'DATABASE_POOL_EVENTS_METRIC',
  'DATABASE_POOL_LIMIT_METRIC',
  'DATABASE_POOL_WAITING_METRIC',
  'DatabaseHealthIndicator',
  'DatabasePoolMetrics'
]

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
