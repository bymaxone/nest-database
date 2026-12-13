/**
 * The `pg.Pool` subclass that times every acquisition, the pool events and the pool figures.
 *
 * Layer: driver integration. `pg` reports no acquire duration, so the adapter builds its pools from
 * a subclass that overrides `connect` and measures from the call to its outcome. `pool.query`
 * obtains its client through `this.connect`, so a query issued directly on the pool is measured
 * too. The subclass also keeps the clients it handed out until they are released, so the adapter
 * can count and destroy what is still checked out when it closes, and makes `end` idempotent. `pg`
 * is imported as a type only: the class to extend is handed in by the adapter when it opens, so
 * this module loads without the driver.
 */
import { POOL_CONNECT_TIMEOUT_MESSAGE } from './driver-messages'

import type {
  DatabaseAcquireOutcome,
  DatabasePoolFigures,
  DatabasePoolName,
  IDatabaseAdapterObserver
} from '@bymax-one/nest-database'
import type { Pool, PoolClient, PoolConfig } from 'pg'

/** What the subclass reports into: the pool it belongs to, the observer and the clock. */
export interface AcquireProbe {
  /** Which of the connection's two pools this is. */
  readonly pool: DatabasePoolName
  /** Where the outcomes are reported. */
  readonly observer: IDatabaseAdapterObserver
  /** The clock, in milliseconds. Default: `performance.now`. */
  readonly now?: () => number
  /**
   * Where the pool keeps the clients it handed out and that were not released yet, each with the
   * function that destroys it on the owner's behalf. The pool adds a client when an acquisition
   * succeeds and removes it when the pool reports its release.
   */
  readonly checkedOut?: Map<PoolClient, () => void>
}

/** The callback of the callback form of `Pool.connect`, as the driver declares it. */
type ConnectCallback = Parameters<Pool['connect']>[0]

/** The counters of a pool the figures are read from: the driver's public getters only. */
type PoolCounters = Pick<Pool, 'totalCount' | 'idleCount' | 'waitingCount'>

/**
 * Runs a report so that nothing it does can reach the caller of the pool.
 *
 * The observer contract says it never throws, but a pool callback that threw would turn a counted
 * outcome into an unhandled failure or a changed result, so the call is contained here.
 *
 * @param report - The call into the observer.
 */
function contained(report: () => void): void {
  try {
    report()
  } catch {
    // The observer never throws by contract; if it does, the pool's behaviour stays untouched.
  }
}

/**
 * Tells whether an error is the pool's wait-timeout error.
 *
 * Matched by equality of the message: a message that merely contains the text is another error.
 *
 * @param error - The value a failed acquisition produced.
 * @returns `true` when its `message` equals the driver's wait-timeout message.
 */
function isWaitTimeout(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    error.message === POOL_CONNECT_TIMEOUT_MESSAGE
  )
}

/**
 * Starts timing one acquisition.
 *
 * @param probe - The pool, the observer and the clock.
 * @returns The two ways the acquisition can end, each of which reports once, never throwing.
 */
function beginAcquire(probe: AcquireProbe): {
  acquired: () => void
  failed: (error: unknown) => void
} {
  const now = probe.now ?? ((): number => performance.now())
  const startedAt = now()
  const report = (outcome: () => DatabaseAcquireOutcome): void => {
    contained(() => {
      probe.observer.acquire({
        pool: probe.pool,
        durationMs: now() - startedAt,
        outcome: outcome()
      })
    })
  }
  return {
    acquired: (): void => {
      report(() => 'acquired')
    },
    failed: (error: unknown): void => {
      report(() => (isWaitTimeout(error) ? 'timeout' : 'error'))
    }
  }
}

/**
 * Builds the pool class that measures acquisition.
 *
 * The subclass overrides `connect` only and adds no public member. In the promise form it reports
 * `acquired` when the promise resolves and `timeout` or `error` when it rejects, then rejects with
 * the very same error. In the callback form it reports before calling the caller's callback with
 * the original arguments. `pool.query` is measured through the callback form, because the driver's
 * `query` calls `this.connect`. A client is recorded in `probe.checkedOut` before the caller sees
 * it and dropped when the pool emits `release` for it. `end` starts the driver's `end` once and
 * returns that same promise to every later call, so a second `end` (the application's own, then the
 * adapter's) is absorbed instead of rejecting.
 *
 * @param PoolClass - The `pg.Pool` class, loaded by the adapter when it opens.
 * @returns A class whose constructor takes the pool configuration and the probe.
 */
