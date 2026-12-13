/**
 * A hand-written, deterministic double of the two `pg` classes the PostgreSQL adapter touches.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package).
 * It mirrors the public behaviour of `pg-pool` as read in its source: `connect` in the promise form
 * and the callback form, `query` obtaining its client through `this.connect`, `end` rejecting a
 * second call, a closed pool refusing `connect`, the three counters, the events `connect`,
 * `remove` and `error`, the `release` event, and a client whose `release` takes the destroy flag and
 * refuses a second release. As the driver's pool does, `end` settles only once every client it
 * handed out has been released. It opens no socket and starts no timer of its own: a delay is a `setTimeout` a test
 * advances with fake timers. Every message is written out here, never imported from the package,
 * so a reworded constant in the library cannot hide a drift from the driver.
 */
import { EventEmitter } from 'node:events'

import type { Pool, PoolClient, PoolConfig, QueryResult } from 'pg'

/** A statement as a client received it. */
export interface StatementRecord {
  /** The statement text. */
  readonly text: string
  /** The bind values, or `undefined` when the call carried none. */
  readonly values: readonly unknown[] | undefined
}

/** One release of a client, with the destroy flag it carried. */
export interface ReleaseRecord {
  /** True when the release asked for the client to be destroyed instead of returned. */
  readonly isDestroyed: boolean
}

/** What a scripted statement answers: rows, or an error to reject with. */
export type StatementOutcome =
  { readonly rows: readonly Record<string, unknown>[] } | { readonly error: Error }

/** What a scripted `connect` does: hand out a client, fail, or wait out the pool's time limit. */
export type ConnectOutcome =
  | { readonly kind: 'client'; readonly client?: ClientDouble; readonly delayMs?: number }
  | { readonly kind: 'error'; readonly error: Error; readonly delayMs?: number }
  | { readonly kind: 'timeout'; readonly delayMs?: number }

/** The counters a test sets; the double never derives them. */
export interface PoolCounts {
  /** The value of `totalCount`. */
  readonly total?: number
  /** The value of `idleCount`. */
  readonly idle?: number
  /** The value of `waitingCount`. */
  readonly waiting?: number
}

/** The callback of the callback form of `connect`. */
type ConnectCallback = Parameters<Pool['connect']>[0]

/** The result of a statement. */
type DoubleResult = QueryResult<Record<string, unknown>>

/** The message of the pool's wait-timeout error (`Pool.connect` in `pg-pool/index.js`). */
const WAIT_TIMEOUT_MESSAGE = 'timeout exceeded when trying to connect'

/** The message of `connect` on a pool that has been ended (`Pool.connect` in `pg-pool/index.js`). */
const CLOSED_POOL_MESSAGE = 'Cannot use a pool after calling end on the pool'

/** The message of a second `end` (`Pool.end` in `pg-pool/index.js`). */
const ENDED_TWICE_MESSAGE = 'Called end on pool more than once'

/** The message of a second release (`throwOnDoubleRelease` in `pg-pool/index.js`). */
const DOUBLE_RELEASE_MESSAGE =
  'Release called on client which has already been released to the pool.'

/** The release function handed to a failed callback, as the driver hands `NOOP`. */
const NOOP = (): void => undefined

/**
 * Builds the result of a scripted statement.
 *
 * @param rows - The rows to return.
 * @returns A result shaped like the driver's.
 */
function resultOf(rows: readonly Record<string, unknown>[]): DoubleResult {
  return { command: 'SELECT', rowCount: rows.length, oid: 0, fields: [], rows: [...rows] }
}

/**
 * Waits for a delay, or not at all.
 *
 * @param delayMs - The delay in milliseconds, `undefined` for none.
 * @returns A promise that resolves after the delay, on the timer fake timers advance.
 */
async function waitFor(delayMs: number | undefined): Promise<void> {
  if (delayMs !== undefined) {
    await new Promise<void>((resolve) => setTimeout(resolve, delayMs))
  }
}

/**
 * The statements a pool's clients received, the releases they made and the answers scripted for
 * them. The pool and every client it hands out share one board.
 */
export class StatementBoard {
  /** Every statement sent, in order, across every client of the board. */
  readonly statements: StatementRecord[] = []
  /** Every release, in order, across every client of the board. */
  readonly releases: ReleaseRecord[] = []
  readonly #scripts = new Map<string, StatementOutcome[]>()

  /**
   * Queues the answer to the next execution of a statement text.
   *
   * @param text - The exact statement text.
   * @param outcome - The rows to return or the error to reject with.
   */
  script(text: string, outcome: StatementOutcome): void {
    this.#scripts.set(text, [...(this.#scripts.get(text) ?? []), outcome])
  }

