/**
 * The capabilities case: `describeCapabilities()` is static, identifies the engine and the contract
 * version, answers every common read with a boolean and prefixes every section id by the engine.
 *
 * Layer: test support, internal to the kit.
 */
import assert from 'node:assert/strict'

import { DATABASE_ADAPTER_CONTRACT_VERSION } from '@bymax-one/nest-database'

import { defineCase, defineGroup } from './define'
import { COMMON_READS } from './reads'
import { closeQuietly, openRecorded } from './support'

import type { DatabaseCapabilities, IDatabaseAdapter } from '@bymax-one/nest-database'

/**
 * Asserts what must hold of the capabilities of an adapter in any state, and returns them.
 *
 * @param adapter - An adapter, opened or not.
 * @returns The capabilities, for comparison with those of another state.
 */
function assertCapabilities(adapter: IDatabaseAdapter): DatabaseCapabilities {
  assert.doesNotThrow(() => adapter.describeCapabilities())
  const first = adapter.describeCapabilities()
  assert.deepStrictEqual(adapter.describeCapabilities(), first)
  assert.strictEqual(first.engine, adapter.engine)
  assert.strictEqual(first.contractVersion, DATABASE_ADAPTER_CONTRACT_VERSION)
  assert.deepStrictEqual(Object.keys(first.commonReads).sort(), [...COMMON_READS].sort())
  for (const read of COMMON_READS) {
    assert.strictEqual(typeof first.commonReads[read], 'boolean')
  }
  const ids = first.sections.map((section) => section.id)
  assert.strictEqual(new Set(ids).size, ids.length)
  for (const id of ids) {
    assert.ok(id.startsWith(`${adapter.engine}.`))
  }
  return first
}

/** `describeCapabilities()` is callable before `open`, static, and every section id is prefixed. */
const STATIC_AND_PREFIXED = defineCase(
  'capabilities.static-and-prefixed',
  '`describeCapabilities()` is callable before `open`, returns the same value twice, and every section id is prefixed by the engine name',
  async (harness) => {
    const adapter = harness.createAdapter()
    try {
      const before = assertCapabilities(adapter)
      await openRecorded(adapter)
      assert.deepStrictEqual(assertCapabilities(adapter), before)
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** The capabilities cases, in the order of the catalogue. */
export const CAPABILITIES_CASES = defineGroup([STATIC_AND_PREFIXED])
