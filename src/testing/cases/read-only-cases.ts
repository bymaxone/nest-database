/**
 * The read-only cases: under an account that cannot write every supported read still resolves, and
 * after the whole reader has run the store and the statistics are as they were.
 *
 * Layer: test support, internal to the kit. A read whose capability is `false` is asserted to
 * resolve `not_supported`; the statistics-reset time is compared only when the slow-operation source
 * is available.
 */
import assert from 'node:assert/strict'

import { datasetIdentities, readEverything, withOpenAdapter } from './admin-support'
import { defineCase, defineGroup } from './define'
import { LIMIT_MAX, readDatasets, readSlowOperations } from './reads'

import type { IDatabaseAdapter } from '@bymax-one/nest-database'

/** What a reader must leave as it found it: the datasets of the store and the statistics' start. */
interface StoreState {
  /** `namespace.name` of every dataset, sorted; `null` when the read is refused. */
  datasets: string[] | null
  /** When the slow-operation source started counting; `null` when it reports none. */
  since: string | null
}

/**
 * Reads what the reader must not change.
 *
 * @param adapter - An open adapter.
 * @returns The datasets of the store and the time the statistics started.
 */
async function storeState(adapter: IDatabaseAdapter): Promise<StoreState> {
  const datasets = await readDatasets(adapter, { limit: LIMIT_MAX })
  const operations = await readSlowOperations(adapter, { limit: LIMIT_MAX })
  return {
    datasets: datasets === null ? null : datasetIdentities(datasets).sort(),
    since: operations?.since ?? null
  }
}

/** Under an account that cannot write, every supported read still resolves `ok`. */
const READS_UNDER_READ_ONLY_ACCOUNT = defineCase(
  'read-only.reads-under-read-only-account',
  'Under an account that cannot write, every supported read still resolves `ok`',
  (harness) => withOpenAdapter(harness.createAdapterWithReadOnlyAdmin(), readEverything)
)

/** After the whole reader has run, the store's contents and the statistics' start are unchanged. */
const STORE_AND_STATISTICS_UNCHANGED = defineCase(
  'read-only.store-and-statistics-unchanged',
  "After the whole reader has run, the store's contents and the server's statistics-reset time are unchanged",
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      const before = await storeState(adapter)
      await readEverything(adapter)
      assert.deepStrictEqual(await storeState(adapter), before)
    })
)

/** The read-only cases, in the order of the catalogue. */
export const READ_ONLY_CASES = defineGroup([
  READS_UNDER_READ_ONLY_ACCOUNT,
  STORE_AND_STATISTICS_UNCHANGED
])