export function createInstrumentedPoolClass(
  PoolClass: typeof Pool
): new (config: PoolConfig, probe: AcquireProbe) => Pool {
  return class InstrumentedPool extends PoolClass {
    readonly #probe: AcquireProbe
    #ending: Promise<void> | undefined

    constructor(config: PoolConfig, probe: AcquireProbe) {
      super(config)
      this.#probe = probe
      this.on('release', (_error: unknown, client: PoolClient) => {
        this.#probe.checkedOut?.delete(client)
      })
    }

    override end(): Promise<void>
    override end(callback: () => void): void
    override end(callback?: () => void): Promise<void> | void {
      this.#ending ??= super.end()
      if (callback === undefined) {
        return this.#ending
      }
      void this.#ending.then(callback)
    }

    override connect(): Promise<PoolClient>
    override connect(callback: ConnectCallback): void
    override connect(callback?: ConnectCallback): Promise<PoolClient> | void {
      const acquire = beginAcquire(this.#probe)
      if (typeof callback === 'function') {
        super.connect((error, client, done) => {
          if (error) {
            acquire.failed(error)
            callback(error, client, done)
            return
          }
          acquire.acquired()
          callback(error, client, client === undefined ? done : this.#track(client))
        })
        return
      }
      return super.connect().then(
        (client) => {
          acquire.acquired()
          this.#track(client)
          return client
        },
        (error: unknown) => {
          acquire.failed(error)
          throw error
        }
      )
    }

    /**
     * Records a client the pool just handed out and wraps its `release` for this checkout.
     *
     * The driver replaces `release` on every checkout, so the wrapper lives exactly as long as the
     * checkout. Once the adapter destroyed the client at its deadline, the owner's own release is
     * absorbed: the driver would throw on the second release, in a place the owner cannot catch.
     * A second release the adapter did not cause still reaches the driver and throws as before.
     *
     * @param client - The client the pool handed out.
     * @returns The `release` of the checkout, to hand to a callback as its `done`.
     */
    #track(client: PoolClient): PoolClient['release'] {
      const release = client.release.bind(client)
      let isDestroyed = false
      const wrapped = (error?: Error | boolean): void => {
        if (!isDestroyed) {
          release(error)
        }
      }
      client.release = wrapped
      this.#probe.checkedOut?.set(client, () => {
        isDestroyed = true
        release(true)
      })
      return wrapped
    }
  }
}

/**
 * Reports the pool's events to the observer.
 *
 * `connect` is `connection_opened`, `remove` is `connection_closed` and `error` is `idle_error`
 * with the error. An `error` listener is always attached: an idle client that fails would
 * otherwise be an unhandled event and stop the process.
 *
 * @param pool - The pool to listen to.
 * @param name - Which of the connection's two pools it is.
 * @param observer - Where the events are reported.
 */
export function attachPoolEvents(
  pool: Pick<Pool, 'on'>,
  name: DatabasePoolName,
  observer: IDatabaseAdapterObserver
): void {
  pool.on('connect', () => {
    contained(() => {
      observer.event({ pool: name, event: 'connection_opened' })
    })
  })
  pool.on('remove', () => {
    contained(() => {
      observer.event({ pool: name, event: 'connection_closed' })
    })
  })
  pool.on('error', (error) => {
    contained(() => {
      observer.event({ pool: name, event: 'idle_error', error })
    })
  })
}

/**
 * Reads a pool's figures from the driver's public counters.
 *
 * `open` is `totalCount`, `idle` is `idleCount`, `inUse` is the difference and `waiting` is
 * `waitingCount`, so `open === inUse + idle` always holds. No private field of the driver is read.
 *
 * @param pool - The pool, or anything that exposes its three counters.
 * @param limit - The resolved `max` of the pool.
 * @returns The figures at this moment.
 */
export function readPoolFigures(pool: PoolCounters, limit: number): DatabasePoolFigures {
  const open = pool.totalCount
  const idle = pool.idleCount
  return { limit, open, inUse: open - idle, idle, waiting: pool.waitingCount }
}
