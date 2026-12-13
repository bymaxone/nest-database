/**
 * Unit tests for `adminReadKey`.
 *
 * Layer: unit.
 * Goal: equal parts give one key, a difference in any part gives another, and no two different
 * lists of parts collide.
 * Mocks: none.
 */
import { adminReadKey } from './admin-read-key'

describe('adminReadKey', () => {
  /** The same parts built twice are one read. */
  it('gives equal keys for equal parts', () => {
    // Arrange
    const first = ['default', 'datasets', 20, 'total_bytes']
    const second = ['default', 'datasets', 20, 'total_bytes']

    // Act
    const keys = [adminReadKey(first), adminReadKey(second)]

    // Assert
    expect(keys[0]).toBe(keys[1])
  })

  /** A part that differs in one member is another read. */
  it.each([
    [
      ['default', 'datasets', 20, 'total_bytes'],
      ['replica', 'datasets', 20, 'total_bytes']
    ],
    [
      ['default', 'datasets', 20, 'total_bytes'],
      ['default', 'sessions', 20, 'total_bytes']
    ],
    [
      ['default', 'datasets', 20, 'total_bytes'],
      ['default', 'datasets', 21, 'total_bytes']
    ],
    [
      ['default', 'datasets', 20, 'total_bytes'],
      ['default', 'datasets', 20, 'record_estimate']
    ],
    [
      ['default', 'datasets', 20, 'total_bytes'],
      ['default', 'datasets', 20]
    ]
  ])('gives different keys for %j and %j', (first, second) => {
    // Arrange / Act
    const keys = [adminReadKey(first), adminReadKey(second)]

    // Assert
    expect(keys[0]).not.toBe(keys[1])
  })

  /** A part that holds the separator of another serialisation cannot forge two parts. */
  it('keeps ["a", "b"] and ["a,b"] apart', () => {
    // Arrange / Act
    const split = adminReadKey(['a', 'b'])
    const joined = adminReadKey(['a,b'])

    // Assert
    expect(split).not.toBe(joined)
  })

  /** A number and the string that spells it are different parts; `null` is a part of its own. */
  it('keeps a number, its text and null apart', () => {
    // Arrange / Act
    const keys = new Set([
      adminReadKey([1]),
      adminReadKey(['1']),
      adminReadKey([null]),
      adminReadKey(['null'])
    ])

    // Assert
    expect(keys.size).toBe(4)
  })
})
