/**
 * The helpers every conformance case shares: opening with a recording observer, building a read
 * context, walking an error's cause chain through the adapter's classifier, asserting a library
 * exception, bounded waiting and the guard around process-level errors.
 *
 * Layer: test support, internal to the kit. Nothing here is exported from the entry. Every helper
 * fails through `node:assert/strict` and waits on real timers with an explicit bound.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setImmediate as nextTurn } from 'node:timers/promises'

import { DatabaseException } from '@bymax-one/nest-database'

import type { AdapterConformanceHarness } from '../conformance-types'
import type {
  DatabaseCloseResult,
  DatabaseErrorCode,
  DatabaseOutageReason,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdapterObserver
} from '@bymax-one/nest-database'

/** One call the observer received through `acquire`. */
export type AcquireObservation = Parameters<IDatabaseAdapterObserver['acquire']>[0]

/** One call the observer received through `event`. */
export type EventObservation = Parameters<IDatabaseAdapterObserver['event']>[0]

/** Every observation an adapter reported since it was opened, in the order received. */
export interface Recording {
  /** The `acquire` calls. */
  acquires: AcquireObservation[]
  /** The `event` calls. */
  events: EventObservation[]
}

/** A read context whose signal the case can abort. */
export interface CaseReadContext extends DatabaseReadContext {
  /** Aborts `signal`. */
  abort(): void
}

/** The outcome of a promise that did not throw through `await`. */
export type Settled<T> = { isRejected: false; value: T } | { isRejected: true; reason: unknown }

/** The time limit a case gives a read or a ping unless it says otherwise, in milliseconds. */
export const READ_TIMEOUT_MS = 5000

/** The deadline a case gives `close` unless it says otherwise, in milliseconds. */
export const CLOSE_DEADLINE_MS = 2000

/** How long past its deadline a `close` may take to settle before the case fails, in milliseconds. */
export const CLOSE_SLACK_MS = 3000

/** The most links of a cause chain the walk asks about, the error itself included. */
export const MAX_CHAIN_LINKS = 8

/** How long the process-error guard waits for a late error after its work ended, in milliseconds. */
export const TRAP_SETTLE_MS = 50

/**
 * Waits on a real timer.
 *
 * @param delayMs - How long to wait, in milliseconds.
 * @returns Resolves after the delay.
 */
export function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs)
  })
}

/**
 * Yields once to the event loop, so a sampler sees the state between two callbacks.
 *
 * @returns Resolves on the next turn of the event loop.
 */
export function turn(): Promise<void> {
  return nextTurn()
}

/**
 * Opens an adapter with an observer that records everything it is told.
 *
 * @param adapter - A fresh adapter.
 * @param connectionName - The name handed to `open`.
 * @returns The arrays the observer fills; the observer itself never throws.
 */
export async function openRecorded(
  adapter: IDatabaseAdapter,
  connectionName = 'conformance'
): Promise<Recording> {
  const recording: Recording = { acquires: [], events: [] }
  await adapter.open({
    connectionName,
    observer: {
      acquire: (observation) => {
        recording.acquires.push(observation)
      },
      event: (observation) => {
        recording.events.push(observation)
      }
    }
  })
  return recording
}

/**
 * Builds the context of one read.
 *
 * @param timeoutMs - The time limit of the read.
 * @returns The context, with a fresh signal and the function that aborts it.
 */
export function readContext(timeoutMs = READ_TIMEOUT_MS): CaseReadContext {
  const controller = new AbortController()
  return {
    timeoutMs,
    signal: controller.signal,
    abort: (): void => {
      controller.abort()
    }
  }
}

/**
 * Reads the `cause` of a value without ever throwing.
 *
 * @param value - Any value.
 * @returns The cause, or `undefined` when there is none or reading it threw.
 */
function readCause(value: unknown): unknown {
  try {
    return (value as { cause?: unknown } | null)?.cause
  } catch {
    return undefined
  }
}

