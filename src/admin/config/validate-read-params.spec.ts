/**
 * Unit tests for the validators of the parameter objects of the admin reads.
 *
 * Layer: unit.
 * Goal: every row of the parameter table is enforced with its code and no coercion, an unknown
 * member and a value that is not a plain object are refused, a member given as `undefined` is
 * absent, and the details of a refusal hold allowlisted keys only and never the refused value
 * (except `limit` and `maxLimit`).
 * Mocks: none.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { thrownBy } from '../../../test/support/admin-helpers'
import {
  assertKnownProperties,
  readCommonParams,
  readLimit,
  readMinCalls,
  readShouldBypassCache,
  readSignal,
  readSortBy,
  resolveConnectionName
} from './validate-read-params'

/** The keys `details` may carry on a refusal of a parameter. */
const ALLOWED_DETAIL_KEYS = ['parameter', 'rule', 'limit', 'maxLimit']

/** A value no rule of the library would ever print on its own. */
const SENTINEL = 'zq-sentinel-value'

/**
 * Asserts that a call is refused with a code and returns the exception.
 *
 * @param run - The call.
 * @param code - The expected code.
 * @returns The exception.
 */
function refusal(run: () => unknown, code: string): DatabaseException {
  const error = thrownBy(run)
  expect(error).toBeInstanceOf(DatabaseException)
  expect((error as DatabaseException).code).toBe(code)
  return error as DatabaseException
}

/**
 * Asserts that a refusal holds allowlisted keys only and none of the planted value.
 *
 * @param error - The exception.
 * @param value - The value a caller planted.
 */
function expectClean(error: DatabaseException, value: string): void {
  expect(Object.keys(error.details ?? {}).every((key) => ALLOWED_DETAIL_KEYS.includes(key))).toBe(
    true
  )
  expect(JSON.stringify([error.message, error.details, error.getResponse()])).not.toContain(value)
}

const known = (): boolean => true
const unknown = (): boolean => false

