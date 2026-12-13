/**
 * The store-size read.
 *
 * Layer: PostgreSQL adapter. {@link readStoreSize} runs the statement of §11.2 inside the read
 * envelope on the admin pool and maps its row onto the neutral `StoreSize`.
 */
import { parseExactInteger } from '../postgres-numbers'
import { runInReadEnvelope } from '../read-envelope'
import { STORE_SIZE } from '../sql/store-size.sql'
import { onlyRow, toOutcome } from './read-outcome'

import type { AdminReadOutcome, DatabaseReadContext, StoreSize } from '@bymax-one/nest-database'
import type { Pool } from 'pg'

/** The columns of the statement. */
interface StoreSizeRow {
  readonly store: string
  readonly total_bytes: string
}

/**
 * Reads the size of the database the admin pool addresses.
 *
 * PostgreSQL reports no data/index split for a whole database, so both are `null`.
 *
 * @param pool - The admin pool.
 * @param context - The read's time limit and abort signal.
 * @returns `ok` with the store's name and total bytes; `not_available` /
 * `insufficient_privilege` on SQLSTATE `42501`.
 * @throws DatabaseException `database.admin_read_failed` when the figure is not an exact integer;
 * `database.read_timeout`, `database.admin_busy` or the original error as the read envelope
 * states.
 */
export function readStoreSize(
  pool: Pool,
  context: DatabaseReadContext
): Promise<AdminReadOutcome<StoreSize>> {
  return toOutcome(() =>
    runInReadEnvelope(pool, context, async (client): Promise<StoreSize> => {
      const row = onlyRow((await client.query<StoreSizeRow>(STORE_SIZE)).rows)
      return {
        store: row.store,
        totalBytes: parseExactInteger(row.total_bytes),
        dataBytes: null,
        indexBytes: null
      }
    })
  )
}
