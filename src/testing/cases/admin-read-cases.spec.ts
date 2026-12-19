/**
 * Unit tests for the capability, dataset and session admin read cases of the conformance kit.
 *
 * Layer: unit.
 * Goal: each case resolves on a conformant scripted adapter, asserts the refusal when its capability
 * is `false`, and fails on a scripted adapter that breaks the rule it asserts: a refusal of a
 * declared read, a list that is too long, a scan that is truncated, a seeded dataset that is
 * missing, an order that changes, a session count that is zero.
 * Mocks: none; the scripted harness stands in for a server. Jest spies record the parameters of the
 * reads and what the case asks of the harness.
 */
import { AssertionError } from 'node:assert'

import {
  NO_COMMON_READS,
  mapOutcome,
  readerPatchFor,
  runCase
} from '../../../test/support/case-helpers'
import { ADMIN_READ_CASES } from './admin-read-cases'

import type { ScriptedOptions } from '../../../test/support/scripted-harness'
import type { AdminReadOutcome } from '@bymax-one/nest-database'
import type { DatasetStats, RawDatasets, RawSessions } from '@bymax-one/nest-database/shared'

/**
 * Runs one admin read case.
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
  return runCase(ADMIN_READ_CASES, id, options, wrap)
}

/** Both kinds of adapter a case may build. */
const BOTH = ['standard', 'read_only'] as const

/** What a dataset looks like in the tests that make a list longer or shorter. */
const DATASET: DatasetStats = {
  namespace: 'public',
  name: 'filler',
  kind: 'table',
  totalBytes: 10,
  dataBytes: 6,
  indexBytes: 4,
  recordEstimate: 1
}

/**
 * Builds a patch that changes the datasets every adapter returns, past the fake's own bound.
 *
 * @param change - Builds the items a flawed adapter returns from the ones a conformant one does.
 * @param flags - Replaces `isScanTruncated` when given.
 * @returns A patch for the scripted harness.
 */
function datasetsPatch(
  change: (items: readonly DatasetStats[], limit: number) => readonly DatasetStats[],
  flags: { isScanTruncated?: boolean } = {}
): NonNullable<ScriptedOptions['patch']> {
  return readerPatchFor(BOTH, (real) => ({
    readDatasets: (params, context) =>
      mapOutcome(real.readDatasets(params, context), (data) => ({
        items: change(data.items, params.limit),
        isScanTruncated: flags.isScanTruncated ?? data.isScanTruncated
      }))
  }))
}

/**
 * Builds a patch that changes the sessions every adapter returns.
 *
 * @param change - Builds the sessions a flawed adapter returns from the ones a conformant one does.
 * @returns A patch for the scripted harness.
 */
function sessionsPatch(
  change: (sessions: RawSessions) => RawSessions
): NonNullable<ScriptedOptions['patch']> {
  return readerPatchFor(BOTH, (real) => ({
    readSessions: (params, context) => mapOutcome(real.readSessions(params, context), change)
  }))
}

/**
 * Builds a patch that makes a method resolve what a test chooses.
 *
 * @param method - The reader method.
 * @param outcome - What it resolves.
 * @returns A patch for the scripted harness.
 */
function resolving(
  method:
    'readStoreSize' | 'readDatasets' | 'readSessions' | 'readAdminAccess' | 'readSlowOperations',
  outcome: unknown
): NonNullable<ScriptedOptions['patch']> {
  return readerPatchFor(BOTH, () => ({ [method]: () => Promise.resolve(outcome) }))
}