describe('assertKnownProperties', () => {
  /**
   * No parameters.
   *
   * Every read may be called with no argument.
   */
  it('accepts undefined as no parameters', () => {
    // Arrange / Act / Assert
    expect(assertKnownProperties(undefined, ['limit'])).toStrictEqual({})
  })

  /**
   * Plain objects.
   *
   * An object literal and `Object.create(null)` are plain; their allowed members are returned.
   */
  it('accepts a plain object and a prototype-less object', () => {
    // Arrange
    const bare = Object.assign(Object.create(null) as object, { limit: 3 })

    // Act / Assert
    expect(assertKnownProperties({ limit: 5 }, ['limit'])).toStrictEqual({ limit: 5 })
    expect(assertKnownProperties(bare, ['limit'])).toStrictEqual({ limit: 3 })
  })

  /**
   * R7-a: absent versus `undefined`.
   *
   * A member whose value is `undefined` is absent, even when it is not an accepted member, so a
   * controller that passes `{ limit: query.limit }` with no `limit` in the query works.
   */
  it('treats a member whose value is undefined as absent', () => {
    // Arrange / Act
    const given = assertKnownProperties({ limit: undefined, where: undefined }, ['limit'])

    // Assert
    expect(given).toStrictEqual({})
    expect(Object.keys(given)).toHaveLength(0)
  })

  /**
   * A params value that is not a plain object.
   *
   * `null`, an array, a class instance, a primitive and a function are refused.
   */
  it.each([[null], [[]], [new Date()], ['limit'], [5], [true], [(): undefined => undefined]])(
    'refuses %j as the parameters',
    (value) => {
      // Arrange / Act
      const error = refusal(
        () => assertKnownProperties(value, ['limit']),
        DATABASE_ERROR_CODES.INVALID_QUERY
      )

      // Assert
      expect(error.details).toStrictEqual({ parameter: 'params', rule: 'must be an object' })
    }
  )

  /**
   * An unknown member.
   *
   * `{ limit: 5, where: '1=1' }` is refused and names `where`, never its value.
   */
  it('refuses an unknown member and names it without its value', () => {
    // Arrange / Act
    const error = refusal(
      () => assertKnownProperties({ limit: 5, where: SENTINEL }, ['limit']),
      DATABASE_ERROR_CODES.INVALID_QUERY
    )

    // Assert
    expect(error.details).toStrictEqual({
      parameter: 'where',
      rule: 'is not a parameter of this read'
    })
    expectClean(error, SENTINEL)
  })

  /**
   * A hostile member name.
   *
   * A name that is not a short identifier is not repeated: the refusal names `params`.
   */
  it.each([
    ["'; DROP TABLE x; --"],
    ['a'.repeat(65)],
    ['9starts_with_digit'],
    ['with space'],
    ['line\nbreak'],
    ['']
  ])('does not repeat the unknown member name %j', (name) => {
    // Arrange / Act
    const error = refusal(
      () => assertKnownProperties({ [name]: 1 }, ['limit']),
      DATABASE_ERROR_CODES.INVALID_QUERY
    )

    // Assert
    expect(error.details).toStrictEqual({
      parameter: 'params',
      rule: 'is not a parameter of this read'
    })
  })

  /**
   * The edge of a repeatable name.
   *
   * A 64-character identifier is repeated, and an underscore may start one.
   */
  it('repeats an unknown member name of 64 identifier characters', () => {
    // Arrange
    const name = `_${'a'.repeat(63)}`

    // Act
    const error = refusal(
      () => assertKnownProperties({ [name]: 1 }, []),
      DATABASE_ERROR_CODES.INVALID_QUERY
    )

    // Assert
    expect(error.details).toStrictEqual({
      parameter: name,
      rule: 'is not a parameter of this read'
    })
  })

  /**
   * A member that exists on another read.
   *
   * Accepted members are per read: `sortBy` is refused where it is not listed.
   */
  it('refuses a member that is not in the allowed list of this read', () => {
    // Arrange / Act
    const error = refusal(
      () => assertKnownProperties({ sortBy: 'calls' }, ['limit']),
      DATABASE_ERROR_CODES.INVALID_QUERY
    )

    // Assert
    expect(error.details).toMatchObject({ parameter: 'sortBy' })
  })

  /**
   * A getter is read once.
   *
   * The snapshot is taken in one pass, so a getter that answers differently the second time
   * cannot pass validation with one value and be used with another.
   */
  it('reads every member once', () => {
    // Arrange
    let reads = 0
    const params = {
      get limit(): number {
        reads += 1
        return reads
      }
    }

    // Act
    const given = assertKnownProperties(params, ['limit'])

    // Assert
    expect(reads).toBe(1)
    expect(given).toStrictEqual({ limit: 1 })
  })
})

describe('resolveConnectionName', () => {
  /** An omitted connection is the default one. */
  it('resolves undefined to default', () => {
    // Arrange / Act / Assert
    expect(resolveConnectionName(undefined, unknown)).toBe('default')
  })

  /** A registered name is returned as given. */
  it('returns a registered name', () => {
    // Arrange / Act / Assert
    expect(resolveConnectionName('replica', (name) => name === 'replica')).toBe('replica')
  })

  /**
   * An unknown name.
   *
   * It is `connection_not_found` with no `details` (the caller's string is not a registered name)
   * and the name is nowhere in the exception.
   */
  it('refuses an unknown name with connection_not_found and no details', () => {
    // Arrange / Act
    const error = refusal(
      () => resolveConnectionName(SENTINEL, unknown),
      DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND
    )

    // Assert
    expect(error.details).toBeNull()
    expectClean(error, SENTINEL)
  })

  /**
   * A name that is not a string.
   *
   * It is `invalid_query` naming the parameter, and the type of the value is not coerced.
   */
  it.each([[5], [null], [{}], [['default']], [true]])('refuses %j as a connection', (value) => {
    // Arrange / Act
    const error = refusal(
      () => resolveConnectionName(value, known),
      DATABASE_ERROR_CODES.INVALID_QUERY
    )

    // Assert
    expect(error.details).toStrictEqual({ parameter: 'connection', rule: 'must be a string' })
  })
})

