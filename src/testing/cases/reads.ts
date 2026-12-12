/**
 * The reads of the admin reader as the cases call them: the parameters a service would have
 * validated, one plan per reader method, and the checks of what a read resolves when its capability
 * is declared or refused.
 *
 * Layer: test support, internal to the kit. A read whose capability is `false` is asserted to resolve
 * `not_supported`; a slow-operation read counts as answerable only when the source reports
 * `available`, and otherwise is asserted to resolve `not_available` with the source's state as the
 * reason. Nothing is skipped.
 */
import assert from 'node:assert/strict'

import {
  assertAdminAccess,
  assertAdminReadOutcome,
  assertRawDatasets,
  assertRawSessions,
  assertRawSlowOperations,
  assertSlowOperationSourceState,
  assertStoreSize
} from './shapes'
import { readContext } from './support'

import type {
  DatabaseCapabilities,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdminReader
} from '@bymax-one/nest-database'
import type {
  AdminAccess,
  DatabaseCommonRead,
  DatasetSortKey,
  RawDatasets,
  RawSessions,
  RawSlowOperations,
  SlowOperationSortKey,
  StoreSize
} from '@bymax-one/nest-database/shared'

/** The `limit` of a list read when a case does not choose one: the library default. */
export const READ_LIMIT = 20

/** The `clientAddressLimit` when a case does not choose one: the library default. */
export const CLIENT_ADDRESS_LIMIT = 1000

/** The `textMaxLength` when a case does not choose one: the library default. */
export const TEXT_MAX_LENGTH = 1000

/** The `minCalls` of a slow-operation read: the library default. */
export const MIN_CALLS = 1

/** The smallest `limit` the module options accept. */
export const LIMIT_MIN = 1

/** The largest `limit` the module options accept. */
export const LIMIT_MAX = 500

/** The smallest and the largest `limit` the module options accept. */
export const LIMIT_EXTREMES: readonly number[] = Object.freeze([LIMIT_MIN, LIMIT_MAX])

/** The smallest `clientAddressLimit` the module options accept. */
export const CLIENT_ADDRESS_LIMIT_MIN = 1

/** The largest `clientAddressLimit` the module options accept. */
export const CLIENT_ADDRESS_LIMIT_MAX = 10_000

/** The smallest and the largest `clientAddressLimit` the module options accept. */
export const CLIENT_ADDRESS_LIMIT_EXTREMES: readonly number[] = Object.freeze([
  CLIENT_ADDRESS_LIMIT_MIN,
  CLIENT_ADDRESS_LIMIT_MAX
])

/** The smallest, a small and the largest `statementTextMaxLength` the module options accept. */
export const TEXT_MAX_LENGTH_VALUES: readonly number[] = Object.freeze([0, 16, 10_000])

/** The five common reads, keyed so that a new member of `DatabaseCommonRead` breaks the build here. */
const COMMON_READ_FLAGS: Readonly<Record<DatabaseCommonRead, true>> = {
  store_size: true,
  datasets: true,
  sessions: true,
  slow_operations: true,
  admin_access: true
}

/** Every common read, in the order of the specification. */
export const COMMON_READS: readonly DatabaseCommonRead[] = Object.freeze(
  Object.keys(COMMON_READ_FLAGS) as DatabaseCommonRead[]
)

/** One call of a reader method with the parameters a service would have validated. */
export interface ReadPlan {
  /** What the plan calls, for failure messages. */
  name: string
  /** The common read whose capability gates the plan; `null` when no capability gates it. */
  common: DatabaseCommonRead | null
  /** Calls the method. */
  call(reader: IDatabaseAdminReader, context: DatabaseReadContext): Promise<unknown>
}

/**
 * The sort key a case uses for datasets: the first the adapter declares.
 *
 * @param capabilities - The capabilities of the adapter.
 * @returns A declared key; a member of the closed set when none is declared (the read is then
 *   refused by capability).
 */
export function datasetSortKey(capabilities: DatabaseCapabilities): DatasetSortKey {
  return capabilities.datasetSortKeys[0] ?? 'total_bytes'
}

