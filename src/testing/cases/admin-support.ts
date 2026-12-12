/**
 * What the admin cases share: running a function on an open adapter that is closed afterwards, the
 * growth of the slow-operation figures a recorded operation causes, and the search of the texts a
 * read returned for a marker.
 *
 * Layer: test support, internal to the kit.
 */
import assert from 'node:assert/strict'

import {
  READ_LIMIT,
  readAdminAccess,
  readDatasets,
  readSessions,
  readSlowOperations,
  readStoreSize
} from './reads'
import { assertAdminReadOutcome } from './shapes'
import { closeQuietly, openRecorded, readContext } from './support'

import type { IDatabaseAdapter } from '@bymax-one/nest-database'
import type { RawDatasets, RawSlowOperations } from '@bymax-one/nest-database/shared'

/** How many times a case runs an operation so that its growth stands out from the reader's own. */
export const OPERATION_RUNS = 3

/**
 * Opens an adapter, runs a function on it and closes it, also when the function fails.
 *
 * @param adapter - A fresh adapter.
 * @param run - Runs while the adapter is open.
 * @returns What `run` returns.
 */
export async function withOpenAdapter<T>(
  adapter: IDatabaseAdapter,
  run: (adapter: IDatabaseAdapter) => Promise<T>
): Promise<T> {
  try {
    await openRecorded(adapter)
    return await run(adapter)
  } finally {
    await closeQuietly(adapter)
  }
}

/**
 * Lists what identifies each dataset a read returned, in the order returned.
 *
 * @param datasets - What a dataset read returned.
 * @returns One `namespace.name` string per dataset; the namespace is empty for an engine without
 *   one.
 */
export function datasetIdentities(datasets: RawDatasets): string[] {
  return datasets.items.map((item) => `${item.namespace ?? ''}.${item.name}`)
}

/**
 * Adds up how much the executions of every item grew between two reads.
 *
 * A source that aggregates grows one item's `calls`; a source that does not adds one item per
 * execution; both add up to the executions that happened between the reads.
 *
 * @param before - The slow operations read first.
 * @param after - The slow operations read afterwards.
 * @returns The sum of the positive growth of `calls`, item by item.
 */
export function callsGrowth(before: RawSlowOperations, after: RawSlowOperations): number {
  const earlier = new Map(before.items.map((item) => [item.id, item.calls]))
  return after.items.reduce(
    (growth, item) => growth + Math.max(0, item.calls - (earlier.get(item.id) ?? 0)),
    0
  )
}

/**
 * Asserts that no returned text contains a marker.
 *
 * @param operations - The slow operations a read returned.
 * @param marker - The value the case wrote into an operation.
 */
export function assertMarkerAbsent(operations: RawSlowOperations, marker: string): void {
  for (const item of operations.items) {
    assert.notStrictEqual(item.text?.includes(marker), true)
  }
}

/**
 * Runs the five common reads, each asserted: `ok` with the declared shape when its capability is
 * `true`, `not_supported` when it is `false`.
 *
 * @param adapter - An open adapter.
 * @returns Resolves when every read was asserted.
 */
export async function readCommonReads(adapter: IDatabaseAdapter): Promise<void> {
  await readStoreSize(adapter)
  await readDatasets(adapter)
  await readSessions(adapter)
  await readAdminAccess(adapter)
  await readSlowOperations(adapter)
}

/**
 * Runs every reader method once: the five common reads, the version and every declared section.
 *
 * A section resolves `ok` or `not_available`; a rejection fails the case.
 *
 * @param adapter - An open adapter.
 * @returns Resolves when every read resolved.
 */
export async function readEverything(adapter: IDatabaseAdapter): Promise<void> {
  await readCommonReads(adapter)
  const reader = adapter.admin()
  await reader.readServerVersion(readContext())
  for (const section of adapter.describeCapabilities().sections) {
    const outcome = await reader.readSection(section.id, { limit: READ_LIMIT }, readContext())
    assertAdminReadOutcome(outcome, () => undefined)
  }
}
