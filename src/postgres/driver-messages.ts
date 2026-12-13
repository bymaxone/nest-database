/**
 * The exact messages the `pg` driver and its pool put on the errors the adapter reads.
 *
 * Layer: driver contract. These strings are not part of the driver's documented API: each was read
 * in the driver's source and is matched by equality, never by substring. A driver release that
 * rewords one is caught by the end-to-end suite, which provokes every case against a real server.
 */

/**
 * The message of the pool's wait-timeout error: no client became free within
 * `connectionTimeoutMillis`.
 *
 * Read in `Pool.connect` of `pg-pool/index.js`, where the pending request's timer rejects with
 * `new Error('timeout exceeded when trying to connect')`. Not a documented API.
 */
export const POOL_CONNECT_TIMEOUT_MESSAGE = 'timeout exceeded when trying to connect'

/**
 * The message of a client that failed to connect because the pool's connection timeout fired.
 *
 * Read in `Pool.newClient` of `pg-pool/index.js`, where a connection that did not complete within
 * `connectionTimeoutMillis` is reported with this message and the underlying error as its cause.
 * Not a documented API.
 */
export const CONNECTION_TIMEOUT_TERMINATED_MESSAGE =
  'Connection terminated due to connection timeout'

/**
 * The message of a connection that did not finish its handshake within the client's own
 * connection timeout.
 *
 * Read in `Client._connect` of `pg/lib/client.js`, where the stream is destroyed with this error
 * when `connectionTimeoutMillis` elapses. Not a documented API.
 */
export const CLIENT_CONNECT_TIMEOUT_MESSAGE = 'timeout expired'

/**
 * The message of an established connection that ended without being asked to.
 *
 * Read in `Client._connect` of `pg/lib/client.js` (the `end` listener of the connection), where
 * a connection that closes while the client is not ending fails every pending query with it. Not a
 * documented API.
 */
export const CONNECTION_TERMINATED_UNEXPECTEDLY_MESSAGE = 'Connection terminated unexpectedly'

/**
 * The message of a connection that ended because the client was ending it.
 *
 * Read in the same `end` listener of `pg/lib/client.js`, in the branch taken when the client is
 * ending, and in `pg/lib/native/client.js`. Not a documented API.
 */
export const CONNECTION_TERMINATED_MESSAGE = 'Connection terminated'

/**
 * The message of a query sent to a client whose connection has failed.
 *
 * Read in `Client.query` of `pg/lib/client.js` (and `pg/lib/native/client.js`), where a client that
 * is no longer queryable rejects the query with it. Not a documented API.
 */
export const CLIENT_NOT_QUERYABLE_MESSAGE =
  'Client has encountered a connection error and is not queryable'

/**
 * The message of a connection requested from a pool that has been ended.
 *
 * Read in `Pool.connect` of `pg-pool/index.js`, where a pool that is ending rejects with it. Not a
 * documented API.
 */
export const POOL_ENDED_MESSAGE = 'Cannot use a pool after calling end on the pool'

/**
 * The message of a query sent to a client that has been closed.
 *
 * Read in `Client.query` of `pg/lib/client.js` (and `pg/lib/native/client.js`), where a client that
 * is ending rejects the query with it. Not a documented API.
 */
export const CLIENT_CLOSED_MESSAGE = 'Client was closed and is not queryable'
