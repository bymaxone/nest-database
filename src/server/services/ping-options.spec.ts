/**
 * Unit tests for `readPingOptions`.
 *
 * Layer: unit.
 * Goal: every bound of `timeoutMs` at its extremes, every refusal naming a parameter and a fixed
 * rule and never a value, and the defaults.
 * Mocks: none.
 */
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import {
  DEFAULT_PING_TIMEOUT_MS,
  MAX_PING_TIMEOUT_MS,
  MIN_PING_TIMEOUT_MS,
  readPingOptions
} from './ping-options'

/**
 * Returns what a call throws.
 *
 * @param run - The call.
 * @returns The thrown value, or `undefined`.
 */
function thrownBy(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

describe('readPingOptions', () => {
  /** The bounds are the ones of the specification. */
  it('bounds the deadline to 100 to 60000 with a default of 2000', () => {
    // Arrange / Act / Assert
    expect([MIN_PING_TIMEOUT_MS, MAX_PING_TIMEOUT_MS, DEFAULT_PING_TIMEOUT_MS]).toStrictEqual([
      100, 60_000, 2000
    ])
  })

  /** No options at all: the defaults. */
  it('defaults every member when no options are given', () => {
    // Arrange / Act
    const resolved = readPingOptions(undefined)

    // Assert
    expect(resolved).toStrictEqual({ connection: undefined, timeoutMs: 2000, signal: undefined })
  })

  /** An empty object, and members given as `undefined`, take the defaults too. */
  it.each([[{}], [{ connection: undefined, timeoutMs: undefined, signal: undefined }]])(
    'defaults the members of %p',
    (options: unknown) => {
      // Arrange / Act
      const resolved = readPingOptions(options)

      // Assert
      expect(resolved).toStrictEqual({ connection: undefined, timeoutMs: 2000, signal: undefined })
    }
  )

  /** Every member given is kept as it was. */
  it('keeps the members it was given', () => {
    // Arrange
    const signal = new AbortController().signal

    // Act
    const resolved = readPingOptions({ connection: 'replica', timeoutMs: 500, signal })

    // Assert
    expect(resolved.connection).toBe('replica')
    expect(resolved.timeoutMs).toBe(500)
    expect(resolved.signal).toBe(signal)
  })

  /** The extremes the option accepts, and one step inside each. */
  it.each([[100], [101], [59_999], [60_000]])(
    'accepts a deadline of %p ms',
    (timeoutMs: number) => {
      // Arrange / Act
      const resolved = readPingOptions({ timeoutMs })

      // Assert
      expect(resolved.timeoutMs).toBe(timeoutMs)
    }
  )

  /** One step outside each bound, a fraction, and values that are not numbers. */
  it.each([
    [99],
    [60_001],
    [0],
    [-100],
    [100.5],
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
    [Number.NEGATIVE_INFINITY],
    ['2000'],
    [null],
    [2000n],
    [true]
  ])('refuses a deadline of %p', (timeoutMs: unknown) => {
    // Arrange / Act
    const error = thrownBy(() => readPingOptions({ timeoutMs }))

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
    expect((error as DatabaseException).details).toStrictEqual({
      parameter: 'timeoutMs',
      rule: 'must be an integer from 100 to 60000'
    })
  })

  /** A connection that is not a string. */
  it.each([[5], [null], [{}], [['default']]])(
    'refuses a connection of %p',
    (connection: unknown) => {
      // Arrange / Act
      const error = thrownBy(() => readPingOptions({ connection }))

      // Assert
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
      expect((error as DatabaseException).details).toStrictEqual({
        parameter: 'connection',
        rule: 'must be a string'
      })
    }
  )

  /** A signal that is not an `AbortSignal`, including an object that only looks like one. */
  it.each([
    [{}],
    [null],
    ['abort'],
    [{ aborted: false, addEventListener: (): undefined => undefined }]
  ])('refuses a signal of %p', (signal: unknown) => {
    // Arrange / Act
    const error = thrownBy(() => readPingOptions({ signal }))

    // Assert
    expect((error as DatabaseException).details).toStrictEqual({
      parameter: 'signal',
      rule: 'must be an AbortSignal'
    })
  })

  /** Options that are not an object. */
  it.each([[null], ['2000'], [2000], [true]])('refuses options of %p', (options: unknown) => {
    // Arrange / Act
    const error = thrownBy(() => readPingOptions(options))

    // Assert
    expect((error as DatabaseException).details).toStrictEqual({
      parameter: 'options',
      rule: 'must be an object'
    })
  })

  /**
   * An unknown property.
   *
   * The refusal names `options`, never the property: its name is the caller's own text.
   */
  it('refuses an unknown property without naming it', () => {
    // Arrange / Act
    const error = thrownBy(() => readPingOptions({ timeoutMs: 500, sqlText: 'select 1' }))

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
    expect((error as DatabaseException).details).toStrictEqual({
      parameter: 'options',
      rule: 'must hold only connection, timeoutMs and signal'
    })
    expect(JSON.stringify((error as DatabaseException).getResponse())).not.toContain('sqlText')
  })

  /** Each property is read once: a getter cannot answer differently the second time. */
  it('reads each property once', () => {
    // Arrange
    let reads = 0
    const options = {
      get timeoutMs(): number {
        reads += 1
        return reads === 1 ? 500 : 5
      }
    }

    // Act
    const resolved = readPingOptions(options)

    // Assert
    expect(resolved.timeoutMs).toBe(500)
    expect(reads).toBe(1)
  })
})
