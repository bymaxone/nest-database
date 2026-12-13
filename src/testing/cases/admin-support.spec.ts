/**
 * Unit tests for what the admin cases share.
 *
 * Layer: unit.
 * Goal: an adapter is opened for a function and closed after it, also when it fails; the growth of
 * the executions is the sum of the positive growth item by item; a marker in any text is found;
 * the readers run every method once and fail on a method that breaks its declaration.
 * Mocks: the fake adapter scripts the outcomes; `jest.fn` records the calls.
 */
import { AssertionError } from 'node:assert'

import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { NO_COMMON_READS, withReader } from '../../../test/support/case-helpers'
import {
  OPERATION_RUNS,
  assertMarkerAbsent,
  callsGrowth,
  datasetIdentities,
  readCommonReads,
  readEverything,
  withOpenAdapter
} from './admin-support'
import { openRecorded } from './support'

import type { AdminReadOutcome, DatabaseReadContext } from '@bymax-one/nest-database'
import type { RawSlowOperations } from '@bymax-one/nest-database/shared'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'

/**
 * Builds slow operations from `[id, calls]` pairs.
 *
 * @param calls - The identifier and the number of executions of each item.
 * @returns The operations, every other figure fixed.
 */
function operations(calls: readonly (readonly [string, number])[]): RawSlowOperations {
  return {
    items: calls.map(([id, count]) => ({
      id,
      text: id,
      isTextTruncated: false,
      textWithheldReason: null,
      calls: count,
      totalTimeMs: count,
      meanTimeMs: 1,
      records: null,
      target: null
    })),
    since: null,
    evictions: null,
    hasHiddenOperations: null
  }
}

/**
 * Builds a slow-operation result whose items have the given texts.
 *
 * @param texts - One text, or `null`, per item.
 * @returns The operations.
 */
function withTexts(texts: readonly (string | null)[]): RawSlowOperations {
  const base = operations(texts.map((_text, index) => [`op-${String(index)}`, 1] as const))
  return {
    ...base,
    items: base.items.map((item, index) => ({ ...item, text: texts[index] ?? null }))
  }
}

describe('OPERATION_RUNS', () => {
  /**
   * The number of runs.
   *
   * Three executions stand out from the one or two of the reader's own statements.
   */
  it('is three', () => {
    // Assert
    expect(OPERATION_RUNS).toBe(3)
  })
})

describe('withOpenAdapter', () => {
  /**
   * Open for the function, closed after it.
   *
   * The function runs on an open adapter and the adapter is closed when it resolves.
   */
  it('runs the function on an open adapter and closes it afterwards', async () => {
    // Arrange
    const adapter = createFakeAdapter()
    const run = jest.fn((open: typeof adapter) => {
      expect(() => open.handle()).not.toThrow()
      return Promise.resolve('result')
    })

    // Act
    const result = await withOpenAdapter(adapter, run)

    // Assert
    expect(result).toBe('result')
    expect(run).toHaveBeenCalledWith(adapter)
    expect(() => adapter.handle()).toThrow()
  })

  /**
   * Closed after a failure.
   *
   * A function that rejects still leaves the adapter closed, and its rejection is not hidden.
   */
  it('closes the adapter and rethrows when the function fails', async () => {
    // Arrange
    const adapter = createFakeAdapter()

    // Act
    const outcome = withOpenAdapter(adapter, () => Promise.reject(new Error('function failed')))

    // Assert
    await expect(outcome).rejects.toThrow('function failed')
    expect(() => adapter.handle()).toThrow()
  })

  /**
   * Opened before the function.
   *
   * An adapter that fails to open is still closed, and the failure is reported.
   */
  it('closes an adapter that fails to open', async () => {
    // Arrange
    const adapter = createFakeAdapter({ open: () => Promise.reject(new Error('open failed')) })
    const run = jest.fn(() => Promise.resolve())

    // Act
    const outcome = withOpenAdapter(adapter, run)

    // Assert
    await expect(outcome).rejects.toThrow('open failed')
    expect(run).not.toHaveBeenCalled()
  })
})

