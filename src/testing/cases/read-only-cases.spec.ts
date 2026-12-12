/**
 * Unit tests for the read-only cases of the conformance kit.
 *
 * Layer: unit.
 * Goal: each case resolves on a conformant scripted adapter and fails on a scripted adapter that
 * breaks the rule it asserts: a read that rejects under the read-only account, a reader of any
 * method that writes to the store, a reader that moves the statistics-reset time.
 * Mocks: none; the scripted harness stands in for a server.
 */
import { AssertionError } from 'node:assert'

import {
  NO_COMMON_READS,
  failureOf,
  findCase,
  readerPatchFor,
  runCase
} from '../../../test/support/case-helpers'
import { createScriptedHarness } from '../../../test/support/scripted-harness'
import { READ_ONLY_CASES } from './read-only-cases'

import type { ScriptedHarness, ScriptedOptions } from '../../../test/support/scripted-harness'
import type {
  AdminReadOutcome,
  IDatabaseAdapter,
  IDatabaseAdminReader
} from '@bymax-one/nest-database'
import type { RawDatasets, RawSlowOperations } from '@bymax-one/nest-database/shared'

/**
 * Runs one read-only case.
 *
 * @param id - The id of the case.
 * @param options - The defects and the capabilities of the scripted harness.
 * @param wrap - Replaces members of the harness.
 * @returns What the case rejected with, or `undefined`.
 */
function run(
  id: string,
  options?: ScriptedOptions,
  wrap?: Parameters<typeof runCase>[3]
): Promise<unknown> {
  return runCase(READ_ONLY_CASES, id, options, wrap)
}

/** Every reader method the case runs once, and that a reader must not use to write. */
const METHODS = [
  'readStoreSize',
  'readDatasets',
  'readSessions',
  'readAdminAccess',
  'readSlowOperationSource',
  'readServerVersion',
  'readSlowOperations',
  'readSection'
] as const

