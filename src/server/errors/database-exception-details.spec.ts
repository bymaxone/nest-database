/**
 * Unit tests for the `details` allowlist.
 *
 * Layer: unit.
 * Goal: the run-time list of allowed keys holds exactly the eleven names of the specification and
 * cannot be changed.
 * Mocks: none.
 */
import { DATABASE_EXCEPTION_DETAIL_KEYS } from './database-exception-details'

describe('DATABASE_EXCEPTION_DETAIL_KEYS', () => {
  /**
   * Allowlist content.
   *
   * The eleven keys of the specification, in its order; any key added here widens what a response
   * body may carry and must be a reviewed change.
   */
  it('lists exactly the eleven keys of the specification', () => {
    // Arrange
    const expected = [
      'connection',
      'engine',
      'reason',
      'option',
      'rule',
      'parameter',
      'limit',
      'maxLimit',
      'section',
      'expected',
      'received'
    ]

    // Act
    const actual = [...DATABASE_EXCEPTION_DETAIL_KEYS]

    // Assert
    expect(actual).toEqual(expected)
  })

  /**
   * Immutability.
   *
   * No caller can add a key at run time, so the secrets test always reads the real allowlist.
   */
  it('is frozen', () => {
    // Arrange / Act / Assert
    expect(Object.isFrozen(DATABASE_EXCEPTION_DETAIL_KEYS)).toBe(true)
  })
})