/**
 * Lists the sort keys a case exercises for datasets: every key the adapter declares.
 *
 * @param capabilities - The capabilities of the adapter.
 * @returns The declared keys; the one key of the closed set a read uses by default when none is
 *   declared.
 */
export function datasetSortKeys(capabilities: DatabaseCapabilities): readonly DatasetSortKey[] {
  return capabilities.datasetSortKeys.length === 0
    ? [datasetSortKey(capabilities)]
    : capabilities.datasetSortKeys
}

/**
 * The sort key a case uses for slow operations: the first the source declares.
 *
 * @param capabilities - The capabilities of the adapter.
 * @returns A declared key; a member of the closed set when none is declared.
 */
export function slowOperationSortKey(capabilities: DatabaseCapabilities): SlowOperationSortKey {
  return capabilities.slowOperations.sortKeys[0] ?? 'total_time'
}

/**
 * Lists one call per reader method, one per declared section.
 *
 * @param capabilities - The capabilities of the adapter the plans are for.
 * @returns The plans, the five common reads first.
 */
export function readPlans(capabilities: DatabaseCapabilities): readonly ReadPlan[] {
  return [
    {
      name: 'store_size',
      common: 'store_size',
      call: (reader, context) => reader.readStoreSize(context)
    },
    {
      name: 'datasets',
      common: 'datasets',
      call: (reader, context) =>
        reader.readDatasets({ limit: READ_LIMIT, sortBy: datasetSortKey(capabilities) }, context)
    },
    {
      name: 'sessions',
      common: 'sessions',
      call: (reader, context) =>
        reader.readSessions({ clientAddressLimit: CLIENT_ADDRESS_LIMIT }, context)
    },
    {
      name: 'slow_operations',
      common: 'slow_operations',
      call: (reader, context) =>
        reader.readSlowOperations(
          {
            limit: READ_LIMIT,
            sortBy: slowOperationSortKey(capabilities),
            minCalls: MIN_CALLS,
            textMaxLength: TEXT_MAX_LENGTH
          },
          context
        )
    },
    {
      name: 'admin_access',
      common: 'admin_access',
      call: (reader, context) => reader.readAdminAccess(context)
    },
    {
      name: 'slow_operation_source',
      common: 'slow_operations',
      call: (reader, context) => reader.readSlowOperationSource(context)
    },
    {
      name: 'server_version',
      common: null,
      call: (reader, context) => reader.readServerVersion(context)
    },
    ...capabilities.sections.map((section): ReadPlan => ({
      name: section.id,
      common: null,
      call: (reader, context) => reader.readSection(section.id, { limit: READ_LIMIT }, context)
    }))
  ]
}

/**
 * Keeps the plans an adapter answers: those no capability gates and those whose capability is
 * `true`.
 *
 * @param capabilities - The capabilities of the adapter.
 * @returns The plans a supported read resolves.
 */
export function supportedPlans(capabilities: DatabaseCapabilities): readonly ReadPlan[] {
  return readPlans(capabilities).filter(
    (plan) => plan.common === null || capabilities.commonReads[plan.common]
  )
}

/**
 * Narrows the data of a read whose capability is `true`.
 *
 * @param data - What a read helper returned.
 * @returns The data.
 * @throws AssertionError when the read was refused although the capability is `true`.
 */
export function answered<T>(data: T | null): T {
  assert.notStrictEqual(data, null)
  return data as T
}

/** What a read whose capability is `false` resolves. */
const NOT_SUPPORTED = Object.freeze({ status: 'not_supported' })

/**
 * Asserts the outcome of one common read and returns its data.
 *
 * @param capabilities - The capabilities of the adapter that answered.
 * @param read - The common read the outcome answers.
 * @param outcome - What the read resolved.
 * @param assertData - Checks the data of an `ok` outcome.
 * @returns The data, or `null` when the capability is `false` and the outcome is `not_supported`.
 */
function unwrap<T>(
  capabilities: DatabaseCapabilities,
  read: DatabaseCommonRead,
  outcome: unknown,
  assertData: (data: unknown) => asserts data is T
): T | null {
  if (!capabilities.commonReads[read]) {
    assert.deepStrictEqual(outcome, NOT_SUPPORTED)
    return null
  }
  assertAdminReadOutcome(outcome, assertData)
  if (outcome.status !== 'ok') {
    assert.fail()
  }
  return outcome.data as T
}

