/**
 * The admin read cases: the declared capabilities are honoured, every list read is bounded and
 * ordered, the statements of the slow-operation source are recorded without leaking a value, and a
 * read that is cancelled or aborted leaves no connection in an unknown state.
 *
 * Layer: test support, internal to the kit. A read whose capability is `false` is asserted to
 * resolve `not_supported` and the case ends there; nothing is skipped. Each parameter is taken from
 * the library defaults or from the extremes the module options accept, and every sort key an
 * adapter declares is exercised.
 */
import assert from 'node:assert/strict'

import { OPERATION_TEXT_WITHHELD_REASONS } from '@bymax-one/nest-database/shared'

import {
  OPERATION_RUNS,
  assertMarkerAbsent,
  callsGrowth,
  datasetIdentities,
  readCommonReads,
  withOpenAdapter
} from './admin-support'
import { defineCase, defineGroup } from './define'
import {
  CLIENT_ADDRESS_LIMIT_EXTREMES,
  LIMIT_EXTREMES,
  LIMIT_MAX,
  TEXT_MAX_LENGTH_VALUES,
  answered,
  datasetSortKeys,
  readAdminAccess,
  readDatasets,
  readSessions,
  readSlowOperations,
  supportedPlans
} from './reads'
import { attempt, poll, readContext, settle, uniqueMarker } from './support'

import type { IDatabaseAdapter } from '@bymax-one/nest-database'

/** The time limit of a read that cannot finish, in milliseconds. */
const CANCELLING_TIMEOUT_MS = 1

/** How long the admin pool may take to give a cancelled read's connection back, in milliseconds. */
const RELEASE_TIMEOUT_MS = 2000

/** The pause between two looks at the pool while a connection is given back, in milliseconds. */
const RELEASE_POLL_MS = 20

/** The record counts of the datasets a case seeds, so that the datasets differ in every figure. */
const SEEDED_RECORDS: readonly number[] = Object.freeze([1, 2])

/**
 * Seeds one dataset per record count of the cases.
 *
 * @param seed - The harness's `seedDataset`.
 * @returns The names of the datasets, in the order seeded.
 */
async function seedDatasets(seed: (records: number) => Promise<string>): Promise<string[]> {
  const names: string[] = []
  for (const records of SEEDED_RECORDS) {
    names.push(await seed(records))
  }
  return names
}

/** Each read whose capability is `true` resolves `ok`; each whose capability is `false` refuses. */
const CAPABILITIES_HONOURED = defineCase(
  'admin-reads.capabilities-honoured',
  'Each read whose capability is `true` resolves `ok` with a value of the declared shape; each whose capability is `false` resolves `not_supported`',
  (harness) => withOpenAdapter(harness.createAdapter(), readCommonReads)
)

/** A dataset read is bounded by `limit + 1`, never truncated on the harness's store, and complete. */
const DATASETS_BOUNDED = defineCase(
  'admin-reads.datasets-bounded',
  "`readDatasets({ limit: n })` returns at most `n + 1` items and a boolean `isScanTruncated`, `false` on the harness's store; the seeded dataset is present; no figure is negative; an unsupported figure is `null` and never `0`",
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      const seeded = await seedDatasets((records) => harness.seedDataset(records))
      for (const sortBy of datasetSortKeys(adapter.describeCapabilities())) {
        for (const limit of LIMIT_EXTREMES) {
          const datasets = await readDatasets(adapter, { limit, sortBy })
          if (datasets === null) {
            return
          }
          assert.ok(datasets.items.length <= limit + 1)
          assert.strictEqual(datasets.isScanTruncated, false)
          if (datasets.items.length <= limit) {
            const names = datasets.items.map((item) => item.name)
            for (const name of seeded) {
              assert.ok(names.includes(name))
            }
          }
        }
      }
    })
)

/** Two consecutive dataset reads of an unchanged store return the same order. */
const DATASETS_STABLE_ORDER = defineCase(
  'admin-reads.datasets-stable-order',
  '`readDatasets` returns the same order on two consecutive reads of an unchanged store',
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      await seedDatasets((records) => harness.seedDataset(records))
      for (const sortBy of datasetSortKeys(adapter.describeCapabilities())) {
        const first = await readDatasets(adapter, { sortBy })
        if (first === null) {
          return
        }
        const second = answered(await readDatasets(adapter, { sortBy }))
        assert.deepStrictEqual(datasetIdentities(second), datasetIdentities(first))
      }
    })
)

