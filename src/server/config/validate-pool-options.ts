/**
 * Validation of the engine-neutral pool budget.
 *
 * Layer: configuration. Every adapter calls {@link validatePoolOptions} so that a connection
 * behaves alike whatever engine is behind it. A refusal names the option path and a fixed rule and
 * never the value: a secret placed in the wrong field would otherwise be printed by the failure.
 */
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'

import type { DatabaseExceptionDetails } from '../errors/database-exception-details'
import type {
  DatabasePoolOptions,
  ResolvedDatabasePoolOptions
} from '../interfaces/database-module-options.interface'

/** The largest value a timeout option accepts: the largest delay a timer takes. */
const MAX_TIMEOUT_MS = 2_147_483_647

/** The bounds and the default of one neutral pool option. */
interface PoolOptionRule {
  /** The option name, as it appears after `pool.` in a refusal. */
  readonly name: keyof DatabasePoolOptions
  /** The value an omitted option takes. */
  readonly default: number
  /** The smallest accepted value. */
  readonly minimum: number
  /** The largest accepted value, or `'pool.max'` for the option bounded by the resolved `max`. */
  readonly maximum: number | 'pool.max'
}

/** The five neutral options in declaration order, each with its default and its bounds. */
const POOL_OPTION_RULES = Object.freeze({
  max: { name: 'max', default: 10, minimum: 1, maximum: 1000 },
  min: { name: 'min', default: 0, minimum: 0, maximum: 'pool.max' },
  acquireTimeoutMs: {
    name: 'acquireTimeoutMs',
    default: 10_000,
    minimum: 100,
    maximum: MAX_TIMEOUT_MS
  },
  idleTimeoutMs: { name: 'idleTimeoutMs', default: 10_000, minimum: 0, maximum: MAX_TIMEOUT_MS },
  maxLifetimeMs: { name: 'maxLifetimeMs', default: 0, minimum: 0, maximum: MAX_TIMEOUT_MS }
} as const satisfies Record<keyof DatabasePoolOptions, PoolOptionRule>)

/** The rule of the `pool` value itself. */
const OBJECT_RULE = 'must be an object'

/** The rule of an option the adapter cannot honour. */
const UNSUPPORTED_RULE = 'is not supported by this adapter'

/**
 * Builds the refusal of one option.
 *
 * @param option - The option path, such as `pool.max`.
 * @param rule - A fixed sentence naming the rule that was broken.
 * @returns The exception to throw.
 */
function refuse(option: string, rule: string): DatabaseException {
  return new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, {
    option,
    rule
  } satisfies DatabaseExceptionDetails)
}

/**
 * Resolves one option: the default when omitted, the value when it is an integer within bounds.
 *
 * @param value - The member as the caller gave it.
 * @param rule - The option's default and bounds.
 * @param upper - The largest accepted value for this call (the resolved `max` for `min`).
 * @returns The resolved value.
 * @throws DatabaseException `database.invalid_options` naming `pool.<option>`.
 */
function resolveOption(value: unknown, rule: PoolOptionRule, upper: number): number {
  if (value === undefined) {
    return rule.default
  }
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < rule.minimum ||
    value > upper
  ) {
    throw refuse(
      `pool.${rule.name}`,
      `must be an integer from ${String(rule.minimum)} to ${String(rule.maximum)}`
    )
  }
  return value
}

/**
 * Applies the library's defaults and bounds to the neutral pool options.
 *
 * Throws `database.invalid_options` naming the option, never its value. An option listed in
 * `unsupported` is refused when it is given a value other than its default. Members other than the
 * five neutral options are not read: an adapter validates its own fields.
 *
 * @param options - The pool options as the caller wrote them, or `undefined` for all defaults.
 * @param constraints - `unsupported` lists the options the adapter cannot honour.
 * @returns The five options resolved, frozen.
 * @throws DatabaseException `database.invalid_options` when `options` is not an object, an option
 *   is not an integer within its bounds, `min` exceeds `max`, or an unsupported option is set.
 */
export function validatePoolOptions(
  options: DatabasePoolOptions | undefined,
  constraints?: {
    /** The options the adapter cannot honour; setting one is refused. */
    unsupported?: readonly (keyof DatabasePoolOptions)[]
  }
): ResolvedDatabasePoolOptions {
  const candidate: unknown = options
  if (
    candidate !== undefined &&
    (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate))
  ) {
    throw refuse('pool', OBJECT_RULE)
  }
  const given: DatabasePoolOptions = options ?? {}
  const rules = POOL_OPTION_RULES
  const max = resolveOption(given.max, rules.max, rules.max.maximum)
  const min = resolveOption(given.min, rules.min, max)
  const resolved: ResolvedDatabasePoolOptions = Object.freeze({
    max,
    min,
    acquireTimeoutMs: resolveOption(given.acquireTimeoutMs, rules.acquireTimeoutMs, MAX_TIMEOUT_MS),
    idleTimeoutMs: resolveOption(given.idleTimeoutMs, rules.idleTimeoutMs, MAX_TIMEOUT_MS),
    maxLifetimeMs: resolveOption(given.maxLifetimeMs, rules.maxLifetimeMs, MAX_TIMEOUT_MS)
  })
  for (const name of constraints?.unsupported ?? []) {
    if (resolved[name] !== rules[name].default) {
      throw refuse(`pool.${name}`, UNSUPPORTED_RULE)
    }
  }
  return resolved
}
