/**
 * The allowlist of keys `DatabaseException.details` may carry.
 *
 * Layer: types and constants. `details` is serialised verbatim into the response body, so every
 * library call site builds it through {@link DatabaseExceptionDetails}
 * (`{ ... } satisfies DatabaseExceptionDetails`), which makes a key outside the list a compile
 * error. No key ever carries a connection string, a host, a port, a user name, a database name,
 * statement text, a server message or any part of the original error: that error travels on
 * `cause`, which the serialiser does not write.
 */
import type { DatabaseEngine, DatabaseOutageReason } from '../../shared'

/**
 * The keys a `DatabaseException` may carry in `details`, each with the only thing it may hold.
 *
 * Internal to the package: the core entry does not export it.
 */
export interface DatabaseExceptionDetails {
  /**
   * A registered connection name; absent when the error cannot be attributed to one connection.
   */
  connection?: string
  /** The engine of the adapter involved, one of `DATABASE_ENGINES`. */
  engine?: DatabaseEngine
  /**
   * Why the database could not be used: a member of the closed `DATABASE_OUTAGE_REASONS` set,
   * `'not_open'` for a connection that is not open yet, or `'server_version_unsupported'` for a
   * server older than the oldest version the admin reads support.
   */
  reason?: DatabaseOutageReason | 'not_open' | 'server_version_unsupported'
  /** The path of the option that failed validation, such as `pool.max`. Never the option's value. */
  option?: string
  /** A fixed sentence naming the rule an option or a parameter broke. Never a caller's value. */
  rule?: string
  /** The name of the request parameter that failed validation. Never the parameter's value. */
  parameter?: string
  /** The limit the caller asked for. */
  limit?: number
  /** The largest limit the operation accepts. */
  maxLimit?: number
  /** The id of the engine section the caller asked for. */
  section?: string
  /** The contract version the core expects. */
  expected?: number
  /** The contract version the adapter reported. */
  received?: number
}

/** One record member per allowed key: the compiler refuses a missing or an extra key. */
const DETAIL_KEY_TABLE: Record<keyof DatabaseExceptionDetails, true> = {
  connection: true,
  engine: true,
  reason: true,
  option: true,
  rule: true,
  parameter: true,
  limit: true,
  maxLimit: true,
  section: true,
  expected: true,
  received: true
}

/**
 * Every key of {@link DatabaseExceptionDetails} at run time, so the secrets test can assert that
 * the `details` of any exception thrown by the library stays inside the allowlist.
 */
export const DATABASE_EXCEPTION_DETAIL_KEYS: readonly (keyof DatabaseExceptionDetails)[] =
  Object.freeze(Object.keys(DETAIL_KEY_TABLE) as (keyof DatabaseExceptionDetails)[])