/**
 * Reads the size of the store and asserts the outcome.
 *
 * @param adapter - An open adapter.
 * @returns The data, or `null` when the read is refused by capability.
 */
export async function readStoreSize(adapter: IDatabaseAdapter): Promise<StoreSize | null> {
  const outcome = await adapter.admin().readStoreSize(readContext())
  return unwrap(adapter.describeCapabilities(), 'store_size', outcome, assertStoreSize)
}

/**
 * Reads the datasets and asserts the outcome.
 *
 * @param adapter - An open adapter.
 * @param params - The `limit` and `sortBy` of the read; the defaults when omitted.
 * @returns The data, or `null` when the read is refused by capability.
 */
export async function readDatasets(
  adapter: IDatabaseAdapter,
  params: { limit?: number; sortBy?: DatasetSortKey } = {}
): Promise<RawDatasets | null> {
  const capabilities = adapter.describeCapabilities()
  const outcome = await adapter.admin().readDatasets(
    {
      limit: params.limit ?? READ_LIMIT,
      sortBy: params.sortBy ?? datasetSortKey(capabilities)
    },
    readContext()
  )
  return unwrap(capabilities, 'datasets', outcome, (data): asserts data is RawDatasets => {
    assertRawDatasets(data, capabilities)
  })
}

/**
 * Reads the sessions and asserts the outcome.
 *
 * @param adapter - An open adapter.
 * @param clientAddressLimit - The address limit of the read; the library default when omitted.
 * @returns The data, or `null` when the read is refused by capability.
 */
export async function readSessions(
  adapter: IDatabaseAdapter,
  clientAddressLimit = CLIENT_ADDRESS_LIMIT
): Promise<RawSessions | null> {
  const capabilities = adapter.describeCapabilities()
  const outcome = await adapter.admin().readSessions({ clientAddressLimit }, readContext())
  return unwrap(capabilities, 'sessions', outcome, (data): asserts data is RawSessions => {
    assertRawSessions(data, capabilities)
  })
}

/**
 * Reads what the admin account may do and asserts the outcome.
 *
 * @param adapter - An open adapter.
 * @returns The data, or `null` when the read is refused by capability.
 */
export async function readAdminAccess(adapter: IDatabaseAdapter): Promise<AdminAccess | null> {
  const outcome = await adapter.admin().readAdminAccess(readContext())
  return unwrap(adapter.describeCapabilities(), 'admin_access', outcome, assertAdminAccess)
}

/**
 * Reads the slow operations and asserts the outcome.
 *
 * With the capability `true` and the source not `available`, the read must resolve
 * `not_available` with the source's state as the reason.
 *
 * @param adapter - An open adapter.
 * @param params - The `limit` and `textMaxLength` of the read; the defaults when omitted.
 * @returns The data, or `null` when the read is refused by capability or the source is not available.
 */
export async function readSlowOperations(
  adapter: IDatabaseAdapter,
  params: { limit?: number; textMaxLength?: number } = {}
): Promise<RawSlowOperations | null> {
  const capabilities = adapter.describeCapabilities()
  const reader = adapter.admin()
  const outcome = await reader.readSlowOperations(
    {
      limit: params.limit ?? READ_LIMIT,
      sortBy: slowOperationSortKey(capabilities),
      minCalls: MIN_CALLS,
      textMaxLength: params.textMaxLength ?? TEXT_MAX_LENGTH
    },
    readContext()
  )
  if (!capabilities.commonReads.slow_operations) {
    assert.deepStrictEqual(outcome, NOT_SUPPORTED)
    return null
  }
  const source = await reader.readSlowOperationSource(readContext())
  assertSlowOperationSourceState(source, capabilities)
  if (source.state === 'available') {
    return unwrap(
      capabilities,
      'slow_operations',
      outcome,
      (data): asserts data is RawSlowOperations => {
        assertRawSlowOperations(data, capabilities)
      }
    )
  }
  assertAdminReadOutcome(outcome, () => {
    assert.fail()
  })
  if (outcome.status !== 'not_available') {
    assert.fail()
  }
  assert.strictEqual(outcome.reason, source.state)
  return null
}
