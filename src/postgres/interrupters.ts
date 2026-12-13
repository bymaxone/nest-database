/**
 * The waits an admin read and a ping race against: a time limit and a caller's abort.
 *
 * Layer: driver integration. Each interrupter settles, and never rejects, with the reason the
 * caller is to be given; `waitFor` races a task against two of them and stops the timer of the one
 * that did not fire. The caller disposes the abort interrupter, which outlives one wait.
 */

/** What ended a wait before the awaited work did. */
export interface Interruption {
  readonly isInterrupted: true
  /** The rejection reason to give the caller. */
  readonly error: unknown
}

/** What the awaited work produced, when nothing interrupted it. */
export interface Completion<V> {
  readonly isInterrupted: false
  readonly value: V
}

/** Something that can end a wait, and the means to stop it. */
export interface Interrupter {
  /** Settles with the interruption, never rejects. */
  readonly interruption: Promise<Interruption>
  /** Removes the timer or the listener. Safe to call more than once. */
  readonly dispose: () => void
}

/**
 * Builds an interrupter that fires after a delay.
 *
 * @param delayMs - The delay in milliseconds.
 * @param makeError - Builds the rejection reason when the timer fires.
 * @returns The interrupter; its timer is cleared by `dispose`.
 */
export function afterDelay(delayMs: number, makeError: () => unknown): Interrupter {
  const { promise, resolve } = Promise.withResolvers<Interruption>()
  const timer = setTimeout(() => {
    resolve({ isInterrupted: true, error: makeError() })
  }, delayMs)
  return {
    interruption: promise,
    dispose: (): void => {
      clearTimeout(timer)
    }
  }
}

/**
 * Builds an interrupter that fires when a signal aborts.
 *
 * @param signal - The caller's signal; it must not be aborted yet.
 * @returns The interrupter; its listener is removed by `dispose`.
 */
export function onAbort(signal: AbortSignal): Interrupter {
  const { promise, resolve } = Promise.withResolvers<Interruption>()
  const listener = (): void => {
    resolve({ isInterrupted: true, error: signal.reason })
  }
  signal.addEventListener('abort', listener)
  return {
    interruption: promise,
    dispose: (): void => {
      signal.removeEventListener('abort', listener)
    }
  }
}

/**
 * Waits for a task, or for the first of two interruptions, and stops the one that did not fire.
 *
 * @param task - The awaited work.
 * @param limit - The time limit of this wait.
 * @param abort - The caller's abort, shared by every wait of a read.
 * @returns The task's value, or the interruption that came first. A task that rejects rejects.
 */
export async function waitFor<V>(
  task: Promise<V>,
  limit: Interrupter,
  abort: Interrupter
): Promise<Completion<V> | Interruption> {
  try {
    const done = task.then((value): Completion<V> => ({ isInterrupted: false, value }))
    return await Promise.race([done, limit.interruption, abort.interruption])
  } finally {
    limit.dispose()
  }
}