/**
 * Asks the classifier about one link, treating a throw as "no".
 *
 * @param adapter - The adapter whose classifier answers.
 * @param link - One error value.
 * @returns The reason, or `null`.
 */
function classifyLink(adapter: IDatabaseAdapter, link: unknown): DatabaseOutageReason | null {
  try {
    return adapter.classifyError(link)
  } catch {
    return null
  }
}

/**
 * Walks an error and its `cause` links the way the core does, asking the adapter about each.
 *
 * The walk asks about at most {@link MAX_CHAIN_LINKS} values and stops before a value it has
 * already asked about. It never throws, whatever the error or the classifier does.
 *
 * @param adapter - The adapter whose `classifyError` answers.
 * @param error - The error as it was caught.
 * @returns The first reason found, outermost link first; `null` when no link was recognised.
 */
export function classifyChain(
  adapter: IDatabaseAdapter,
  error: unknown
): DatabaseOutageReason | null {
  const visited = new Set<unknown>()
  let current = error
  while (visited.size < MAX_CHAIN_LINKS && !visited.has(current)) {
    visited.add(current)
    const reason = classifyLink(adapter, current)
    const cause = readCause(current)
    if (reason !== null || cause === undefined || cause === null) {
      return reason
    }
    current = cause
  }
  return null
}

/**
 * Asserts that a value is a `DatabaseException` with a given code and, optionally, reason.
 *
 * @param error - The value a call threw or rejected with.
 * @param code - The `database.*` code expected.
 * @param reason - The expected `details.reason`; not checked when omitted.
 */
export function assertDatabaseError(
  error: unknown,
  code: DatabaseErrorCode,
  reason?: string
): void {
  assert.ok(error instanceof DatabaseException)
  assert.strictEqual(error.code, code)
  if (reason !== undefined) {
    assert.strictEqual(error.details?.reason, reason)
  }
}

/**
 * Settles a promise into a value that says whether it rejected, so a case can assert on either.
 *
 * @param work - The promise to await.
 * @returns The value or the rejection reason.
 */
export async function settle<T>(work: Promise<T>): Promise<Settled<T>> {
  try {
    return { isRejected: false, value: await work }
  } catch (reason: unknown) {
    return { isRejected: true, reason }
  }
}

/**
 * Runs a function and settles what it returns or throws, so a synchronous throw and a rejection
 * are told apart from a value in one way.
 *
 * @param run - Called once; it may throw or return a promise.
 * @returns The value or the failure reason.
 */
export function attempt<T>(run: () => Promise<T> | T): Promise<Settled<T>> {
  return settle(Promise.resolve().then(run))
}

/**
 * Releases a held connection, tolerating a failure: the server may have destroyed the connection
 * while it was held.
 *
 * @param release - What `holdConnection` returned.
 * @returns Resolves whether or not the release failed.
 */
export async function tolerate(release: () => Promise<void>): Promise<void> {
  await attempt(release)
}

/**
 * Holds one application connection while a function runs, and releases it afterwards.
 *
 * @param harness - The harness that holds the connection.
 * @param adapter - An open adapter.
 * @param run - Runs while the connection is held.
 * @returns What `run` returns.
 */
export async function whileHolding<T>(
  harness: AdapterConformanceHarness,
  adapter: IDatabaseAdapter,
  run: () => Promise<T> | T
): Promise<T> {
  const release = await harness.holdConnection(adapter)
  try {
    return await run()
  } finally {
    await tolerate(release)
  }
}

/**
 * Fails when a promise has not settled within a bound, so a hung adapter fails the case instead of
 * the whole run.
 *
 * @param work - The promise to await.
 * @param limitMs - The most it may take, in milliseconds.
 * @param what - A name for the failure message.
 * @returns What the promise resolves to.
 */
