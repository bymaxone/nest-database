/**
 * The secrets case: nothing the harness configured as a secret appears in anything an adapter
 * returns, rejects with or reports.
 *
 * Layer: test support, internal to the kit. The raw `error` of an event and a rejection that is not
 * a `DatabaseException` are the driver's own errors, which the contract lets an adapter pass on
 * and the core never serializes; they are not searched.
 */
import assert from 'node:assert/strict'

import { DatabaseException } from '@bymax-one/nest-database'

import { defineCase, defineGroup } from './define'
import { readPlans } from './reads'
import {
  attempt,
  closeEach,
  closeQuietly,
  openRecorded,
  readContext,
  settle,
  type Settled
} from './support'

import type { Recording } from './support'
import type { IDatabaseAdapter } from '@bymax-one/nest-database'

/**
 * Turns a value into the text a log or a response would carry.
 *
 * A `bigint` is written as its digits and a cycle is cut, so the text never throws.
 *
 * @param value - Any value an adapter returned or reported.
 * @returns The JSON text of the value.
 */
function stringify(value: unknown): string {
  const seen = new WeakSet<object>()
  return JSON.stringify(value, (_key, member: unknown) => {
    if (typeof member === 'bigint') {
      return member.toString()
    }
    if (typeof member === 'object' && member !== null) {
      if (seen.has(member)) {
        return undefined
      }
      seen.add(member)
    }
    return member
  })
}

/**
 * Removes the raw `error` of an observation: it is the driver's own error.
 *
 * @param observation - One thing the observer was told.
 * @returns The observation without its `error`.
 */
function withoutError(observation: object): object {
  return Object.fromEntries(Object.entries(observation).filter(([key]) => key !== 'error'))
}

/** Collects the texts that must not hold a secret. */
class Output {
  private readonly texts = new Array<string>()

  /**
   * Adds a value that an adapter returned.
   *
   * @param value - Any value.
   */
  add(value: unknown): void {
    this.texts.push(stringify([value]))
  }

  /**
   * Adds what a call settled with: its value, or, for a `DatabaseException`, its message, details
   * and response body. Any other rejection is the driver's own and is not searched.
   *
   * @param outcome - What `settle` or `attempt` returned.
   */
  addSettled(outcome: Settled<unknown>): void {
    if (!outcome.isRejected) {
      this.add(outcome.value)
    } else if (outcome.reason instanceof DatabaseException) {
      this.add([outcome.reason.message, outcome.reason.details, outcome.reason.getResponse()])
    }
  }

  /**
   * Adds everything an observer was told, without the raw `error` of an event.
   *
   * @param recording - What the observer recorded.
   */
  addRecording(recording: Recording): void {
    this.add(recording.events.map(withoutError))
    this.add(recording.acquires.map(withoutError))
  }

  /**
   * Asserts that no secret is in any collected text.
   *
   * The texts are JSON, which writes a quote, a backslash and a control character as an escape
   * sequence, so each secret is searched for in that form: it is the raw secret when nothing in it
   * needs an escape.
   *
   * @param secrets - Every secret the harness configured.
   */
  assertNone(secrets: readonly string[]): void {
    for (const secret of secrets) {
      const written = JSON.stringify(secret).slice(1, -1)
      for (const text of this.texts) {
        assert.ok(!text.includes(written))
      }
    }
  }
}

/**
 * Calls every read of the reader, declared or not, and adds what each settled with.
 *
 * @param adapter - An adapter, open or closed.
 * @param output - Where to add the results.
 * @param context - Builds the context of each read.
 * @returns Resolves when every read settled.
 */
async function addReads(
  adapter: IDatabaseAdapter,
  output: Output,
  context: () => ReturnType<typeof readContext>
): Promise<void> {
  for (const plan of readPlans(adapter.describeCapabilities())) {
    output.addSettled(await settle(plan.call(adapter.admin(), context())))
  }
}

/** None of `harness.secrets` appears in any output of the adapter. */
const NONE_IN_ANY_OUTPUT = defineCase(
  'secrets.none-in-any-output',
  "None of `harness.secrets` appears in `describe()`, in `describeCapabilities()`, in any read's result, in any section, in the message or `details` of any rejection, or in any event payload other than the raw `error` object",
  async (harness) => {
    assert.ok(harness.secrets.length > 0)
    const output = new Output()
    const adapter = harness.createAdapter()
    const unreachable = harness.createUnreachableAdapter()
    try {
      output.add(adapter.describe())
      output.add(adapter.describeCapabilities())
      const recording = await openRecorded(adapter)
      const unreachableRecording = await openRecorded(unreachable)
      output.add(adapter.describe())
      await addReads(adapter, output, readContext)
      await addReads(adapter, output, () => {
        const aborted = readContext()
        aborted.abort()
        return aborted
      })
      output.addSettled(await attempt(() => unreachable.ping(readContext())))
      await closeQuietly(adapter)
      output.addSettled(await attempt(() => adapter.handle()))
      await addReads(adapter, output, readContext)
      output.addRecording(recording)
      output.addRecording(unreachableRecording)
      output.assertNone(harness.secrets)
    } finally {
      await closeEach(adapter, unreachable)
    }
  }
)

/** The secrets cases, in the order of the catalogue. */
export const SECRETS_CASES = defineGroup([NONE_IN_ANY_OUTPUT])
