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
