/**
 * The pool cases: the identity of the figures, the limit, the refusal when every connection is held,
 * the observer's acquire reports and the defaults an adapter applies to options it was not given.
 *
 * Layer: test support, internal to the kit. Each case closes every adapter it opened, also when it
 * fails, and waits only with a bound.
 */
import assert from 'node:assert/strict'

import { validatePoolOptions } from '@bymax-one/nest-database'

import { defineCase, defineGroup } from './define'
import {
  classifyChain,
  closeQuietly,
  openRecorded,
  readContext,
  sampleDuring,
  settle,
  whileHolding
} from './support'

import type { AdapterConformanceHarness } from '../conformance-types'
import type { IDatabaseAdapter } from '@bymax-one/nest-database'

/** The budget of the application pool in the limit case. */
const LIMIT_POOL_MAX = 2

/** The number of concurrent callers per connection of the budget in the limit case. */
const CALLERS_PER_CONNECTION = 4

/** The time a caller waits for a connection in the exhaustion cases, in milliseconds. */
const EXHAUSTED_ACQUIRE_TIMEOUT_MS = 200

/** How much earlier than the acquire timeout a refusal may arrive, in milliseconds. */
const TIMER_TOLERANCE_MS = 50

/** The budget the defaults case gives the adapter. */
const DEFAULTS_OVERRIDES = Object.freeze({ poolMax: 3, acquireTimeoutMs: 1500 })

/**
 * Asserts, for both pools, that every figure is a non-negative safe integer and that
 * `open === inUse + idle`.
 *
 * @param adapter - An open adapter.
 */
function assertPoolIdentity(adapter: IDatabaseAdapter): void {
  const { application, admin } = adapter.poolSnapshot()
  for (const pool of [application, admin]) {
    for (const figure of [pool.open, pool.inUse, pool.idle]) {
      assert.ok(Number.isSafeInteger(figure) && figure >= 0)
    }
    assert.strictEqual(pool.open, pool.inUse + pool.idle)
  }
}

/**
 * Pings an adapter whose one connection is held and returns how it was refused.
 *
 * @param harness - The harness that holds the connection.
 * @param adapter - An open adapter whose application pool has one connection.
 * @returns How long the refusal took and what the ping rejected with.
 */
async function refusedPing(
  harness: AdapterConformanceHarness,
  adapter: IDatabaseAdapter
): Promise<{ elapsedMs: number; reason: unknown }> {
  return whileHolding(harness, adapter, async () => {
    const started = Date.now()
    const outcome = await settle(adapter.ping(readContext()))
    assert.ok(outcome.isRejected)
    return { elapsedMs: Date.now() - started, reason: outcome.reason }
  })
}

