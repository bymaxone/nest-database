/**
 * One ping of one connection, with the deadline and the cancellation of `DatabaseService.ping`.
 *
 * Layer: service support. The deadline is the core's own: whatever the adapter does with the signal
 * it is handed, the call settles when the deadline passes or the caller aborts, and the timer and
 * the listener are released on every path.
 */
import { buildUnavailable, toUnavailableException } from '../outage/classify'

import type { IDatabaseAdapter } from '../interfaces/database-adapter.interface'
import type { EmitEvent, OutageConnection } from '../outage/classify'

/** The connection a ping runs on. */
export type PingTarget = OutageConnection & {
  readonly adapter: Pick<IDatabaseAdapter, 'ping' | 'classifyError'>
}

/** What one ping needs, already validated. */
export interface PingRequest {
  /** The deadline, in milliseconds. */
  readonly timeoutMs: number
  /** The caller's signal, when one was given. */
  readonly signal: AbortSignal | undefined
}

/**
 * Pings one connection.
 *
 * A caller signal that is already aborted rejects with its reason without calling the adapter.
 * Otherwise the adapter is given one signal that the caller's abort and the deadline both trip;
 * whichever comes first settles the call, even when the adapter ignores the signal.
 *
 * @param target - The connection.
 * @param request - The deadline and the caller's signal.
 * @param emit - The event hook wrapper; one `unavailable` event is emitted for a new outage.
 * @returns Resolves when the adapter answers in time.
 * @throws The caller's `signal.reason` when the caller aborted; `database.unavailable` with the
 *   driver's error on `cause` for an outage, and with reason `timeout` and a `TimeoutError` on
 *   `cause` at the deadline; any other rejection of the adapter, by identity.
 */
export async function pingConnection(
  target: PingTarget,
  request: PingRequest,
  emit: EmitEvent
): Promise<void> {
  const { timeoutMs, signal } = request
  if (signal?.aborted === true) {
    throw signal.reason
  }
  const controller = new AbortController()
  const deadline = new DOMException(
    `The database did not answer within ${String(timeoutMs)} ms.`,
    'TimeoutError'
  )
  const timer = setTimeout(() => {
    controller.abort(deadline)
  }, timeoutMs)
  const forwardAbort = (): void => {
    controller.abort(signal?.reason)
  }
  signal?.addEventListener('abort', forwardAbort)
  const interruption = new Promise<{ readonly reason: unknown }>((resolve) => {
    controller.signal.addEventListener('abort', () => {
      resolve({ reason: controller.signal.reason })
    })
  })
  const answer = async (): Promise<undefined> => {
    await target.adapter.ping({ timeoutMs, signal: controller.signal })
    return undefined
  }
  let interrupted: { readonly reason: unknown } | undefined
  try {
    interrupted = await Promise.race([answer(), interruption])
  } catch (error) {
    throw toUnavailableException(error, target, emit) ?? error
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', forwardAbort)
  }
  if (interrupted !== undefined) {
    throw interrupted.reason === deadline
      ? buildUnavailable('timeout', deadline, target, emit)
      : interrupted.reason
  }
}
