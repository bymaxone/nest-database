/**
 * The shape checks of the common read model: what a conforming adapter returns for each read, in
 * the engine-neutral names of the read model.
 *
 * Layer: test support, internal to the kit. Each check takes a value of unknown type and narrows it;
 * where the adapter's capabilities declare that a figure is not reported, the check requires `null`
 * for it, so a fabricated `0` fails. The checks read the closed sets from the shared entry.
 */
import assert from 'node:assert/strict'

import { OPERATION_TEXT_WITHHELD_REASONS, SESSION_STATES } from '@bymax-one/nest-database/shared'

import type { AdminReadOutcome, DatabaseCapabilities } from '@bymax-one/nest-database'
import type {
  AdminAccess,
  AdminUnavailableReason,
  DatasetStats,
  RawDatasets,
  RawSessions,
  RawSlowOperations,
  SlowOperationSourceState,
  StoreSize
} from '@bymax-one/nest-database/shared'

/** A predicate over one member of a result. */
type FieldCheck = (value: unknown) => boolean

/** The members of `AdminUnavailableReason`, listed so that a new member breaks the build here. */
const UNAVAILABLE_REASON_FLAGS: Readonly<Record<AdminUnavailableReason, true>> = {
  source_not_installed: true,
  source_not_loaded: true,
  source_disabled: true,
  insufficient_privilege: true,
  not_a_member: true
}

/** Why a supported read can have no data on a server: a closed set. */
export const ADMIN_UNAVAILABLE_REASONS: readonly AdminUnavailableReason[] = Object.freeze(
  Object.keys(UNAVAILABLE_REASON_FLAGS) as AdminUnavailableReason[]
)

/** Tells whether a value is a non-empty string. */
const isName: FieldCheck = (value) => typeof value === 'string' && value.length > 0

/** Tells whether a value is a string, empty included. */
const isText: FieldCheck = (value) => typeof value === 'string'

/** Tells whether a value is a boolean. */
const isBoolean: FieldCheck = (value) => typeof value === 'boolean'

/** Tells whether a value is `null`. */
const isNull: FieldCheck = (value) => value === null

/** Tells whether a value is an array. */
const isArray: FieldCheck = (value) => Array.isArray(value)

/** Tells whether a value is a non-negative safe integer: a count or a byte figure. */
const isCount: FieldCheck = (value) => Number.isSafeInteger(value) && (value as number) >= 0

/** Tells whether a value is a finite, non-negative number: a duration that may be fractional. */
const isMilliseconds: FieldCheck = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

/** Tells whether a value is a string `Date` can read: an ISO 8601 instant. */
const isInstant: FieldCheck = (value) =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value))

/**
 * Widens a check so that `null` also passes.
 *
 * @param check - The check of the non-null value.
 * @returns A check that accepts `null` or what `check` accepts.
 */
function orNull(check: FieldCheck): FieldCheck {
  return (value) => value === null || check(value)
}

/**
 * Builds a check that accepts the members of a list.
 *
 * @param members - The accepted values.
 * @returns The check.
 */
function oneOf(members: readonly unknown[]): FieldCheck {
  return (value) => members.includes(value)
}

/**
 * Asserts that a value is an object whose members pass their checks.
 *
 * @param value - The value under test.
 * @param fields - One check per member, keyed by the member's name.
 */
function assertFields(
  value: unknown,
  fields: Readonly<Record<string, FieldCheck>>
): asserts value is Record<string, unknown> {
  assert.ok(typeof value === 'object' && value !== null, 'a result must be an object')
  for (const [name, check] of Object.entries(fields)) {
    assert.ok(check((value as Record<string, unknown>)[name]), `${name} has the wrong shape`)
  }
}

/**
 * Asserts the shape of the size of a store.
 *
 * @param value - The value a read returned as data.
 */
export function assertStoreSize(value: unknown): asserts value is StoreSize {
  assertFields(value, {
    store: isName,
    totalBytes: isCount,
    dataBytes: orNull(isCount),
    indexBytes: orNull(isCount)
  })
}

/**
 * Asserts the shape of one dataset: figures the capabilities do not declare are `null`.
 *
 * @param item - One member of `RawDatasets.items`.
 * @param capabilities - The capabilities of the adapter that returned it.
 */
export function assertDatasetStats(
  item: unknown,
  capabilities: DatabaseCapabilities
): asserts item is DatasetStats {
  const { datasetFigures } = capabilities
  assertFields(item, {
    namespace: capabilities.datasetNamespaceKind === null ? isNull : isName,
    name: isName,
    kind: oneOf(capabilities.datasetKinds),
    totalBytes: isCount,
    dataBytes: datasetFigures.dataBytes ? orNull(isCount) : isNull,
    indexBytes: datasetFigures.indexBytes ? orNull(isCount) : isNull,
    recordEstimate: datasetFigures.recordEstimate ? orNull(isCount) : isNull
  })
}

