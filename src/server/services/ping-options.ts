/**
 * The options of `DatabaseService.ping`, validated.
 *
 * Layer: service support. A bad argument is a programming error and is refused before anything
 * reaches the adapter; a refusal names the parameter and a fixed rule and never the value or a
 * property name the caller made up.
 */
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'

import type { DatabaseExceptionDetails } from '../errors/database-exception-details'

/** The shortest ping deadline, in milliseconds. */
export const MIN_PING_TIMEOUT_MS = 100

/** The longest ping deadline, in milliseconds. */
export const MAX_PING_TIMEOUT_MS = 60_000

/** The ping deadline when none is given, in milliseconds. */
export const DEFAULT_PING_TIMEOUT_MS = 2000

/** What a caller may give `ping` and `isHealthy`. */
export interface DatabasePingOptions {
  /** Connection name. Default: `'default'`. */
  connection?: string
  /** The deadline, an integer from 100 to 60000. Default: 2000. */
  timeoutMs?: number
  /** Aborts the wait. */
  signal?: AbortSignal
}

/** The options once validated and defaulted. */
export interface ResolvedPingOptions {
  /** The connection name; `undefined` means the default connection. */
  readonly connection: string | undefined
  /** The deadline, in milliseconds. */
  readonly timeoutMs: number
  /** The caller's signal, when one was given. */
  readonly signal: AbortSignal | undefined
}

/** The members of `DatabasePingOptions`: every other property is refused. */
const KNOWN_KEYS: readonly string[] = Object.freeze(['connection', 'timeoutMs', 'signal'])

/**
 * Builds the refusal of a bad argument.
 *
 * @param parameter - The parameter that failed.
 * @param rule - A fixed sentence naming the rule it broke.
 * @returns The exception to throw.
 */
function refuse(parameter: string, rule: string): DatabaseException {
  return new DatabaseException(DATABASE_ERROR_CODES.INVALID_QUERY, {
    parameter,
    rule
  } satisfies DatabaseExceptionDetails)
}

/**
 * Tells whether a value is a usable deadline.
 *
 * @param value - Any value.
 * @returns `true` for an integer from 100 to 60000.
 */
function isTimeoutMs(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_PING_TIMEOUT_MS &&
    value <= MAX_PING_TIMEOUT_MS
  )
}

/**
 * Validates the options of `ping` and `isHealthy`.
 *
 * Nothing is coerced, and each property is read once. An omitted `connection`, `timeoutMs` or
 * `signal`, and one given as `undefined`, take their defaults.
 *
 * @param options - Whatever the caller passed.
 * @returns The options, defaulted.
 * @throws DatabaseException `database.invalid_query` naming `options`, `connection`, `timeoutMs`
 *   or `signal`, never a value: `options` is not an object or has a property that is not a member
 *   of `DatabasePingOptions`; `connection` is not a string; `timeoutMs` is not an integer from
 *   100 to 60000; `signal` is not an `AbortSignal`.
 */
export function readPingOptions(options: unknown): ResolvedPingOptions {
  if (options === undefined) {
    return { connection: undefined, timeoutMs: DEFAULT_PING_TIMEOUT_MS, signal: undefined }
  }
  if (typeof options !== 'object' || options === null) {
    throw refuse('options', 'must be an object')
  }
  if (Object.keys(options).some((key) => !KNOWN_KEYS.includes(key))) {
    throw refuse('options', 'must hold only connection, timeoutMs and signal')
  }
  const { connection, timeoutMs, signal } = options as Record<string, unknown>
  if (connection !== undefined && typeof connection !== 'string') {
    throw refuse('connection', 'must be a string')
  }
  if (timeoutMs !== undefined && !isTimeoutMs(timeoutMs)) {
    throw refuse(
      'timeoutMs',
      `must be an integer from ${String(MIN_PING_TIMEOUT_MS)} to ${String(MAX_PING_TIMEOUT_MS)}`
    )
  }
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw refuse('signal', 'must be an AbortSignal')
  }
  return { connection, timeoutMs: timeoutMs ?? DEFAULT_PING_TIMEOUT_MS, signal }
}
