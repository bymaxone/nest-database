/**
 * The names a connection and its pools are known by.
 *
 * Layer: shared types. Imports nothing.
 */

/** Which of a connection's two pools a figure belongs to. */
export type DatabasePoolName = 'application' | 'admin'

/**
 * The name a connection is registered under.
 *
 * A registered name matches `^[a-z][a-z0-9_]{0,31}$`: the name is a metric label and a route
 * parameter, so its alphabet is closed. `default` is used wherever a caller names none. The type is
 * a plain `string` because the pattern cannot be expressed in the type system; the core validates
 * every name at registration.
 */
export type DatabaseConnectionName = string