/** The session read reports at least the session it uses, in the declared states. */
const SESSIONS_INCLUDE_SELF = defineCase(
  'admin-reads.sessions-include-self',
  '`readSessions` reports at least the session the read itself uses, and only states listed in `sessionStates`',
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      const sessions = await readSessions(adapter)
      if (sessions === null) {
        return
      }
      assert.ok(sessions.total >= 1)
      assert.ok(sessions.byState.reduce((sum, entry) => sum + entry.count, 0) >= 1)
    })
)

/** A recorded operation appears in the slow operations, and the parameter it ran with does not. */
const SLOW_OPERATIONS_RECORDED = defineCase(
  'admin-reads.slow-operations-recorded',
  "`readSlowOperations` after `runRecordedOperation` contains an item for it when the source is available; the item's text does not contain the marker value passed as a parameter",
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      const marker = uniqueMarker()
      const before = await readSlowOperations(adapter, { limit: LIMIT_MAX })
      if (before === null) {
        return
      }
      for (let run = 0; run < OPERATION_RUNS; run += 1) {
        await harness.runRecordedOperation(adapter, marker)
      }
      const after = answered(await readSlowOperations(adapter, { limit: LIMIT_MAX }))
      assert.ok(callsGrowth(before, after) >= OPERATION_RUNS)
      assertMarkerAbsent(after, marker)
    })
)

/** No returned text is longer than `textMaxLength + 1` units, whatever the cap. */
const TEXT_WITHIN_CAP = defineCase(
  'admin-reads.text-within-cap',
  'No returned text is longer than `textMaxLength + 1` units',
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      await harness.runRecordedOperation(adapter, uniqueMarker())
      for (const textMaxLength of TEXT_MAX_LENGTH_VALUES) {
        const operations = await readSlowOperations(adapter, { textMaxLength })
        if (operations === null) {
          return
        }
        for (const item of operations.items) {
          assert.ok(item.text === null || item.text.length <= textMaxLength + 1)
        }
      }
    })
)

/** An operation with its value written inline is never returned with that value. */
const INLINE_CONSTANT_WITHHELD = defineCase(
  'admin-reads.inline-constant-withheld',
  "After `runOperationWithInlineConstant`, no item's text contains the marker: the item for it has a placeholder in its place, or `text: null` with `textWithheldReason: 'possible_literal'`, and keeps its figures",
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      const marker = uniqueMarker()
      const before = await readSlowOperations(adapter, { limit: LIMIT_MAX })
      if (before === null) {
        return
      }
      for (let run = 0; run < OPERATION_RUNS; run += 1) {
        await harness.runOperationWithInlineConstant(adapter, marker)
      }
      const after = answered(await readSlowOperations(adapter, { limit: LIMIT_MAX }))
      assertMarkerAbsent(after, marker)
      assert.ok(callsGrowth(before, after) >= OPERATION_RUNS)
    })
)

/** A withheld text has a reason from the closed set; a text that is present has none. */
const WITHHELD_REASON_CONSISTENT = defineCase(
  'admin-reads.withheld-reason-consistent',
  'Every item with `text: null` has a `textWithheldReason` from the closed set, and every item with a text has `textWithheldReason: null`',
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      await harness.runOperationWithInlineConstant(adapter, uniqueMarker())
      const operations = await readSlowOperations(adapter, { limit: LIMIT_MAX })
      if (operations === null) {
        return
      }
      const reasons: readonly unknown[] = OPERATION_TEXT_WITHHELD_REASONS
      for (const item of operations.items) {
        if (item.text === null) {
          assert.ok(reasons.includes(item.textWithheldReason))
          assert.strictEqual(item.isTextTruncated, false)
        } else {
          assert.strictEqual(item.textWithheldReason, null)
        }
      }
    })
)

