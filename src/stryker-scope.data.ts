/**
 * @fileoverview What differs in this library from the shared mutation-scope spec: the shipped source that `mutate` leaves out and why,
 * the expected shape of the package entries and the data files the build ships.
 * The spec that reads it is a template of the shared CI repository and is not compared with this file.
 * @layer tests
 */
import type { Exclusion } from './stryker-scope.types'

/** Every shipped source file that `mutate` leaves out: none, since `mutate` selects every file under `src/`. */
export const EXCLUSIONS: readonly Exclusion[] = []

/** What the package entries of `tsup.config.ts` must yield. */
export const EXPECTED = {
  entries: 6,
  includes: ['src/server/index.ts', 'src/postgres/index.ts'],
  shipped: 141
} as const

/** The build ships no data file beside the bundles. */
export const SHIPPED_DATA: readonly { path: string; tsupNeedle: string }[] = []

/** No exclusion is judged by an end-to-end suite. */
export const E2E_OWNED: { readonly suites: readonly string[]; readonly subpath: string } | null =
  null
