/**
 * A stand-in entry with one documented and one undocumented export, so that the documentation
 * check of the core entry can be shown to fail.
 *
 * Layer: test support (read by the TypeScript compiler API, never executed).
 */

/** A documented constant. */
export const DOCUMENTED = 1

export const UNDOCUMENTED = 2

export type UndocumentedType = string
