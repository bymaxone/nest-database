/** The part of a driver client the fixture calls. */
interface Queryable {
  query(text: unknown, values?: unknown[]): Promise<unknown>
}

import { STORE_SIZE as SIZE, SESSIONS } from './sql'
import { DATASET_STATEMENTS, SHORT } from './sql/datasets'

/** Reads through each accepted form. */
export async function read(
  client: Queryable,
  key: 'total_bytes' | 'record_estimate'
): Promise<void> {
  await client.query(SIZE)
  await client.query(SESSIONS, [1])
  await client.query(DATASET_STATEMENTS[key], [10])
  await client.query(SHORT[key === 'total_bytes' ? 'BY_TOTAL' : 'BY_RECORDS'])
  await client.query(SIZE as string)
  await client?.query(SIZE)
}
