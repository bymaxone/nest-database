/**
 * The closed set of reasons an error is translated into an outage.
 *
 * Layer: shared constants. Imports nothing.
 */

/**
 * The closed set `classifyError` returns a member of.
 *
 * The first eight describe a database that cannot be used right now. `authentication_failed` and
 * `store_not_found` describe a connection that the server refuses for a reason only an operator
 * can cure; they are reasons of the same typed error so that the driver's own message, which
 * names the user or the database, never reaches a response. A permission error stays what it is.
 *
 * The array is frozen: a reason is also a `details.reason` value and a metric label, so no caller
 * can add a member at run time.
 */
export const DATABASE_OUTAGE_REASONS = Object.freeze([
  'unreachable', // refused, no route, name not resolved
  'timeout', // connecting or answering took too long
  'pool_exhausted', // no connection became free within acquireTimeoutMs
  'connection_lost', // an established connection was cut
  'server_unavailable', // the server said it is starting up, shutting down or recovering
  'too_many_connections', // the server refused a new connection for lack of slots
  'read_only', // a write reached a server that accepts reads only (a failover in progress)
  'closed', // the pool was used after shutdown began
  'authentication_failed', // the server refused the credentials (the operator's to fix)
  'store_not_found' // the server has no database of that name (the operator's to fix)
] as const)

/** One reason an error is translated into an outage: a member of {@link DATABASE_OUTAGE_REASONS}. */
export type DatabaseOutageReason = (typeof DATABASE_OUTAGE_REASONS)[number]
