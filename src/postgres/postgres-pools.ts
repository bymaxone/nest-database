/**
 * The two pools of a PostgreSQL connection: building them, reading their figures and closing them.
 *
 * Layer: driver integration. The application pool and the admin pool are built from the
 * instrumented subclass of the driver's `Pool`, each with an `error` listener, so an idle client
 * that fails is reported to the observer and never becomes an unhandled event. Nothing here opens a
 * socket: `pg` connects on the first checkout. `pg` is imported as a type only.
 */
import { attachPoolEvents, createInstrumentedPoolClass, readPoolFigures } from './instrumented-pool'

import type { ResolvedPostgresOptions } from './postgres-options'
import type {
  DatabaseCancelNotSentReason,
  DatabaseCloseResult,
  DatabasePoolFigures,
  DatabasePoolName,
  DatabasePoolSnapshot,
  IDatabaseAdapterObserver
} from '@bymax-one/nest-database'
import type { Pool, PoolClient } from 'pg'

/** The pools of one connection and the clients each has handed out and not seen released. */
export interface PoolPair {
  /** The pool the application's own queries use. */
  readonly application: Pool
  /** The pool the read-only admin reads use. */
  readonly admin: Pool
  /** The clients checked out of each pool, each with the function that destroys it. */
  readonly checkedOut: Readonly<Record<DatabasePoolName, Map<PoolClient, () => void>>>
  /** The resolved `max` of each pool, which is the `limit` of its figures. */
  readonly limits: Readonly<Record<DatabasePoolName, number>>
  /** Reports, through the observer, a read cut short whose server cancel could not be sent. */
  readonly reportCancelNotSent: (reason: DatabaseCancelNotSentReason) => void
}

/** The figures of a pool that is not open. */
const NO_POOL_FIGURES: DatabasePoolFigures = Object.freeze({
  limit: 0,
  open: 0,
  inUse: 0,
  idle: 0,
  waiting: 0
})

/** The result of a close that found nothing to wait for. */
const GRACEFUL_CLOSE: DatabaseCloseResult = Object.freeze({
  isGraceful: true,
  destroyedConnections: 0
})

/**
 * How long a close waits for the pools to finish ending once it destroyed what was still checked
 * out, in milliseconds. A connection whose socket never answers must not hold the shutdown.
 */
const DESTROY_SETTLE_MS = 1000

/** The longest delay a timer takes: a longer one would fire at once. */
const MAX_TIMER_DELAY_MS = 2_147_483_647

/**
 * Builds one pool and attaches its listeners.
 *
 * @param InstrumentedPool - The instrumented subclass of the driver's pool.
 * @param config - The resolved `pg` configuration of the pool.
 * @param name - Which pool it is.
 * @param observer - Where its acquisitions and events are reported.
 * @param checkedOut - Where it records the clients it hands out.
 * @returns The pool.
 */
function buildPool(
  InstrumentedPool: ReturnType<typeof createInstrumentedPoolClass>,
  config: ResolvedPostgresOptions['application'],
  name: DatabasePoolName,
  observer: IDatabaseAdapterObserver,
  checkedOut: Map<PoolClient, () => void>
): Pool {
  const pool = new InstrumentedPool(config, { pool: name, observer, checkedOut })
  attachPoolEvents(pool, name, observer)
  return pool
}

/**
 * Builds the application pool and the admin pool. No connection is opened.
 *
 * @param PoolClass - The driver's pool class.
 * @param resolved - The resolved options.
 * @param observer - Where the pools report.
 * @returns The two pools and what the adapter needs to count and destroy their clients.
 */
export function buildPools(
  PoolClass: typeof Pool,
  resolved: ResolvedPostgresOptions,
  observer: IDatabaseAdapterObserver
): PoolPair {
  const InstrumentedPool = createInstrumentedPoolClass(PoolClass)
  const checkedOut = {
    application: new Map<PoolClient, () => void>(),
    admin: new Map<PoolClient, () => void>()
  }
  return {
    application: buildPool(
      InstrumentedPool,
      resolved.application,
      'application',
      observer,
      checkedOut.application
    ),
    admin: buildPool(InstrumentedPool, resolved.admin, 'admin', observer, checkedOut.admin),
    checkedOut,
    limits: { application: resolved.pool.max, admin: resolved.adminMaxConnections },
    reportCancelNotSent: (reason): void => {
      observer.event({ pool: 'admin', event: 'cancel_not_sent', reason })
    }
  }
}

/**
 * The figures of both pools when neither exists.
 *
 * @returns Fresh objects, so a caller that edits them changes nothing shared.
 */
export function noPoolFigures(): Pick<DatabasePoolSnapshot, 'application' | 'admin'> {
  return { application: { ...NO_POOL_FIGURES }, admin: { ...NO_POOL_FIGURES } }
}

/**
 * Reads the live figures of both pools from the driver's public counters.
 *
 * @param pools - The pools.
 * @returns The figures of each pool at this moment.
 */
export function livePoolFigures(
  pools: PoolPair
): Pick<DatabasePoolSnapshot, 'application' | 'admin'> {
  return {
    application: readPoolFigures(pools.application, pools.limits.application),
    admin: readPoolFigures(pools.admin, pools.limits.admin)
  }
}

/**
 * Ends one pool, absorbing every failure.
 *
 * `end` rejects when the pool was ended before; the instrumented pool returns the first promise
 * instead, and anything else it raises is absorbed here: a close never rejects.
 *
 * @param pool - The pool to end.
 * @returns Resolves when the pool has ended, or when ending it failed.
 */
async function endQuietly(pool: Pool): Promise<void> {
  try {
    await pool.end()
  } catch {
    // The pool was already ended or is unusable: either way there is nothing left to close.
  }
}

/**
 * Waits for a task, no longer than a delay.
 *
 * @param task - The awaited work.
 * @param delayMs - The longest wait in milliseconds.
 * @returns `true` when the task settled first, `false` when the delay passed first.
 */
async function settlesWithin(task: Promise<void>, delayMs: number): Promise<boolean> {
  const { promise, resolve } = Promise.withResolvers<false>()
  const timer = setTimeout(resolve, Math.min(delayMs, MAX_TIMER_DELAY_MS), false)
  try {
    return await Promise.race([task.then(() => true), promise])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Destroys one client through the function its pool keeps for it.
 *
 * @param destroyClient - The destroyer of a client that is still checked out. It marks the
 *   checkout, so the owner's later release is absorbed instead of throwing.
 * @returns `1` when the client was destroyed, `0` when the release refused.
 */
function destroy(destroyClient: () => void): number {
  try {
    destroyClient()
    return 1
  } catch {
    return 0
  }
}

/**
 * Ends both pools. What is still checked out when the deadline passes is destroyed and counted.
 *
 * It never rejects: an `end` that fails, for a pool the application already ended, is absorbed.
 *
 * @param pools - The pools.
 * @param deadlineMs - How long checked-out clients may take to come back, in milliseconds.
 * @returns How the close ended.
 */
export async function closePools(
  pools: PoolPair,
  deadlineMs: number
): Promise<DatabaseCloseResult> {
  const ending = Promise.all([endQuietly(pools.application), endQuietly(pools.admin)]).then(
    () => undefined
  )
  if (await settlesWithin(ending, deadlineMs)) {
    return GRACEFUL_CLOSE
  }
  const held = [...pools.checkedOut.application.values(), ...pools.checkedOut.admin.values()]
  const destroyedConnections = held.reduce((count, client) => count + destroy(client), 0)
  await settlesWithin(ending, DESTROY_SETTLE_MS)
  return { isGraceful: false, destroyedConnections }
}
