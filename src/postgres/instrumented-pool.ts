/**
 * The `pg.Pool` subclass that times every acquisition, the pool events and the pool figures.
 *
 * Layer: driver integration. `pg` reports no acquire duration, so the adapter builds its pools from
 * a subclass that overrides `connect` and measures from the call to its outcome. `pool.query`
 * obtains its client through `this.connect`, so a query issued directly on the pool is measured
 * too. `pg` is imported as a type only: the class to extend is handed in by the adapter when it
 * opens, so this module loads without the driver.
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
 * `query` calls `this.connect`.
 *
 * @param PoolClass - The `pg.Pool` class, loaded by the adapter when it opens.
 * @returns A class whose constructor takes the pool configuration and the probe.
 */
export function createInstrumentedPoolClass(
  PoolClass: typeof Pool
): new (config: PoolConfig, probe: AcquireProbe) => Pool {
  return class InstrumentedPool extends PoolClass {
    readonly #probe: AcquireProbe

    constructor(config: PoolConfig, probe: AcquireProbe) {
      super(config)
      this.#probe = probe
    }

    override connect(): Promise<PoolClient>
    override connect(callback: ConnectCallback): void
    override connect(callback?: ConnectCallback): Promise<PoolClient> | void {
      const acquire = beginAcquire(this.#probe)
      if (typeof callback === 'function') {
        super.connect((error, client, done) => {
          if (error) {
            acquire.failed(error)
          } else {
            acquire.acquired()
          }
          callback(error, client, done)
        })
        return
      }
      return super.connect().then(
        (client) => {
          acquire.acquired()
          return client
        },
        (error: unknown) => {
          acquire.failed(error)
          throw error
        }
      )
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