  /**
   * Records a statement and answers it: the next scripted outcome for its text, or no rows.
   *
   * @param text - The statement text.
   * @param values - The bind values.
   * @returns The result, or a rejection when the outcome is an error.
   */
  async run(text: string, values: readonly unknown[] | undefined): Promise<DoubleResult> {
    this.statements.push({ text, values })
    await Promise.resolve()
    const outcome = this.#scripts.get(text)?.shift()
    if (outcome !== undefined && 'error' in outcome) {
      throw outcome.error
    }
    return resultOf(outcome?.rows ?? [])
  }
}

/** A client the pool hands out: it runs statements against the board and releases itself. */
export class ClientDouble extends EventEmitter implements Pick<PoolClient, 'release'> {
  readonly #board: StatementBoard
  #isReleased = false
  #onRelease: ((destroy: Error | boolean | undefined) => void) | undefined

  /**
   * @param board - The board that records and answers its statements.
   */
  constructor(board: StatementBoard = new StatementBoard()) {
    super()
    this.#board = board
  }

  /**
   * Runs a statement.
   *
   * @param text - The statement text.
   * @param values - The bind values.
   * @returns The scripted result, or no rows.
   */
  query(text: string, values?: unknown[]): Promise<DoubleResult> {
    return this.#board.run(text, values)
  }

  /**
   * Registers what happens when the client is released: the pool that handed it out learns of it.
   *
   * @param listener - Called with the destroy flag of each release.
   */
  onRelease(listener: (destroy: Error | boolean | undefined) => void): void {
    this.#onRelease = listener
  }

  /**
   * Gives the client back to the pool, or destroys it.
   *
   * @param destroy - Anything truthy destroys the client instead of returning it.
   * @throws Error the driver's message, when the client was already released.
   */
  release(destroy?: Error | boolean): void {
    if (this.#isReleased) {
      throw new Error(DOUBLE_RELEASE_MESSAGE)
    }
    this.#isReleased = true
    this.#board.releases.push({ isDestroyed: Boolean(destroy) })
    this.#onRelease?.(destroy)
  }
}

