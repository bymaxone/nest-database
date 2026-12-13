/**
 * Unit tests for the shape checks of the common read model.
 *
 * Layer: unit.
 * Goal: each check accepts a conforming value and rejects, naming the member, every way the member
 * can be wrong; a figure a capability declares as not reported must be `null`.
 * Mocks: none.
 */
import { AssertionError } from 'node:assert'

import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  ADMIN_UNAVAILABLE_REASONS,
  assertAdminAccess,
  assertAdminReadOutcome,
  assertDatasetStats,
  assertRawDatasets,
  assertRawSessions,
  assertRawSlowOperations,
  assertSlowOperationSourceState,
  assertStoreSize
} from './shapes'

import type { DatabaseCapabilities } from '@bymax-one/nest-database'

/** The capabilities of the fake adapter, which declare every figure and a slow-operation source. */
const BASE: DatabaseCapabilities = createFakeAdapter().describeCapabilities()

/**
 * Builds capabilities that differ from the fake's.
 *
 * @param overrides - The members to replace.
 * @returns The capabilities.
 */
function capabilitiesWith(overrides: Partial<DatabaseCapabilities>): DatabaseCapabilities {
  return { ...BASE, ...overrides }
}

/** A conforming store size. */
const STORE = { store: 'store', totalBytes: 10, dataBytes: 6, indexBytes: 4 }

/** A conforming dataset. */
const DATASET = {
  namespace: 'public',
  name: 'alpha',
  kind: 'table',
  totalBytes: 10,
  dataBytes: 6,
  indexBytes: 4,
  recordEstimate: 3
}

/** Conforming sessions for the fake's capabilities. */
const SESSIONS = {
  total: 5,
  limit: 100,
  byState: BASE.sessionStates.map((state) => ({ state, count: 1 })),
  waitingOnLock: 0,
  byClient: [{ address: '192.0.2.1', count: 5 }]
}

/** A conforming slow operation. */
const OPERATION = {
  id: 'op-1',
  text: 'select 1',
  isTextTruncated: false,
  textWithheldReason: null,
  calls: 3,
  totalTimeMs: 1.5,
  meanTimeMs: 0.5,
  records: 3,
  target: 'alpha'
}

/** Conforming slow operations. */
const OPERATIONS = {
  items: [OPERATION],
  since: '2026-01-01T00:00:00.000Z',
  evictions: 0,
  hasHiddenOperations: false
}

/** A conforming source state. */
const SOURCE = {
  source: BASE.slowOperations.source,
  state: 'available',
  version: null,
  remedy: null
}

/**
 * Asserts that a check fails with an `AssertionError` that names a member.
 *
 * @param check - Runs the check.
 * @param member - The member the message must name.
 */
function expectRejection(check: () => void, member: RegExp | string): void {
  expect(check).toThrow(AssertionError)
  expect(check).toThrow(member)
}

