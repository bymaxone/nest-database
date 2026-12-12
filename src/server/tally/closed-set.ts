/**
 * Membership tests for the closed sets the tally counts by.
 *
 * Layer: tally support. A value that reaches a count or a metric label is checked here first, so
 * an open value (an error text, a caller's string) can never become a label.
 */

/**
 * Tells whether a value is a member of a closed set.
 *
 * @typeParam T - The members of the set.
 * @param set - The closed set.
 * @param value - Any value, including one an adapter or a caller made up.
 * @returns `true` only for a value strictly equal to a member, so a non-string is never a member.
 */
export function isMemberOf<T extends string>(set: readonly T[], value: unknown): value is T {
  return set.some((member) => member === value)
}

/**
 * Tells whether a value is a duration that can be summed: a finite number that is not negative.
 *
 * @param value - Any value.
 * @returns `true` for zero and every finite positive number; `false` for `NaN`, `Infinity`, a
 *   negative number and anything that is not a number.
 */
export function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}
