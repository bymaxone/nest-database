/**
 * Unit tests for `validatePoolOptions`.
 *
 * Layer: unit.
 * Goal: the defaults, the bounds on both sides, the `min` against `max` rule, the unsupported
 * options and the refusal of anything that is not an object behave as the specification states,
 * and no option value ever reaches the exception.
 * Mocks: none.
 */
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import { validatePoolOptions } from './validate-pool-options'

import type { DatabasePoolOptions } from '../interfaces/database-module-options.interface'

/** The largest value of a timeout option. */
const MAX_TIMEOUT = 2147483647

/** Every option with its bounds, as `[name, minimum, maximum, rule]`. */
const BOUNDED_OPTIONS: readonly (readonly [keyof DatabasePoolOptions, number, number, string])[] = [
  ['max', 1, 1000, 'must be an integer from 1 to 1000'],
  ['min', 0, 10, 'must be an integer from 0 to pool.max'],
  ['acquireTimeoutMs', 100, MAX_TIMEOUT, `must be an integer from 100 to ${String(MAX_TIMEOUT)}`],
  ['idleTimeoutMs', 0, MAX_TIMEOUT, `must be an integer from 0 to ${String(MAX_TIMEOUT)}`],
  ['maxLifetimeMs', 0, MAX_TIMEOUT, `must be an integer from 0 to ${String(MAX_TIMEOUT)}`]
]

/** Values that are never an integer within bounds, whatever the option. */
const NON_INTEGERS: readonly (readonly [string, unknown])[] = [
  ['a fractional number', 5.5],
  ['NaN', Number.NaN],
  ['Infinity', Number.POSITIVE_INFINITY],
  ['a numeric string', '10'],
  ['null', null]
]

/**
 * Runs `validatePoolOptions` and returns what it threw.
 *
 * @param options - The options to validate; an unchecked value so a test can pass a wrong type.
 * @param unsupported - Option names the simulated adapter cannot honour.
 * @returns The exception, or `undefined` when validation succeeded.
 */
function catchRefusal(
  options: unknown,
  unsupported?: readonly (keyof DatabasePoolOptions)[]
): DatabaseException | undefined {
  try {
    validatePoolOptions(
      options as DatabasePoolOptions | undefined,
      unsupported === undefined ? undefined : { unsupported }
    )
  } catch (error) {
    return error instanceof DatabaseException ? error : undefined
  }
  return undefined
}

describe('validatePoolOptions defaults', () => {
  /**
   * Defaults.
   *
   * Omitted options take the library's own defaults, the same for every engine.
   */
  it.each([
    ['undefined', undefined],
    ['an empty object', {}]
  ])('returns the library defaults for %s', (_label, options) => {
    // Arrange / Act
    const resolved = validatePoolOptions(options)

    // Assert
    expect(resolved).toEqual({
      max: 10,
      min: 0,
      acquireTimeoutMs: 10000,
      idleTimeoutMs: 10000,
      maxLifetimeMs: 0
    })
  })

  /**
   * Immutability.
   *
   * The resolved budget is frozen so no caller can change what an adapter reports.
   */
  it('returns a frozen object', () => {
    // Arrange / Act
    const resolved = validatePoolOptions({ max: 20 })

    // Assert
    expect(Object.isFrozen(resolved)).toBe(true)
  })

  /**
   * Given values.
   *
   * A value within bounds is returned as given, and members not given keep their default.
   */
  it('keeps the given values and defaults the rest', () => {
    // Arrange
    const options = {
      max: 20,
      min: 10,
      acquireTimeoutMs: 500,
      idleTimeoutMs: 0,
      maxLifetimeMs: 60000
    }

    // Act
    const resolved = validatePoolOptions(options)

    // Assert
    expect(resolved).toEqual(options)
    expect(validatePoolOptions({ max: 3 })).toEqual({
      max: 3,
      min: 0,
      acquireTimeoutMs: 10000,
      idleTimeoutMs: 10000,
      maxLifetimeMs: 0
    })
  })

  /**
   * Unrelated members.
   *
   * A member that is not one of the five is not read: the adapter's own validation owns it.
   */
  it('does not read members other than the five neutral options', () => {
    // Arrange
    const options = { max: 5, connectionString: 'postgres://user:secret@host/db' }

    // Act
    const resolved = validatePoolOptions(options)

    // Assert
    expect(resolved).toEqual({ ...validatePoolOptions({ max: 5 }) })
    expect(Object.keys(resolved)).toEqual([
      'max',
      'min',
      'acquireTimeoutMs',
      'idleTimeoutMs',
      'maxLifetimeMs'
    ])
  })
})

