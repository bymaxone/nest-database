/**
 * The sensitive-pattern test applied to every operation text.
 *
 * Layer: utility. A pattern is a literal substring compared in this process: never a regular
 * expression, never sent to a server. The function keeps no state and performs no I/O; its cost is
 * linear in the text length times the number of patterns.
 */

/**
 * Tells whether a text contains any sensitive pattern, in any letter case.
 *
 * The text is lower-cased once with `String.prototype.toLowerCase` and each pattern is looked up
 * with `String.prototype.includes`. The patterns must already be lower-cased, which the resolved
 * admin options guarantee; a pattern is a literal and is never compiled as a regular expression.
 *
 * @param text - The operation text.
 * @param patterns - The lower-cased literal patterns.
 * @returns `true` when the lower-cased text contains at least one pattern; `false` for an empty
 *   list.
 */
export function matchesSensitivePattern(text: string, patterns: readonly string[]): boolean {
  const lowered = text.toLowerCase()
  return patterns.some((pattern) => lowered.includes(pattern))
}
