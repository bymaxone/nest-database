/**
 * Injection tokens and limits of the core.
 *
 * Layer: constants. Every token is a `Symbol`, never a string, and every provider that injects one
 * names it with an explicit `@Inject(TOKEN)`, because the build emits no decorator metadata.
 */

/** Resolves to the validated, resolved module options of the core. */
export const BYMAX_DATABASE_OPTIONS = Symbol('BYMAX_DATABASE_OPTIONS')

/** Resolves to the events hook (`IDatabaseEvents`) the module was registered with. */
export const BYMAX_DATABASE_EVENTS = Symbol('BYMAX_DATABASE_EVENTS')

/** The connection name used when a caller gives none. */
export const DEFAULT_DATABASE_CONNECTION = 'default'

/** The most connections one application may register. */
export const MAX_DATABASE_CONNECTIONS = 8

/**
 * The contract version this core speaks. An adapter built for another version is refused at
 * registration.
 */
export const DATABASE_ADAPTER_CONTRACT_VERSION = 1
