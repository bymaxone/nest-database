/**
 * Helpers shared by the specs of the PostgreSQL common reads.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). Each read
 * runs on the `pg` double through the real read envelope, so a spec sees the statements, bind
 * values and releases the server would.
 */
import {
  READ_ENVELOPE_BEGIN,
  READ_ENVELOPE_COMMIT,
  READ_ENVELOPE_ROLLBACK,
  READ_ENVELOPE_SET_LIMITS
} from '../../src/postgres/sql/read-envelope.sql'
import { PoolDouble } from '../doubles/pg.double'
import { asPool } from './casts'

import type { DatabaseReadContext } from '@bymax-one/nest-database'
import type { Pool } from 'pg'

/** The time limit these specs give a read. */
export const READ_TIMEOUT_MS = 30000

/** A pool double and the same object typed as the driver's pool. */
export interface ReadHarness {
  /** The double, for scripting and for what it recorded. */
  readonly double: PoolDouble
  /** The same object, typed as the pool a read receives. */
  readonly pool: Pool
}

/**
 * Builds an admin pool double.
 *
 * @returns The double and its driver-typed view.
 */
export function readHarness(): ReadHarness {
  const double = new PoolDouble()
  return { double, pool: asPool(double) }
}

/**
 * Builds a read context whose signal never aborts.
 *
 * @returns The context.
 */
export function readContext(): DatabaseReadContext {
  return { timeoutMs: READ_TIMEOUT_MS, signal: new AbortController().signal }
}

/**
 * The statements a pool's clients received, as `[text, values]` pairs in order.
 *
 * @param double - The pool double.
 * @returns The pairs.
 */
export function sentStatements(double: PoolDouble): [string, readonly unknown[] | undefined][] {
  return double.board.statements.map((statement) => [statement.text, statement.values])
}

/**
 * The statements an envelope sends around a read, for the read's own statements in between.
 *
 * @param inside - What the read sent, as `[text, values]` pairs.
 * @returns The full sequence: BEGIN, the limits, the read, COMMIT.
 */
export function inEnvelope(
  inside: readonly [string, readonly unknown[] | undefined][]
): [string, readonly unknown[] | undefined][] {
  return [
    [READ_ENVELOPE_BEGIN, undefined],
    [READ_ENVELOPE_SET_LIMITS, [String(READ_TIMEOUT_MS), '1000', String(READ_TIMEOUT_MS + 5000)]],
    ...inside,
    [READ_ENVELOPE_COMMIT, undefined]
  ]
}

/**
 * The statements an envelope sends around a read that failed: no COMMIT, a ROLLBACK instead.
 *
 * @param inside - What the read sent before it failed, as `[text, values]` pairs.
 * @returns The full sequence.
 */
export function inFailedEnvelope(
  inside: readonly [string, readonly unknown[] | undefined][]
): [string, readonly unknown[] | undefined][] {
  return [
    [READ_ENVELOPE_BEGIN, undefined],
    [READ_ENVELOPE_SET_LIMITS, [String(READ_TIMEOUT_MS), '1000', String(READ_TIMEOUT_MS + 5000)]],
    ...inside,
    [READ_ENVELOPE_ROLLBACK, undefined]
  ]
}

/**
 * Builds an error that carries a SQLSTATE, as the driver's errors do.
 *
 * @param code - The SQLSTATE.
 * @returns The error.
 */
export function stateError(code: string): Error {
  return Object.assign(new Error(`failed with ${code}`), { code })
}

/**
 * Runs a promise to its end and returns the reason it rejected with.
 *
 * @param promise - The promise.
 * @returns The rejection reason.
 * @throws Error when the promise resolved.
 */
export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('The promise resolved, and a rejection was expected.')
}
