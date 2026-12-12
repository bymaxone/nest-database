/**
 * The admin budget cases: a read never takes a connection of the application pool and the admin
 * pool never opens more sessions than its budget.
 *
 * Layer: test support, internal to the kit. Every read of the reader is exercised, the supported
 * ones only: a read whose capability is `false` is the subject of the admin read cases.
 */
import assert from 'node:assert/strict'

import { DATABASE_ERROR_CODES } from '@bymax-one/nest-database'

import { withOpenAdapter } from './admin-support'
import { defineCase, defineGroup } from './define'
import { supportedPlans } from './reads'
import { assertDatabaseError, readContext, sampleDuring, settle, whileHolding } from './support'

import type { IDatabaseAdapter } from '@bymax-one/nest-database'

/** The budget of the application pool when the case holds its only connection. */
const HELD_POOL_MAX = 1

/** How long a caller waits for an application connection while it is held, in milliseconds. */
const HELD_ACQUIRE_TIMEOUT_MS = 100

/** The number of concurrent reads per connection of the admin budget. */
const READS_PER_CONNECTION = 4

/**
 * Runs every supported read of an adapter, one at a time, each with a fresh context.
 *
 * @param adapter - An open adapter.
 * @param around - Called with the read in flight, so a case can sample while it runs.
 * @returns Resolves when every supported read resolved.
 */
async function runSupportedReads(
  adapter: IDatabaseAdapter,
  around: (read: Promise<unknown>) => Promise<unknown> = (read) => read
): Promise<void> {
  for (const plan of supportedPlans(adapter.describeCapabilities())) {
    await around(plan.call(adapter.admin(), readContext()))
  }
}

/** With every application connection held, every supported read still resolves. */
const READS_WITH_APPLICATION_POOL_HELD = defineCase(
  'admin-budget.reads-with-application-pool-held',
  'With every application connection held, every supported read still resolves',
  (harness) =>
    withOpenAdapter(
      harness.createAdapter({ poolMax: HELD_POOL_MAX, acquireTimeoutMs: HELD_ACQUIRE_TIMEOUT_MS }),
      (adapter) =>
        whileHolding(harness, adapter, async () => {
          const { application } = adapter.poolSnapshot()
          assert.strictEqual(application.inUse, application.limit)
          await runSupportedReads(adapter)
        })
    )
)

/** No read changes the application pool's `inUse`, before, while it runs or after. */
const APPLICATION_IN_USE_UNCHANGED = defineCase(
  'admin-budget.application-in-use-unchanged',
  "No read changes the application pool's `inUse`",
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      const inUse = (): number => adapter.poolSnapshot().application.inUse
      const expected = inUse()
      await runSupportedReads(adapter, (read) =>
        sampleDuring(read, () => {
          assert.strictEqual(inUse(), expected)
        })
      )
    })
)

/** The admin pool never opens more sessions than `adminMaxConnections` under concurrent reads. */
const ADMIN_POOL_BOUNDED = defineCase(
  'admin-budget.admin-pool-bounded',
  'The admin pool never opens more than `admin.maxConnections` sessions under concurrent reads',
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      const budget = adapter.describe().adminMaxConnections
      for (const plan of supportedPlans(adapter.describeCapabilities())) {
        const reads = Array.from({ length: READS_PER_CONNECTION * budget }, () =>
          settle(plan.call(adapter.admin(), readContext()))
        )
        const outcomes = await sampleDuring(Promise.all(reads), () => {
          assert.ok(adapter.poolSnapshot().admin.open <= budget)
        })
        for (const outcome of outcomes) {
          if (outcome.isRejected) {
            assertDatabaseError(outcome.reason, DATABASE_ERROR_CODES.ADMIN_BUSY)
          }
        }
      }
    })
)

/** The admin budget cases, in the order of the catalogue. */
export const ADMIN_BUDGET_CASES = defineGroup([
  READS_WITH_APPLICATION_POOL_HELD,
  APPLICATION_IN_USE_UNCHANGED,
  ADMIN_POOL_BOUNDED
])
