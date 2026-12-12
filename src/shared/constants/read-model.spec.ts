/**
 * Unit tests for the common read model closed sets.
 *
 * Layer: unit.
 * Goal: every closed set holds exactly the members of the specification, in its order, and
 * cannot gain a member at run time.
 * Mocks: none.
 */
import { DATASET_KINDS, OPERATION_TEXT_WITHHELD_REASONS, SESSION_STATES } from './read-model'

describe('common read model closed sets', () => {
  /**
   * The dataset kinds are table and collection.
   */
  it('DATASET_KINDS holds its members in order and is frozen', () => {
    // Arrange
    const expected = ['table', 'collection']

    // Act
    const actual = [...DATASET_KINDS]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(DATASET_KINDS)).toBe(true)
    expect(() => {
      ;(DATASET_KINDS as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })

  /**
   * The session states are the five of the specification.
   */
  it('SESSION_STATES holds its members in order and is frozen', () => {
    // Arrange
    const expected = ['active', 'idle', 'idle_in_transaction', 'other', 'unknown']

    // Act
    const actual = [...SESSION_STATES]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(SESSION_STATES)).toBe(true)
    expect(() => {
      ;(SESSION_STATES as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })

  /**
   * The withheld-text reasons are the four of the specification.
   */
  it('OPERATION_TEXT_WITHHELD_REASONS holds its members in order and is frozen', () => {
    // Arrange
    const expected = ['server_withheld', 'not_recorded', 'possible_literal', 'sensitive_pattern']

    // Act
    const actual = [...OPERATION_TEXT_WITHHELD_REASONS]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(OPERATION_TEXT_WITHHELD_REASONS)).toBe(true)
    expect(() => {
      ;(OPERATION_TEXT_WITHHELD_REASONS as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })
})