describe('READ_ONLY_CASES', () => {
  /**
   * Catalogue.
   *
   * The group holds the two read-only cases, in the order of the catalogue.
   */
  it('lists the two cases of the catalogue in order', () => {
    // Assert
    expect(READ_ONLY_CASES.map((conformanceCase) => conformanceCase.id)).toEqual([
      'read-only.reads-under-read-only-account',
      'read-only.store-and-statistics-unchanged'
    ])
    expect(Object.isFrozen(READ_ONLY_CASES)).toBe(true)
  })

  describe('read-only.reads-under-read-only-account', () => {
    const ID = 'read-only.reads-under-read-only-account'

    /**
     * Conformant adapter.
     *
     * Every supported read resolves under the read-only account.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Reads refused.
     *
     * With every common read refused, the refusals are asserted and the case passes.
     */
    it('passes when no common read is supported', async () => {
      // Act / Assert
      expect(await run(ID, { capabilities: NO_COMMON_READS })).toBeUndefined()
    })

    /**
     * The read-only adapter, and only it.
     *
     * The case builds the adapter with the read-only admin account, not the ordinary one.
     */
    it('builds one adapter, with the read-only admin account', async () => {
      // Arrange
      const built: string[] = []

      // Act
      const error = await run(ID, {}, (real) => ({
        createAdapter: (overrides): IDatabaseAdapter => {
          built.push('standard')
          return real.createAdapter(overrides)
        },
        createAdapterWithReadOnlyAdmin: (): IDatabaseAdapter => {
          built.push('read_only')
          return real.createAdapterWithReadOnlyAdmin()
        }
      }))

      // Assert
      expect(error).toBeUndefined()
      expect(built).toEqual(['read_only'])
    })

    /**
     * A read that needs write permission.
     *
     * Under the read-only account a read that rejects fails the case.
     */
    it.each(METHODS)('fails when %s rejects under the read-only account', async (method) => {
      // Arrange
      const patch = readerPatchFor(['read_only'], () => ({
        [method]: (): Promise<never> => Promise.reject(new Error('permission denied'))
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(Error)
    })

    /**
     * A read that resolves a refusal.
     *
     * A declared read refused under the read-only account fails the case.
     */
    it('fails when a declared read is refused under the read-only account', async () => {
      // Arrange
      const patch = readerPatchFor(['read_only'], () => ({
        readStoreSize: (): Promise<{ status: 'not_supported' }> =>
          Promise.resolve({ status: 'not_supported' })
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * The version is read.
     *
     * A version read that rejects under the read-only account fails the case even with every common
     * read refused.
     */
    it('reads the version under the read-only account', async () => {
      // Arrange
      const patch = readerPatchFor(['read_only'], () => ({
        readServerVersion: (): Promise<never> => Promise.reject(new Error('permission denied'))
      }))

      // Act
      const error = await run(ID, { capabilities: NO_COMMON_READS, patch })

      // Assert
      expect(error).toBeInstanceOf(Error)
    })
  })

  describe('read-only.store-and-statistics-unchanged', () => {
    const ID = 'read-only.store-and-statistics-unchanged'

    /**
     * Conformant adapter.
     *
     * The datasets and the statistics' start are the same after every reader method ran.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Reads refused.
     *
     * With every common read refused, nothing can be compared and the case passes.
     */
    it('passes when no common read is supported', async () => {
      // Act / Assert
      expect(await run(ID, { capabilities: NO_COMMON_READS })).toBeUndefined()
    })

    /**
     * A source that is not available.
     *
     * Without statistics only the datasets are compared.
     */
    it('passes when the slow-operation source is not available', async () => {
      // Act / Assert
      expect(await run(ID, { sourceState: 'source_not_installed' })).toBeUndefined()
    })

    /**
     * A reader that writes a dataset.
     *
     * Whichever method adds a dataset to the store fails the case.
     */
    it.each(METHODS)('fails when %s adds a dataset to the store', async (method) => {
      // Arrange
      const holder: { harness?: ScriptedHarness } = {}
      const patch = readerPatchFor(['standard'], (real) => {
        const read = Reflect.get(real, method) as (...args: unknown[]) => Promise<unknown>
        return {
          [method]: async (...args: unknown[]): Promise<unknown> => {
            const result = await Reflect.apply(read, real, args)
            holder.harness?.server.datasets.push({ name: `written_by_${method}`, records: 1 })
            return result
          }
        }
      })
      holder.harness = createScriptedHarness({ patch })

      // Act
      const failure = await failureOf(findCase(READ_ONLY_CASES, ID), holder.harness)

      // Assert
      expect(failure).toBeInstanceOf(AssertionError)
    })

    /**
     * A reader that resets the statistics.
     *
     * A reader that moves the statistics-reset time fails the case.
     */
    it('fails when a read changes the statistics-reset time', async () => {
      // Act
      const error = await run(ID, { readerWrites: 'since' })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A reader that writes a dataset on every read.
     *
     * The datasets of the store differ after the readers ran.
     */
    it('fails when a read adds a dataset', async () => {
      // Act
      const error = await run(ID, { readerWrites: 'dataset' })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * The limits of the comparison.
     *
     * The datasets and the operations are read with the largest limit, before and after the readers
     * ran, so the comparison covers the whole store.
     */
    it('compares the datasets and the operations at the largest limit', async () => {
      // Arrange
      const datasetLimits: number[] = []
      const operationLimits: number[] = []
      const patch = readerPatchFor(['standard'], (real) => ({
        readDatasets: (params, context): Promise<AdminReadOutcome<RawDatasets>> => {
          datasetLimits.push(params.limit)
          return real.readDatasets(params, context)
        },
        readSlowOperations: (params, context): Promise<AdminReadOutcome<RawSlowOperations>> => {
          operationLimits.push(params.limit)
          return real.readSlowOperations(params, context)
        }
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeUndefined()
      expect(datasetLimits.filter((limit) => limit === 500)).toHaveLength(2)
      expect(operationLimits.filter((limit) => limit === 500)).toHaveLength(2)
    })

    /**
     * Datasets compared by identity.
     *
     * The order of the datasets does not matter, only which exist.
     */
    it('ignores the order in which the datasets are listed', async () => {
      // Arrange
      let reads = 0
      const patch = readerPatchFor(['standard'], (real): Partial<IDatabaseAdminReader> => ({
        readDatasets: async (params, context): Promise<AdminReadOutcome<RawDatasets>> => {
          reads += 1
          const outcome = await real.readDatasets(params, context)
          return outcome.status === 'ok' && reads > 2
            ? { status: 'ok', data: { ...outcome.data, items: [...outcome.data.items].reverse() } }
            : outcome
        }
      }))

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })
  })
})
