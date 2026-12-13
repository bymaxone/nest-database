/**
 * Injection tokens internal to the admin subpath.
 *
 * Layer: constants. Not exported from the entry: the public token carries the resolved options,
 * and this one carries what the application gave.
 */

/** Resolves to the admin options exactly as the application passed them, before validation. */
export const BYMAX_DATABASE_ADMIN_RAW_OPTIONS = Symbol('BYMAX_DATABASE_ADMIN_RAW_OPTIONS')
