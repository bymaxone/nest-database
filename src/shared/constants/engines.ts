/**
 * The engines the package names.
 *
 * Layer: shared constants. Imports nothing.
 */

/**
 * Closed set of engines the package names. An external adapter may use another string.
 *
 * The array is frozen: no caller can add a member to a set that identifies an adapter.
 */
export const DATABASE_ENGINES = Object.freeze(['postgres', 'mongodb', 'mysql'] as const)

/**
 * The engine of an adapter: a member of {@link DATABASE_ENGINES} or, for an external adapter, any
 * other string.
 *
 * The `(string & {})` arm keeps editor completion for the named engines while admitting every other
 * string.
 */
export type DatabaseEngine = (typeof DATABASE_ENGINES)[number] | (string & {})
