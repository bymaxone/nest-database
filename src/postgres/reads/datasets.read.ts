/**
 * The dataset read.
 *
 * Layer: PostgreSQL adapter. {@link readDatasets} runs the statement of §11.3 that matches the
 * sort key inside the read envelope on the admin pool and maps its rows onto `RawDatasets`.
 */
import { parseExactInteger, parseExactIntegerOrNull } from '../postgres-numbers'
import { runInReadEnvelope } from '../read-envelope'
import { DATASET_STATEMENTS } from '../sql/datasets.sql'
import { ownKey, toOutcome } from './read-outcome'

import type { AdminReadOutcome, DatabaseReadContext, DatasetStats } from '@bymax-one/nest-database'
import type { DatasetSortKey, RawDatasets } from '@bymax-one/nest-database/shared'
import type { Pool } from 'pg'

/** The columns of both statements. */
interface DatasetRow {
  readonly namespace: string
  readonly name: string
  readonly total_bytes: string
  readonly data_bytes: string | null
  readonly index_bytes: string | null
  readonly record_estimate: string | null
}

/** What the service validated before calling the read. */
export interface DatasetReadParams {
  /** How many datasets the caller asked for; the statement returns one more. */
  readonly limit: number
  /** Which statement ranks the datasets. */
  readonly sortBy: DatasetSortKey
}

/**
 * Maps one row onto the neutral dataset statistics, converting every figure exactly.
 *
 * @param row - A row of either statement.
 * @returns The dataset; `kind` is `table` for every PostgreSQL row.
 */
function toDatasetStats(row: DatasetRow): DatasetStats {
  return {
    namespace: row.namespace,
    name: row.name,
    kind: 'table',
    totalBytes: parseExactInteger(row.total_bytes),
    dataBytes: parseExactIntegerOrNull(row.data_bytes),
    indexBytes: parseExactIntegerOrNull(row.index_bytes),
    recordEstimate: parseExactIntegerOrNull(row.record_estimate)
  }
}

/**
 * Reads the largest user tables of the database the admin pool addresses.
 *
 * The statement ranks every table the role may read and cuts only by its `LIMIT`, so the result
 * holds at most `limit + 1` datasets, in the server's order, and `isScanTruncated` is `false`: the
 * adapter sets no ceiling on the tables it examines. A statement that times out rejects and never
 * returns a partial ranking.
 *
 * @param pool - The admin pool.
 * @param params - The validated limit and the sort key; the key selects a constant statement.
 * @param context - The read's time limit and abort signal.
 * @returns `ok` with the datasets; `not_available` / `insufficient_privilege` on SQLSTATE `42501`.
 * @throws DatabaseException `database.admin_read_failed` when a figure is not an exact integer;
 * `database.read_timeout`, `database.admin_busy` or the original error as the read envelope
 * states.
 */
export function readDatasets(
  pool: Pool,
  params: DatasetReadParams,
  context: DatabaseReadContext
): Promise<AdminReadOutcome<RawDatasets>> {
  return toOutcome(() =>
    runInReadEnvelope(pool, context, async (client): Promise<RawDatasets> => {
      const result = await client.query<DatasetRow>(
        DATASET_STATEMENTS[ownKey(DATASET_STATEMENTS, params.sortBy)],
        [params.limit + 1]
      )
      return { items: result.rows.map(toDatasetStats), isScanTruncated: false }
    })
  )
}
