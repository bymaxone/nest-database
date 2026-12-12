/**
 * Unit tests for the outage reason set.
 *
 * Layer: unit.
 * Goal: every closed set holds exactly the members of the specification, in its order, and
 * cannot gain a member at run time.
 * Mocks: none.
 */
import { DATABASE_OUTAGE_REASONS } from './outage-reasons'

describe('outage reason set', () => {
  /**
   * The outage reasons are the eight of the specification; none names a configuration defect.
   */
  it('DATABASE_OUTAGE_REASONS holds its members in order and is frozen', () => {
    // Arrange
    const expected = [
      'unreachable',
      'timeout',
      'pool_exhausted',
      'connection_lost',
      'server_unavailable',
      'too_many_connections',
      'read_only',
      'closed'
    ]

    // Act
    const actual = [...DATABASE_OUTAGE_REASONS]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(DATABASE_OUTAGE_REASONS)).toBe(true)
    expect(() => {
      ;(DATABASE_OUTAGE_REASONS as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })
})