/** The double of `pg.Pool`. */
export class PoolDouble
  extends EventEmitter
  implements Pick<Pool, 'totalCount' | 'idleCount' | 'waitingCount' | 'ending' | 'ended'>
{
  /** The configuration the pool was built with. */
  readonly options: PoolConfig
  /** What the pool's clients received, released and were scripted to answer. */
  readonly board = new StatementBoard()
  /** How many times `connect` was called, in either form. */
  connectCalls = 0
  #counts: Required<PoolCounts> = { total: 0, idle: 0, waiting: 0 }
  #isEnding = false
  #isEnded = false
  #outstanding = 0
  #endWaiters: (() => void)[] = []
  readonly #connects: ConnectOutcome[] = []

  /**
   * @param config - The pool configuration, copied as the driver copies it.
   */
  constructor(config: PoolConfig = {}) {
    super()
    this.options = { ...config }
  }

  /** True once `end` was called. */
  get ending(): boolean {
    return this.#isEnding
  }

  /** True once the pool has ended. */
  get ended(): boolean {
    return this.#isEnded
  }

  get totalCount(): number {
    return this.#counts.total
  }

  get idleCount(): number {
    return this.#counts.idle
  }

  get waitingCount(): number {
    return this.#counts.waiting
  }

  /**
   * Sets the counters; the ones left out keep their value.
   *
   * @param counts - The new values.
   */
  setCounts(counts: PoolCounts): void {
    this.#counts = { ...this.#counts, ...counts }
  }

  /**
   * Queues what the next `connect` does. With nothing queued it hands out a fresh client.
   *
   * @param outcome - A client, an error or the wait-timeout error, with an optional delay.
   */
  queueConnect(outcome: ConnectOutcome): void {
    this.#connects.push(outcome)
  }

  /**
   * Queues the answer to the next execution of a statement text, on any client of this pool.
   *
   * @param text - The exact statement text.
   * @param outcome - The rows to return or the error to reject with.
   */
  scriptStatement(text: string, outcome: StatementOutcome): void {
    this.board.script(text, outcome)
  }

  /**
   * Builds a client of this pool without handing it out.
   *
   * @returns A client that records on this pool's board.
   */
  createClient(): ClientDouble {
    return new ClientDouble(this.board)
  }

  /**
   * Emits the pool's `connect` event, as when a new client was opened.
   *
   * @param client - The client the event carries.
   */
  emitConnect(client: ClientDouble = this.createClient()): void {
    this.emit('connect', client)
  }

  /**
   * Emits the pool's `remove` event, as when a client was closed and removed.
   *
   * @param client - The client the event carries.
   */
  emitRemove(client: ClientDouble = this.createClient()): void {
    this.emit('remove', client)
  }

  /**
   * Emits the pool's `error` event, as when an idle client failed.
   *
   * @param error - The error the event carries.
   * @param client - The client the event carries.
   */
  emitIdleError(error: Error, client: ClientDouble = this.createClient()): void {
    this.emit('error', error, client)
  }

  /**
   * Obtains a client. The promise form resolves with the client; the callback form calls
   * `callback(error, client, release)`, and calls it with the closed-pool error at once when the
   * pool has ended, as the driver does.
   *
   * @param callback - The callback of the callback form.
   * @returns The promise of the promise form.
   */
  connect(): Promise<PoolClient>
  connect(callback: ConnectCallback): void
  connect(callback?: ConnectCallback): Promise<PoolClient> | void {
    this.connectCalls += 1
    if (this.#isEnding) {
      const error = new Error(CLOSED_POOL_MESSAGE)
      if (callback) {
        callback(error, undefined, NOOP)
        return
      }
      return Promise.reject(error)
    }
    const acquired = this.#acquire()
    if (!callback) {
      return acquired
    }
    acquired.then(
      (client) => {
        callback(undefined, client, (destroy?: unknown) => {
          client.release(destroy as Error | boolean | undefined)
        })
      },
      (error: unknown) => {
        callback(error as Error, undefined, NOOP)
      }
    )
  }

  /**
   * Runs a statement the way the driver does: through `this.connect` in the callback form, on the
   * client it hands out, which is then released, with the error when the statement failed.
   *
   * @param text - The statement text.
   * @param values - The bind values.
   * @returns The result of the statement.
   */
  query(text: string, values?: unknown[]): Promise<DoubleResult> {
    return new Promise<DoubleResult>((resolve, reject) => {
      this.connect((error, client) => {
        if (error || client === undefined) {
          reject(error ?? new Error('The pool handed out no client.'))
          return
        }
        client.query(text, values).then(
          (result) => {
            client.release()
            resolve(result as DoubleResult)
          },
          (failure: unknown) => {
            const error = failure instanceof Error ? failure : new Error(String(failure))
            client.release(error)
            reject(error)
          }
        )
      })
    })
  }

  /**
   * Ends the pool. A second call fails with the driver's message, as the driver's does.
   *
   * @param callback - Called when the pool has ended, with the error on a second call.
   * @returns The promise of the promise form.
   */
  end(): Promise<void>
  end(callback: (error?: Error) => void): void
  end(callback?: (error?: Error) => void): Promise<void> | void {
    if (this.#isEnding) {
      const error = new Error(ENDED_TWICE_MESSAGE)
      if (callback) {
        callback(error)
        return
      }
      return Promise.reject(error)
    }
    this.#isEnding = true
    const settled = new Promise<void>((resolve) => {
      this.#endWaiters.push(resolve)
      this.#settleEnd()
    })
    if (callback) {
      void settled.then(() => {
        callback()
      })
      return
    }
    return settled
  }

  /** Ends the pool once no client is checked out, and wakes whoever waits for the end. */
  #settleEnd(): void {
    if (this.#outstanding === 0) {
      this.#isEnded = true
      for (const resolve of this.#endWaiters.splice(0)) {
        resolve()
      }
    }
  }

  /**
   * Plays the next queued connect outcome.
   *
   * @returns The client, or a rejection with the scripted or wait-timeout error.
   */
  async #acquire(): Promise<PoolClient> {
    const outcome = this.#connects.shift() ?? { kind: 'client' }
    await waitFor(outcome.delayMs)
    if (outcome.kind === 'error') {
      throw outcome.error
    }
    if (outcome.kind === 'timeout') {
      throw new Error(WAIT_TIMEOUT_MESSAGE)
    }
    const client = outcome.client ?? this.createClient()
    this.#outstanding += 1
    client.onRelease((destroy) => {
      this.#outstanding -= 1
      this.emit('release', destroy, client)
      this.#settleEnd()
    })
    return client as unknown as PoolClient
  }
}

/**
 * Presents the double's class where the adapter expects the driver's `Pool` class.
 *
 * The double is checked against `Pool` for the members they share; this is the one place a class
 * is handed over as the other, because the double implements the part of the driver the adapter
 * uses and not every overload of it.
 *
 * @returns The double's class, typed as `typeof Pool`.
 */
export function poolDoubleClass(): typeof Pool {
  return PoolDouble as unknown as typeof Pool
}