export async function withinTime<T>(work: Promise<T>, limitMs: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const expiry = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new assert.AssertionError({
          message: `${what} did not settle within ${String(limitMs)} ms`
        })
      )
    }, limitMs)
  })
  try {
    return await Promise.race([work, expiry])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Closes an adapter. `close` never rejects by contract, so a rejection or a hang fails the case.
 *
 * @param adapter - The adapter to close, in any state.
 * @param deadlineMs - The deadline handed to `close`.
 * @returns How the close ended.
 */
export function closeQuietly(
  adapter: IDatabaseAdapter,
  deadlineMs = CLOSE_DEADLINE_MS
): Promise<DatabaseCloseResult> {
  return withinTime(adapter.close({ deadlineMs }), deadlineMs + CLOSE_SLACK_MS, 'close')
}

/**
 * Closes every adapter a case opened, whichever of them fails to close.
 *
 * Every adapter is asked to close, so one that rejects or hangs does not leave another open. The
 * first failure, in argument order, is rethrown once all of them settled.
 *
 * @param adapters - The adapters to close, in any state.
 * @returns Resolves when every adapter closed; rejects with the first failure otherwise.
 */
export async function closeEach(...adapters: IDatabaseAdapter[]): Promise<void> {
  const outcomes = await Promise.all(adapters.map((adapter) => settle(closeQuietly(adapter))))
  for (const outcome of outcomes) {
    if (outcome.isRejected) {
      throw outcome.reason
    }
  }
}

/**
 * Runs work while sampling on every turn of the event loop, then once more after it settled.
 *
 * @param work - The pending work to observe.
 * @param sample - Called between turns; it fails the case by throwing.
 * @returns What the work resolves to.
 */
export async function sampleDuring<T>(work: Promise<T>, sample: () => void): Promise<T> {
  const progress = { isDone: false }
  const watched = work.finally(() => {
    progress.isDone = true
  })
  const settled = settle(watched)
  try {
    do {
      sample()
      await turn()
    } while (!progress.isDone)
    sample()
  } finally {
    await settled
  }
  return watched
}

/**
 * Runs work and fails when an uncaught exception or an unhandled rejection fires meanwhile.
 *
 * The listeners are removed in `finally`, so a case that fails leaves the process as it found it.
 *
 * @param run - The work to guard.
 * @returns What the work resolves to.
 */
export async function withProcessErrorTrap<T>(run: () => Promise<T>): Promise<T> {
  const escaped: unknown[] = []
  const onEscape = (error: unknown): void => {
    escaped.push(error)
  }
  process.on('uncaughtException', onEscape)
  process.on('unhandledRejection', onEscape)
  try {
    const result = await run()
    await sleep(TRAP_SETTLE_MS)
    assert.strictEqual(escaped.length, 0)
    return result
  } finally {
    process.off('uncaughtException', onEscape)
    process.off('unhandledRejection', onEscape)
  }
}

/** How a bounded wait ends and what it waits for. */
export interface PollOptions {
  /** The longest the wait lasts, in milliseconds. */
  timeoutMs: number
  /** The pause between two attempts, in milliseconds. */
  intervalMs: number
  /** What is awaited, for the failure message. */
  description: string
}

/**
 * Waits, with real timers and a bound, until a predicate holds.
 *
 * @param predicate - Tried until it answers `true`.
 * @param options - The bound, the pause and the description.
 * @returns Resolves when the predicate holds; fails when the bound passes first.
 */
export async function poll(
  predicate: () => boolean | Promise<boolean>,
  options: PollOptions
): Promise<void> {
  const deadline = Date.now() + options.timeoutMs
  while (!(await predicate())) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${options.description}`)
    await sleep(options.intervalMs)
  }
}

/**
 * Builds a marker no server already holds, to be written into an operation and searched for.
 *
 * @returns `conformance_` followed by 32 hexadecimal digits.
 */
export function uniqueMarker(): string {
  return `conformance_${randomUUID().replaceAll('-', '')}`
}