describe('datasetIdentities', () => {
  /**
   * Namespace and name.
   *
   * Each dataset is told apart by both, in the order returned.
   */
  it('joins the namespace and the name, keeping the order', () => {
    // Arrange
    const dataset = {
      kind: 'table' as const,
      totalBytes: 1,
      dataBytes: null,
      indexBytes: null,
      recordEstimate: null
    }

    // Act
    const identities = datasetIdentities({
      items: [
        { ...dataset, namespace: 'b', name: 'x' },
        { ...dataset, namespace: 'a', name: 'x' }
      ],
      isScanTruncated: false
    })

    // Assert
    expect(identities).toEqual(['b.x', 'a.x'])
  })

  /**
   * Engine without namespaces.
   *
   * The namespace is empty, and the name alone tells the datasets apart.
   */
  it('leaves the namespace empty for an engine without one', () => {
    // Arrange
    const dataset = {
      kind: 'collection' as const,
      namespace: null,
      totalBytes: 1,
      dataBytes: null,
      indexBytes: null,
      recordEstimate: null
    }

    // Act
    const identities = datasetIdentities({
      items: [{ ...dataset, name: 'x' }],
      isScanTruncated: false
    })

    // Assert
    expect(identities).toEqual(['.x'])
  })
})

describe('callsGrowth', () => {
  /**
   * Aggregated source.
   *
   * One item grew by three: the sum is three.
   */
  it('adds up the growth of one item', () => {
    // Act / Assert
    expect(callsGrowth(operations([['a', 2]]), operations([['a', 5]]))).toBe(3)
  })

  /**
   * Source that does not aggregate.
   *
   * Three new items of one call each: the sum is three.
   */
  it('counts the calls of an item that is new', () => {
    // Act / Assert
    expect(
      callsGrowth(
        operations([]),
        operations([
          ['a', 1],
          ['b', 1],
          ['c', 1]
        ])
      )
    ).toBe(3)
  })

  /**
   * Shrinking and equal items.
   *
   * An item that shrank or stayed contributes nothing, and is not subtracted from the others.
   */
  it('ignores an item that shrank or did not change', () => {
    // Arrange
    const before = operations([
      ['a', 9],
      ['b', 4],
      ['c', 1]
    ])
    const after = operations([
      ['a', 2],
      ['b', 4],
      ['c', 3]
    ])

    // Act / Assert
    expect(callsGrowth(before, after)).toBe(2)
  })

  /**
   * An item that left.
   *
   * Items only in the first read are not counted.
   */
  it('ignores an item that is only in the first read', () => {
    // Act / Assert
    expect(callsGrowth(operations([['gone', 7]]), operations([['a', 1]]))).toBe(1)
  })

  /**
   * Nothing recorded.
   *
   * Two empty reads grow by zero.
   */
  it('is zero for two empty reads', () => {
    // Act / Assert
    expect(callsGrowth(operations([]), operations([]))).toBe(0)
  })
})

describe('assertMarkerAbsent', () => {
  /**
   * Texts without the marker.
   *
   * A withheld text and a text that does not contain the marker both pass.
   */
  it('accepts texts that do not contain the marker', () => {
    // Act / Assert
    expect(() => {
      assertMarkerAbsent(withTexts([null, 'select 1', 'select $1']), 'marker_a')
    }).not.toThrow()
  })

  /**
   * Text with the marker.
   *
   * The marker anywhere in a text fails, whichever item holds it.
   */
  it.each([
    ['at the start', 'marker_a rest'],
    ['in the middle', 'where tag = marker_a and 1'],
    ['at the end', 'where tag = marker_a']
  ])('rejects a text with the marker %s', (_label, text) => {
    // Act / Assert
    expect(() => {
      assertMarkerAbsent(withTexts(['select 1', text]), 'marker_a')
    }).toThrow(AssertionError)
  })

  /**
   * No items.
   *
   * An empty result holds no text.
   */
  it('accepts a result with no item', () => {
    // Act / Assert
    expect(() => {
      assertMarkerAbsent(withTexts([]), 'marker_a')
    }).not.toThrow()
  })
})