describe('readSignal', () => {
  /** No signal is no signal. */
  it('accepts undefined', () => {
    // Arrange / Act / Assert
    expect(readSignal(undefined)).toBeUndefined()
  })

  /** An `AbortSignal` is returned as given, aborted or not. */
  it('returns an AbortSignal by identity', () => {
    // Arrange
    const signal = new AbortController().signal

    // Act / Assert
    expect(readSignal(signal)).toBe(signal)
  })

  /** Anything that only looks like a signal is refused. */
  it.each([[{ aborted: false }], ['signal'], [null], [1], [true]])('refuses %j', (value) => {
    // Arrange / Act
    const error = refusal(() => readSignal(value), DATABASE_ERROR_CODES.INVALID_QUERY)

    // Assert
    expect(error.details).toStrictEqual({ parameter: 'signal', rule: 'must be an AbortSignal' })
  })
})

describe('readShouldBypassCache', () => {
  /** An omitted flag is `false`. */
  it('defaults to false', () => {
    // Arrange / Act / Assert
    expect(readShouldBypassCache(undefined)).toBe(false)
  })

  /** Both booleans are honoured. */
  it('returns a boolean as given', () => {
    // Arrange / Act / Assert
    expect(readShouldBypassCache(true)).toBe(true)
    expect(readShouldBypassCache(false)).toBe(false)
  })

  /** `'true'` is a string and is never coerced. */
  it.each([['true'], ['false'], [1], [0], [null], [{}]])('refuses %j', (value) => {
    // Arrange / Act
    const error = refusal(() => readShouldBypassCache(value), DATABASE_ERROR_CODES.INVALID_QUERY)

    // Assert
    expect(error.details).toStrictEqual({
      parameter: 'shouldBypassCache',
      rule: 'must be a boolean'
    })
  })
})

describe('readLimit', () => {
  /** An omitted limit is the default. */
  it('defaults to the default limit', () => {
    // Arrange / Act / Assert
    expect(readLimit(undefined, 20, 100)).toBe(20)
  })

  /** One, the maximum and a value between are accepted. */
  it.each([[1], [50], [100]])('accepts %j', (value) => {
    // Arrange / Act / Assert
    expect(readLimit(value, 20, 100)).toBe(value)
  })

  /**
   * Values that are not an integer of at least 1.
   *
   * §14.10: `'10'`, `10.5`, `0`, `-1`, `NaN` and `Infinity` are `invalid_query`, with no value in
   * the exception.
   */
  it.each([['10'], [10.5], [0], [-1], [NaN], [Infinity], [-Infinity], [null], [true], [{}]])(
    'refuses %j as invalid_query',
    (value) => {
      // Arrange / Act
      const error = refusal(() => readLimit(value, 20, 100), DATABASE_ERROR_CODES.INVALID_QUERY)

      // Assert
      expect(error.details).toStrictEqual({
        parameter: 'limit',
        rule: 'must be an integer of at least 1'
      })
    }
  )

  /**
   * Above the ceiling.
   *
   * `maxLimit + 1` is `limit_exceeded` with the two numbers and is never clamped; exactly
   * `maxLimit` is accepted.
   */
  it('refuses a limit above maxLimit with limit_exceeded and the two numbers', () => {
    // Arrange / Act
    const error = refusal(() => readLimit(101, 20, 100), DATABASE_ERROR_CODES.LIMIT_EXCEEDED)

    // Assert
    expect(error.details).toStrictEqual({ parameter: 'limit', limit: 101, maxLimit: 100 })
    expect(readLimit(100, 20, 100)).toBe(100)
  })
})

describe('readMinCalls', () => {
  /** An omitted `minCalls` is the default. */
  it('defaults to the given default', () => {
    // Arrange / Act / Assert
    expect(readMinCalls(undefined, 7)).toBe(7)
  })

  /** Both edges are accepted. */
  it.each([[1], [1000000]])('accepts %j', (value) => {
    // Arrange / Act / Assert
    expect(readMinCalls(value, 7)).toBe(value)
  })

  /** One step outside each edge, a fraction and a string are refused. */
  it.each([[0], [1000001], [1.5], ['5'], [NaN], [Infinity], [null]])('refuses %j', (value) => {
    // Arrange / Act
    const error = refusal(() => readMinCalls(value, 7), DATABASE_ERROR_CODES.INVALID_QUERY)

    // Assert
    expect(error.details).toStrictEqual({
      parameter: 'minCalls',
      rule: 'must be an integer from 1 to 1000000'
    })
  })
})

