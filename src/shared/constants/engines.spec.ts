/**
 * Unit tests for the engine set.
 *
 * Layer: unit.
 * Goal: every closed set holds exactly the members of the specification, in its order, and
 * cannot gain a member at run time.
 * Mocks: none.
 */
import { DATABASE_ENGINES } from './engines'

describe('engine set', () => {
  /**
   * The engine set names the three engines of the specification and rejects a fourth at run time.
   */
  it('DATABASE_ENGINES holds its members in order and is frozen', () => {
    // Arrange
    const expected = ['postgres', 'mongodb', 'mysql']

    // Act
    const actual = [...DATABASE_ENGINES]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(DATABASE_ENGINES)).toBe(true)
    expect(() => {
      ;(DATABASE_ENGINES as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })
})
