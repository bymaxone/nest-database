/**
 * The registry of admin reads that are running.
 *
 * Layer: service support. Identical reads in flight share one server read: the first caller starts
 * it and the others join it. The registry counts the callers still waiting, cancels the read when
 * the last one has left, and owns what happens when the read settles, in one synchronous step, so
 * that no caller can observe a moment in which neither the registry nor the cache holds the key.
 * It starts no timer.
 */

/** One server read in flight and the callers waiting on it. */
export interface InFlightRead<TResult> {
  /** Settles after the registry has stored the result and removed the entry. */
  readonly promise: Promise<TResult>
  /** Aborts the signal the read runs with; aborted when its last waiter leaves. */
  readonly controller: AbortController
  /** How many callers still wait on the read. */
  waiters: number
  /** Whether the read has settled. */
  isSettled: boolean
}

/** The registry of reads in flight, by key. */
export class InFlightReads<TResult> {
  readonly #reads = new Map<string, InFlightRead<TResult>>()

  /**
   * Joins the read in flight under a key, when there is one.
   *
   * @param key - The key of the read.
   * @returns The read, now with one more waiter; `undefined` when none is in flight.
   */
  join(key: string): InFlightRead<TResult> | undefined {
    const read = this.#reads.get(key)
    if (read !== undefined) {
      read.waiters += 1
    }
    return read
  }

  /**
   * Starts a read and registers it with one waiter.
   *
   * A read is current while the registry holds its entry for the key: from here until it settles
   * or its last waiter leaves, whichever comes first. When a current read resolves, `onResolved`
   * is called with the value and the entry is removed, in one step, before the promise the waiters
   * hold settles. When a current read rejects, the entry is removed and `onResolved` is not
   * called. A read that is no longer current, cancelled or replaced by a later read of the key,
   * touches nothing when it settles.
   *
   * @param key - The key of the read.
   * @param run - Starts the server read with the signal that cancels it.
   * @param onResolved - Called synchronously with the value of a current read that resolved; it
   *   must not throw.
   * @returns The read in flight.
   */
  start(
    key: string,
    run: (signal: AbortSignal) => Promise<TResult>,
    onResolved: (value: TResult) => void
  ): InFlightRead<TResult> {
    const controller = new AbortController()
    const isCurrent = (): boolean => this.#reads.get(key) === read
    const read: InFlightRead<TResult> = {
      controller,
      waiters: 1,
      isSettled: false,
      promise: run(controller.signal).then(
        (value) => {
          read.isSettled = true
          if (isCurrent()) {
            onResolved(value)
            this.#reads.delete(key)
          }
          return value
        },
        (error: unknown) => {
          read.isSettled = true
          if (isCurrent()) {
            this.#reads.delete(key)
          }
          throw error
        }
      )
    }
    this.#reads.set(key, read)
    return read
  }

  /**
   * Removes one waiter from a read.
   *
   * When it was the last and the read has not settled, the entry is removed at once, so that no
   * later caller joins a read that is being cancelled, and the read's signal is aborted.
   *
   * @param key - The key of the read.
   * @param read - The read the caller waited on.
   */
  leave(key: string, read: InFlightRead<TResult>): void {
    read.waiters -= 1
    if (read.waiters === 0 && !read.isSettled) {
      // A read leaves the registry only by settling or by this branch, so the entry is this read.
      this.#reads.delete(key)
      read.controller.abort()
    }
  }
}
