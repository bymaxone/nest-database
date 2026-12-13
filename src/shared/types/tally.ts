/**
 * The tally: counts of what the pools and the admin reads did since the process started.
 *
 * The tally is integers and summed acquisition times; it holds no error, no text and no address.
 * It starts at zero when the process starts and is never reset.
 *
 * Layer: shared types. Types only; imports nothing outside `src/shared/`.
 */
import type { DatabaseEngine } from '../constants/engines'
import type {
  DatabaseAcquireOutcome,
  DatabaseAdminReadName,
  DatabaseAdminReadOutcome,
  DatabasePoolEventName
} from '../constants/tally'
import type { DatabasePoolName } from './names'

/** One attempt to obtain a connection, as the adapter reported it. */
export interface DatabaseAcquireObservation {
  /** The registered connection name. */
  connection: string
  /** The engine of the connection's adapter. */
  engine: DatabaseEngine
  /** The pool the attempt addressed. */
  pool: DatabasePoolName
  /** From the caller's request to the outcome, in milliseconds (fractional allowed). */
  durationMs: number
  /** How the attempt ended. */
  outcome: DatabaseAcquireOutcome
}

/** One admin read, as the admin service reports it to the core. */
export interface DatabaseAdminReadObservation {
  /** The registered connection name. */
  connection: string
  /** Which read ran. */
  read: DatabaseAdminReadName
  /** How the read ended. */
  outcome: DatabaseAdminReadOutcome
  /** True when the result came from the admin cache and no statement was sent (§10.8). */
  isCached: boolean
}

/** The counts of one pool since the process started. */
export interface DatabasePoolTally {
  /** Acquisitions that ended, by outcome: how many, and their durations added, in milliseconds. */
  acquisitions: Readonly<
    Record<
      DatabaseAcquireOutcome,
      {
        /** How many acquisitions ended with this outcome. */
        count: number
        /** Their durations added, in milliseconds. */
        totalMs: number
      }
    >
  >
  /** Pool lifecycle events, by event. */
  events: Readonly<Record<DatabasePoolEventName, number>>
}

/** The tally of one connection: both pools and the admin reads. */
export interface DatabaseTallySnapshot {
  /** The registered connection name. */
  connection: string
  /** The engine of the connection's adapter. */
  engine: DatabaseEngine
  /** The counts of the application pool. */
  application: DatabasePoolTally
  /** The counts of the admin pool. */
  admin: DatabasePoolTally
  /** Admin reads not answered from the cache, by read and by outcome. */
  adminReads: Readonly<
    Record<DatabaseAdminReadName, Readonly<Record<DatabaseAdminReadOutcome, number>>>
  >
  /** Admin reads answered from the cache, by read. */
  adminCacheHits: Readonly<Record<DatabaseAdminReadName, number>>
}
