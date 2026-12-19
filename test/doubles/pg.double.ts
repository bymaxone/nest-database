/**
 * A hand-written, deterministic double of the two `pg` classes the PostgreSQL adapter touches.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package).
 * It mirrors the public behaviour of `pg-pool` as read in its source: `connect` in the promise form
 * and the callback form, `query` obtaining its client through `this.connect`, `end` rejecting a
 * second call, a closed pool refusing `connect`, the three counters, the events `connect`,
 * `remove` and `error`, the `release` event, and a client whose `release` takes the destroy flag and
 * refuses a second release. As the driver's pool does, `end` settles only once every client it
 * handed out has been released. The pool derives its three counters from the clients it handed out,
 * keeps a client that was released and hands it out again, queues a checkout when `max` clients are
 * out, refuses it with the wait-timeout error after `connectionTimeoutMillis`, applies the driver's
 * defaults to its options, and emits `connect`, `acquire`, `release` and `remove` as the driver
 * does; a test may still override a counter with `setCounts`. It opens no socket and starts no
 * timer except the wait limit and the scripted delays, which a test advances with fake timers.
 * Every message is written out here, never imported from the package, so a reworded constant in
 * the library cannot hide a drift from the driver.
 */
import { EventEmitter } from 'node:events'

import { asClientDouble, asDouble, asPoolClient } from '../support/casts'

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
   * Called at each checkout, it also makes the client releasable again, as the driver does when it
   * hands out a client it kept.
   *
   * @param listener - Called with the destroy flag of each release.
   */
  onRelease(listener: (destroy: Error | boolean | undefined) => void): void {
    this.#onRelease = listener
    this.#isReleased = false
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

/** A checkout waiting for a client because `max` clients are out. */
interface PendingCheckout {
  /** Hands the waiting caller its client. */
  readonly settle: (client: ClientDouble) => void
  /** Refuses the waiting caller. */
  readonly fail: (error: Error) => void
  /** The wait limit's timer, when the pool has one. */
  timer: ReturnType<typeof setTimeout> | undefined
}

/** The options a pool exposes: the configuration, with `max` and `min` always present. */
type ResolvedPoolOptions = PoolConfig & { max: number; min: number }

/** The pool's default for `max`, `idleTimeoutMillis` and the others, as `pg-pool` applies them. */
const DEFAULT_MAX = 10
const DEFAULT_IDLE_TIMEOUT_MS = 10_000

/**
 * Applies the driver's rule for a numeric option: unset and zero both mean the default.
 *
 * @param value - The configured value.
 * @param fallback - The default.
 * @returns The value, or the default when the value is unset or zero.
 */
function nonZero(value: number | undefined, fallback: number): number {
  return value === undefined || value === 0 ? fallback : value
}

/**
 * Copies a pool configuration and applies the driver's defaults, hiding the password from
 * enumeration as the driver does.
 *
 * @param config - The configuration the pool was built with.
 * @returns The options the pool exposes.
 */
function resolveOptions(config: PoolConfig): ResolvedPoolOptions {
  const options = { ...config }
  if ('password' in config) {
    Object.defineProperty(options, 'password', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: config.password
    })
  }
  options.max = nonZero(config.max, DEFAULT_MAX)
  options.min = nonZero(config.min, 0)
  options.maxUses = nonZero(config.maxUses, Infinity)
  options.allowExitOnIdle = config.allowExitOnIdle === true
  options.maxLifetimeSeconds = nonZero(config.maxLifetimeSeconds, 0)
  options.idleTimeoutMillis = config.idleTimeoutMillis ?? DEFAULT_IDLE_TIMEOUT_MS
  return options as ResolvedPoolOptions
}

