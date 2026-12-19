/**
 * Unit tests for the reads of the admin reader as the cases call them.
 *
 * Layer: unit.
 * Goal: the plans call each reader method with the parameters a service would have validated; each
 * read helper returns the data of a conforming outcome, asserts the refusal when the capability is
 * `false`, and fails on every outcome that contradicts the capabilities.
 * Mocks: the fake adapter scripts the outcomes; `jest.fn` records the parameters of each call.
 */
import { AssertionError } from 'node:assert'

import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { NO_COMMON_READS } from '../../../test/support/case-helpers'
import { asDouble } from '../../../test/support/casts'
import {
  CLIENT_ADDRESS_LIMIT,
  CLIENT_ADDRESS_LIMIT_EXTREMES,
  CLIENT_ADDRESS_LIMIT_MAX,
  CLIENT_ADDRESS_LIMIT_MIN,
  COMMON_READS,
  LIMIT_EXTREMES,
  LIMIT_MAX,
  LIMIT_MIN,
  MIN_CALLS,
  READ_LIMIT,
  TEXT_MAX_LENGTH,
  TEXT_MAX_LENGTH_VALUES,
  answered,
  datasetSortKey,
  datasetSortKeys,
  readAdminAccess,
  readDatasets,
  readPlans,
  readSessions,
  readSlowOperations,
  readStoreSize,
  slowOperationSortKey,
  supportedPlans
} from './reads'
import { openRecorded, readContext } from './support'

import type { IDatabaseAdapter, IDatabaseAdminReader } from '@bymax-one/nest-database'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'

/**
 * Opens a fake adapter.
 *
 * @param options - The scripts and capabilities of the test.
 * @returns The open adapter.
 */
async function open(options?: FakeAdapterOptions): Promise<IDatabaseAdapter> {
  const adapter = createFakeAdapter(options)
  await openRecorded(adapter)
  return adapter
}

/**
 * Opens a fake adapter whose reader is replaced member by member, past the fake's own capability
 * gate, so a test can make a conforming reader misbehave.
 *
 * @param reader - The members that replace the fake's.
 * @param options - The scripts and capabilities of the test.
 * @returns The open adapter.
 */
async function openWithReader(
  reader: Partial<IDatabaseAdminReader>,
  options?: FakeAdapterOptions
): Promise<IDatabaseAdapter> {
  const base = await open(options)
  return { ...base, admin: () => ({ ...base.admin(), ...reader }) }
}

/** An `ok` outcome. */
const ok = (data: unknown): Promise<never> =>
  Promise.resolve({ status: 'ok', data }) as Promise<never>

/** The refusal a read resolves when its capability is `false`. */
const NOT_SUPPORTED = { status: 'not_supported' }