describe('the readers', () => {
  /** The calls the counting reads receive, in order. */
  const calls: string[] = []

  /** Reads that count their calls. */
  const counted: NonNullable<FakeAdapterOptions['reads']> = {
    serverVersion: (): Promise<string> => {
      calls.push('serverVersion')
      return Promise.resolve('1.0')
    },
    section: (id): Promise<AdminReadOutcome<object>> => {
      calls.push(id)
      return Promise.resolve({ status: 'ok', data: {} })
    }
  }

  /**
   * The five common reads.
   *
   * With every capability `true` each resolves `ok` and passes; with every capability `false` each
   * is refused and passes.
   */
  it.each([
    ['true', undefined],
    ['false', NO_COMMON_READS]
  ])('readCommonReads passes with every capability %s', async (_label, capabilities) => {
    // Arrange
    const adapter = createFakeAdapter(capabilities === undefined ? {} : { capabilities })
    await openRecorded(adapter)

    // Act / Assert
    await expect(readCommonReads(adapter)).resolves.toBeUndefined()
  })

  /**
   * A refusal of a supported read.
   *
   * A reader that refuses a read its capability declares fails.
   */
  it('readCommonReads fails when a declared read is refused', async () => {
    // Arrange
    const adapter = createFakeAdapter()
    await openRecorded(adapter)
    const broken = withReader(adapter, {
      readStoreSize: () => Promise.resolve({ status: 'not_supported' })
    })

    // Act / Assert
    await expect(readCommonReads(broken)).rejects.toThrow(AssertionError)
  })

  /**
   * Every method.
   *
   * The version is read once and every declared section once.
   */
  it('readEverything reads the version and every declared section', async () => {
    // Arrange
    const adapter = createFakeAdapter({ engine: 'x', reads: counted })
    await openRecorded(adapter)

    // Act
    await readEverything(adapter)

    // Assert
    expect(calls).toEqual(['serverVersion', 'x.summary', 'x.items'])
  })

  /**
   * The common reads are included.
   *
   * A common read that is refused although it is declared fails `readEverything` too.
   */
  it('readEverything fails when a declared common read is refused', async () => {
    // Arrange
    const adapter = createFakeAdapter()
    await openRecorded(adapter)
    const broken = withReader(adapter, {
      readAdminAccess: () => Promise.resolve({ status: 'not_supported' })
    })

    // Act / Assert
    await expect(readEverything(broken)).rejects.toThrow(AssertionError)
  })

  /**
   * Section outcome.
   *
   * A section may resolve `ok` or `not_available`; anything else fails.
   */
  it.each([
    ['not_available', { status: 'not_available', reason: 'not_a_member', remedy: null }, true],
    ['an outcome with no status', { data: {} }, false],
    ['not_supported', { status: 'not_supported' }, true]
  ])('readEverything judges a section that resolves %s', async (_label, outcome, isAccepted) => {
    // Arrange
    const adapter = createFakeAdapter()
    await openRecorded(adapter)
    const patched = withReader(adapter, { readSection: () => Promise.resolve(outcome as never) })

    // Act
    const result = readEverything(patched)

    // Assert
    if (isAccepted) {
      await expect(result).resolves.toBeUndefined()
    } else {
      await expect(result).rejects.toThrow(AssertionError)
    }
  })

  /**
   * A section limit.
   *
   * Sections are read with the library default limit.
   */
  it('readEverything reads each section with the default limit', async () => {
    // Arrange
    const adapter = createFakeAdapter()
    await openRecorded(adapter)
    const readSection = jest
      .fn<Promise<AdminReadOutcome<object>>, [string, { limit: number }, DatabaseReadContext]>()
      .mockResolvedValue({ status: 'ok', data: {} })
    const spied = withReader(adapter, { readSection })

    // Act
    await readEverything(spied)

    // Assert
    expect(readSection.mock.calls.map(([, params]) => params)).toEqual([
      { limit: 20 },
      { limit: 20 }
    ])
  })
})
