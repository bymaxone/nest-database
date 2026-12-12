/**
 * Injection tokens that stay inside the core.
 *
 * Layer: constants. They wire the module's own providers to each other and are not exported from
 * the entry: an application reaches the core through `DatabaseService` and the two public tokens.
 * Every token is a `Symbol`, and every provider that injects one names it with an explicit
 * `@Inject(TOKEN)`, because the build emits no decorator metadata.
 */

/** Resolves to the validated options with every default applied (`ResolvedDatabaseModuleOptions`). */
export const BYMAX_DATABASE_RESOLVED_OPTIONS = Symbol('BYMAX_DATABASE_RESOLVED_OPTIONS')

/** Resolves to the wrapper every component emits events through (`DatabaseEventHook`). */
export const BYMAX_DATABASE_EVENT_HOOK = Symbol('BYMAX_DATABASE_EVENT_HOOK')

/** Resolves to the connection registry, once every adapter is open (`ConnectionRegistry`). */
export const BYMAX_DATABASE_REGISTRY = Symbol('BYMAX_DATABASE_REGISTRY')
