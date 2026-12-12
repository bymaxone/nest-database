/**
 * The lifecycle cases: `handle()` before `open`, `open` opening no socket, a graceful close, a close
 * past its deadline, an idempotent close and every read after `close`.
 *
 * Layer: test support, internal to the kit. Each case closes every adapter it opened, also when it
 * fails.
 */
import assert from 'node:assert/strict'

import { DATABASE_ERROR_CODES } from '@bymax-one/nest-database'

import { defineCase, defineGroup } from './define'
import { readPlans, readSessions } from './reads'
import {
  assertDatabaseError,
  attempt,
  closeQuietly,
  openRecorded,
  readContext,
  tolerate
} from './support'

import type { Recording } from './support'
import type { IDatabaseAdapter } from '@bymax-one/nest-database'

/** The deadline of the close that must destroy a held connection, in milliseconds. */
const SHORT_DEADLINE_MS = 300

/**
 * Reads how many sessions the server reports, through an adapter's admin pool.
 *
 * @param adapter - An open adapter.
 * @returns The total, or `null` when the adapter does not answer the session read (the refusal is
 *   asserted).
 */
async function sessionTotal(adapter: IDatabaseAdapter): Promise<number | null> {
  const sessions = await readSessions(adapter)
  return sessions === null ? null : sessions.total
}

/**
 * Asserts that a freshly opened adapter holds no connection and told its observer of none.
 *
 * @param adapter - The adapter just opened.
 * @param recording - What its observer received.
 */
function assertNoSocket(adapter: IDatabaseAdapter, recording: Recording): void {
  const { application, admin } = adapter.poolSnapshot()
  assert.strictEqual(application.open, 0)
  assert.strictEqual(admin.open, 0)
  assert.ok(!recording.events.some((observation) => observation.event === 'connection_opened'))
}

/**
 * Asserts that the sessions the server reports grew, when it reports them.
 *
 * @param before - The total before the step.
 * @param after - The total after it.
 */
function assertSessionsGrew(before: number | null, after: number | null): void {
  if (before !== null) {
    assert.ok(after !== null && after > before)
  }
}

/** `handle()` before `open` rejects with `database.not_ready`. */
const HANDLE_BEFORE_OPEN = defineCase(
  'lifecycle.handle-before-open',
  '`handle()` before `open` rejects with `database.not_ready`',
  async (harness) => {
    const adapter = harness.createAdapter()
    try {
      assert.throws(
        () => adapter.handle(),
        (error: unknown) => {
          assertDatabaseError(error, DATABASE_ERROR_CODES.NOT_READY)
          return true
        }
      )
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** `open` opens no socket: the server reports no new session until the first use. */
const OPEN_OPENS_NO_SOCKET = defineCase(
  'lifecycle.open-opens-no-socket',
  '`open` opens no socket: the server reports no new session until the first use',
  async (harness) => {
    const observer = harness.createAdapter()
    const adapter = harness.createAdapter()
    try {
      await openRecorded(observer)
      const before = await sessionTotal(observer)
      const recording = await openRecorded(adapter)
      assertNoSocket(adapter, recording)
      assert.strictEqual(await sessionTotal(observer), before)
      await adapter.ping(readContext())
      assertSessionsGrew(before, await sessionTotal(observer))
    } finally {
      await closeQuietly(adapter)
      await closeQuietly(observer)
    }
  }
)

/** `close` with connections idle is graceful and leaves no session on the server. */
const CLOSE_IDLE_GRACEFUL = defineCase(
  'lifecycle.close-idle-graceful',
  '`close` with connections idle is graceful and leaves no session on the server',
  async (harness) => {
    const observer = harness.createAdapter()
    const adapter = harness.createAdapter()
    try {
      await openRecorded(observer)
      const before = await sessionTotal(observer)
      await openRecorded(adapter)
      await adapter.ping(readContext())
      await adapter.admin().readServerVersion(readContext())
      assert.deepStrictEqual(await closeQuietly(adapter), {
        isGraceful: true,
        destroyedConnections: 0
      })
      const { application, admin } = adapter.poolSnapshot()
      for (const pool of [application, admin]) {
        assert.deepStrictEqual([pool.open, pool.inUse, pool.idle], [0, 0, 0])
      }
      assert.strictEqual(await sessionTotal(observer), before)
    } finally {
      await closeQuietly(adapter)
      await closeQuietly(observer)
    }
  }
)

/** `close` with a connection held past the deadline destroys it, resolves, and reports the count. */
const CLOSE_PAST_DEADLINE_DESTROYS = defineCase(
  'lifecycle.close-past-deadline-destroys',
  '`close` with a connection held past the deadline destroys it, resolves, and reports the count',
  async (harness) => {
    const adapter = harness.createAdapter()
    try {
      await openRecorded(adapter)
      const release = await harness.holdConnection(adapter)
      const result = await closeQuietly(adapter, SHORT_DEADLINE_MS)
      assert.strictEqual(result.isGraceful, false)
      assert.ok(result.destroyedConnections >= 1)
      await tolerate(release)
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** `close` twice returns the same result; `close` on an adapter never opened resolves. */
const CLOSE_IDEMPOTENT = defineCase(
  'lifecycle.close-idempotent',
  '`close` twice returns the same result; `close` on an adapter never opened resolves',
  async (harness) => {
    const adapter = harness.createAdapter()
    const unopened = harness.createAdapter()
    try {
      await openRecorded(adapter)
      const first = adapter.close({ deadlineMs: SHORT_DEADLINE_MS })
      const second = adapter.close({ deadlineMs: SHORT_DEADLINE_MS })
      assert.strictEqual(second, first)
      assert.deepStrictEqual(await second, await first)
      assert.strictEqual(adapter.close({ deadlineMs: SHORT_DEADLINE_MS }), first)
      await closeQuietly(unopened)
    } finally {
      await closeQuietly(adapter)
      await closeQuietly(unopened)
    }
  }
)

/** Every read after `close` rejects with `database.not_ready`. */
const READS_AFTER_CLOSE_REJECTED = defineCase(
  'lifecycle.reads-after-close-rejected',
  'Every read after `close` rejects with `database.not_ready`',
  async (harness) => {
    const adapter = harness.createAdapter()
    try {
      await openRecorded(adapter)
      await closeQuietly(adapter)
      const { NOT_READY } = DATABASE_ERROR_CODES
      assert.throws(
        () => adapter.handle(),
        (error: unknown) => {
          assertDatabaseError(error, NOT_READY, 'closed')
          return true
        }
      )
      const ping = await attempt(() => adapter.ping(readContext()))
      assert.ok(ping.isRejected)
      assertDatabaseError(ping.reason, NOT_READY, 'closed')
      for (const plan of readPlans(adapter.describeCapabilities())) {
        const read = await attempt(() => plan.call(adapter.admin(), readContext()))
        assert.ok(read.isRejected)
        assertDatabaseError(read.reason, NOT_READY, 'closed')
      }
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** The lifecycle cases, in the order of the catalogue. */
export const LIFECYCLE_CASES = defineGroup([
  HANDLE_BEFORE_OPEN,
  OPEN_OPENS_NO_SOCKET,
  CLOSE_IDLE_GRACEFUL,
  CLOSE_PAST_DEADLINE_DESTROYS,
  CLOSE_IDEMPOTENT,
  READS_AFTER_CLOSE_REJECTED
])
