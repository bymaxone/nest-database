/**
 * The figures of a connection's two pools.
 *
 * Layer: shared types. Types only; imports nothing outside `src/shared/`.
 */
import type { DatabaseEngine } from '../constants/engines'

/**
 * The figures of one pool.
 *
 * `open === inUse + idle` holds for every snapshot; an adapter that can read only two of the three
 * derives the third, and the conformance kit asserts the identity.
 */
export interface DatabasePoolFigures {
  /** The most connections this pool may open. */
  limit: number
  /** Connections currently open (in use + idle). */
  open: number
  /** Connections checked out by a caller. */
  inUse: number
  /** Connections open and not checked out. */
  idle: number
  /** Callers queued for a connection. `null` when the driver cannot report it. */
  waiting: number | null
}

/** The figures of both pools of one connection at one moment. */
export interface DatabasePoolSnapshot {
  /** The registered connection name. */
  connection: string
  /** The engine of the connection's adapter. */
  engine: DatabaseEngine
  /** The pool the application's own queries use. */
  application: DatabasePoolFigures
  /** The pool the read-only admin reads use. */
  admin: DatabasePoolFigures
}
