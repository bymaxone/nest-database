/**
 * Validation of the parameter objects of the admin reads.
 *
 * Layer: configuration. Pure functions, no NestJS. A parameter is validated by type and value
 * before anything is sent; nothing is coerced (`'10'` is not `10`, `'true'` is not `true`); a
 * member whose value is `undefined` counts as absent; an unknown member is refused. A refusal
 * names the parameter and a fixed rule, and carries no caller value except the `limit` of a
 * `database.limit_exceeded`.
 */
import {
  DATABASE_ERROR_CODES,
  DEFAULT_DATABASE_CONNECTION,
  DatabaseException
} from '@bymax-one/nest-database'

/** The members every server read accepts. */
export const COMMON_READ_PARAMS: readonly string[] = Object.freeze([
  'connection',
  'signal',
  'shouldBypassCache'
])

/** The fewest executions `minCalls` may ask for. */
export const MIN_CALLS_MINIMUM = 1

/** The most executions `minCalls` may ask for. */
export const MIN_CALLS_MAXIMUM = 1_000_000

/** The members of a parameter object that carry a value, each read once. */
export type ReadParamsSnapshot = Readonly<Record<string, unknown>>

/** What every server read takes from its parameters before its own members are read. */
export interface CommonReadParams {
  /** The registered connection the read addresses. */
  readonly connection: string
  /** The caller's signal, when it gave one. */
  readonly signal: AbortSignal | undefined
  /** Whether the caller asked for a result read now. */
  readonly shouldBypassCache: boolean
  /** Every member the caller gave, for the validators of the members the read adds. */
  readonly given: ReadParamsSnapshot
}

/** The shape of a parameter name that is safe to repeat in a response. */
const REPEATABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

/**
 * Builds the refusal of one parameter.
 *
 * @param parameter - The parameter name.
 * @param rule - A fixed sentence naming the rule that was broken.
 * @returns The exception to throw.
 */
export function refuseParameter(parameter: string, rule: string): DatabaseException {
  return new DatabaseException(DATABASE_ERROR_CODES.INVALID_QUERY, { parameter, rule })
}

/**
 * Tells whether a value is a plain object: one made by an object literal or `Object.create(null)`.
 *
 * @param value - Any value.
 * @returns `true` for a plain object; `false` for `null`, an array, a class instance or a primitive.
 */
function isPlainObject(value: unknown): value is object {
  if (value === null) {
    return false
  }
  // A primitive has the prototype of its wrapper, which is neither `Object.prototype` nor `null`.
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * Checks the shape of a parameter object and reads its members once.
 *
 * @param params - Whatever the caller passed; `undefined` stands for no parameters.
 * @param allowed - The members the read accepts.
 * @returns A copy of the members that carry a value. A member whose value is `undefined` is
 *   absent, so a controller that passes `{ limit: query.limit }` with no `limit` in the query works.
 * @throws DatabaseException `database.invalid_query` when `params` is not a plain object, or when
 *   it holds a member the read does not accept. The unknown name is repeated only when it is a short
 *   identifier, so that a hostile key never reaches a response body.
 */
export function assertKnownProperties(
  params: unknown,
  allowed: readonly string[]
): ReadParamsSnapshot {
  if (params === undefined) {
    return {}
  }
  if (!isPlainObject(params)) {
    throw refuseParameter('params', 'must be an object')
  }
  const given: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined) {
      continue
    }
    if (!allowed.includes(name)) {
      throw refuseParameter(
        REPEATABLE_NAME.test(name) ? name : 'params',
        'is not a parameter of this read'
      )
    }
    given[name] = value
  }
  return given
}

/**
 * Resolves the connection a read addresses.
 *
 * @param value - The `connection` member as given.
 * @param hasConnection - Tells whether a name is registered.
 * @returns The name; `'default'` when none was given.
 * @throws DatabaseException `database.invalid_query` for a value that is not a string;
 *   `database.connection_not_found`, with no `details`, for a name that is not registered: the
 *   caller's string is not a registered name and is never repeated.
 */
