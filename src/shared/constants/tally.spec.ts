/**
 * Unit tests for the tally closed sets.
 *
 * Layer: unit.
 * Goal: every closed set holds exactly the members of the specification, in its order, and
 * cannot gain a member at run time.
 * Mocks: none.
 */
import {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_CANCEL_NOT_SENT_REASONS,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_POOL_EVENT_NAMES
} from './tally'

describe('tally closed sets', () => {
  /**
   * The acquisition outcomes are the three of the specification.
   */
  it('DATABASE_ACQUIRE_OUTCOMES holds its members in order and is frozen', () => {
    // Arrange
    const expected = ['acquired', 'timeout', 'error']

    // Act
    const actual = [...DATABASE_ACQUIRE_OUTCOMES]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(DATABASE_ACQUIRE_OUTCOMES)).toBe(true)
    expect(() => {
      ;(DATABASE_ACQUIRE_OUTCOMES as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })

  /**
   * The pool events are the four a pool reports to its observer.
   */
  it('DATABASE_POOL_EVENT_NAMES holds its members in order and is frozen', () => {
    // Arrange
    const expected = ['connection_opened', 'connection_closed', 'idle_error', 'cancel_not_sent']

    // Act
    const actual = [...DATABASE_POOL_EVENT_NAMES]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(DATABASE_POOL_EVENT_NAMES)).toBe(true)
    expect(() => {
      ;(DATABASE_POOL_EVENT_NAMES as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })

  /**
   * The reasons a cancel was not sent are the two the adapter can name.
   */
  it('DATABASE_CANCEL_NOT_SENT_REASONS holds its members in order and is frozen', () => {
    // Arrange
    const expected = ['unsupported', 'failed']

    // Act
    const actual = [...DATABASE_CANCEL_NOT_SENT_REASONS]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(DATABASE_CANCEL_NOT_SENT_REASONS)).toBe(true)
    expect(() => {
      ;(DATABASE_CANCEL_NOT_SENT_REASONS as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })

  /**
   * The admin read names are the eight the admin service counts.
   */
  it('DATABASE_ADMIN_READ_NAMES holds its members in order and is frozen', () => {
    // Arrange
    const expected = [
      'store_size',
      'datasets',
      'sessions',
      'slow_operations',
      'admin_access',
      'slow_operation_source',
      'server_version',
      'section'
    ]

    // Act
    const actual = [...DATABASE_ADMIN_READ_NAMES]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(DATABASE_ADMIN_READ_NAMES)).toBe(true)
    expect(() => {
      ;(DATABASE_ADMIN_READ_NAMES as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })

  /**
   * The admin read outcomes are the seven of the specification.
   */
  it('DATABASE_ADMIN_READ_OUTCOMES holds its members in order and is frozen', () => {
    // Arrange
    const expected = [
      'ok',
      'not_supported',
      'not_available',
      'timeout',
      'busy',
      'unavailable',
      'error'
    ]

    // Act
    const actual = [...DATABASE_ADMIN_READ_OUTCOMES]

    // Assert
    expect(actual).toEqual(expected)
    expect(Object.isFrozen(DATABASE_ADMIN_READ_OUTCOMES)).toBe(true)
    expect(() => {
      ;(DATABASE_ADMIN_READ_OUTCOMES as unknown as string[]).push('extra')
    }).toThrow(TypeError)
  })
})
