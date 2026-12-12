/**
 * Unit tests for the admin budget cases of the conformance kit.
 *
 * Layer: unit.
 * Goal: each case resolves on a conformant scripted adapter and fails on a scripted adapter that
 * breaks the rule it asserts: a read that takes an application connection, a pool that opens
 * beyond its budget, a connection that is not held.
 * Mocks: none; the scripted harness stands in for a server. Jest spies record what a case asks of
 * the harness and of the reader.
 */
import { AssertionError } from 'node:assert'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  NO_COMMON_READS,
  failureOf,
  findCase,
  readerPatchFor,
  runCase
} from '../../../test/support/case-helpers'
import { createScriptedHarness } from '../../../test/support/scripted-harness'
import { ADMIN_BUDGET_CASES } from './admin-budget-cases'

import type { ScriptedOptions } from '../../../test/support/scripted-harness'
import type {
  AdminReadOutcome,
  DatabaseReadContext,
  IDatabaseAdapter
} from '@bymax-one/nest-database'
import type { StoreSize } from '@bymax-one/nest-database/shared'
import type { AdapterConformanceHarness } from '@bymax-one/nest-database/testing'

/**
 * Runs one admin budget case.
 *
 * @param id - The id of the case.
 * @param options - The defects and the capabilities of the scripted harness.
 * @returns What the case rejected with, or `undefined`.
 */
function run(id: string, options?: ScriptedOptions): Promise<unknown> {
  return runCase(ADMIN_BUDGET_CASES, id, options)
}

/** A refusal every read can resolve. */
const NOT_SUPPORTED = { status: 'not_supported' } as const

