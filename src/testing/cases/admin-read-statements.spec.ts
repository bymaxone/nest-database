/**
 * Unit tests for the slow-operation admin read cases of the conformance kit.
 *
 * Layer: unit.
 * Goal: each case resolves on a conformant scripted adapter, ends at the first read when the source
 * is not available, and fails on a scripted adapter that breaks the rule it asserts: an operation
 * that is not recorded, a text that holds the marker, a text longer than the cap, a withheld text
 * with no reason.
 * Mocks: none; the scripted harness stands in for a server. Jest spies record what the case asks
 * of the harness and of the reader.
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
import type { RawSlowOperations } from '@bymax-one/nest-database/shared'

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

/** An operation as the tests that add one write it. */
const ITEM: RawSlowOperations['items'][number] = {
  id: 'added',
  text: 'select 1',
  isTextTruncated: false,
  textWithheldReason: null,
  calls: 1,
  totalTimeMs: 1,
  meanTimeMs: 1,
  records: null,
  target: null
}

/** The marker a case passed to the harness, with how many times. */
interface Runs {
  markers: string[]
}

/**
 * Builds a patch that changes the slow operations every adapter returns, past the fake's bound.
 *
 * @param change - Builds the result a flawed adapter returns from the one a conformant one does.
 * @returns A patch for the scripted harness.
 */
function operationsPatch(
  change: (
    operations: RawSlowOperations,
    params: { limit: number; textMaxLength: number }
  ) => RawSlowOperations
): NonNullable<ScriptedOptions['patch']> {
  return readerPatchFor(['standard', 'read_only'], (real) => ({
    readSlowOperations: (params, context): Promise<AdminReadOutcome<RawSlowOperations>> =>
      mapOutcome(real.readSlowOperations(params, context), (data) => change(data, params))
  }))
}

/**
 * Builds the wrapping of the harness that records every marker the operations run with.
 *
 * @param runs - Filled as the case runs operations.
 * @param effect - Decides how many of the runs reach the real harness; all by default.
 * @returns The wrapping `runCase` takes.
 */
function recordingRuns(
  runs: Runs,
  effect: (index: number) => boolean = () => true
): NonNullable<Parameters<typeof runCase>[3]> {
  return (real) => ({
    runRecordedOperation: (adapter, marker): Promise<void> => {
      runs.markers.push(marker)
      return effect(runs.markers.length - 1)
        ? real.runRecordedOperation(adapter, marker)
        : Promise.resolve()
    },
    runOperationWithInlineConstant: (adapter, marker): Promise<void> => {
      runs.markers.push(marker)
      return effect(runs.markers.length - 1)
        ? real.runOperationWithInlineConstant(adapter, marker)
        : Promise.resolve()
    }
  })
}

/** What a marker looks like: a prefix and 32 hexadecimal digits. */
const MARKER_PATTERN = /^conformance_[0-9a-f]{32}$/

/** The source is installed but its statistics are not available. */
const UNAVAILABLE: ScriptedOptions = { sourceState: 'source_not_installed' }

