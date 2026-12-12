/**
 * The catalog of error codes the library raises or reports.
 *
 * Layer: shared constants. Imports nothing: messages and HTTP statuses belong to the core, so a
 * dashboard client can read the codes without it.
 */

/**
 * Every code of the library, namespaced `database.*`.
 *
 * The catalog is append-only: a code is never renamed or removed without a release that says so.
 * The object is frozen, so no caller can add or change a code at run time.
 */
export const DATABASE_ERROR_CODES = Object.freeze({
  /**
   * An option of the module, of an adapter or of the admin module is malformed and was refused at
   * registration; `details.option` names the path. HTTP 500.
   */
  INVALID_OPTIONS: 'database.invalid_options',
  /** An adapter's `contractVersion` is not the core's. HTTP 500. */
  ADAPTER_INCOMPATIBLE: 'database.adapter_incompatible',
  /** The driver peer of the chosen adapter is not installed; `details.engine` names the engine. HTTP 500. */
  DRIVER_MISSING: 'database.driver_missing',
  /**
   * No connection is registered under the given name, or none is named `default` and no name was
   * given. HTTP 404.
   */
  CONNECTION_NOT_FOUND: 'database.connection_not_found',
  /**
   * A handle, a ping or a read was requested before the connection was opened or after shutdown
   * began (`reason: 'not_open'` or `'closed'`). HTTP 503.
   */
  NOT_READY: 'database.not_ready',
  /**
   * The database could not be reached or did not answer: `details.reason` is one of
   * `DATABASE_OUTAGE_REASONS`; the original error is on `cause`. HTTP 503.
   */
  UNAVAILABLE: 'database.unavailable',
  /**
   * A parameter failed validation: in `./admin` (type, range, unknown property, a sort key the
   * engine does not support), for `ping`'s `timeoutMs`, and for an observation outside its closed
   * set given to `recordAdminRead`. HTTP 400.
   */
  INVALID_QUERY: 'database.invalid_query',
  /** `./admin`: `limit` is above `maxLimit`; `details` carries both. HTTP 400. */
  LIMIT_EXCEEDED: 'database.limit_exceeded',
  /** `./admin`: the connection's adapter declares no section with that id. HTTP 404. */
  UNKNOWN_SECTION: 'database.unknown_section',
  /**
   * `./admin`: the read reached its server-side time limit or its client deadline. HTTP 503.
   */
  READ_TIMEOUT: 'database.read_timeout',
  /**
   * `./admin`: no connection of the admin pool became free within the read's time limit. HTTP 503.
   */
  ADMIN_BUSY: 'database.admin_busy',
  /**
   * `./admin`: the read failed for a cause that is neither an outage nor a timeout (a defect, or a
   * value out of the safe integer range). HTTP 500.
   */
  ADMIN_READ_FAILED: 'database.admin_read_failed',
  /**
   * Closing the pools exceeded `shutdownTimeoutMs`; handled internally by destroying the
   * connections, reported through `events.onEvent`, never thrown. HTTP 500.
   */
  SHUTDOWN_TIMEOUT: 'database.shutdown_timeout'
} as const satisfies Record<string, `database.${string}`>)

/** One code of {@link DATABASE_ERROR_CODES}: the union of its values. */
export type DatabaseErrorCode = (typeof DATABASE_ERROR_CODES)[keyof typeof DATABASE_ERROR_CODES]