describe('ADMIN_BUDGET_CASES', () => {
  /**
   * Catalogue.
   *
   * The group holds the three admin budget cases, in the order of the catalogue.
   */
  it('lists the three cases of the catalogue in order', () => {
    // Assert
    expect(ADMIN_BUDGET_CASES.map((conformanceCase) => conformanceCase.id)).toEqual([
      'admin-budget.reads-with-application-pool-held',
      'admin-budget.application-in-use-unchanged',
      'admin-budget.admin-pool-bounded'
    ])
    expect(Object.isFrozen(ADMIN_BUDGET_CASES)).toBe(true)
  })

  describe('admin-budget.reads-with-application-pool-held', () => {
    const ID = 'admin-budget.reads-with-application-pool-held'

    /**
     * Conformant adapter.
     *
     * Every supported read resolves while the only application connection is held.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Capabilities that refuse every common read.
     *
     * The version and the sections are still read, and the case passes.
     */
    it('passes when no common read is supported', async () => {
      // Act / Assert
      expect(await run(ID, { capabilities: NO_COMMON_READS })).toBeUndefined()
    })

    /**
     * Budget and hold.
     *
     * The case asks for an application pool of one connection and a short wait, so a read that
     * takes an application connection is refused quickly; and it holds that connection.
     */
    it('asks for one application connection and a short acquire timeout, and holds it', async () => {
      // Arrange
      const harness = createScriptedHarness()
      const created: unknown[] = []
      let held = 0
      const wrapped: AdapterConformanceHarness = {
        ...harness,
        createAdapter: (overrides) => {
          created.push(overrides)
          return harness.createAdapter(overrides)
        },
        holdConnection: (adapter) => {
          held += 1
          return harness.holdConnection(adapter)
        }
      }

      // Act
      const error = await failureOf(findCase(ADMIN_BUDGET_CASES, ID), wrapped)

      // Assert
      expect(error).toBeUndefined()
      expect(created).toEqual([{ poolMax: 1, acquireTimeoutMs: 100 }])
      expect(held).toBe(1)
    })

    /**
     * Read on the application pool.
     *
     * A read that takes an application connection is refused while it is held, and that fails
     * the case.
     */
    it('fails when a read takes an application connection', async () => {
      // Act
      const error = await run(ID, { isReaderUsingApplicationPool: true })

      // Assert
      expect(error).toBeInstanceOf(DatabaseException)
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_BUSY)
    })

    /**
     * A hold that holds nothing.
     *
     * If the harness does not take the connection, the case proves nothing, so it fails.
     */
    it('fails when the connection is not actually held', async () => {
      // Act
      const error = await run(ID, {
        harness: { holdConnection: () => Promise.resolve(() => Promise.resolve()) }
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Each supported read.
     *
     * Every method that is supported is called; a rejection of any one fails the case.
     */
    it.each([
      'readStoreSize',
      'readDatasets',
      'readSessions',
      'readAdminAccess',
      'readSlowOperationSource',
      'readServerVersion',
      'readSlowOperations',
      'readSection'
    ] as const)('fails when %s rejects', async (method) => {
      // Arrange
      const patch = readerPatchFor(['standard'], () => ({
        [method]: (): Promise<never> => Promise.reject(new Error('refused'))
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(Error)
    })
  })

  describe('admin-budget.application-in-use-unchanged', () => {
    const ID = 'admin-budget.application-in-use-unchanged'

    /**
     * Conformant adapter.
     *
     * The application pool's `inUse` is the same before, during and after every read.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Read on the application pool.
     *
     * A read that takes an application connection moves `inUse` while it runs.
     */
    it('fails when a read takes an application connection while it runs', async () => {
      // Act
      const error = await run(ID, { isReaderUsingApplicationPool: true })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Connection kept after the read.
     *
     * A read that leaves an application connection in use fails the case when it is over.
     */
    it('fails when a read leaves an application connection in use', async () => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (base) => {
        let isLeaking = false
        return {
          poolSnapshot: (): ReturnType<IDatabaseAdapter['poolSnapshot']> => {
            const snapshot = base.poolSnapshot()
            return isLeaking
              ? { ...snapshot, application: { ...snapshot.application, inUse: 1 } }
              : snapshot
          },
          admin: () => ({
            ...base.admin(),
            readStoreSize: async (
              context: DatabaseReadContext
            ): Promise<AdminReadOutcome<StoreSize>> => {
              const outcome = await base.admin().readStoreSize(context)
              isLeaking = true
              return outcome
            }
          })
        }
      }

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * The sampler sees the pool before the read.
     *
     * Reads are made while the pool is at rest; the figure compared is the one at rest.
     */
    it('compares with the figure before the read, not with zero', async () => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (base) => ({
        poolSnapshot: (): ReturnType<IDatabaseAdapter['poolSnapshot']> => {
          const snapshot = base.poolSnapshot()
          return { ...snapshot, application: { ...snapshot.application, inUse: 2 } }
        }
      })

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })
  })

  describe('admin-budget.admin-pool-bounded', () => {
    const ID = 'admin-budget.admin-pool-bounded'

    /**
     * Conformant adapter.
     *
     * The admin pool never opens more sessions than its budget while concurrent reads run.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Pool above its budget.
     *
     * An admin pool that opens a session per concurrent read fails the case.
     */
    it('fails when the admin pool opens more sessions than its budget', async () => {
      // Act
      const error = await run(ID, { isAdminLimitIgnored: true })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Budget read from the description.
     *
     * The budget is `describe().adminMaxConnections`, not a number of the case.
     */
    it('takes the budget from the adapter description', async () => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (base) => ({
        describe: () => ({ ...base.describe(), adminMaxConnections: 1 })
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Four reads per connection of the budget.
     *
     * With a budget of three, twelve concurrent reads are made of each supported read.
     */
    it('makes four concurrent reads per connection of the budget', async () => {
      // Arrange
      let calls = 0
      const patch: NonNullable<ScriptedOptions['patch']> = (base) => ({
        describe: () => ({ ...base.describe(), adminMaxConnections: 3 }),
        admin: () => ({
          ...base.admin(),
          readStoreSize: (context: DatabaseReadContext): Promise<AdminReadOutcome<StoreSize>> => {
            calls += 1
            return base.admin().readStoreSize(context)
          }
        })
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeUndefined()
      expect(calls).toBe(12)
    })

    /**
     * A busy refusal.
     *
     * A read refused with `database.admin_busy` is allowed: the pool is bounded, not unbounded.
     */
    it('accepts a refusal with database.admin_busy', async () => {
      // Act / Assert
      expect(await run(ID, { isAdminAlwaysBusy: true })).toBeUndefined()
    })

    /**
     * Any other rejection.
     *
     * A read that rejects with another error fails the case.
     */
    it.each([
      ['another database code', new DatabaseException(DATABASE_ERROR_CODES.NOT_READY)],
      ['a plain error', new Error('broken')]
    ])('fails when a read rejects with %s', async (_label, rejection) => {
      // Arrange
      const patch = readerPatchFor(['standard'], () => ({
        readStoreSize: (): Promise<never> => Promise.reject(rejection)
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Reads that resolve.
     *
     * Only a rejection is checked: a read that resolves is not required to be an `ok`.
     */
    it('passes when the reads resolve a refusal', async () => {
      // Arrange
      const patch = readerPatchFor(['standard'], () => ({
        readStoreSize: (): Promise<typeof NOT_SUPPORTED> => Promise.resolve(NOT_SUPPORTED)
      }))

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })
  })
})
