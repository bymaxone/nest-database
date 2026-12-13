const BY_TOTAL = 'SELECT 1 ORDER BY 1 LIMIT $1'
const BY_RECORDS = 'SELECT 2 ORDER BY 2 LIMIT $1'

/** A frozen map of constants, one per sort key. */
export const DATASET_STATEMENTS = Object.freeze({
  total_bytes: BY_TOTAL,
  record_estimate: BY_RECORDS
})

/** A frozen map with shorthand members, a type annotation and `as const`. */
export const SHORT: Readonly<Record<'BY_TOTAL' | 'BY_RECORDS', string>> = Object.freeze({
  BY_TOTAL,
  BY_RECORDS
} as const)