/** The double of `pg.Pool`. */
export class PoolDouble
  extends EventEmitter
  implements Pick<Pool, 'totalCount' | 'idleCount' | 'waitingCount' | 'ending' | 'ended'>
{
  /** The configuration the pool was built with, with the driver's defaults applied. */
  readonly options: ResolvedPoolOptions
  /** What the pool's clients received, released and were scripted to answer. */
  readonly board = new StatementBoard()
  /** How many times `connect` was called, in either form. */
  connectCalls = 0
  #overrides: PoolCounts = {}
  #isEnding = false
  #isEnded = false
  #clients: ClientDouble[] = []
  #idle: ClientDouble[] = []
  #pending: PendingCheckout[] = []
  #endWaiters: (() => void)[] = []
  readonly #connects: ConnectOutcome[] = []

  /**
   * @param config - The pool configuration, copied as the driver copies it.
   */
  constructor(config: PoolConfig = {}) {
    super()
    this.options = resolveOptions(config)
  }

  /** True once `end` was called. */
  get ending(): boolean {
    return this.#isEnding
  }

  /** True once the pool has ended. */
  get ended(): boolean {
    return this.#isEnded
  }

  /** The clients the pool owns, checked out or idle, unless a test set the figure. */
  get totalCount(): number {
    return this.#overrides.total ?? this.#clients.length
  }

  /** The clients the pool owns and nobody holds, unless a test set the figure. */
  get idleCount(): number {
    return this.#overrides.idle ?? this.#idle.length
  }

  /** The checkouts waiting for a client, unless a test set the figure. */
  get waitingCount(): number {
    return this.#overrides.waiting ?? this.#pending.length
  }

  /**
   * Overrides the counters; the ones left out keep their value or stay derived.
   *
   * @param counts - The new values.
   */
  setCounts(counts: PoolCounts): void {
    this.#overrides = { ...this.#overrides, ...counts }
  }

  /**
   * Queues what the next `connect` does. With nothing queued it follows the pool's own rules: a
   * kept client, a new one while fewer than `max` are open, or a wait for a release.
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
   * Fails a client the pool keeps idle, as a dropped connection does: the pool forgets the client,
   * attaches it to the error, emits `error` with both, and emits `remove` once the client is closed.
   *
   * @param client - A client the pool handed out and holds idle.
   * @param error - The error the event carries.
   */
  failIdleClient(client: PoolClient, error: Error): void {
    const failed = asClientDouble(client)
    this.#forget(failed)
    Object.assign(error, { client: failed })
    this.emit('error', error, failed)
    this.#announceRemoval(failed)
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
      this.#pulse()
    })
    if (callback) {
      void settled.then(() => {
        callback()
      })
      return
    }
    return settled
  }

  /**
   * Serves the waiting checkouts while a client is free or may be opened, and, once the pool is
   * ending, closes the idle clients and settles the end when none is left.
   */
  #pulse(): void {
    if (this.#isEnded) {
      return
    }
    if (this.#isEnding) {
      for (const client of this.#idle.slice()) {
        this.#remove(client)
      }
      if (this.#clients.length === 0) {
        this.#isEnded = true
        for (const resolve of this.#endWaiters.splice(0)) {
          resolve()
        }
      }
      return
    }
    while (
      this.#pending.length > 0 &&
      (this.#idle.length > 0 || this.#clients.length < this.options.max)
    ) {
      const waiting = this.#pending.shift()
      const kept = this.#idle.pop()
      if (waiting === undefined) {
        return
      }
      clearTimeout(waiting.timer)
      waiting.settle(kept ?? this.#open(this.createClient()))
    }
  }

  /**
   * Takes a client out of the pool's lists.
   *
   * @param client - The client to forget.
   */
  #forget(client: ClientDouble): void {
    this.#idle = this.#idle.filter((item) => item !== client)
    this.#clients = this.#clients.filter((item) => item !== client)
  }

  /**
   * Closes a client: the pool forgets it at once and announces its removal when it has closed.
   *
   * @param client - The client to close.
   */
  #remove(client: ClientDouble): void {
    this.#forget(client)
    this.#announceRemoval(client)
  }

  /**
   * Emits `remove` once the client has closed, which the driver does after the client's own `end`.
   *
   * @param client - The client that was closed.
   */
  #announceRemoval(client: ClientDouble): void {
    void Promise.resolve().then(() => {
      this.emit('remove', client)
    })
  }

  /**
   * Counts a new client among the pool's own and announces it, as the driver does when it opens one.
   *
   * @param client - The client that was opened.
   * @returns The same client.
   */
  #open(client: ClientDouble): ClientDouble {
    this.#clients.push(client)
    this.emit('connect', client)
    return client
  }

  /**
   * Hands a client out: announces the checkout and learns when the caller gives the client back.
   *
   * @param client - The client the caller receives.
   * @returns The same client.
   */
  #checkOut(client: ClientDouble): PoolClient {
    this.emit('acquire', client)
    client.onRelease((destroy) => {
      this.emit('release', destroy, client)
      if (destroy || this.#isEnding) {
        this.#remove(client)
      } else {
        this.#idle.push(client)
      }
      this.#pulse()
    })
    return asPoolClient(client)
  }

  /**
   * Waits for a client to be released, within the pool's wait limit.
   *
   * @returns The client, or a rejection with the wait-timeout error.
   */
  #wait(): Promise<PoolClient> {
    return new Promise<PoolClient>((resolve, reject) => {
      const waiting: PendingCheckout = {
        settle: (client) => {
          resolve(this.#checkOut(client))
        },
        fail: reject,
        timer: undefined
      }
      const limitMs = this.options.connectionTimeoutMillis
      if (limitMs) {
        waiting.timer = setTimeout(() => {
          this.#pending = this.#pending.filter((item) => item !== waiting)
          waiting.fail(new Error(WAIT_TIMEOUT_MESSAGE))
        }, limitMs)
      }
      this.#pending.push(waiting)
    })
  }

  /**
   * Plays the next queued connect outcome, or follows the pool's own rules.
   *
   * @returns The client, or a rejection with the scripted or wait-timeout error.
   */
  async #acquire(): Promise<PoolClient> {
    const outcome = this.#connects.shift()
    if (outcome === undefined) {
      const kept = this.#idle.pop()
      if (kept !== undefined) {
        return this.#checkOut(kept)
      }
      if (this.#clients.length >= this.options.max) {
        return this.#wait()
      }
      return this.#checkOut(this.#open(this.createClient()))
    }
    await waitFor(outcome.delayMs)
    if (outcome.kind === 'error') {
      throw outcome.error
    }
    if (outcome.kind === 'timeout') {
      throw new Error(WAIT_TIMEOUT_MESSAGE)
    }
    return this.#checkOut(this.#open(outcome.client ?? this.createClient()))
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
  return asDouble<typeof Pool>(PoolDouble)
}
