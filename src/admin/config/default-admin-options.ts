/**
 * The defaults and the bounds of the admin options.
 *
 * Layer: configuration constants. Frozen at module level, so no caller can change what an omitted
 * option resolves to.
 */

/** What an omitted numeric option resolves to. */
export const DEFAULT_ADMIN_OPTIONS = Object.freeze({
  defaultLimit: 20,
  maxLimit: 100,
  readTimeoutMs: 2000,
  deadlineGraceMs: 500,
  statementTextMaxLength: 1000,
  clientLimit: 10,
  clientAddressLimit: 1000,
  cacheTtlMs: 5000,
  minCallsDefault: 1
})

/** The inclusive bounds of the numeric options, as `[minimum, maximum]`. */
export const ADMIN_OPTION_BOUNDS = Object.freeze({
  maxLimit: Object.freeze([1, 500] as const),
  readTimeoutMs: Object.freeze([100, 30_000] as const),
  deadlineGraceMs: Object.freeze([0, 5000] as const),
  statementTextMaxLength: Object.freeze([0, 10_000] as const),
  clientLimit: Object.freeze([0, 50] as const),
  clientAddressLimit: Object.freeze([1, 10_000] as const),
  cacheTtlMs: Object.freeze([0, 60_000] as const),
  minCallsDefault: Object.freeze([1, 1_000_000] as const)
})

/** The fewest UTF-16 units an additional sensitive pattern has. */
export const MIN_SENSITIVE_PATTERN_LENGTH = 3

/** The most UTF-16 units an additional sensitive pattern has. */
export const MAX_SENSITIVE_PATTERN_LENGTH = 64
