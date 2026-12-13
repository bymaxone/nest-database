/**
 * The client-side deadline of one admin read.
 *
 * Layer: utility. The deadline is an `AbortController` aborted by one timer, set to
 * `timeoutMs + graceMs`, or by the caller's own signal, whichever comes first. It is built from a
 * timer the read clears as soon as it settles, not from `AbortSignal.timeout`, whose timer cannot be
 * cleared: no timer outlives a read.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

/** What the deadline of one read is built from. */
export interface ReadDeadlineOptions {
  /** The server-side time limit of the read, in milliseconds. */
  timeoutMs: number
  /** How long past `timeoutMs` the client waits before it gives up, in milliseconds. */
  graceMs: number
  /** The caller's own signal, when it gave one. */
  callerSignal: AbortSignal | undefined
  /** The registered connection the read addresses; the only identity the timeout carries. */
  connection: string
}

/** The deadline of one read. */
export interface ReadDeadline {
  /** Handed to the adapter in the read context; aborted by the deadline or by the caller. */
  readonly signal: AbortSignal
  /**
   * Waits for `work` or for the deadline, whichever comes first, so that a reader that never
   * settles does not hold the read past the deadline.
   *
   * @param work - The read.
   * @returns What `work` resolved.
   * @throws The abort reason when the signal aborts first, `work`'s own rejection otherwise.
   */
  race<T>(work: Promise<T>): Promise<T>
  /** Tells whether the timer fired. */
  isDeadlineReached(): boolean
  /** Tells whether the caller's signal aborted first. */
  isCallerAbort(): boolean
  /** Clears the timer and removes the listener. Safe to call twice. */
  dispose(): void
}

/** What stopped the read, when something did. */
type Stop = 'none' | 'deadline' | 'caller'

/** How a race ended: the work finished, or the signal aborted first. */
type Raced<T> =
  | { readonly isAborted: false; readonly value: T }
  | { readonly isAborted: true; readonly reason: unknown }

/**
 * Creates the deadline of one read.
 *
 * @param options - The time limits, the caller's signal and the connection.
 * @returns The deadline. The abort reason is a `database.read_timeout` exception for the deadline
 *   and the caller's own `signal.reason` for a caller's abort.
 */
export function createReadDeadline(options: ReadDeadlineOptions): ReadDeadline {
  const { timeoutMs, graceMs, callerSignal, connection } = options
  const controller = new AbortController()
  let stop: Stop = 'none'
  const abortWith = (kind: Stop, reason: unknown): void => {
    if (stop === 'none') {
      stop = kind
      controller.abort(reason)
    }
  }
  const onCallerAbort = (): void => {
    abortWith('caller', callerSignal?.reason)
  }
  // Built before anything can abort the controller, so no abort is missed.
  const interruption = new Promise<Raced<never>>((resolve) => {
    // Stryker disable ObjectLiteral,BooleanLiteral: an `AbortSignal` fires `abort` once, so `once` only releases the listener early and no behaviour depends on it.
    controller.signal.addEventListener(
      'abort',
      () => {
        resolve({ isAborted: true, reason: controller.signal.reason })
      },
      { once: true }
    )
    // Stryker restore ObjectLiteral,BooleanLiteral
  })
  const timer = setTimeout(() => {
    abortWith('deadline', new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT, { connection }))
  }, timeoutMs + graceMs)
  if (callerSignal?.aborted === true) {
    onCallerAbort()
  } else {
    // Stryker disable ObjectLiteral,BooleanLiteral: `dispose` removes the listener, and `abort` fires once, so `once` changes nothing observable.
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true })
    // Stryker restore ObjectLiteral,BooleanLiteral
  }
  return {
    signal: controller.signal,
    race: async <T>(work: Promise<T>): Promise<T> => {
      const raced = await Promise.race([
        work.then((value): Raced<T> => ({ isAborted: false, value })),
        interruption
      ])
      if (raced.isAborted) {
        throw raced.reason
      }
      return raced.value
    },
    isDeadlineReached: (): boolean => stop === 'deadline',
    isCallerAbort: (): boolean => stop === 'caller',
    dispose: (): void => {
      clearTimeout(timer)
      callerSignal?.removeEventListener('abort', onCallerAbort)
    }
  }
}
