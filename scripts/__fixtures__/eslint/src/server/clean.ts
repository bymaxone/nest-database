import { join } from 'node:path'

import type { ParsedPath } from 'node:path'

/** Joins two segments. */
export function joinTwo(left: string, right: string): string {
  return join(left, right)
}

/** Reports whether a parsed path has a name. */
export function hasName(parsed: ParsedPath): boolean {
  return parsed.name !== ''
}
