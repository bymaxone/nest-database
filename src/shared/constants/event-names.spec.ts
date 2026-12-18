/**
 * Unit tests for the event name set.
 *
 * Layer: unit.
 * Goal: every closed set holds exactly the members of the specification, in its order, and
 * cannot gain a member at run time.
 * Mocks: none.
 */
import { DATABASE_EVENT_NAMES } from './event-names'

describe('event name set', () => {
  /**
   * The event names are the ten of the specification, in the order a connection meets them.
   */
  it('DATABASE_EVENT_NAMES holds its members in order and is frozen', () => {
    // Arrange
    const expected = [
      'pool_opened',
      'ready',
      'connection_opened',
      'connection_closed',
      'idle_error',
      'cancel_not_sent',
      'unavailable',
      'closing',
      'closed',
      'shutdown_timeout',
      'hook_failed'
    ]

    // Act
    const actual = [...DATABASE_EVENT_NAMES]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(DATABASE_EVENT_NAMES)).toBe(true)
    expect(() => {
      ;(DATABASE_EVENT_NAMES as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })
})
