/**
 * Unit tests for the closed-set membership tests.
 *
 * Layer: unit.
 * Goal: only a string equal to a member is a member, and only a finite number that is not negative
 * is a summable duration.
 * Mocks: none.
 */
import { isFiniteNonNegative, isMemberOf } from './closed-set'

/** A small closed set for the tests. */
const SET = ['alpha', 'beta'] as const

describe('isMemberOf', () => {
  /**
   * Members.
   *
   * Every member of the set is accepted.
   */
  it.each(SET)('accepts the member %s', (member) => {
    // Act / Assert
    expect(isMemberOf(SET, member)).toBe(true)
  })

  /**
   * Non-members.
   *
   * A string outside the set, a near miss and a name inherited from `Object.prototype` are refused.
   */
  it.each(['gamma', 'Alpha', 'alpha ', '', 'constructor', '__proto__', 'toString'])(
    'refuses the string %j',
    (value) => {
      // Act / Assert
      expect(isMemberOf(SET, value)).toBe(false)
    }
  )

  /**
   * Non-strings.
   *
   * A value that is not a string is never a member, even when its text would be one.
   */
  it.each([
    ['a number', 1],
    ['null', null],
    ['undefined', undefined],
    ['an object', { toString: (): string => 'alpha' }],
    ['an array', ['alpha']],
    ['a String object', Object('alpha')]
  ])('refuses %s', (_, value) => {
    // Act / Assert
    expect(isMemberOf(SET, value)).toBe(false)
  })

  /**
   * An empty set.
   *
   * No value is a member of an empty set.
   */
  it('refuses every value for an empty set', () => {
    // Act / Assert
    expect(isMemberOf([], 'alpha')).toBe(false)
  })
})

describe('isFiniteNonNegative', () => {
  /**
   * Accepted durations.
   *
   * Zero, negative zero, a fraction, a large finite number and the largest number are accepted.
   */
  it.each([0, -0, 0.25, 1, 1e9, Number.MAX_VALUE])('accepts %s', (value) => {
    // Act / Assert
    expect(isFiniteNonNegative(value)).toBe(true)
  })

  /**
   * Refused numbers.
   *
   * A negative number, a tiny negative number, `NaN` and both infinities are refused.
   */
  it.each([-1, -Number.MIN_VALUE, Number.NaN, Infinity, -Infinity])('refuses %s', (value) => {
    // Act / Assert
    expect(isFiniteNonNegative(value)).toBe(false)
  })

  /**
   * Refused types.
   *
   * A numeric string, a boolean, `null` and an object are refused.
   */
  it.each([['1'], [true], [null], [undefined], [{ valueOf: (): number => 1 }], [10n]])(
    'refuses %p that is not a number',
    (value) => {
      // Act / Assert
      expect(isFiniteNonNegative(value)).toBe(false)
    }
  )
})
