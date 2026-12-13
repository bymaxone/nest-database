/**
 * The sections case: every declared section resolves on a healthy server.
 *
 * Layer: test support, internal to the kit. A section resolves `ok`, or `not_available` with a
 * reason and a remedy; a refusal or a rejection fails the case.
 */
import assert from 'node:assert/strict'

import { withOpenAdapter } from './admin-support'
import { defineCase, defineGroup } from './define'
import { LIMIT_MAX, LIMIT_MIN, READ_LIMIT } from './reads'
import { assertAdminReadOutcome } from './shapes'
import { readContext } from './support'

/** The limits a section is read with: the smallest, the default and the largest the options accept. */
const SECTION_LIMITS: readonly number[] = Object.freeze([LIMIT_MIN, READ_LIMIT, LIMIT_MAX])

/** Every declared section resolves `ok` or `not_available`; none rejects on a healthy server. */
const RESOLVE_ON_HEALTHY_SERVER = defineCase(
  'sections.resolve-on-healthy-server',
  'Every declared section resolves `ok` or `not_available` with a reason; none rejects on a healthy server',
  (harness) =>
    withOpenAdapter(harness.createAdapter(), async (adapter) => {
      const { sections } = adapter.describeCapabilities()
      for (const section of sections) {
        for (const limit of SECTION_LIMITS) {
          const outcome: unknown = await adapter
            .admin()
            .readSection(section.id, { limit }, readContext())
          assertAdminReadOutcome(outcome, () => undefined)
          assert.notStrictEqual(outcome.status, 'not_supported')
        }
      }
    })
)

/** The sections cases, in the order of the catalogue. */
export const SECTIONS_CASES = defineGroup([RESOLVE_ON_HEALTHY_SERVER])
