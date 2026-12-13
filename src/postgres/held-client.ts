/**
 * The two steps every holder of a checked-out connection takes: absorb its `error` events while it
 * is held, and give it back with the listener removed.
 *
 * Layer: driver integration. The pool removes its own `error` listener while a connection is
 * checked out, and the driver emits `error` on the client when the socket drops; with no listener
 * that event is thrown as an uncaught exception. The statement in flight already rejects with the
 * same error, so the listener adds nothing to it. `pg` is imported as a type only.
 */
import type { PoolClient } from 'pg'

/**
 * Absorbs an `error` event of a checked-out connection.
 *
 * The statement in flight carries the error, and a connection that lost its socket is destroyed
 * when it is given back.
 */
function absorbClientError(): void {
  // The statement in flight carries the error; the event adds nothing to it.
}

/**
 * Starts absorbing the `error` events of a connection that was just checked out.
 *
 * @param client - The connection the caller holds.
 */
export function holdClient(client: PoolClient): void {
  client.on('error', absorbClientError)
}

/**
 * Returns a held connection to the pool, or destroys it, after taking off the listener of
 * {@link holdClient} so the pool's own listener is the only one left.
 *
 * @param client - The connection the caller holds.
 * @param shouldDestroy - True to destroy the connection instead of returning it.
 */
export function giveBackClient(client: PoolClient, shouldDestroy: boolean): void {
  client.removeListener('error', absorbClientError)
  client.release(shouldDestroy)
}