describe('reads', () => {
  describe('constants', () => {
    /**
     * Defaults.
     *
     * The parameters are the library defaults of the options table.
     */
    it('uses the library defaults', () => {
      // Assert
      expect([READ_LIMIT, CLIENT_ADDRESS_LIMIT, TEXT_MAX_LENGTH, MIN_CALLS]).toEqual([
        20, 1000, 1000, 1
      ])
    })

    /**
     * Extremes.
     *
     * The smallest and the largest value each option accepts, and the values the text cap takes.
     */
    it('names the extremes the options accept', () => {
      // Assert
      expect([LIMIT_MIN, LIMIT_MAX]).toEqual([1, 500])
      expect(LIMIT_EXTREMES).toEqual([1, 500])
      expect([CLIENT_ADDRESS_LIMIT_MIN, CLIENT_ADDRESS_LIMIT_MAX]).toEqual([1, 10_000])
      expect(CLIENT_ADDRESS_LIMIT_EXTREMES).toEqual([1, 10_000])
      expect(TEXT_MAX_LENGTH_VALUES).toEqual([0, 16, 10_000])
      for (const list of [LIMIT_EXTREMES, CLIENT_ADDRESS_LIMIT_EXTREMES, TEXT_MAX_LENGTH_VALUES]) {
        expect(Object.isFrozen(list)).toBe(true)
      }
    })

    /**
     * Common reads.
     *
     * The five common reads, in the order of the specification.
     */
    it('lists the five common reads', () => {
      // Assert
      expect(COMMON_READS).toEqual([
        'store_size',
        'datasets',
        'sessions',
        'slow_operations',
        'admin_access'
      ])
      expect(Object.isFrozen(COMMON_READS)).toBe(true)
    })
  })

  describe('sort keys', () => {
    /**
     * Declared keys.
     *
     * The first key the adapter declares is used.
     */
    it('takes the first declared key', () => {
      // Arrange
      const capabilities = createFakeAdapter({
        capabilities: {
          datasetSortKeys: ['record_estimate'],
          slowOperations: {
            source: 's',
            isAggregated: true,
            sortKeys: ['calls'],
            hasRecordCount: true,
            needsServerSetup: false
          }
        }
      }).describeCapabilities()

      // Assert
      expect(datasetSortKey(capabilities)).toBe('record_estimate')
      expect(slowOperationSortKey(capabilities)).toBe('calls')
    })

    /**
     * No declared key.
     *
     * An engine that declares none answers the read with a refusal, so a member of the closed set is
     * enough.
     */
    it('falls back to a member of the closed set when none is declared', () => {
      // Arrange
      const capabilities = createFakeAdapter({
        capabilities: {
          datasetSortKeys: [],
          slowOperations: {
            source: 's',
            isAggregated: true,
            sortKeys: [],
            hasRecordCount: true,
            needsServerSetup: false
          }
        }
      }).describeCapabilities()

      // Assert
      expect(datasetSortKey(capabilities)).toBe('total_bytes')
      expect(slowOperationSortKey(capabilities)).toBe('total_time')
    })
  })

  describe('datasetSortKeys', () => {
    /**
     * Declared keys.
     *
     * Every key the adapter declares is exercised, in the order declared.
     */
    it('lists every declared key', () => {
      // Arrange
      const capabilities = createFakeAdapter().describeCapabilities()

      // Act / Assert
      expect(datasetSortKeys(capabilities)).toEqual(['total_bytes', 'record_estimate'])
    })

    /**
     * No declared key.
     *
     * One key of the closed set is used, so a read is still made.
     */
    it('falls back to one key of the closed set when none is declared', () => {
      // Arrange
      const capabilities = createFakeAdapter({
        capabilities: { datasetSortKeys: [] }
      }).describeCapabilities()

      // Act / Assert
      expect(datasetSortKeys(capabilities)).toEqual(['total_bytes'])
    })
  })

  describe('answered', () => {
    /**
     * Data.
     *
     * Data of a read whose capability is `true` is handed back, falsy values included.
     */
    it.each([[{ a: 1 }], [0], ['']])('returns %j', (value) => {
      // Act / Assert
      expect(answered(value)).toBe(value)
    })

    /**
     * Refusal.
     *
     * `null` stands for a read that was refused, which a declared read must not be.
     */
    it('fails on null', () => {
      // Act / Assert
      expect(() => answered(null)).toThrow(AssertionError)
    })
  })

  describe('readPlans', () => {
    /**
     * Plan list.
     *
     * One plan per reader method and one per declared section, each gated by the right capability.
     */
    it('lists one plan per method and per section', () => {
      // Arrange
      const capabilities = createFakeAdapter({ engine: 'x' }).describeCapabilities()

      // Act
      const plans = readPlans(capabilities)

      // Assert
      expect(plans.map((plan) => [plan.name, plan.common])).toEqual([
        ['store_size', 'store_size'],
        ['datasets', 'datasets'],
        ['sessions', 'sessions'],
        ['slow_operations', 'slow_operations'],
        ['admin_access', 'admin_access'],
        ['slow_operation_source', 'slow_operations'],
        ['server_version', null],
        ['x.summary', null],
        ['x.items', null]
      ])
    })

    /**
     * Parameters.
     *
     * Each plan calls its method with the library defaults and a sort key the adapter declares.
     */
    it('calls each method with the defaults and a declared sort key', async () => {
      // Arrange
      const capabilities = createFakeAdapter({
        capabilities: { datasetSortKeys: ['record_estimate'] }
      }).describeCapabilities()
      const calls: Record<string, unknown[]> = {}
      const spy =
        (name: string) =>
        (...args: unknown[]): Promise<null> => {
          calls[name] = args
          return Promise.resolve(null)
        }
      const reader = asDouble<IDatabaseAdminReader>({
        readStoreSize: spy('readStoreSize'),
        readDatasets: spy('readDatasets'),
        readSessions: spy('readSessions'),
        readAdminAccess: spy('readAdminAccess'),
        readSlowOperationSource: spy('readSlowOperationSource'),
        readServerVersion: spy('readServerVersion'),
        readSlowOperations: spy('readSlowOperations'),
        readSection: spy('readSection')
      })
      const context = readContext()

      // Act
      for (const plan of readPlans(capabilities)) {
        await plan.call(reader, context)
      }

      // Assert
      expect(calls).toEqual({
        readStoreSize: [context],
        readDatasets: [{ limit: 20, sortBy: 'record_estimate' }, context],
        readSessions: [{ clientAddressLimit: 1000 }, context],
        readAdminAccess: [context],
        readSlowOperationSource: [context],
        readServerVersion: [context],
        readSlowOperations: [
          { limit: 20, sortBy: 'total_time', minCalls: 1, textMaxLength: 1000 },
          context
        ],
        readSection: ['fake.items', { limit: 20 }, context]
      })
    })

    /**
     * Supported plans.
     *
     * A plan is supported when no capability gates it or the capability is `true`.
     */
    it('keeps the plans whose capability is true or absent', () => {
      // Arrange
      const capabilities = createFakeAdapter({
        capabilities: {
          commonReads: {
            store_size: true,
            datasets: false,
            sessions: true,
            slow_operations: false,
            admin_access: false
          }
        }
      }).describeCapabilities()

      // Act
      const names = supportedPlans(capabilities).map((plan) => plan.name)

      // Assert
      expect(names).toEqual([
        'store_size',
        'sessions',
        'server_version',
        'fake.summary',
        'fake.items'
      ])
    })
  })

  describe('common read helpers', () => {
    /**
     * Data of conforming outcomes.
     *
     * Each helper returns the data of an `ok` outcome of the declared shape.
     */
    it('returns the data of a conforming outcome', async () => {
      // Arrange
      const adapter = await open()

      // Act
      const [size, datasets, sessions, access, operations] = await Promise.all([
        readStoreSize(adapter),
        readDatasets(adapter),
        readSessions(adapter),
        readAdminAccess(adapter),
        readSlowOperations(adapter)
      ])

      // Assert
      expect(size?.store).toBe('fake_store')
      expect(datasets?.items.map((item) => item.name)).toEqual(['alpha', 'beta'])
      expect(sessions?.total).toBe(5)
      expect(access).toEqual({ isSuperuser: false, canWrite: false })
      expect(operations?.items).toHaveLength(2)
    })

    /**
     * Parameters given.
     *
     * A helper hands its parameters to the read: `limit`, `sortBy`, the address limit and the text cap.
     */
    it('hands its parameters to the read', async () => {
      // Arrange
      const datasets = jest
        .fn<Promise<never>, unknown[]>()
        .mockImplementation(() => ok({ items: [], isScanTruncated: false }))
      const sessions = jest
        .fn<Promise<never>, unknown[]>()
        .mockImplementation(() =>
          ok({ total: 0, limit: null, byState: [], waitingOnLock: null, byClient: null })
        )
      const slowOperations = jest
        .fn<Promise<never>, unknown[]>()
        .mockImplementation(() =>
          ok({ items: [], since: null, evictions: null, hasHiddenOperations: null })
        )
      const adapter = await open({
        capabilities: { sessionStates: [] },
        reads: { datasets, sessions, slowOperations }
      })

      // Act
      await readDatasets(adapter, { limit: 7, sortBy: 'record_estimate' })
      await readDatasets(adapter)
      await readSessions(adapter, 3)
      await readSessions(adapter)
      await readSlowOperations(adapter, { limit: 9, textMaxLength: 16 })
      await readSlowOperations(adapter)

      // Assert
      expect(datasets.mock.calls.map(([params]) => params)).toEqual([
        { limit: 7, sortBy: 'record_estimate' },
        { limit: 20, sortBy: 'total_bytes' }
      ])
      expect(sessions.mock.calls.map(([params]) => params)).toEqual([
        { clientAddressLimit: 3 },
        { clientAddressLimit: 1000 }
      ])
      expect(slowOperations.mock.calls.map(([params]) => params)).toEqual([
        { limit: 9, sortBy: 'total_time', minCalls: 1, textMaxLength: 16 },
        { limit: 20, sortBy: 'total_time', minCalls: 1, textMaxLength: 1000 }
      ])
    })

    /**
     * Refusal by capability.
     *
     * With every capability `false` each helper asserts `not_supported` and returns `null`.
     */
    it('returns null when the capability is false and the read is refused', async () => {
      // Arrange
      const adapter = await open({ capabilities: NO_COMMON_READS })

      // Act
      const results = await Promise.all([
        readStoreSize(adapter),
        readDatasets(adapter),
        readSessions(adapter),
        readAdminAccess(adapter),
        readSlowOperations(adapter)
      ])

      // Assert
      expect(results).toEqual([null, null, null, null, null])
    })

    /**
     * Refusal that is not one.
     *
     * A read whose capability is `false` that resolves data, or that is `not_available`, fails.
     */
    it.each([
      ['data', (): Promise<never> => ok({})],
      [
        'not_available',
        (): Promise<unknown> =>
          Promise.resolve({ status: 'not_available', reason: 'not_a_member', remedy: null })
      ]
    ])('fails when a read with the capability false resolves %s', async (_label, outcome) => {
      // Arrange
      const adapter = await openWithReader(
        { readStoreSize: () => outcome() as never },
        { capabilities: NO_COMMON_READS }
      )

      // Act / Assert
      await expect(readStoreSize(adapter)).rejects.toThrow(AssertionError)
    })

    /**
     * Declared read that does not answer.
     *
     * A read whose capability is `true` must resolve `ok`: a refusal or a `not_available` fails.
     */
    it.each([
      ['not_supported', { status: 'not_supported' }],
      ['not_available', { status: 'not_available', reason: 'not_a_member', remedy: null }]
    ])('fails when a read with the capability true resolves %s', async (_label, outcome) => {
      // Arrange
      const adapter = await open({
        reads: { adminAccess: () => Promise.resolve(outcome) as never }
      })

      // Act / Assert
      await expect(readAdminAccess(adapter)).rejects.toThrow(AssertionError)
    })

    /**
     * Malformed data.
     *
     * Data that does not have the declared shape fails the helper.
     */
    it('fails when the data has the wrong shape', async () => {
      // Arrange
      const adapter = await openWithReader({
        readDatasets: () => ok({ items: 'none', isScanTruncated: false }),
        readSessions: () => ok({}),
        readStoreSize: () => ok({})
      })

      // Act / Assert
      await expect(readDatasets(adapter)).rejects.toThrow(AssertionError)
      await expect(readSessions(adapter)).rejects.toThrow(AssertionError)
      await expect(readStoreSize(adapter)).rejects.toThrow(AssertionError)
    })
  })

  describe('readSlowOperations', () => {
    /** The source is installed but not loaded. */
    const unloaded = {
      source: 'fake_statements',
      state: 'source_not_loaded' as const,
      version: null,
      remedy: 'load'
    }

    /**
     * Source not available.
     *
     * The read must resolve `not_available` with the source's state as the reason.
     */
    it('returns null when the source is unavailable and the read says so', async () => {
      // Arrange
      const adapter = await open({
        reads: {
          slowOperationSource: () => Promise.resolve(unloaded),
          slowOperations: () =>
            Promise.resolve({
              status: 'not_available',
              reason: 'source_not_loaded',
              remedy: 'load'
            })
        }
      })

      // Act / Assert
      await expect(readSlowOperations(adapter)).resolves.toBeNull()
    })

    /**
     * Malformed refusal.
     *
     * A `not_available` read with a remedy that is not text is not an outcome of the contract.
     */
    it('fails when the source is unavailable and the remedy is not text', async () => {
      // Arrange
      const adapter = await open({
        reads: {
          slowOperationSource: () => Promise.resolve(unloaded),
          slowOperations: () =>
            Promise.resolve({
              status: 'not_available',
              reason: 'source_not_loaded',
              remedy: 5
            }) as never
        }
      })

      // Act / Assert
      await expect(readSlowOperations(adapter)).rejects.toThrow(AssertionError)
    })

    /**
     * Not available for another reason, or with data.
     *
     * An unavailable source with a read that gives another reason, a refusal or data fails.
     */
    it.each([
      ['another reason', { status: 'not_available', reason: 'source_disabled', remedy: null }],
      ['not_supported', { status: 'not_supported' }],
      [
        'data',
        {
          status: 'ok',
          data: { items: [], since: null, evictions: null, hasHiddenOperations: null }
        }
      ]
    ])('fails when the source is unavailable and the read resolves %s', async (_label, outcome) => {
      // Arrange
      const adapter = await open({
        reads: {
          slowOperationSource: () => Promise.resolve(unloaded),
          slowOperations: () => Promise.resolve(outcome) as never
        }
      })

      // Act / Assert
      await expect(readSlowOperations(adapter)).rejects.toThrow(AssertionError)
    })

    /**
     * Refused by capability, source not available.
     *
     * A read that is not declared resolves `not_supported` whatever state the source is in.
     */
    it('returns null when the read is not declared and the source is unavailable', async () => {
      // Arrange
      const adapter = await open({
        capabilities: NO_COMMON_READS,
        reads: { slowOperationSource: () => Promise.resolve(unloaded) }
      })

      // Act / Assert
      await expect(readSlowOperations(adapter)).resolves.toBeNull()
    })

    /**
     * Malformed data.
     *
     * With the source available, data of the wrong shape fails.
     */
    it('fails when the source is available and the data is malformed', async () => {
      // Arrange
      const adapter = await open({
        reads: { slowOperations: () => ok({ items: 'none' }) }
      })

      // Act / Assert
      await expect(readSlowOperations(adapter)).rejects.toThrow(AssertionError)
    })

    /**
     * Available source that does not answer.
     *
     * With the source available the read must resolve `ok`.
     */
    it('fails when the source is available and the read is not available', async () => {
      // Arrange
      const adapter = await open({
        reads: {
          slowOperations: () =>
            Promise.resolve({ status: 'not_available', reason: 'source_disabled', remedy: null })
        }
      })

      // Act / Assert
      await expect(readSlowOperations(adapter)).rejects.toThrow(AssertionError)
    })

    /**
     * Malformed source state.
     *
     * A source state of the wrong shape fails before the read is judged.
     */
    it('fails when the source state is malformed', async () => {
      // Arrange
      const adapter = await open({
        reads: { slowOperationSource: () => Promise.resolve({ state: 'available' }) as never }
      })

      // Act / Assert
      await expect(readSlowOperations(adapter)).rejects.toThrow(AssertionError)
    })

    /**
     * Refusal that is not one.
     *
     * With the capability `false`, a read that resolves anything but `not_supported` fails.
     */
    it('fails when the capability is false and the read resolves data', async () => {
      // Arrange
      const adapter = await openWithReader(
        { readSlowOperations: () => ok({}) },
        { capabilities: NO_COMMON_READS }
      )

      // Act / Assert
      await expect(readSlowOperations(adapter)).rejects.toThrow(AssertionError)
      expect(NOT_SUPPORTED).toEqual({ status: 'not_supported' })
    })
  })
})