describe.each(BOUNDED_OPTIONS)('validatePoolOptions %s', (name, minimum, maximum, rule) => {
  /**
   * Both bounds accepted.
   *
   * The minimum and the maximum themselves are valid values.
   */
  it('accepts the minimum and the maximum', () => {
    // Arrange / Act / Assert
    expect(validatePoolOptions({ [name]: minimum })[name]).toBe(minimum)
    expect(validatePoolOptions({ [name]: maximum })[name]).toBe(maximum)
  })

  /**
   * One below the minimum.
   *
   * The value just under the lower bound is refused, naming the option path and the fixed rule.
   */
  it('refuses a value one below the minimum', () => {
    // Arrange / Act
    const refusal = catchRefusal({ [name]: minimum - 1 })

    // Assert
    expect(refusal?.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(refusal?.details).toEqual({ option: `pool.${name}`, rule })
  })

  /**
   * One above the maximum.
   *
   * The value just over the upper bound is refused, naming the option path and the fixed rule.
   */
  it('refuses a value one above the maximum', () => {
    // Arrange / Act
    const refusal = catchRefusal({ [name]: maximum + 1 })

    // Assert
    expect(refusal?.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(refusal?.details).toEqual({ option: `pool.${name}`, rule })
  })

  /**
   * Not an integer.
   *
   * A fractional number, NaN, Infinity, a numeric string and null are all refused; nothing is
   * coerced.
   */
  it.each(NON_INTEGERS)('refuses %s', (_label, value) => {
    // Arrange / Act
    const refusal = catchRefusal({ [name]: value })

    // Assert
    expect(refusal?.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(refusal?.details).toEqual({ option: `pool.${name}`, rule })
  })
})

describe('validatePoolOptions min against max', () => {
  /**
   * `min` above `max`.
   *
   * A floor above the ceiling is refused naming `pool.min`.
   */
  it('refuses min above the given max', () => {
    // Arrange / Act
    const refusal = catchRefusal({ max: 5, min: 6 })

    // Assert
    expect(refusal?.details).toEqual({
      option: 'pool.min',
      rule: 'must be an integer from 0 to pool.max'
    })
  })

  /**
   * `min` equal to `max`.
   *
   * Boundary: a floor equal to the ceiling keeps every connection open and is valid.
   */
  it('accepts min equal to max', () => {
    // Arrange / Act
    const resolved = validatePoolOptions({ max: 5, min: 5 })

    // Assert
    expect(resolved).toMatchObject({ max: 5, min: 5 })
  })

  /**
   * `min` against the default `max`.
   *
   * With `max` omitted the default of 10 is the ceiling.
   */
  it('refuses min above the default max when max is omitted', () => {
    // Arrange / Act
    const refusal = catchRefusal({ min: 11 })

    // Assert
    expect(refusal?.details).toEqual({
      option: 'pool.min',
      rule: 'must be an integer from 0 to pool.max'
    })
  })
})

describe('validatePoolOptions unsupported options', () => {
  /**
   * Omitted.
   *
   * An unsupported option that the caller did not give is not a refusal.
   */
  it('accepts an unsupported option that is omitted', () => {
    // Arrange / Act
    const refusal = catchRefusal({ max: 5 }, ['maxLifetimeMs'])

    // Assert
    expect(refusal).toBeUndefined()
  })

  /**
   * Given its default.
   *
   * An unsupported option given exactly its default behaves as omitted.
   */
  it('accepts an unsupported option given its default', () => {
    // Arrange / Act
    const refusal = catchRefusal({ maxLifetimeMs: 0 }, ['maxLifetimeMs'])

    // Assert
    expect(refusal).toBeUndefined()
  })

  /**
   * Given another value.
   *
   * An unsupported option given any other value is refused instead of ignored.
   */
  it('refuses an unsupported option given a non-default value', () => {
    // Arrange / Act
    const refusal = catchRefusal({ maxLifetimeMs: 60000 }, ['maxLifetimeMs'])

    // Assert
    expect(refusal?.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(refusal?.details).toEqual({
      option: 'pool.maxLifetimeMs',
      rule: 'is not supported by this adapter'
    })
  })

  /**
   * Empty list.
   *
   * A constraints object with no `unsupported` list restricts nothing.
   */
  it('accepts every option when the unsupported list is absent', () => {
    // Arrange / Act
    const resolved = validatePoolOptions({ maxLifetimeMs: 60000 }, {})

    // Assert
    expect(resolved.maxLifetimeMs).toBe(60000)
  })

  /**
   * Other options stay free.
   *
   * Listing one option as unsupported does not restrict the others.
   */
  it('leaves the options that are not listed unrestricted', () => {
    // Arrange / Act
    const resolved = validatePoolOptions({ max: 50 }, { unsupported: ['maxLifetimeMs'] })

    // Assert
    expect(resolved.max).toBe(50)
  })
})

describe('validatePoolOptions options argument', () => {
  /**
   * Not an object.
   *
   * `null`, a number and an array are refused naming `pool`.
   */
  it.each([
    ['null', null],
    ['a number', 5],
    ['a string', 'max=5'],
    ['an array', []]
  ])('refuses %s as the options', (_label, options) => {
    // Arrange / Act
    const refusal = catchRefusal(options)

    // Assert
    expect(refusal?.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(refusal?.details).toEqual({ option: 'pool', rule: 'must be an object' })
  })
})

describe('validatePoolOptions secrecy', () => {
  /**
   * No value in any output.
   *
   * The offending value appears neither in `details` nor in the message nor in the response body,
   * for an out-of-bounds number, a string that looks like a connection string and an unsupported
   * option.
   */
  it.each([
    ['an out-of-bounds number', { max: 123456789 }, undefined, '123456789'],
    [
      'a connection string in a numeric field',
      { max: 'postgres://u:hunter2@h/db' },
      undefined,
      'hunter2'
    ],
    ['an unsupported option', { maxLifetimeMs: 987654 }, ['maxLifetimeMs' as const], '987654']
  ])('never prints the value for %s', (_label, options, unsupported, sentinel) => {
    // Arrange / Act
    const refusal = catchRefusal(options, unsupported)

    // Assert
    expect(refusal).toBeDefined()
    expect(JSON.stringify(refusal?.details)).not.toContain(sentinel)
    expect(refusal?.message).not.toContain(sentinel)
    expect(JSON.stringify(refusal?.getResponse())).not.toContain(sentinel)
  })
})
