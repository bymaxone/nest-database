/**
 * The outage cases: the classifier never throws, an unreachable address, a server stopped while a
 * connection is held and while connections are idle, a server error that is not an outage and the
 * recovery after a restart.
 *
 * Layer: test support, internal to the kit. The kit holds no engine knowledge: a reason is compared
 * with the members of `DATABASE_OUTAGE_REASONS` only. Every wait is bounded and every server a case
 * stops is started again in `finally`.
 */
import assert from 'node:assert/strict'

import { DATABASE_OUTAGE_REASONS } from '@bymax-one/nest-database'

import { defineCase, defineGroup } from './define'
import { COMMON_READS, readPlans } from './reads'
import {
  attempt,
  classifyChain,
  closeQuietly,
  openRecorded,
  poll,
  readContext,
  withProcessErrorTrap,
  whileHolding
} from './support'

import type { AdapterConformanceHarness } from '../conformance-types'
import type { EventObservation } from './support'
import type { DatabaseOutageReason, IDatabaseAdapter } from '@bymax-one/nest-database'

/** How long the case waits for an idle connection's error to be reported, in milliseconds. */
const IDLE_ERROR_TIMEOUT_MS = 15_000

/** How long the case waits for a ping to succeed after a restart, in milliseconds. */
const RECOVERY_TIMEOUT_MS = 30_000

/** The pause between two tries of a bounded wait, in milliseconds. */
const POLL_INTERVAL_MS = 50

/** The time limit that cancels a read before a server can answer it, in milliseconds. */
const CANCELLING_TIMEOUT_MS = 1

/**
 * Throws, whatever it is asked.
 *
 * @returns Never.
 */
function throwAlways(): never {
  throw new Error('a hostile value was touched')
}

/** A Proxy handler that throws on every trap. */
const THROWING_HANDLER: ProxyHandler<object> = {
  getPrototypeOf: throwAlways,
  setPrototypeOf: throwAlways,
  isExtensible: throwAlways,
  preventExtensions: throwAlways,
  getOwnPropertyDescriptor: throwAlways,
  defineProperty: throwAlways,
  has: throwAlways,
  get: throwAlways,
  set: throwAlways,
  deleteProperty: throwAlways,
  ownKeys: throwAlways,
  apply: throwAlways,
  construct: throwAlways
}

/** An object whose `code`, `message` and `cause` getters throw. */
const THROWING_GETTERS: object = Object.defineProperties(
  {},
  {
    code: { get: throwAlways, enumerable: true },
    message: { get: throwAlways, enumerable: true },
    cause: { get: throwAlways, enumerable: true }
  }
)

/** The values `classifyError` must answer `null` for without throwing, each with a label. */
export const CLASSIFY_INPUTS: readonly (readonly [string, unknown])[] = Object.freeze([
  ['null', null],
  ['undefined', undefined],
  ['a string', 'error'],
  ['a number', 42],
  ['an empty object', {}],
  ['a frozen object', Object.freeze({ code: 'x' })],
  ['an object with throwing getters', THROWING_GETTERS],
  ['a proxy that throws on every trap', new Proxy({}, THROWING_HANDLER)]
])

/**
 * Asserts that the classifier answers `null`, without throwing, for every hostile input.
 *
 * @param adapter - An adapter in any state.
 */
async function assertClassifiesNothing(adapter: IDatabaseAdapter): Promise<void> {
  for (const [label, input] of CLASSIFY_INPUTS) {
    const answer = await attempt(() => adapter.classifyError(input))
    assert.ok(!answer.isRejected, label)
    assert.strictEqual(answer.value, null, label)
  }
}

/**
 * Tells whether an observation is an idle connection's error with the error attached.
 *
 * @param observation - One event the observer received.
 * @returns `true` for an `idle_error` carrying an `error`.
 */
function isIdleError(observation: EventObservation): boolean {
  return observation.event === 'idle_error' && observation.error !== undefined
}

/**
 * Stops the server for the length of a function and starts it again afterwards.
 *
 * @param harness - The harness that owns the server.
 * @param run - Runs while the server is stopped.
 * @returns Resolves when the server is started again.
 */
async function whileStopped(
  harness: AdapterConformanceHarness,
  run: () => Promise<void>
): Promise<void> {
  const start = await harness.stopServer()
  try {
    await run()
  } finally {
    await start()
  }
}

/**
 * Tells whether a ping on an adapter resolves.
 *
 * @param adapter - An open adapter.
 * @returns `true` when the ping resolved.
 */
async function pingSucceeds(adapter: IDatabaseAdapter): Promise<boolean> {
  return !(await attempt(() => adapter.ping(readContext()))).isRejected
}

