/**
 * The events hook of the core.
 *
 * Layer: interface. The library embeds no logger: an application plugs its own into
 * `IDatabaseEvents.onEvent`.
 */
import type { DatabaseEventName } from '../../shared'

/**
 * The hook the library reports lifecycle and pool events to.
 *
 * A hook that throws is absorbed: the library reports the first failure as a `hook_failed` event
 * on the hook's next call and never lets a faulty hook change what a pool does. The hook is
 * synchronous; a hook that returns a rejected promise leaves that rejection to the host.
 *
 * **What `error` may contain.** The original driver error is handed to the hook so that a logger
 * can record its code and stack. It may name a host. It is given to the application's own process
 * only and never serialised by the library; a logger must not forward it to a client.
 */
export interface IDatabaseEvents {
  /**
   * Receives one event.
   *
   * @param event - The event name.
   * @param data - `connection` and `engine`, absent only from an `unavailable` the interceptor
   *   raised for an error several connections recognised; `pool` for pool events; `reason` for
   *   `unavailable`; `error` (the original value) for `idle_error` and `unavailable`;
   *   `destroyedConnections` for `shutdown_timeout`.
   */
  onEvent?: (event: DatabaseEventName, data: Readonly<Record<string, unknown>>) => void
}
