/**
 * Unit tests for the conformance kit run against the fake adapter alone.
 *
 * Layer: unit.
 * Goal: every case of the kit is classified once, as one the fake answers without a server or as
 * one that needs a server and says what the fake cannot simulate; the first list resolves on the
 * fake and the second does not, so neither list can hide a failure or go stale.
 * Mocks: none; the harness is built on `createFakeAdapter` with no scripted defect.
 */
import { ADAPTER_CONFORMANCE_CASES } from './conformance-cases'
import { createFakeAdapter } from './fake-adapter'

import type { AdapterConformanceCase, AdapterConformanceHarness } from './conformance-types'
import type { FakeAdapterOptions } from './fake-adapter'
import type { IDatabaseAdapter } from '@bymax-one/nest-database'

/** The cases the fake answers without a server. */
const RUNS_ON_FAKE: readonly string[] = [
  'lifecycle.handle-before-open',
  'lifecycle.close-idle-graceful',
  'lifecycle.close-idempotent',
  'lifecycle.reads-after-close-rejected',
  'pool.limit-respected',
  'pool.unsupported-option-refused',
  'outage.classify-never-throws',
  'outage.server-error-not-outage',
  'capabilities.static-and-prefixed',
  'admin-budget.application-in-use-unchanged',
  'admin-budget.admin-pool-bounded',
  'admin-reads.capabilities-honoured',
  'admin-reads.sessions-include-self',
  'admin-reads.text-within-cap',
  'admin-reads.withheld-reason-consistent',
  'admin-reads.session-clients-bounded',
  'admin-reads.admin-access-shape',
  'admin-reads.server-version-stable',
  'admin-reads.timeout-frees-connection',
  'admin-reads.pre-aborted-signal',
  'read-only.reads-under-read-only-account',
  'read-only.store-and-statistics-unchanged',
  'secrets.none-in-any-output',
  'sections.resolve-on-healthy-server'
]

/** The cases that need a server, each with what the fake cannot simulate. */
const NEEDS_SERVER: Readonly<Record<string, string>> = {
  'lifecycle.open-opens-no-socket':
    'the fake has no server whose session count grows when the first connection opens',
  'lifecycle.close-past-deadline-destroys':
    'the fake holds no connection that stays busy past the close deadline',
  'pool.snapshot-identity': 'the fake holds no connection that moves the pool figures',
  'pool.exhausted-classified': 'the fake has no pool that a held connection can exhaust',
  'pool.acquire-observed': 'the fake checks no connection out, so it reports no acquire',
  'outage.unreachable-ping': 'the fake has no address where nothing listens',
  'outage.server-stopped-held-connection': 'the fake has no server to stop',
  'outage.server-stopped-idle-connections': 'the fake has no server to stop',
  'outage.recovers-after-restart': 'the fake has no server to stop and start again',
  'admin-budget.reads-with-application-pool-held':
    'the fake holds no application connection while the admin reads run',
  'admin-reads.datasets-bounded': 'the fake keeps no store in which to seed datasets',
  'admin-reads.datasets-stable-order': 'the fake keeps no store in which to seed datasets',
  'admin-reads.slow-operations-recorded':
    'the fake records no operation that is run through the application handle',
  'admin-reads.inline-constant-withheld':
    'the fake records no operation that is run through the application handle'
}

/** The cases the task names as the ones the fake must answer. */
const MINIMUM_ON_FAKE: readonly string[] = [
  'lifecycle.handle-before-open',
  'lifecycle.close-idempotent',
  'lifecycle.reads-after-close-rejected',
  'pool.unsupported-option-refused',
  'outage.classify-never-throws',
  'capabilities.static-and-prefixed',
  'admin-reads.capabilities-honoured',
  'admin-reads.withheld-reason-consistent',
  'admin-reads.session-clients-bounded',
  'admin-reads.admin-access-shape',
  'admin-reads.server-version-stable',
  'admin-reads.pre-aborted-signal',
  'secrets.none-in-any-output',
  'sections.resolve-on-healthy-server'
]

/** The secret the harness reports; the fake never writes it anywhere. */
const FAKE_SECRET = 'fake-harness-secret'

/**
 * Builds a member that stands for what a server does, which the fake cannot.
 *
 * @param what - What the member would need.
 * @returns A function that rejects, so a case that needs it fails instead of passing on nothing.
 */
function needs(what: string): () => Promise<never> {
  return () => Promise.reject(new Error(`the fake has no ${what}`))
}

/**
 * Builds a harness over the fake adapter alone.
 *
 * Members that stand for a server reject; the two that run an operation do nothing, because the
 * fake records no operation and a case that needs a recorded one fails on its own assertion.
 *
 * @returns The harness.
 */