describe('ADMIN_READ_CASES', () => {
  /**
   * Catalogue.
   *
   * The group holds the thirteen admin read cases, in the order of the catalogue.
   */
  it('lists the thirteen cases of the catalogue in order', () => {
    // Assert
    expect(ADMIN_READ_CASES.map((conformanceCase) => conformanceCase.id)).toEqual([
      'admin-reads.capabilities-honoured',
      'admin-reads.datasets-bounded',
      'admin-reads.datasets-stable-order',
      'admin-reads.sessions-include-self',
      'admin-reads.slow-operations-recorded',
      'admin-reads.text-within-cap',
      'admin-reads.inline-constant-withheld',
      'admin-reads.withheld-reason-consistent',
      'admin-reads.session-clients-bounded',
      'admin-reads.admin-access-shape',
      'admin-reads.server-version-stable',
      'admin-reads.timeout-frees-connection',
      'admin-reads.pre-aborted-signal'
    ])
    expect(Object.isFrozen(ADMIN_READ_CASES)).toBe(true)
  })

  describe('every case with its common reads refused', () => {
    /**
     * A refusal is a pass.
     *
     * An adapter that declares no common read and resolves `not_supported` for each passes every
     * case; none is skipped, and none needs data the server cannot give.
     */
    it.each(ADMIN_READ_CASES.map((conformanceCase) => conformanceCase.id))(
      'case %# passes when no common read is supported',
      async (id) => {
        // Act / Assert
        expect(await run(id, { capabilities: NO_COMMON_READS })).toBeUndefined()
      }
    )

    /**
     * No operation is run without a source to record it.
     *
     * With slow operations refused, the cases that run an operation return at the first read.
     */
    it.each(['admin-reads.slow-operations-recorded', 'admin-reads.inline-constant-withheld'])(
      '%s runs no operation when slow operations are refused',
      async (id) => {
        // Arrange
        const runs: string[] = []

        // Act
        const error = await run(id, { capabilities: NO_COMMON_READS }, (real) => ({
          runRecordedOperation: (adapter, marker): Promise<void> => {
            runs.push(marker)
            return real.runRecordedOperation(adapter, marker)
          },
          runOperationWithInlineConstant: (adapter, marker): Promise<void> => {
            runs.push(marker)
            return real.runOperationWithInlineConstant(adapter, marker)
          }
        }))

        // Assert
        expect(error).toBeUndefined()
        expect(runs).toEqual([])
      }
    )
  })

  describe('admin-reads.capabilities-honoured', () => {
    const ID = 'admin-reads.capabilities-honoured'

    /**
     * Conformant adapter.
     *
     * Each declared common read resolves `ok` with the declared shape.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * A declared read that is refused.
     *
     * Each of the five common reads fails the case when its capability is `true` and it resolves
     * `not_supported`.
     */
    it.each([
      'readStoreSize',
      'readDatasets',
      'readSessions',
      'readAdminAccess',
      'readSlowOperations'
    ] as const)('fails when %s is declared and refused', async (method) => {
      // Act
      const error = await run(ID, { patch: resolving(method, { status: 'not_supported' }) })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * An undeclared read that answers.
     *
     * Each of the five common reads fails the case when its capability is `false` and it resolves
     * data.
     */
    it.each([
      'readStoreSize',
      'readDatasets',
      'readSessions',
      'readAdminAccess',
      'readSlowOperations'
    ] as const)('fails when %s is not declared and answers', async (method) => {
      // Act
      const error = await run(ID, {
        capabilities: NO_COMMON_READS,
        patch: resolving(method, { status: 'ok', data: {} })
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A declared read of the wrong shape.
     *
     * The data is checked against the shape of the read model.
     */
    it('fails when a declared read resolves data of the wrong shape', async () => {
      // Act
      const error = await run(ID, { patch: resolving('readStoreSize', { status: 'ok', data: {} }) })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('admin-reads.datasets-bounded', () => {
    const ID = 'admin-reads.datasets-bounded'

    /**
     * Conformant adapter.
     *
     * Every list is at most `limit + 1` long, the scan is complete and the seeded datasets are in it.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Seeding.
     *
     * Two datasets are seeded, of one and of two records, before the first read.
     */
    it('seeds two datasets of one and two records', async () => {
      // Arrange
      const seeded: number[] = []

      // Act
      const error = await run(ID, {}, (real) => ({
        seedDataset: (records): Promise<string> => {
          seeded.push(records)
          return real.seedDataset(records)
        }
      }))

      // Assert
      expect(error).toBeUndefined()
      expect(seeded).toEqual([1, 2])
    })

    /**
     * Parameters.
     *
     * Every sort key the adapter declares is read at the smallest and at the largest limit.
     */
    it('reads every declared sort key at both extremes of the limit', async () => {
      // Arrange
      const calls: { limit: number; sortBy: string }[] = []
      const patch = readerPatchFor(BOTH, (real) => ({
        readDatasets: (params, context): Promise<AdminReadOutcome<RawDatasets>> => {
          calls.push({ limit: params.limit, sortBy: params.sortBy })
          return real.readDatasets(params, context)
        }
      }))

      // Act
      const error = await run(ID, {
        capabilities: { datasetSortKeys: ['total_bytes', 'record_estimate'] },
        patch
      })

      // Assert
      expect(error).toBeUndefined()
      expect(calls).toEqual([
        { limit: 1, sortBy: 'total_bytes' },
        { limit: 500, sortBy: 'total_bytes' },
        { limit: 1, sortBy: 'record_estimate' },
        { limit: 500, sortBy: 'record_estimate' }
      ])
    })

    /**
     * A list that is two too long.
     *
     * `limit + 1` items are allowed (the conformant adapter returns exactly that at the smallest
     * limit); one more fails.
     */
    it('fails when a list holds limit + 2 items', async () => {
      // Arrange
      const patch = datasetsPatch((_items, limit) =>
        Array.from({ length: limit + 2 }, (_unused, index) => ({
          ...DATASET,
          name: `filler_${String(index)}`
        }))
      )

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A list as long as the limit.
     *
     * A list of exactly `limit` items is the whole store, so a seeded dataset that is not in it is
     * missing.
     */
    it('fails when a list as long as the limit lacks the seeded datasets', async () => {
      // Arrange
      const patch = datasetsPatch((_items, limit) =>
        Array.from({ length: limit }, (_unused, index) => ({
          ...DATASET,
          name: `filler_${String(index)}`
        }))
      )

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A scan that stopped early.
     *
     * `isScanTruncated: true` on the harness's store fails the case.
     */
    it('fails when the scan is truncated', async () => {
      // Act
      const error = await run(ID, {
        patch: datasetsPatch((items) => items, { isScanTruncated: true })
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A seeded dataset that is missing.
     *
     * When the list is shorter than the limit, it is the whole store: the seeded datasets are in it.
     */
    it('fails when a seeded dataset is missing from a list shorter than the limit', async () => {
      // Act
      const error = await run(ID, {
        patch: datasetsPatch((items) => items.filter((item) => !item.name.startsWith('seeded_')))
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A figure that is not declared.
     *
     * A figure the capabilities do not report is `null`, and a `0` fails the case.
     */
    it('fails when a figure that is not declared is a number', async () => {
      // Act
      const error = await run(ID, {
        capabilities: {
          datasetFigures: { dataBytes: false, indexBytes: true, recordEstimate: true }
        }
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A negative figure.
     *
     * No figure is negative.
     */
    it('fails when a figure is negative', async () => {
      // Act
      const error = await run(ID, {
        patch: datasetsPatch((items) => items.map((item) => ({ ...item, totalBytes: -1 })))
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('admin-reads.datasets-stable-order', () => {
    const ID = 'admin-reads.datasets-stable-order'

    /**
     * Conformant adapter.
     *
     * Two reads of an unchanged store return the same order for every sort key.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(
        await run(ID, { capabilities: { datasetSortKeys: ['total_bytes', 'record_estimate'] } })
      ).toBeUndefined()
    })

    /**
     * Seeding.
     *
     * Two datasets are seeded so that an order exists to be unstable.
     */
    it('seeds two datasets of one and two records', async () => {
      // Arrange
      const seeded: number[] = []

      // Act
      const error = await run(ID, {}, (real) => ({
        seedDataset: (records): Promise<string> => {
          seeded.push(records)
          return real.seedDataset(records)
        }
      }))

      // Assert
      expect(error).toBeUndefined()
      expect(seeded).toEqual([1, 2])
    })

    /**
     * An order that changes.
     *
     * An adapter that returns the datasets in another order the second time fails.
     */
    it('fails when the second read returns another order', async () => {
      // Arrange
      let reads = 0
      const patch = datasetsPatch((items) => {
        reads += 1
        return reads % 2 === 0 ? [...items].reverse() : items
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * An order that changes for a later sort key.
     *
     * Every declared sort key is checked, not only the first.
     */
    it('fails when only the second sort key is unstable', async () => {
      // Arrange
      const seen = new Map<string, number>()
      const patch = readerPatchFor(BOTH, (real) => ({
        readDatasets: (params, context): Promise<AdminReadOutcome<RawDatasets>> =>
          mapOutcome(real.readDatasets(params, context), (data) => {
            const count = (seen.get(params.sortBy) ?? 0) + 1
            seen.set(params.sortBy, count)
            return params.sortBy === 'record_estimate' && count % 2 === 0
              ? { ...data, items: [...data.items].reverse() }
              : data
          })
      }))

      // Act
      const error = await run(ID, {
        capabilities: { datasetSortKeys: ['total_bytes', 'record_estimate'] },
        patch
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Same names in another namespace.
     *
     * The identity of a dataset is its namespace and its name together.
     */
    it('fails when only the namespace order changes', async () => {
      // Arrange
      let reads = 0
      const patch = datasetsPatch((items) => {
        reads += 1
        return items.map((item, index) => ({
          ...item,
          name: 'same',
          namespace: `schema_${String(reads % 2 === 0 ? items.length - index : index)}`
        }))
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('admin-reads.sessions-include-self', () => {
    const ID = 'admin-reads.sessions-include-self'

    /**
     * Conformant adapter.
     *
     * The read reports the session it uses.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * No session at all.
     *
     * A total of zero cannot include the session the read uses.
     */
    it('fails when the total is zero', async () => {
      // Act
      const error = await run(ID, {
        patch: sessionsPatch((sessions) => ({ ...sessions, total: 0 }))
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * No session in any state.
     *
     * A total of one with every state at zero reports no session.
     */
    it('fails when every state count is zero', async () => {
      // Arrange
      const patch = sessionsPatch((sessions) => ({
        ...sessions,
        total: 1,
        byState: sessions.byState.map((entry) => ({ ...entry, count: 0 }))
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A state that is not declared.
     *
     * Only the states of `sessionStates` are listed.
     */
    it('fails when a state that is not declared is listed', async () => {
      // Arrange
      const patch = sessionsPatch((sessions) => ({
        ...sessions,
        byState: [...sessions.byState, { state: 'idle', count: 1 }]
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * One state is enough.
     *
     * A single session in any one state satisfies the case.
     */
    it('passes when the one session is in a single state', async () => {
      // Arrange
      const patch = sessionsPatch((sessions) => ({
        ...sessions,
        total: 1,
        byState: sessions.byState.map((entry, index) => ({ ...entry, count: index === 0 ? 1 : 0 }))
      }))

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })
  })
})