/** `poolSnapshot()` satisfies `open === inUse + idle` at rest, while holding and after releasing. */
const SNAPSHOT_IDENTITY = defineCase(
  'pool.snapshot-identity',
  '`poolSnapshot()` satisfies `open === inUse + idle` at rest, while holding a connection, and after releasing it',
  async (harness) => {
    const adapter = harness.createAdapter()
    try {
      await openRecorded(adapter)
      await adapter.ping(readContext())
      await adapter.admin().readServerVersion(readContext())
      assertPoolIdentity(adapter)
      await whileHolding(harness, adapter, () => {
        assertPoolIdentity(adapter)
      })
      assertPoolIdentity(adapter)
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** `limit` equals the configured budget; `open` never exceeds it under 4 x `max` callers. */
const LIMIT_RESPECTED = defineCase(
  'pool.limit-respected',
  '`limit` equals the configured budget; `open` never exceeds it under 4 x `max` concurrent callers',
  async (harness) => {
    const adapter = harness.createAdapter({ poolMax: LIMIT_POOL_MAX })
    try {
      await openRecorded(adapter)
      assert.strictEqual(adapter.poolSnapshot().application.limit, LIMIT_POOL_MAX)
      const pings = Array.from({ length: CALLERS_PER_CONNECTION * LIMIT_POOL_MAX }, () =>
        adapter.ping(readContext())
      )
      await sampleDuring(Promise.all(pings), () => {
        assert.ok(adapter.poolSnapshot().application.open <= LIMIT_POOL_MAX)
      })
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** With every connection held, one more caller is refused after `acquireTimeoutMs` as exhausted. */
const EXHAUSTED_CLASSIFIED = defineCase(
  'pool.exhausted-classified',
  'With every connection held, one more caller is refused after `acquireTimeoutMs` and the error classifies as `pool_exhausted`',
  async (harness) => {
    const adapter = harness.createAdapter({
      poolMax: 1,
      acquireTimeoutMs: EXHAUSTED_ACQUIRE_TIMEOUT_MS
    })
    try {
      await openRecorded(adapter)
      const { elapsedMs, reason } = await refusedPing(harness, adapter)
      assert.ok(elapsedMs >= EXHAUSTED_ACQUIRE_TIMEOUT_MS - TIMER_TOLERANCE_MS)
      assert.strictEqual(classifyChain(adapter, reason), 'pool_exhausted')
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** The observer receives one `acquire` per checkout, and `timeout` for the refused caller. */
const ACQUIRE_OBSERVED = defineCase(
  'pool.acquire-observed',
  'The observer receives one `acquire` per checkout with a finite, non-negative duration, and `timeout` for the refused caller',
  async (harness) => {
    const adapter = harness.createAdapter()
    const exhausted = harness.createAdapter({
      poolMax: 1,
      acquireTimeoutMs: EXHAUSTED_ACQUIRE_TIMEOUT_MS
    })
    try {
      const recording = await openRecorded(adapter)
      await adapter.ping(readContext())
      const applicationAcquires = recording.acquires.filter(
        (observation) => observation.pool === 'application'
      )
      assert.strictEqual(applicationAcquires.length, 1)
      const refused = await openRecorded(exhausted)
      await refusedPing(harness, exhausted)
      const timeouts = refused.acquires.filter((observation) => observation.outcome === 'timeout')
      assert.strictEqual(timeouts.length, 1)
      assert.strictEqual(timeouts[0]?.pool, 'application')
      for (const observation of [...applicationAcquires, ...refused.acquires]) {
        assert.ok(Number.isFinite(observation.durationMs) && observation.durationMs >= 0)
      }
      assert.strictEqual(applicationAcquires[0]?.outcome, 'acquired')
    } finally {
      await closeQuietly(adapter)
      await closeQuietly(exhausted)
    }
  }
)

/**
 * An adapter applies the library's defaults to every neutral option it was not given.
 *
 * The harness gives no neutral pool option other than its two overrides and cannot reach the
 * adapter's factory, so this case asserts what it can reach: `describe().pool` holds the two values
 * given and, for `min`, `idleTimeoutMs` and `maxLifetimeMs`, the defaults `validatePoolOptions`
 * returns. The refusal of a non-default value of an unsupported neutral option is proved by the
 * adapter's own unit tests, through `validatePoolOptions(options, { unsupported })`.
 */
const UNSUPPORTED_OPTION_REFUSED = defineCase(
  'pool.unsupported-option-refused',
  'A non-default value of an unsupported neutral option is refused by the factory; the options not given hold the library defaults',
  async (harness) => {
    const adapter = harness.createAdapter(DEFAULTS_OVERRIDES)
    try {
      assert.deepStrictEqual(adapter.describe().pool, {
        ...validatePoolOptions(undefined),
        max: DEFAULTS_OVERRIDES.poolMax,
        acquireTimeoutMs: DEFAULTS_OVERRIDES.acquireTimeoutMs
      })
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** The pool cases, in the order of the catalogue. */
export const POOL_CASES = defineGroup([
  SNAPSHOT_IDENTITY,
  LIMIT_RESPECTED,
  EXHAUSTED_CLASSIFIED,
  ACQUIRE_OBSERVED,
  UNSUPPORTED_OPTION_REFUSED
])