/**
 * Asserts the shape of the dataset read.
 *
 * @param value - The value a read returned as data.
 * @param capabilities - The capabilities of the adapter that returned it.
 */
export function assertRawDatasets(
  value: unknown,
  capabilities: DatabaseCapabilities
): asserts value is RawDatasets {
  assertFields(value, { items: isArray, isScanTruncated: isBoolean })
  for (const item of value.items as unknown[]) {
    assertDatasetStats(item, capabilities)
  }
}

/**
 * Asserts the shape of the session read: one count per declared state, zero included.
 *
 * @param value - The value a read returned as data.
 * @param capabilities - The capabilities of the adapter that returned it.
 */
export function assertRawSessions(
  value: unknown,
  capabilities: DatabaseCapabilities
): asserts value is RawSessions {
  assertFields(value, {
    total: isCount,
    limit: orNull(isCount),
    byState: isArray,
    waitingOnLock: orNull(isCount),
    byClient: capabilities.hasSessionClients ? orNull(isArray) : isNull
  })
  const states: string[] = []
  for (const entry of value.byState as unknown[]) {
    assertFields(entry, { state: oneOf(SESSION_STATES), count: isCount })
    states.push(entry.state as string)
  }
  assert.deepStrictEqual(states.sort(), [...capabilities.sessionStates].sort())
  for (const entry of (value.byClient ?? []) as unknown[]) {
    assertFields(entry, { address: isName, count: isCount })
  }
}

/**
 * Asserts the shape of what the admin account may do.
 *
 * @param value - The value a read returned as data.
 */
export function assertAdminAccess(value: unknown): asserts value is AdminAccess {
  assertFields(value, { isSuperuser: orNull(isBoolean), canWrite: orNull(isBoolean) })
}

/**
 * Asserts the shape of the slow-operation read, against what the source declares it can say.
 *
 * @param value - The value a read returned as data.
 * @param capabilities - The capabilities of the adapter that returned it.
 */
export function assertRawSlowOperations(
  value: unknown,
  capabilities: DatabaseCapabilities
): asserts value is RawSlowOperations {
  const { isAggregated, hasRecordCount } = capabilities.slowOperations
  assertFields(value, {
    items: isArray,
    since: orNull(isInstant),
    evictions: orNull(isCount),
    hasHiddenOperations: orNull(isBoolean)
  })
  for (const item of value.items as unknown[]) {
    assertFields(item, {
      id: isName,
      text: orNull(isText),
      isTextTruncated: isBoolean,
      textWithheldReason: orNull(oneOf(OPERATION_TEXT_WITHHELD_REASONS)),
      calls: isAggregated ? isCount : oneOf([1]),
      totalTimeMs: isMilliseconds,
      meanTimeMs: isMilliseconds,
      records: hasRecordCount ? orNull(isCount) : isNull,
      target: orNull(isText)
    })
  }
}

/**
 * Asserts the shape of the state of the slow-operation source.
 *
 * @param value - What `readSlowOperationSource` resolved.
 * @param capabilities - The capabilities of the adapter that returned it.
 */
export function assertSlowOperationSourceState(
  value: unknown,
  capabilities: DatabaseCapabilities
): asserts value is SlowOperationSourceState {
  assertFields(value, {
    source: oneOf([capabilities.slowOperations.source]),
    state: oneOf(['available', ...ADMIN_UNAVAILABLE_REASONS]),
    version: orNull(isText),
    remedy: orNull(isText)
  })
  assert.ok(value.state !== 'available' || value.remedy === null)
}

/**
 * Asserts the envelope of an admin read: data, a refusal, or the reason there is none.
 *
 * @param value - What a read resolved.
 * @param assertData - Checks the data of an `ok` outcome.
 */
export function assertAdminReadOutcome(
  value: unknown,
  assertData: (data: unknown) => void
): asserts value is AdminReadOutcome<unknown> {
  assertFields(value, { status: oneOf(['ok', 'not_supported', 'not_available']) })
  if (value.status === 'ok') {
    assert.ok('data' in value, 'an ok outcome carries data')
    assertData(value.data)
  } else if (value.status === 'not_available') {
    assertFields(value, {
      reason: oneOf(ADMIN_UNAVAILABLE_REASONS),
      remedy: orNull(isText)
    })
  } else {
    assert.deepStrictEqual(Object.keys(value), ['status'])
  }
}