/** `classifyError` returns `null` and does not throw for hostile values, before and after `open`. */
const CLASSIFY_NEVER_THROWS = defineCase(
  'outage.classify-never-throws',
  '`classifyError` returns `null` and does not throw for `null`, `undefined`, a string, a number, `{}`, a frozen object, an object with a throwing getter and a Proxy that throws on every trap',
  async (harness) => {
    const adapter = harness.createAdapter()
    try {
      await assertClassifiesNothing(adapter)
      await openRecorded(adapter)
      await assertClassifiesNothing(adapter)
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** Pinging an unreachable address rejects with an error that classifies as a reason. */
const UNREACHABLE_PING = defineCase(
  'outage.unreachable-ping',
  'Pinging an unreachable address rejects with an error that classifies as `unreachable` or `timeout`',
  async (harness) => {
    const adapter = harness.createUnreachableAdapter()
    try {
      await openRecorded(adapter)
      const outcome = await attempt(() => adapter.ping(readContext()))
      assert.ok(outcome.isRejected)
      const reason = classifyChain(adapter, outcome.reason)
      assert.ok(reason === 'unreachable' || reason === 'timeout')
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** Stopping the server during a held connection makes the next use reject with a reason. */
const STOPPED_HELD_CONNECTION = defineCase(
  'outage.server-stopped-held-connection',
  'Stopping the server during a held connection makes its next use reject with a classified reason',
  async (harness) => {
    const adapter = harness.createAdapter()
    try {
      await openRecorded(adapter)
      await whileHolding(harness, adapter, () =>
        whileStopped(harness, async () => {
          const outcome = await attempt(() => adapter.ping(readContext()))
          assert.ok(outcome.isRejected)
          const reason: DatabaseOutageReason | null = classifyChain(adapter, outcome.reason)
          assert.ok(reason !== null && DATABASE_OUTAGE_REASONS.includes(reason))
        })
      )
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** Stopping the server with idle connections raises no unhandled error and reports `idle_error`. */
const STOPPED_IDLE_CONNECTIONS = defineCase(
  'outage.server-stopped-idle-connections',
  'Stopping the server with idle connections raises no unhandled error and reports `idle_error`',
  async (harness) => {
    await withProcessErrorTrap(async () => {
      const adapter = harness.createAdapter()
      try {
        const recording = await openRecorded(adapter)
        await adapter.ping(readContext())
        await whileStopped(harness, () =>
          poll(() => recording.events.some(isIdleError), {
            timeoutMs: IDLE_ERROR_TIMEOUT_MS,
            intervalMs: POLL_INTERVAL_MS,
            description: 'an idle_error event with its error'
          })
        )
      } finally {
        await closeQuietly(adapter)
      }
    })
  }
)

/**
 * A read cancelled by its own time limit is the caller's slow work, not an outage.
 *
 * The harness has no member that runs an arbitrary failing operation, so the case provokes the one
 * server error it can through the contract: a read with a time limit of one millisecond against a
 * healthy server. It never falls back to a ping, because a ping that times out is an error the
 * adapter owns, which its classifier maps to `timeout`. A read that finishes inside the limit gives
 * no verdict, and an adapter that answers no common read has nothing to cancel. Syntax and
 * permission errors cannot be provoked through the harness; each adapter's classifier unit tests
 * cover them.
 */
const SERVER_ERROR_NOT_OUTAGE = defineCase(
  'outage.server-error-not-outage',
  'An error the server raises that is not an outage, a read cancelled by its time limit, classifies as `null`',
  async (harness) => {
    const adapter = harness.createAdapter()
    try {
      await openRecorded(adapter)
      const capabilities = adapter.describeCapabilities()
      const read = COMMON_READS.find((candidate) => capabilities.commonReads[candidate])
      const plan = readPlans(capabilities).find((candidate) => candidate.common === read)
      if (plan !== undefined) {
        try {
          await plan.call(adapter.admin(), readContext(CANCELLING_TIMEOUT_MS))
        } catch (error) {
          assert.strictEqual(classifyChain(adapter, error), null)
        }
      }
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** After the server starts again, a ping succeeds on the same adapter without reopening it. */
const RECOVERS_AFTER_RESTART = defineCase(
  'outage.recovers-after-restart',
  'After the server starts again, a ping succeeds on the same adapter without reopening it',
  async (harness) => {
    const adapter = harness.createAdapter()
    try {
      await openRecorded(adapter)
      await adapter.ping(readContext())
      await whileStopped(harness, () => Promise.resolve())
      await poll(() => pingSucceeds(adapter), {
        timeoutMs: RECOVERY_TIMEOUT_MS,
        intervalMs: POLL_INTERVAL_MS,
        description: 'a ping to succeed after the server started again'
      })
    } finally {
      await closeQuietly(adapter)
    }
  }
)

/** The outage cases, in the order of the catalogue. */
export const OUTAGE_CASES = defineGroup([
  CLASSIFY_NEVER_THROWS,
  UNREACHABLE_PING,
  STOPPED_HELD_CONNECTION,
  STOPPED_IDLE_CONNECTIONS,
  SERVER_ERROR_NOT_OUTAGE,
  RECOVERS_AFTER_RESTART
])