export function resolveConnectionName(
  value: unknown,
  hasConnection: (name: string) => boolean
): string {
  if (value === undefined) {
    return DEFAULT_DATABASE_CONNECTION
  }
  if (typeof value !== 'string') {
    throw refuseParameter('connection', 'must be a string')
  }
  if (!hasConnection(value)) {
    throw new DatabaseException(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
  }
  return value
}

/**
 * Validates `signal`.
 *
 * @param value - The member as given.
 * @returns The signal, or `undefined` when none was given.
 * @throws DatabaseException `database.invalid_query` when the value is not an `AbortSignal`.
 */
export function readSignal(value: unknown): AbortSignal | undefined {
  if (value === undefined) {
    return undefined
  }
  if (!(value instanceof AbortSignal)) {
    throw refuseParameter('signal', 'must be an AbortSignal')
  }
  return value
}

/**
 * Validates `shouldBypassCache`.
 *
 * @param value - The member as given.
 * @returns The flag; `false` when none was given.
 * @throws DatabaseException `database.invalid_query` when the value is not a boolean.
 */
export function readShouldBypassCache(value: unknown): boolean {
  if (value === undefined) {
    return false
  }
  if (typeof value !== 'boolean') {
    throw refuseParameter('shouldBypassCache', 'must be a boolean')
  }
  return value
}

/**
 * Validates `limit`.
 *
 * @param value - The member as given.
 * @param defaultLimit - What an omitted `limit` resolves to.
 * @param maxLimit - The ceiling of `limit`.
 * @returns The limit.
 * @throws DatabaseException `database.invalid_query` when the value is not an integer of at least
 *   1; `database.limit_exceeded`, with `details.limit` and `details.maxLimit`, when it is above
 *   `maxLimit` (never clamped).
 */
export function readLimit(value: unknown, defaultLimit: number, maxLimit: number): number {
  if (value === undefined) {
    return defaultLimit
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw refuseParameter('limit', 'must be an integer of at least 1')
  }
  if (value > maxLimit) {
    throw new DatabaseException(DATABASE_ERROR_CODES.LIMIT_EXCEEDED, {
      parameter: 'limit',
      limit: value,
      maxLimit
    })
  }
  return value
}

/**
 * Validates `minCalls`.
 *
 * @param value - The member as given.
 * @param defaultMinCalls - What an omitted `minCalls` resolves to.
 * @returns The value.
 * @throws DatabaseException `database.invalid_query` when the value is not an integer from 1 to
 *   1000000.
 */
export function readMinCalls(value: unknown, defaultMinCalls: number): number {
  if (value === undefined) {
    return defaultMinCalls
  }
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < MIN_CALLS_MINIMUM ||
    value > MIN_CALLS_MAXIMUM
  ) {
    throw refuseParameter('minCalls', 'must be an integer from 1 to 1000000')
  }
  return value
}

/**
 * Validates `sortBy` against the keys of the connection's engine.
 *
 * @param value - The member as given.
 * @param allowed - The keys the engine supports.
 * @param defaultKey - What an omitted `sortBy` resolves to.
 * @returns The key, a member of `allowed`.
 * @throws DatabaseException `database.invalid_query` when the effective key is not a member of
 *   `allowed`: a key the engine does not support is refused, never ignored.
 */
export function readSortBy<TKey extends string>(
  value: unknown,
  allowed: readonly TKey[],
  defaultKey: TKey
): TKey {
  const key = value === undefined ? defaultKey : value
  const match = allowed.find((candidate) => candidate === key)
  if (match === undefined) {
    throw refuseParameter('sortBy', 'must be one of the sort keys of the connection')
  }
  return match
}

/**
 * Validates the members every server read accepts, in the order the specification fixes: shape and
 * unknown members, `connection`, `signal`, `shouldBypassCache`.
 *
 * @param params - Whatever the caller passed.
 * @param extraKeys - The members the read accepts besides the common ones.
 * @param hasConnection - Tells whether a name is registered.
 * @returns The common members, and every member given for the validators of the extra ones.
 * @throws DatabaseException as the validators it calls do.
 */
export function readCommonParams(
  params: unknown,
  extraKeys: readonly string[],
  hasConnection: (name: string) => boolean
): CommonReadParams {
  const given = assertKnownProperties(params, [...COMMON_READ_PARAMS, ...extraKeys])
  return {
    connection: resolveConnectionName(given.connection, hasConnection),
    signal: readSignal(given.signal),
    shouldBypassCache: readShouldBypassCache(given.shouldBypassCache),
    given
  }
}