describe('shape checks', () => {
  describe('assertStoreSize', () => {
    /**
     * Conforming values.
     *
     * Byte figures are counts; the split may be `null`.
     */
    it.each([[STORE], [{ ...STORE, dataBytes: null, indexBytes: null }]])('accepts %j', (value) => {
      // Act / Assert
      expect(() => {
        assertStoreSize(value)
      }).not.toThrow()
    })

    /**
     * Non-objects.
     *
     * Only an object can be a store size.
     */
    it.each([[null], ['store'], [42], [undefined]])('rejects %j', (value) => {
      // Act / Assert
      expectRejection(() => {
        assertStoreSize(value)
      }, 'must be an object')
    })

    /**
     * Wrong members.
     *
     * Every member is checked: the name, and each figure as a safe, non-negative integer.
     */
    it.each([
      ['store', ''],
      ['store', 7],
      ['totalBytes', -1],
      ['totalBytes', 1.5],
      ['totalBytes', '10'],
      ['totalBytes', Number.POSITIVE_INFINITY],
      ['totalBytes', 2 ** 53],
      ['totalBytes', null],
      ['dataBytes', -1],
      ['dataBytes', undefined],
      ['indexBytes', 'x']
    ])('rejects %s = %j', (member, value) => {
      // Act / Assert
      expectRejection(() => {
        assertStoreSize({ ...STORE, [member]: value })
      }, member)
    })
  })

  describe('assertDatasetStats', () => {
    /**
     * Conforming values.
     *
     * Declared figures may be a count or `null`; undeclared ones are `null`.
     */
    it('accepts a dataset with every declared figure, and with a null one', () => {
      // Act / Assert
      expect(() => {
        assertDatasetStats(DATASET, BASE)
        assertDatasetStats({ ...DATASET, dataBytes: null, recordEstimate: null }, BASE)
      }).not.toThrow()
    })

    /**
     * Engine without namespaces.
     *
     * With no namespace kind the namespace is `null`; with one it is a name.
     */
    it('requires a null namespace exactly when the engine has none', () => {
      // Arrange
      const flat = capabilitiesWith({ datasetNamespaceKind: null })

      // Act / Assert
      expect(() => {
        assertDatasetStats({ ...DATASET, namespace: null }, flat)
      }).not.toThrow()
      expectRejection(() => {
        assertDatasetStats(DATASET, flat)
      }, 'namespace')
      expectRejection(() => {
        assertDatasetStats({ ...DATASET, namespace: null }, BASE)
      }, 'namespace')
    })

    /**
     * Kind outside the declared set.
     *
     * A dataset kind the adapter did not declare is wrong.
     */
    it('rejects a kind the adapter did not declare', () => {
      // Act / Assert
      expectRejection(() => {
        assertDatasetStats({ ...DATASET, kind: 'collection' }, BASE)
      }, 'kind')
    })

    /**
     * Undeclared figures.
     *
     * A figure the capabilities do not declare is `null`; a fabricated `0` fails.
     */
    it.each(['dataBytes', 'indexBytes', 'recordEstimate'] as const)(
      'requires %s to be null when it is not declared',
      (figure) => {
        // Arrange
        const capabilities = capabilitiesWith({
          datasetFigures: {
            dataBytes: true,
            indexBytes: true,
            recordEstimate: true,
            [figure]: false
          }
        })

        // Act / Assert
        expect(() => {
          assertDatasetStats({ ...DATASET, [figure]: null }, capabilities)
        }).not.toThrow()
        expectRejection(() => {
          assertDatasetStats({ ...DATASET, [figure]: 0 }, capabilities)
        }, figure)
      }
    )

    /**
     * Declared figures.
     *
     * A declared figure that is present must be a count.
     */
    it.each([
      ['totalBytes', null],
      ['totalBytes', -1],
      ['dataBytes', -1],
      ['indexBytes', 1.5],
      ['recordEstimate', 'many'],
      ['name', '']
    ])('rejects %s = %j', (member, value) => {
      // Act / Assert
      expectRejection(() => {
        assertDatasetStats({ ...DATASET, [member]: value }, BASE)
      }, member)
    })
  })

  describe('assertRawDatasets', () => {
    /**
     * Conforming value.
     *
     * Items of the declared shape and a boolean `isScanTruncated`.
     */
    it('accepts items and a boolean flag, empty items included', () => {
      // Act / Assert
      expect(() => {
        assertRawDatasets({ items: [DATASET], isScanTruncated: false }, BASE)
        assertRawDatasets({ items: [], isScanTruncated: true }, BASE)
      }).not.toThrow()
    })

    /**
     * Wrong members.
     *
     * `items` must be an array of datasets and the flag a boolean.
     */
    it.each([
      ['items', 'x'],
      ['items', [{ ...DATASET, totalBytes: -1 }]],
      ['isScanTruncated', 'no'],
      ['isScanTruncated', undefined]
    ])('rejects %s = %j', (member, value) => {
      // Act / Assert
      expectRejection(
        () => {
          assertRawDatasets({ items: [], isScanTruncated: false, [member]: value }, BASE)
        },
        member === 'items' ? /items|totalBytes/ : member
      )
    })
  })

  describe('assertRawSessions', () => {
    /**
     * Conforming value.
     *
     * One count per declared state, the optional figures `null` or counts, and the client groups.
     */
    it('accepts sessions with one count per state', () => {
      // Act / Assert
      expect(() => {
        assertRawSessions(SESSIONS, BASE)
        assertRawSessions({ ...SESSIONS, limit: null, waitingOnLock: null, byClient: null }, BASE)
      }).not.toThrow()
    })

    /**
     * Wrong figures.
     *
     * Each count is a non-negative safe integer.
     */
    it.each([
      ['total', -1],
      ['total', 'five'],
      ['limit', 1.5],
      ['waitingOnLock', -1],
      ['byState', 'x'],
      ['byClient', 'x']
    ])('rejects %s = %j', (member, value) => {
      // Act / Assert
      expectRejection(() => {
        assertRawSessions({ ...SESSIONS, [member]: value }, BASE)
      }, member)
    })

    /**
     * States.
     *
     * Exactly one entry per declared state: none missing, none repeated, none outside the set.
     */
    it.each([
      ['a missing state', SESSIONS.byState.slice(1)],
      ['a repeated state', [...SESSIONS.byState, { state: 'idle', count: 0 }]],
      ['a state outside the closed set', [...SESSIONS.byState, { state: 'weird', count: 0 }]],
      ['a negative count', [{ state: 'active', count: -1 }, ...SESSIONS.byState.slice(1)]]
    ])('rejects %s', (_label, byState) => {
      // Act / Assert
      expect(() => {
        assertRawSessions({ ...SESSIONS, byState }, BASE)
      }).toThrow(AssertionError)
    })

    /**
     * Order of the states.
     *
     * The entries and the declared states are compared as sets, whichever order either is in.
     */
    it.each([
      ['declared in one order, listed in the other', ['idle', 'active'], ['active', 'idle']],
      ['declared and listed in the same order', ['active', 'idle'], ['active', 'idle']],
      ['declared in the order of the entries', ['idle', 'active'], ['idle', 'active']],
      ['declared sorted, listed in reverse', ['active', 'idle'], ['idle', 'active']]
    ])('accepts states %s', (_label, declared, listed) => {
      // Arrange
      const capabilities = capabilitiesWith({
        sessionStates: declared as ('active' | 'idle')[]
      })
      const byState = listed.map((state) => ({ state, count: 1 }))

      // Act / Assert
      expect(() => {
        assertRawSessions({ ...SESSIONS, byState }, capabilities)
      }).not.toThrow()
    })

    /**
     * Declared states only.
     *
     * An engine that declares fewer states reports exactly those, zero included.
     */
    it('checks the states against the declared ones', () => {
      // Arrange
      const capabilities = capabilitiesWith({ sessionStates: ['active', 'idle'] })
      const byState = [
        { state: 'active', count: 0 },
        { state: 'idle', count: 2 }
      ]

      // Act / Assert
      expect(() => {
        assertRawSessions({ ...SESSIONS, byState }, capabilities)
      }).not.toThrow()
      expect(() => {
        assertRawSessions(SESSIONS, capabilities)
      }).toThrow(AssertionError)
    })

    /**
     * Client groups.
     *
     * Without session clients the groups are `null`; entries have an address and a count.
     */
    it('requires null client groups when the engine has no session clients', () => {
      // Arrange
      const capabilities = capabilitiesWith({ hasSessionClients: false })

      // Act / Assert
      expect(() => {
        assertRawSessions({ ...SESSIONS, byClient: null }, capabilities)
      }).not.toThrow()
      expectRejection(() => {
        assertRawSessions(SESSIONS, capabilities)
      }, 'byClient')
    })

    /**
     * Client entries.
     *
     * An address is a non-empty string and a count a non-negative integer.
     */
    it.each([
      ['address', ''],
      ['address', 4],
      ['count', -1],
      ['count', 'many']
    ])('rejects a client entry with %s = %j', (member, value) => {
      // Act / Assert
      expectRejection(() => {
        assertRawSessions(
          { ...SESSIONS, byClient: [{ address: '192.0.2.1', count: 1, [member]: value }] },
          BASE
        )
      }, member)
    })
  })

  describe('assertAdminAccess', () => {
    /**
     * Conforming values.
     *
     * Each member is `true`, `false` or `null`.
     */
    it.each([
      [true, false],
      [false, null],
      [null, true]
    ])('accepts isSuperuser %s and canWrite %s', (isSuperuser, canWrite) => {
      // Act / Assert
      expect(() => {
        assertAdminAccess({ isSuperuser, canWrite })
      }).not.toThrow()
    })

    /**
     * Wrong members.
     *
     * Anything that is not a boolean or `null` fails, `undefined` included.
     */
    it.each([
      ['isSuperuser', 'yes'],
      ['isSuperuser', undefined],
      ['canWrite', 0],
      ['canWrite', undefined]
    ])('rejects %s = %j', (member, value) => {
      // Act / Assert
      expectRejection(() => {
        assertAdminAccess({ isSuperuser: false, canWrite: false, [member]: value })
      }, member)
    })
  })

  describe('assertRawSlowOperations', () => {
    /**
     * Conforming values.
     *
     * Withheld text with its reason, fractional times and `null` optional members all conform.
     */
    it('accepts conforming operations', () => {
      // Arrange
      const withheld = {
        ...OPERATION,
        text: null,
        textWithheldReason: 'possible_literal',
        records: null,
        target: null
      }

      // Act / Assert
      expect(() => {
        assertRawSlowOperations(OPERATIONS, BASE)
        assertRawSlowOperations(
          { items: [withheld], since: null, evictions: null, hasHiddenOperations: null },
          BASE
        )
      }).not.toThrow()
    })

    /**
     * Zero durations.
     *
     * An operation that took no measurable time has a duration of zero, which conforms.
     */
    it('accepts durations of zero', () => {
      // Act / Assert
      expect(() => {
        assertRawSlowOperations(
          { ...OPERATIONS, items: [{ ...OPERATION, totalTimeMs: 0, meanTimeMs: 0 }] },
          BASE
        )
      }).not.toThrow()
    })

    /**
     * Wrong operation members.
     *
     * Every member of an item is checked.
     */
    it.each([
      ['id', ''],
      ['text', 5],
      ['isTextTruncated', 'no'],
      ['textWithheldReason', 'bogus'],
      ['calls', -1],
      ['totalTimeMs', -1],
      ['totalTimeMs', Number.NaN],
      ['meanTimeMs', Number.POSITIVE_INFINITY],
      ['meanTimeMs', '1'],
      ['records', 1.5],
      ['target', 5]
    ])('rejects an item with %s = %j', (member, value) => {
      // Act / Assert
      expectRejection(() => {
        assertRawSlowOperations({ ...OPERATIONS, items: [{ ...OPERATION, [member]: value }] }, BASE)
      }, member)
    })

    /**
     * Wrong result members.
     *
     * `since` is an instant, `evictions` a count and `hasHiddenOperations` a boolean or `null`.
     */
    it.each([
      ['items', 'x'],
      ['since', 'not a date'],
      ['since', 5],
      ['evictions', -1],
      ['hasHiddenOperations', 'no']
    ])('rejects %s = %j', (member, value) => {
      // Act / Assert
      expectRejection(() => {
        assertRawSlowOperations({ ...OPERATIONS, [member]: value }, BASE)
      }, member)
    })

    /**
     * Source that does not aggregate.
     *
     * Each row is one execution, so `calls` is exactly 1.
     */
    it('requires one call per row when the source does not aggregate', () => {
      // Arrange
      const capabilities = capabilitiesWith({
        slowOperations: { ...BASE.slowOperations, isAggregated: false }
      })

      // Act / Assert
      expect(() => {
        assertRawSlowOperations(
          { ...OPERATIONS, items: [{ ...OPERATION, calls: 1 }] },
          capabilities
        )
      }).not.toThrow()
      expectRejection(() => {
        assertRawSlowOperations(OPERATIONS, capabilities)
      }, 'calls')
    })

    /**
     * Source without record counts.
     *
     * With no record count the figure is `null`, never `0`.
     */
    it('requires null records when the source has no record count', () => {
      // Arrange
      const capabilities = capabilitiesWith({
        slowOperations: { ...BASE.slowOperations, hasRecordCount: false }
      })

      // Act / Assert
      expect(() => {
        assertRawSlowOperations(
          { ...OPERATIONS, items: [{ ...OPERATION, records: null }] },
          capabilities
        )
      }).not.toThrow()
      expectRejection(() => {
        assertRawSlowOperations(
          { ...OPERATIONS, items: [{ ...OPERATION, records: 0 }] },
          capabilities
        )
      }, 'records')
    })
  })

  describe('assertSlowOperationSourceState', () => {
    /**
     * Conforming values.
     *
     * An available source has no remedy; an unavailable one may name one.
     */
    it('accepts an available and an unavailable source', () => {
      // Act / Assert
      expect(() => {
        assertSlowOperationSourceState(SOURCE, BASE)
        assertSlowOperationSourceState(
          { ...SOURCE, state: 'source_not_installed', remedy: 'install', version: '1.0' },
          BASE
        )
        assertSlowOperationSourceState({ ...SOURCE, state: 'source_disabled', remedy: null }, BASE)
      }).not.toThrow()
    })

    /**
     * Wrong members.
     *
     * The name must be the declared source, the state a member of the closed set.
     */
    it.each([
      ['source', 'another_source'],
      ['state', 'broken'],
      ['version', 3],
      ['remedy', 3]
    ])('rejects %s = %j', (member, value) => {
      // Act / Assert
      expectRejection(() => {
        assertSlowOperationSourceState({ ...SOURCE, [member]: value }, BASE)
      }, member)
    })

    /**
     * Remedy of an available source.
     *
     * An available source has nothing to remedy.
     */
    it('rejects a remedy on an available source', () => {
      // Act / Assert
      expect(() => {
        assertSlowOperationSourceState({ ...SOURCE, remedy: 'install' }, BASE)
      }).toThrow(AssertionError)
    })

    /**
     * Closed set.
     *
     * Every reason a supported read can have no data is accepted as a state.
     */
    it.each(ADMIN_UNAVAILABLE_REASONS)('accepts the state %s', (state) => {
      // Act / Assert
      expect(() => {
        assertSlowOperationSourceState({ ...SOURCE, state }, BASE)
      }).not.toThrow()
    })

    /**
     * The closed set itself.
     *
     * The five reasons of the specification, in the order of the type.
     */
    it('lists the five unavailable reasons', () => {
      // Assert
      expect(ADMIN_UNAVAILABLE_REASONS).toEqual([
        'source_not_installed',
        'source_not_loaded',
        'source_disabled',
        'insufficient_privilege',
        'not_a_member'
      ])
    })
  })

  describe('assertAdminReadOutcome', () => {
    /**
     * Ok outcome.
     *
     * The data is handed to the check, which can fail the outcome.
     */
    it('checks the data of an ok outcome', () => {
      // Arrange
      const check = jest.fn()

      // Act
      assertAdminReadOutcome({ status: 'ok', data: 'payload' }, check)

      // Assert
      expect(check).toHaveBeenCalledWith('payload')
      expect(() => {
        assertAdminReadOutcome({ status: 'ok', data: 1 }, () => {
          throw new AssertionError({ message: 'bad data' })
        })
      }).toThrow('bad data')
    })

    /**
     * Ok without data.
     *
     * An `ok` outcome carries data.
     */
    it('rejects an ok outcome without data', () => {
      // Act / Assert
      expectRejection(() => {
        assertAdminReadOutcome({ status: 'ok' }, () => undefined)
      }, 'carries data')
    })

    /**
     * Refusals.
     *
     * `not_supported` has no other member; `not_available` has a reason of the closed set and a
     * remedy that is a string or `null`.
     */
    it('accepts a refusal and a not_available outcome', () => {
      // Arrange
      const check = jest.fn()

      // Act / Assert
      expect(() => {
        assertAdminReadOutcome({ status: 'not_supported' }, check)
        assertAdminReadOutcome(
          { status: 'not_available', reason: 'source_not_loaded', remedy: null },
          check
        )
        assertAdminReadOutcome(
          { status: 'not_available', reason: 'not_a_member', remedy: 'join' },
          check
        )
      }).not.toThrow()
      expect(check).not.toHaveBeenCalled()
    })

    /**
     * Malformed outcomes.
     *
     * Another status, an extra member on a refusal, a reason outside the set and a remedy that is
     * not a string all fail.
     */
    it.each([
      ['no status', {}, 'status'],
      ['another status', { status: 'maybe' }, 'status'],
      ['a non-object', 'ok', 'must be an object'],
      ['an extra member on a refusal', { status: 'not_supported', data: 1 }, /./],
      [
        'a reason outside the set',
        { status: 'not_available', reason: 'later', remedy: null },
        'reason'
      ],
      [
        'a remedy that is not a string',
        { status: 'not_available', reason: 'not_a_member', remedy: 4 },
        'remedy'
      ],
      ['no remedy', { status: 'not_available', reason: 'not_a_member' }, 'remedy']
    ])('rejects %s', (_label, value, member) => {
      // Act / Assert
      expectRejection(() => {
        assertAdminReadOutcome(value, () => undefined)
      }, member)
    })
  })
})