function createFakeHarness(): AdapterConformanceHarness {
  const create = (overrides?: {
    poolMax?: number
    acquireTimeoutMs?: number
  }): IDatabaseAdapter => {
    const pool: NonNullable<FakeAdapterOptions['pool']> = {
      ...(overrides?.poolMax === undefined ? {} : { max: overrides.poolMax }),
      ...(overrides?.acquireTimeoutMs === undefined
        ? {}
        : { acquireTimeoutMs: overrides.acquireTimeoutMs })
    }
    return createFakeAdapter({ pool })
  }
  return {
    createAdapter: create,
    createAdapterWithReadOnlyAdmin: () => create(),
    createUnreachableAdapter: () => create(),
    holdConnection: needs('connection to hold'),
    seedDataset: needs('store to seed'),
    runRecordedOperation: () => Promise.resolve(),
    runOperationWithInlineConstant: () => Promise.resolve(),
    stopServer: needs('server to stop'),
    secrets: [FAKE_SECRET]
  }
}

/**
 * Finds a case of the registry.
 *
 * @param id - The id of the case.
 * @returns The case.
 */
function caseOf(id: string): AdapterConformanceCase {
  const found = ADAPTER_CONFORMANCE_CASES.find((candidate) => candidate.id === id)
  if (found === undefined) {
    throw new Error(`no case ${id}`)
  }
  return found
}

const REGISTRY_IDS = ADAPTER_CONFORMANCE_CASES.map((conformanceCase) => conformanceCase.id)

describe('the conformance kit run on the fake adapter', () => {
  describe('the two lists', () => {
    /**
     * One list per case.
     *
     * A case in neither list would never be run on the fake, and a case in both would be judged
     * twice; every id of the registry is in exactly one.
     */
    it.each(REGISTRY_IDS)('classifies case %# once', (id) => {
      // Arrange
      const lists = [RUNS_ON_FAKE.includes(id), id in NEEDS_SERVER]

      // Act / Assert
      expect(lists.filter(Boolean)).toHaveLength(1)
    })

    /**
     * No unknown id.
     *
     * A list that names an id the registry does not have is stale.
     */
    it('names no id the registry does not have', () => {
      // Arrange
      const named = [...RUNS_ON_FAKE, ...Object.keys(NEEDS_SERVER)]

      // Act / Assert
      expect(named.filter((id) => !REGISTRY_IDS.includes(id))).toEqual([])
    })

    /**
     * No duplicate.
     *
     * An id written twice in the first list is a copy error.
     */
    it('lists no id twice', () => {
      // Act / Assert
      expect(new Set(RUNS_ON_FAKE).size).toBe(RUNS_ON_FAKE.length)
    })

    /**
     * The total.
     *
     * The two lists together are the 38 cases of the catalogue.
     */
    it('covers the 38 cases of the catalogue', () => {
      // Act / Assert
      expect(RUNS_ON_FAKE.length + Object.keys(NEEDS_SERVER).length).toBe(38)
      expect(REGISTRY_IDS).toHaveLength(38)
    })

    /**
     * Reasons.
     *
     * Each case that needs a server says, on one line, what the fake cannot simulate.
     */
    it.each(Object.entries(NEEDS_SERVER))('gives %s a one-line reason', (_id, reason) => {
      // Assert
      expect(reason.length).toBeGreaterThan(0)
      expect(reason).not.toContain('\n')
    })

    /**
     * The minimum set.
     *
     * The cases the fake must answer are never moved to the list that needs a server.
     */
    it.each(MINIMUM_ON_FAKE)('keeps %s on the fake', (id) => {
      // Assert
      expect(RUNS_ON_FAKE).toContain(id)
    })
  })

  describe('RUNS_ON_FAKE', () => {
    /**
     * Resolves.
     *
     * A case that needs no server resolves on the fake with no scripted defect. A failure of one of
     * the cases the task names is a defect of the fake, never a reason to move the id.
     */
    it.each(RUNS_ON_FAKE)('resolves %s', async (id) => {
      // Act / Assert
      await expect(caseOf(id).run(createFakeHarness())).resolves.toBeUndefined()
    })
  })

  describe('NEEDS_SERVER', () => {
    /**
     * Rejects.
     *
     * A case listed as needing a server must fail on the fake; one that passes belongs to the first
     * list, so the second can never hide a case the fake answers.
     */
    it.each(Object.keys(NEEDS_SERVER))('rejects %s', async (id) => {
      // Act / Assert
      await expect(caseOf(id).run(createFakeHarness())).rejects.toBeDefined()
    })
  })
})
