/**
 * The registry of the adapter conformance kit.
 *
 * Layer: test support. The registry assembles the cases of each group in a fixed order. An adapter's
 * end-to-end suite runs them in a loop, one test per case:
 *
 * ```typescript
 * for (const conformanceCase of ADAPTER_CONFORMANCE_CASES) {
 *   it(conformanceCase.title, async () => {
 *     await conformanceCase.run(harness)
 *   })
 * }
 * ```
 */
import { ADMIN_BUDGET_CASES } from './cases/admin-budget-cases'
import { ADMIN_READ_CASES } from './cases/admin-read-cases'
import { CAPABILITIES_CASES } from './cases/capabilities-cases'
import { LIFECYCLE_CASES } from './cases/lifecycle-cases'
import { OUTAGE_CASES } from './cases/outage-cases'
import { POOL_CASES } from './cases/pool-cases'
import { READ_ONLY_CASES } from './cases/read-only-cases'
import { SECRETS_CASES } from './cases/secrets-cases'
import { SECTIONS_CASES } from './cases/sections-cases'

import type { AdapterConformanceCase } from './conformance-types'

export type { AdapterConformanceCase, AdapterConformanceHarness } from './conformance-types'

/**
 * Every case, in a fixed order: lifecycle, pool, outage, capabilities, admin budget, admin reads,
 * read-only, secrets, sections.
 *
 * Framework-neutral: each `run` throws through `node:assert` when the contract does not hold, and
 * a case an adapter cannot pass is not skipped.
 */
export const ADAPTER_CONFORMANCE_CASES: readonly AdapterConformanceCase[] = Object.freeze([
  ...LIFECYCLE_CASES,
  ...POOL_CASES,
  ...OUTAGE_CASES,
  ...CAPABILITIES_CASES,
  ...ADMIN_BUDGET_CASES,
  ...ADMIN_READ_CASES,
  ...READ_ONLY_CASES,
  ...SECRETS_CASES,
  ...SECTIONS_CASES
])
