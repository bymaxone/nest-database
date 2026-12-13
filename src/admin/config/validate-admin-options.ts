/**
 * Validation of the admin options.
 *
 * Layer: configuration. {@link validateAdminOptions} runs when the module is wired. A refusal names
 * the option path and a fixed rule and never the value: an entry of
 * `additionalSensitivePatterns` is the very word the application wants kept out of every output,
 * so it is never repeated, and nothing is coerced.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { MAX_ADDITIONAL_SENSITIVE_PATTERNS } from '../bymax-database-admin.constants'
import {
  ADMIN_OPTION_BOUNDS,
  DEFAULT_ADMIN_OPTIONS,
  MAX_SENSITIVE_PATTERN_LENGTH,
  MIN_SENSITIVE_PATTERN_LENGTH
} from './default-admin-options'

/** An object the options may be read from. */
type Dictionary = Readonly<Record<string, unknown>>

/** The name of a numeric option with a fixed range. */
type RangedOption = keyof typeof ADMIN_OPTION_BOUNDS

/** The ranged options other than `maxLimit`, which is read first because `defaultLimit` needs it. */
const OTHER_RANGED_OPTIONS: readonly RangedOption[] = Object.freeze([
  'readTimeoutMs',
  'deadlineGraceMs',
  'statementTextMaxLength',
  'clientLimit',
  'clientAddressLimit',
  'cacheTtlMs',
  'minCallsDefault'
])

/** The rules of the refusals: fixed sentences that never contain a given value. */
const RULES = Object.freeze({
  object: 'must be an object',
  defaultLimit: 'must be an integer from 1 to maxLimit',
  boolean: 'must be a boolean',
  patternList: `must be an array of at most ${String(MAX_ADDITIONAL_SENSITIVE_PATTERNS)} strings`,
  patternString: 'must be a string',
  patternLength: `must have ${String(MIN_SENSITIVE_PATTERN_LENGTH)} to ${String(MAX_SENSITIVE_PATTERN_LENGTH)} UTF-16 units`,
  patternWhitespace: 'must have no leading or trailing white space',
  patternControl: 'must contain no control character'
})

/**
 * Builds the refusal of one option.
 *
 * @param option - The option path, such as `additionalSensitivePatterns[2]`.
 * @param rule - A fixed sentence naming the rule that was broken.
 * @returns The exception to throw.
 */
function refuse(option: string, rule: string): DatabaseException {
  return new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, { option, rule })
}

/**
 * Tells whether a value is an object that is not an array.
 *
 * @param value - Any value.
 * @returns `true` for a non-null object other than an array.
 */
function isDictionary(value: unknown): value is Dictionary {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Tells whether a string holds a control character: U+0000 to U+001F or U+007F.
 *
 * @param text - Any string.
 * @returns `true` when one UTF-16 unit of `text` is a control character.
 */
function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index)
    if (unit <= 0x1f || unit === 0x7f) {
      return true
    }
  }
  return false
}

/**
 * Checks that a numeric option, when present, is an integer inside its bounds.
 *
 * @param options - The options as given.
 * @param name - The option.
 * @param minimum - The smallest accepted value.
 * @param maximum - The largest accepted value.
 * @param rule - The sentence of the refusal.
 * @returns The value, or `undefined` when the option is absent.
 * @throws DatabaseException `database.invalid_options` when the value is not an integer in range.
 */
function readInteger(
  options: Dictionary,
  name: string,
  minimum: number,
  maximum: number,
  rule: string
): number | undefined {
  const value = options[name]
  if (value === undefined) {
    return undefined
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
    throw refuse(name, rule)
  }
  return value
}

/**
 * Checks one entry of `additionalSensitivePatterns`.
 *
 * @param entry - The entry as given.
 * @param option - Its path, such as `additionalSensitivePatterns[2]`.
 * @throws DatabaseException `database.invalid_options` naming the path and the rule, never the entry.
 */
function validatePattern(entry: unknown, option: string): void {
  if (typeof entry !== 'string') {
    throw refuse(option, RULES.patternString)
  }
  if (entry.length < MIN_SENSITIVE_PATTERN_LENGTH || entry.length > MAX_SENSITIVE_PATTERN_LENGTH) {
    throw refuse(option, RULES.patternLength)
  }
  if (entry.trim() !== entry) {
    throw refuse(option, RULES.patternWhitespace)
  }
  if (hasControlCharacter(entry)) {
    throw refuse(option, RULES.patternControl)
  }
}

/**
 * Checks `additionalSensitivePatterns` when it is present.
 *
 * @param value - The option as given.
 * @throws DatabaseException `database.invalid_options` for any broken rule.
 */
function validatePatterns(value: unknown): void {
  if (value === undefined) {
    return
  }
  if (!Array.isArray(value) || value.length > MAX_ADDITIONAL_SENSITIVE_PATTERNS) {
    throw refuse('additionalSensitivePatterns', RULES.patternList)
  }
  const entries: readonly unknown[] = value
  for (let index = 0; index < entries.length; index += 1) {
    validatePattern(entries[index], `additionalSensitivePatterns[${String(index)}]`)
  }
}

/**
 * Checks one numeric option that has a fixed range.
 *
 * @param options - The options as given.
 * @param name - The option.
 * @returns The value, or `undefined` when the option is absent.
 * @throws DatabaseException `database.invalid_options` when the value is not an integer in range.
 */
function readRanged(options: Dictionary, name: RangedOption): number | undefined {
  const [minimum, maximum] = ADMIN_OPTION_BOUNDS[name]
  return readInteger(
    options,
    name,
    minimum,
    maximum,
    `must be an integer from ${String(minimum)} to ${String(maximum)}`
  )
}

/**
 * Validates the admin options.
 *
 * @param options - The options as given; `undefined` stands for none. An absent member, or one
 *   whose value is `undefined`, takes its default.
 * @throws DatabaseException `database.invalid_options` with `details.option` naming the path and
 *   `details.rule` the rule, when a value is not what the table of bounds says. The value itself
 *   is never part of the exception.
 */
export function validateAdminOptions(options: unknown): void {
  if (options === undefined) {
    return
  }
  if (!isDictionary(options)) {
    throw refuse('options', RULES.object)
  }
  const maxLimit = readRanged(options, 'maxLimit') ?? DEFAULT_ADMIN_OPTIONS.maxLimit
  for (const name of OTHER_RANGED_OPTIONS) {
    readRanged(options, name)
  }
  // `defaultLimit` is compared with the resolved ceiling, so `maxLimit: 10` alone refuses the
  // default of 20.
  const defaultLimit =
    readInteger(options, 'defaultLimit', 1, maxLimit, RULES.defaultLimit) ??
    DEFAULT_ADMIN_OPTIONS.defaultLimit
  if (defaultLimit > maxLimit) {
    throw refuse('defaultLimit', RULES.defaultLimit)
  }
  if (options.isGlobal !== undefined && typeof options.isGlobal !== 'boolean') {
    throw refuse('isGlobal', RULES.boolean)
  }
  validatePatterns(options.additionalSensitivePatterns)
}
