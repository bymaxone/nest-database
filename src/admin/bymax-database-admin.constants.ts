/**
 * Injection token and fixed limits of the admin subpath.
 *
 * Layer: constants. The token is a `Symbol`, never a string, and every provider that injects it
 * names it with an explicit `@Inject(TOKEN)`, because the build emits no decorator metadata.
 */

/** Resolves to the validated, deeply frozen options of the admin module. */
export const BYMAX_DATABASE_ADMIN_OPTIONS = Symbol('BYMAX_DATABASE_ADMIN_OPTIONS')

/**
 * The words that mark a text as sensitive, lower case. The list is frozen and no option shortens
 * it: an application can only add to it.
 */
export const BUILT_IN_SENSITIVE_PATTERNS: readonly string[] = Object.freeze([
  'password',
  'passwd',
  'secret',
  'token',
  'credential',
  'authorization',
  'private key',
  'api key',
  'apikey'
])

/** The most entries `additionalSensitivePatterns` may hold. */
export const MAX_ADDITIONAL_SENSITIVE_PATTERNS = 50

/** The most results the admin cache holds, for every connection together. */
export const MAX_ADMIN_CACHE_ENTRIES = 128