describe('readSortBy', () => {
  const keys = ['total_bytes', 'record_estimate'] as const

  /** An omitted key is the default. */
  it('resolves undefined to the default key', () => {
    // Arrange / Act / Assert
    expect(readSortBy(undefined, keys, 'total_bytes')).toBe('total_bytes')
  })

  /** A member of the engine's keys is accepted. */
  it('returns a key the engine supports', () => {
    // Arrange / Act / Assert
    expect(readSortBy('record_estimate', keys, 'total_bytes')).toBe('record_estimate')
  })

  /**
   * A key outside the engine's keys.
   *
   * It is refused, never ignored, and its text is not repeated. A non-string is refused too.
   */
  it.each([[SENTINEL], ['calls'], [''], [5], [null], [{}]])('refuses %j', (value) => {
    // Arrange / Act
    const error = refusal(
      () => readSortBy(value, keys, 'total_bytes'),
      DATABASE_ERROR_CODES.INVALID_QUERY
    )

    // Assert
    expect(error.details).toStrictEqual({
      parameter: 'sortBy',
      rule: 'must be one of the sort keys of the connection'
    })
    expectClean(error, SENTINEL)
  })

  /**
   * A default the engine lacks.
   *
   * The effective key is checked, so the adapter never receives a key it does not support.
   */
  it('refuses a default the engine does not support', () => {
    // Arrange / Act
    const error = refusal(
      () => readSortBy(undefined, ['record_estimate'], 'total_bytes'),
      DATABASE_ERROR_CODES.INVALID_QUERY
    )

    // Assert
    expect(error.details).toMatchObject({ parameter: 'sortBy' })
  })
})

describe('readCommonParams', () => {
  /** No parameters resolve to the defaults. */
  it('resolves no parameters to the defaults', () => {
    // Arrange / Act
    const common = readCommonParams(undefined, [], known)

    // Assert
    expect(common).toStrictEqual({
      connection: 'default',
      signal: undefined,
      shouldBypassCache: false,
      given: {}
    })
  })

  /** Every common member and the extra ones given are returned. */
  it('returns the common members and every member given', () => {
    // Arrange
    const signal = new AbortController().signal

    // Act
    const common = readCommonParams(
      { connection: 'replica', signal, shouldBypassCache: true, limit: 3 },
      ['limit'],
      known
    )

    // Assert
    expect(common.connection).toBe('replica')
    expect(common.signal).toBe(signal)
    expect(common.shouldBypassCache).toBe(true)
    expect(common.given).toStrictEqual({
      connection: 'replica',
      signal,
      shouldBypassCache: true,
      limit: 3
    })
  })

  /** A member of another read is refused: the extra keys are the read's own. */
  it('refuses an extra member the read did not list', () => {
    // Arrange / Act
    const error = refusal(
      () => readCommonParams({ limit: 3 }, [], known),
      DATABASE_ERROR_CODES.INVALID_QUERY
    )

    // Assert
    expect(error.details).toMatchObject({ parameter: 'limit' })
  })

  /**
   * The order of the checks.
   *
   * Unknown members come first, then `connection`, `signal` and `shouldBypassCache`: a call that
   * breaks several rules is refused for the first one in that order.
   */
  it('checks shape, connection, signal and shouldBypassCache in that order', () => {
    // Arrange
    const codeOf = (params: unknown): unknown =>
      (thrownBy(() => readCommonParams(params, [], unknown)) as DatabaseException).code

    // Act / Assert
    expect(codeOf({ where: 1, connection: 'x', signal: 1, shouldBypassCache: 1 })).toBe(
      DATABASE_ERROR_CODES.INVALID_QUERY
    )
    expect(codeOf({ connection: 'x', signal: 1, shouldBypassCache: 1 })).toBe(
      DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND
    )
    expect(
      (
        thrownBy(() =>
          readCommonParams({ signal: 1, shouldBypassCache: 1 }, [], known)
        ) as DatabaseException
      ).details
    ).toMatchObject({ parameter: 'signal' })
    expect(
      (
        thrownBy(() =>
          readCommonParams({ shouldBypassCache: 'true' }, [], known)
        ) as DatabaseException
      ).details
    ).toMatchObject({ parameter: 'shouldBypassCache' })
  })
})
