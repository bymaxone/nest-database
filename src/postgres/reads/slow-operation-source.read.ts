/**
 * The slow-operation source read.
 *
 * Layer: PostgreSQL adapter. {@link readSlowOperationSource} tells whether `pg_stat_statements`
 * answers on this server: it looks the extension up in the catalog, then probes its view to tell
 * an extension that answers from one that is not loaded or that the role may not read.
 */
import { runInReadEnvelope, sqlStateOf } from '../read-envelope'
import { POSTGRES_REMEDY_CODES } from '../remedy-codes'
import {
  completeWithSchema,
  SLOW_OPERATION_SOURCE,
  SLOW_OPERATION_SOURCE_PROBE
} from '../sql/slow-operations.sql'

import type { DatabaseReadContext } from '@bymax-one/nest-database'
import type { SlowOperationSourceState } from '@bymax-one/nest-database/shared'
import type { Pool } from 'pg'

/** The name of the source, as `capabilities.slowOperations.source` states it. */
export const SLOW_OPERATION_SOURCE_NAME = 'pg_stat_statements'

/** SQLSTATE `object_not_in_prerequisite_state`: the view exists but the library is not loaded. */
const OBJECT_NOT_IN_PREREQUISITE_STATE = '55000'

/** SQLSTATE `insufficient_privilege`: the role may not read the view. */
const INSUFFICIENT_PRIVILEGE = '42501'

/** The columns of step 1. */
export interface SourceRow {
  readonly version: string | null
  readonly quoted_schema: unknown
}

/** Why a read of the view is refused, and the step that lifts the refusal. */
export interface SourceRefusal {
  /** The reason, a member of the closed set of `AdminUnavailableReason`. */
  readonly reason: 'source_not_loaded' | 'insufficient_privilege'
  /** The remedy code of §17.4. */
  readonly remedy: string
}

/**
 * Maps the SQLSTATE a read of the view failed with to the refusal it stands for.
 *
 * @param error - What the read rejected with, after the envelope rolled back.
 * @returns The refusal for `55000` (the library is not loaded) and `42501` (the role may not read
 * the view); `null` for any other error, which the caller rethrows unchanged.
 */
export function refusalOf(error: unknown): SourceRefusal | null {
  const sqlState = sqlStateOf(error)
  if (sqlState === OBJECT_NOT_IN_PREREQUISITE_STATE) {
    return { reason: 'source_not_loaded', remedy: POSTGRES_REMEDY_CODES.PRELOAD_LIBRARY }
  }
  if (sqlState === INSUFFICIENT_PRIVILEGE) {
    return { reason: 'insufficient_privilege', remedy: POSTGRES_REMEDY_CODES.GRANT_PG_MONITOR }
  }
  return null
}

/**
 * Reads the state of the slow-operation source.
 *
 * Step 1 finds the extension and the schema that holds it; the probe reads one row of its view
 * with the schema completed from step 1. An error of the probe aborts the transaction, so it is
 * mapped after the envelope rolled back.
 *
 * @param pool - The admin pool.
 * @param context - The read's time limit and abort signal.
 * @returns `available` with the extension's version; `source_not_installed` when step 1 finds no
 * row; `source_not_loaded` on SQLSTATE `55000`; `insufficient_privilege` on `42501`.
 * @throws DatabaseException `database.admin_read_failed` for a schema of an unexpected shape;
 * `database.read_timeout` or `database.admin_busy` as the read envelope states; the original error
 * for any other failure.
 */
export async function readSlowOperationSource(
  pool: Pool,
  context: DatabaseReadContext
): Promise<SlowOperationSourceState> {
  let version: string | null = null
  try {
    return await runInReadEnvelope(
      pool,
      context,
      async (client): Promise<SlowOperationSourceState> => {
        const [row] = (await client.query<SourceRow>(SLOW_OPERATION_SOURCE)).rows
        if (row === undefined) {
          return {
            source: SLOW_OPERATION_SOURCE_NAME,
            state: 'source_not_installed',
            version: null,
            remedy: POSTGRES_REMEDY_CODES.CREATE_EXTENSION
          }
        }
        version = row.version
        await client.query(completeWithSchema(SLOW_OPERATION_SOURCE_PROBE, row.quoted_schema))
        return { source: SLOW_OPERATION_SOURCE_NAME, state: 'available', version, remedy: null }
      }
    )
  } catch (error) {
    const refusal = refusalOf(error)
    if (refusal === null) {
      throw error
    }
    return {
      source: SLOW_OPERATION_SOURCE_NAME,
      state: refusal.reason,
      version,
      remedy: refusal.remedy
    }
  }
}