describe('the slow-operation admin read cases', () => {
  describe('admin-reads.slow-operations-recorded', () => {
    const ID = 'admin-reads.slow-operations-recorded'

    /**
     * Conformant adapter.
     *
     * The recorded operation grows the figures and its parameter is not in any text.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Source that is not available.
     *
     * The read resolves `not_available` with the source's state as the reason, and the case ends
     * before it runs an operation.
     */
    it('ends at the first read when the source is not available', async () => {
      // Arrange
      const runs: Runs = { markers: [] }

      // Act
      const error = await run(ID, UNAVAILABLE, recordingRuns(runs))

      // Assert
      expect(error).toBeUndefined()
      expect(runs.markers).toEqual([])
    })

    /**
     * The operation and its marker.
     *
     * The operation runs three times with one fresh marker; the reads ask for the largest limit.
     */
    it('runs the operation three times with one fresh marker and reads the largest limit', async () => {
      // Arrange
      const runs: Runs = { markers: [] }
      const limits: number[] = []
      const patch = operationsPatch((operations, params) => {
        limits.push(params.limit)
        return operations
      })

      // Act
      const error = await run(ID, { patch }, recordingRuns(runs))

      // Assert
      expect(error).toBeUndefined()
      expect(runs.markers).toHaveLength(3)
      expect(new Set(runs.markers).size).toBe(1)
      expect(runs.markers[0]).toMatch(MARKER_PATTERN)
      expect(limits).toEqual([500, 500])
    })

    /**
     * A marker that is fresh.
     *
     * Two runs of the case use two markers.
     */
    it('uses a different marker on every run', async () => {
      // Arrange
      const first: Runs = { markers: [] }
      const second: Runs = { markers: [] }

      // Act
      await run(ID, {}, recordingRuns(first))
      await run(ID, {}, recordingRuns(second))

      // Assert
      expect(first.markers[0]).not.toBe(second.markers[0])
    })

    /**
     * An operation that is not recorded.
     *
     * With no growth, there is no item for it.
     */
    it('fails when the operation is not recorded', async () => {
      // Act
      const error = await run(
        ID,
        {},
        recordingRuns({ markers: [] }, () => false)
      )

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * An operation recorded too few times.
     *
     * Two executions do not stand out from the reader's own statements.
     */
    it('fails when only two executions are recorded', async () => {
      // Act
      const error = await run(
        ID,
        {},
        recordingRuns({ markers: [] }, (index) => index < 2)
      )

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * The parameter in the text.
     *
     * A text that holds the value passed as a parameter fails the case.
     */
    it('fails when a text holds the marker', async () => {
      // Arrange
      const runs: Runs = { markers: [] }
      const patch = operationsPatch((operations) => ({
        ...operations,
        items: [...operations.items, { ...ITEM, text: `select ${runs.markers[0] ?? 'none'}` }]
      }))

      // Act
      const error = await run(ID, { patch }, recordingRuns(runs))

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('admin-reads.text-within-cap', () => {
    const ID = 'admin-reads.text-within-cap'

    /**
     * Conformant adapter.
     *
     * The conformant adapter returns `textMaxLength + 1` units of a long text, which is allowed.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Source that is not available.
     *
     * The case ends at the first read.
     */
    it('passes when the source is not available', async () => {
      // Act / Assert
      expect(await run(ID, UNAVAILABLE)).toBeUndefined()
    })

    /**
     * The caps and the operation.
     *
     * One operation is run, then the caps 0, 16 and 10 000 are read.
     */
    it('runs one operation and reads the caps 0, 16 and 10000', async () => {
      // Arrange
      const runs: Runs = { markers: [] }
      const caps: number[] = []
      const patch = operationsPatch((operations, params) => {
        caps.push(params.textMaxLength)
        return operations
      })

      // Act
      const error = await run(ID, { patch }, recordingRuns(runs))

      // Assert
      expect(error).toBeUndefined()
      expect(runs.markers).toHaveLength(1)
      expect(runs.markers[0]).toMatch(MARKER_PATTERN)
      expect(caps).toEqual([0, 16, 10_000])
    })

    /**
     * A text that is too long.
     *
     * At each cap, a text two units longer than the cap fails the case.
     */
    it.each([0, 16, 10_000])(
      'fails when a text is two units longer than the cap %s',
      async (cap) => {
        // Arrange
        const patch = operationsPatch((operations, params) =>
          params.textMaxLength === cap
            ? {
                ...operations,
                items: [...operations.items, { ...ITEM, text: 'x'.repeat(cap + 2) }]
              }
            : operations
        )

        // Act
        const error = await run(ID, { patch })

        // Assert
        expect(error).toBeInstanceOf(AssertionError)
      }
    )

    /**
     * A text that is one unit longer.
     *
     * `textMaxLength + 1` units is the bound, so it passes.
     */
    it.each([0, 16, 10_000])('accepts a text one unit longer than the cap %s', async (cap) => {
      // Arrange
      const patch = operationsPatch((operations, params) =>
        params.textMaxLength === cap
          ? { ...operations, items: [...operations.items, { ...ITEM, text: 'x'.repeat(cap + 1) }] }
          : operations
      )

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })
  })

  describe('admin-reads.inline-constant-withheld', () => {
    const ID = 'admin-reads.inline-constant-withheld'

    /**
     * Conformant adapter.
     *
     * The inline constant is withheld and the item keeps its figures.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Source that is not available.
     *
     * The case ends before it runs an operation.
     */
    it('ends at the first read when the source is not available', async () => {
      // Arrange
      const runs: Runs = { markers: [] }

      // Act
      const error = await run(ID, UNAVAILABLE, recordingRuns(runs))

      // Assert
      expect(error).toBeUndefined()
      expect(runs.markers).toEqual([])
    })

    /**
     * The operation and its marker.
     *
     * The operation runs three times with one fresh marker; the reads ask for the largest limit.
     */
    it('runs the operation three times with one fresh marker and reads the largest limit', async () => {
      // Arrange
      const runs: Runs = { markers: [] }
      const limits: number[] = []
      const patch = operationsPatch((operations, params) => {
        limits.push(params.limit)
        return operations
      })

      // Act
      const error = await run(ID, { patch }, recordingRuns(runs))

      // Assert
      expect(error).toBeUndefined()
      expect(runs.markers).toHaveLength(3)
      expect(new Set(runs.markers).size).toBe(1)
      expect(runs.markers[0]).toMatch(MARKER_PATTERN)
      expect(limits).toEqual([500, 500])
    })

    /**
     * The value in the text.
     *
     * A text that holds the inline constant fails the case.
     */
    it('fails when a text holds the marker', async () => {
      // Arrange
      const runs: Runs = { markers: [] }
      const patch = operationsPatch((operations) => ({
        ...operations,
        items: [
          ...operations.items,
          { ...ITEM, text: `where tag = '${runs.markers[0] ?? 'none'}'` }
        ]
      }))

      // Act
      const error = await run(ID, { patch }, recordingRuns(runs))

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * An item that is dropped.
     *
     * An adapter that hides the whole item because of the constant does not keep its figures.
     */
    it('fails when the operation does not appear at all', async () => {
      // Act
      const error = await run(
        ID,
        {},
        recordingRuns({ markers: [] }, () => false)
      )

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('admin-reads.withheld-reason-consistent', () => {
    const ID = 'admin-reads.withheld-reason-consistent'

    /**
     * Conformant adapter.
     *
     * Withheld texts have a reason and the others have none.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Source that is not available.
     *
     * The case ends at the first read.
     */
    it('passes when the source is not available', async () => {
      // Act / Assert
      expect(await run(ID, UNAVAILABLE)).toBeUndefined()
    })

    /**
     * The operation.
     *
     * One operation with an inline constant is run, so that a withheld text exists.
     */
    it('runs one operation with an inline constant', async () => {
      // Arrange
      const runs: Runs = { markers: [] }

      // Act
      const error = await run(ID, {}, recordingRuns(runs))

      // Assert
      expect(error).toBeUndefined()
      expect(runs.markers).toHaveLength(1)
      expect(runs.markers[0]).toMatch(MARKER_PATTERN)
    })

    /**
     * The limit.
     *
     * The operations are read with the largest limit the options accept, so none is cut off.
     */
    it('reads the largest limit', async () => {
      // Arrange
      const limits: number[] = []
      const patch = operationsPatch((operations, params) => {
        limits.push(params.limit)
        return operations
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeUndefined()
      expect(limits).toEqual([500])
    })

    /**
     * Every reason of the closed set.
     *
     * A withheld text with any of the four reasons passes.
     */
    it.each(['server_withheld', 'not_recorded', 'possible_literal', 'sensitive_pattern'] as const)(
      'accepts a withheld text with the reason %s',
      async (reason) => {
        // Arrange
        const patch = operationsPatch((operations) => ({
          ...operations,
          items: [...operations.items, { ...ITEM, text: null, textWithheldReason: reason }]
        }))

        // Act / Assert
        expect(await run(ID, { patch })).toBeUndefined()
      }
    )

    /**
     * Inconsistent items.
     *
     * A withheld text with no reason, a truncated withheld text and a present text with a reason all
     * fail.
     */
    it.each([
      ['a withheld text with no reason', { text: null, textWithheldReason: null }],
      [
        'a withheld text that is truncated',
        { text: null, textWithheldReason: 'not_recorded', isTextTruncated: true }
      ],
      ['a present text with a reason', { text: 'select 1', textWithheldReason: 'not_recorded' }]
    ] as const)('fails with %s', async (_label, change) => {
      // Arrange
      const patch = operationsPatch((operations) => ({
        ...operations,
        items: [...operations.items, { ...ITEM, ...change }]
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * With slow operations refused.
     *
     * No operation is run and the case passes on the refusal.
     */
    it('passes with every common read refused', async () => {
      // Act / Assert
      expect(await run(ID, { capabilities: NO_COMMON_READS })).toBeUndefined()
    })
  })
})