/** A client list is `null` at limit 0 or without session clients, and otherwise bounded and ranked. */
const SESSION_CLIENTS_BOUNDED = defineCase(
  'admin-reads.session-clients-bounded',
  '`readSessions({ clientAddressLimit: 0 })` returns `byClient: null`; with a limit `n` it returns at most `n + 1` entries, most sessions first, when `hasSessionClients` is `true`',
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      const none = await readSessions(adapter, 0)
      if (none === null) {
        return
      }
      assert.strictEqual(none.byClient, null)
      const hasClients = adapter.describeCapabilities().hasSessionClients
      for (const limit of CLIENT_ADDRESS_LIMIT_EXTREMES) {
        const { byClient } = answered(await readSessions(adapter, limit))
        if (hasClients) {
          assert.ok(byClient !== null && byClient.length <= limit + 1)
          const counts = byClient.map((client) => client.count)
          assert.deepStrictEqual(
            counts,
            [...counts].sort((left, right) => right - left)
          )
        } else {
          assert.strictEqual(byClient, null)
        }
      }
    })
)

/** The admin access has two members that are `true`, `false` or `null`; a read-only one cannot write. */
const ADMIN_ACCESS_SHAPE = defineCase(
  'admin-reads.admin-access-shape',
  '`readAdminAccess` resolves `ok` with two members that are each `true`, `false` or `null` when `commonReads.admin_access` is `true`, and `not_supported` otherwise; under the read-only account `canWrite` is not `true`',
  async (harness) => {
    await withOpenAdapter(harness.createAdapter(), readAdminAccess)
    const restricted = await withOpenAdapter(
      harness.createAdapterWithReadOnlyAdmin(),
      readAdminAccess
    )
    if (restricted !== null) {
      assert.notStrictEqual(restricted.canWrite, true)
    }
  }
)

/** The server version is a non-empty string or `null`, the same on every read and every account. */
const SERVER_VERSION_STABLE = defineCase(
  'admin-reads.server-version-stable',
  '`readServerVersion` resolves a non-empty string or `null`, the same value on two consecutive reads, under the read-only account as under the other',
  async (harness) => {
    const versions: unknown[] = []
    const factories = [
      (): IDatabaseAdapter => harness.createAdapter(),
      (): IDatabaseAdapter => harness.createAdapterWithReadOnlyAdmin()
    ]
    for (const create of factories) {
      await withOpenAdapter(create(), async (open) => {
        versions.push(await open.admin().readServerVersion(readContext()))
        versions.push(await open.admin().readServerVersion(readContext()))
      })
    }
    for (const version of versions) {
      assert.ok(version === null || (typeof version === 'string' && version.length > 0))
      assert.strictEqual(version, versions[0])
    }
  }
)

/** A read cancelled by its time limit gives its connection back; the next read succeeds. */
const TIMEOUT_FREES_CONNECTION = defineCase(
  'admin-reads.timeout-frees-connection',
  'A read with `timeoutMs` shorter than the read can take rejects, and the connection it used is not returned to the pool in an unknown state (the next read succeeds)',
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      for (const plan of supportedPlans(adapter.describeCapabilities())) {
        await settle(plan.call(adapter.admin(), readContext(CANCELLING_TIMEOUT_MS)))
        const next = await attempt(() => plan.call(adapter.admin(), readContext()))
        assert.ok(!next.isRejected)
        await poll(() => adapter.poolSnapshot().admin.inUse === 0, {
          timeoutMs: RELEASE_TIMEOUT_MS,
          intervalMs: RELEASE_POLL_MS,
          description: 'the admin pool to take its connection back'
        })
      }
    })
)

/** A read whose signal is already aborted rejects and opens no session. */
const PRE_ABORTED_SIGNAL = defineCase(
  'admin-reads.pre-aborted-signal',
  'A read whose `signal` is already aborted rejects without opening a session',
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      for (const plan of supportedPlans(adapter.describeCapabilities())) {
        const context = readContext()
        context.abort()
        const outcome = await settle(plan.call(adapter.admin(), context))
        assert.ok(outcome.isRejected)
      }
      assert.strictEqual(adapter.poolSnapshot().admin.open, 0)
    })
)

/** The admin read cases, in the order of the catalogue. */
export const ADMIN_READ_CASES = defineGroup([
  CAPABILITIES_HONOURED,
  DATASETS_BOUNDED,
  DATASETS_STABLE_ORDER,
  SESSIONS_INCLUDE_SELF,
  SLOW_OPERATIONS_RECORDED,
  TEXT_WITHIN_CAP,
  INLINE_CONSTANT_WITHHELD,
  WITHHELD_REASON_CONSISTENT,
  SESSION_CLIENTS_BOUNDED,
  ADMIN_ACCESS_SHAPE,
  SERVER_VERSION_STABLE,
  TIMEOUT_FREES_CONNECTION,
  PRE_ABORTED_SIGNAL
])
