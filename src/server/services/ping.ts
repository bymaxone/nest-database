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
 * Decides what a failed ping means.
 *
 * @param error - What the wait ended with.
 * @param stops - The two things that stop the wait: the core's own deadline and the caller's
 *   signal.
 * @param target - The connection.
 * @param emit - The event hook wrapper.
 * @returns The deadline as `database.unavailable` with reason `timeout`; the caller's abort reason
 *   as it is, never asked of a classifier; any other outage as the exception the rule builds;
 *   everything else as the value it already was, by identity.
 */
function failureOf(
  error: unknown,
  stops: { readonly deadline: DOMException; readonly signal: AbortSignal | undefined },
  target: PingTarget,
  emit: EmitEvent
): unknown {
  if (error === stops.deadline) {
    return buildUnavailable('timeout', stops.deadline, target, emit)
  }
  if (stops.signal?.aborted === true && error === stops.signal.reason) {
    return error
  }
  return toUnavailableException(error, target, emit) ?? error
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
  signal?.addEventListener('abort', forwardAbort, { once: true })
  const interruption = new Promise<'interrupted'>((resolve) => {
    controller.signal.addEventListener(
      'abort',
      () => {
        resolve('interrupted')
      },
      { once: true }
    )
  })
  const answer = async (): Promise<'answered'> => {
    await target.adapter.ping({ timeoutMs, signal: controller.signal })
    return 'answered'
  }
  try {
    if ((await Promise.race([answer(), interruption])) === 'interrupted') {
      throw controller.signal.reason
    }
  } catch (error) {
    throw failureOf(error, { deadline, signal }, target, emit)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', forwardAbort)
  }
}
