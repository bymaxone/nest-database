/**
 * The per-connection tally: what both pools and the admin reads did since the process started.
 *
 * Layer: tally. It holds counts and summed acquisition times only: no error, no text, no address.
 * Every member of every closed set is present from zero, and a value outside a closed set is
 * refused and changes nothing, so a metric label can only ever be a member of a set. The tally is
 * never reset.
 */
import {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_POOL_EVENT_NAMES
} from '../../shared'
import { isFiniteNonNegative, isMemberOf } from './closed-set'

import type {
  DatabaseAcquireOutcome,
  DatabaseEngine,
  DatabasePoolEventName,
  DatabasePoolName,
  DatabasePoolTally,
  DatabaseTallySnapshot
} from '../../shared'

/** The pools of a connection: the closed set of `DatabasePoolName`. */
const POOL_NAMES: readonly DatabasePoolName[] = Object.freeze(['application', 'admin'] as const)

/** The running figures of one acquisition outcome. */
interface AcquisitionFigures {
  count: number
  totalMs: number
}

/** The running counts of one pool. */
interface PoolCounts {
  acquisitions: Record<DatabaseAcquireOutcome, AcquisitionFigures>
  events: Record<DatabasePoolEventName, number>
}

/**
 * Builds a record that holds one value per member of a closed set.
 *
 * @param keys - The closed set.
 * @param make - Builds the value of one member.
 * @returns A new record with every member present.
 */
function recordOf<K extends string, V>(keys: readonly K[], make: (key: K) => V): Record<K, V> {
  return Object.fromEntries(keys.map((key) => [key, make(key)])) as Record<K, V>
}

/**
 * Builds a frozen record that holds one value per member of a closed set.
 *
 * @param keys - The closed set.
 * @param make - Reads the value of one member.
 * @returns A frozen record with every member present.
 */
function frozenRecordOf<K extends string, V>(
  keys: readonly K[],
  make: (key: K) => V
): Readonly<Record<K, V>> {
  return Object.freeze(recordOf(keys, make))
}

/**
 * Builds the zeroed counts of one pool.
 *
 * @returns Counts with every outcome and every event at zero.
 */
function zeroPool(): PoolCounts {
  return {
    acquisitions: recordOf(DATABASE_ACQUIRE_OUTCOMES, () => ({ count: 0, totalMs: 0 })),
    events: recordOf(DATABASE_POOL_EVENT_NAMES, () => 0)
  }
}

/**
 * Copies the counts of one pool into a frozen object.
 *
 * @param counts - The running counts.
 * @returns The frozen copy.
 */
function freezePool(counts: PoolCounts): DatabasePoolTally {
  return Object.freeze({
    acquisitions: frozenRecordOf(DATABASE_ACQUIRE_OUTCOMES, (outcome) =>
      Object.freeze({ ...counts.acquisitions[outcome] })
    ),
    events: frozenRecordOf(DATABASE_POOL_EVENT_NAMES, (event) => counts.events[event])
  })
}

/** The tally of one connection. */
export class ConnectionTally {
  readonly #pools: Record<DatabasePoolName, PoolCounts> = recordOf(POOL_NAMES, zeroPool)

  readonly #adminReads = recordOf(DATABASE_ADMIN_READ_NAMES, () =>
    recordOf(DATABASE_ADMIN_READ_OUTCOMES, () => 0)
  )

  readonly #adminCacheHits = recordOf(DATABASE_ADMIN_READ_NAMES, () => 0)

  /**
   * Builds an empty tally.
   *
   * @param connection - The registered connection name.
   * @param engine - The engine of the connection's adapter.
   */
  constructor(
    readonly connection: string,
    readonly engine: DatabaseEngine
  ) {}

  /**
   * Counts one acquisition that ended.
   *
   * @param pool - The pool; a member of `DatabasePoolName`.
   * @param durationMs - From the request to the outcome; finite and not negative.
   * @param outcome - How the attempt ended; a member of `DATABASE_ACQUIRE_OUTCOMES`.
   * @returns `true` when counted; `false`, with nothing changed, when an argument is outside its
   *   closed set, the duration is not finite and non-negative, or the total would stop being
   *   finite.
   */
  recordAcquisition(pool: unknown, durationMs: unknown, outcome: unknown): boolean {
    if (
      !isMemberOf(POOL_NAMES, pool) ||
      !isFiniteNonNegative(durationMs) ||
      !isMemberOf(DATABASE_ACQUIRE_OUTCOMES, outcome)
    ) {
      return false
    }
    const figures = this.#pools[pool].acquisitions[outcome]
    const totalMs = figures.totalMs + durationMs
    if (!Number.isFinite(totalMs)) {
      return false
    }
    figures.count += 1
    figures.totalMs = totalMs
    return true
  }

  /**
   * Counts one pool lifecycle event.
   *
   * @param pool - The pool; a member of `DatabasePoolName`.
   * @param event - The event; a member of `DATABASE_POOL_EVENT_NAMES`.
   * @returns `true` when counted; `false`, with nothing changed, when an argument is outside its
   *   closed set.
   */
  recordPoolEvent(pool: unknown, event: unknown): boolean {
    if (!isMemberOf(POOL_NAMES, pool) || !isMemberOf(DATABASE_POOL_EVENT_NAMES, event)) {
      return false
    }
    this.#pools[pool].events[event] += 1
    return true
  }

  /**
   * Counts one admin read.
   *
   * @param read - The read; a member of `DATABASE_ADMIN_READ_NAMES`.
   * @param outcome - How the read ended; a member of `DATABASE_ADMIN_READ_OUTCOMES`.
   * @param isCached - `true` when the result came from the cache: the read then adds to the cache
   *   hits of that read and to nothing else; `false` adds to the read's outcome.
   * @returns `true` when counted; `false`, with nothing changed, when an argument is outside its
   *   closed set or `isCached` is not a boolean.
   */
  recordAdminRead(read: unknown, outcome: unknown, isCached: unknown): boolean {
    if (
      !isMemberOf(DATABASE_ADMIN_READ_NAMES, read) ||
      !isMemberOf(DATABASE_ADMIN_READ_OUTCOMES, outcome) ||
      typeof isCached !== 'boolean'
    ) {
      return false
    }
    if (isCached) {
      this.#adminCacheHits[read] += 1
    } else {
      this.#adminReads[read][outcome] += 1
    }
    return true
  }

  /**
   * Reads the tally.
   *
   * @returns A new object every call, frozen at every depth and never updated afterwards, with
   *   every member of every closed set present, zero included.
   */
  snapshot(): DatabaseTallySnapshot {
    return Object.freeze({
      connection: this.connection,
      engine: this.engine,
      application: freezePool(this.#pools.application),
      admin: freezePool(this.#pools.admin),
      adminReads: frozenRecordOf(DATABASE_ADMIN_READ_NAMES, (read) =>
        frozenRecordOf(DATABASE_ADMIN_READ_OUTCOMES, (outcome) => this.#adminReads[read][outcome])
      ),
      adminCacheHits: frozenRecordOf(
        DATABASE_ADMIN_READ_NAMES,
        (read) => this.#adminCacheHits[read]
      )
    })
  }
}
