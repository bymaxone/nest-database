/**
 * The service-side rules applied to one slow operation the adapter returned.
 *
 * Layer: service support. A pure function: it caps the text again, withholds a text that matches a
 * sensitive pattern and builds the row member by member from the declared shape, so that a member an
 * adapter added never reaches the caller. It never restores a text the adapter withheld: the
 * adapter's reason decides before the service's.
 */
import { capText } from '../utils/cap-text'
import { matchesSensitivePattern } from '../utils/sensitive-patterns'

import type { SlowOperation } from '@bymax-one/nest-database/shared'

/** What the service applies to the text of every operation. */
export interface OperationTextRules {
  /** The cap, in UTF-16 code units. */
  readonly maxLength: number
  /** The lower-cased literal sensitive patterns. */
  readonly patterns: readonly string[]
}

/**
 * Finishes one operation: the text rules of the service on top of what the adapter said.
 *
 * A text the adapter withheld stays `null` with the adapter's reason; an adapter that left no
 * reason gets `not_recorded`, the closed-set value that claims least, so a withheld text never has
 * a `null` reason. Any other text is cut at the cap, whatever the adapter returned, and then tested
 * against the sensitive patterns: the test runs on the text that would be returned, so a pattern
 * that lies only beyond the cap withholds nothing. A withheld row keeps every figure.
 *
 * @param item - The operation as the adapter returned it; never changed.
 * @param rules - The cap and the lower-cased sensitive patterns.
 * @returns A new frozen operation with exactly the members of `SlowOperation`.
 */
export function finishSlowOperation(
  item: SlowOperation,
  { maxLength, patterns }: OperationTextRules
): SlowOperation {
  const { id, calls, totalTimeMs, meanTimeMs, records, target } = item
  const figures = { id, calls, totalTimeMs, meanTimeMs, records, target }
  if (item.text === null) {
    return Object.freeze({
      ...figures,
      text: null,
      isTextTruncated: false,
      textWithheldReason: item.textWithheldReason ?? 'not_recorded'
    })
  }
  const capped = capText(item.text, maxLength)
  if (matchesSensitivePattern(capped.text, patterns)) {
    return Object.freeze({
      ...figures,
      text: null,
      isTextTruncated: false,
      textWithheldReason: 'sensitive_pattern'
    })
  }
  return Object.freeze({
    ...figures,
    text: capped.text,
    isTextTruncated: item.isTextTruncated || capped.isTruncated,
    textWithheldReason: null
  })
}
