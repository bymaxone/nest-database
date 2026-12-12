/**
 * Unit tests for the pool cases of the conformance kit.
 *
 * Layer: unit.
 * Goal: each case resolves on a conformant scripted adapter and fails, with an `AssertionError`, on
 * a scripted adapter that breaks the rule it asserts.
 * Mocks: none; the scripted harness stands in for a server.
 */
import { AssertionError } from 'node:assert'

import { failureOf, findCase, rejectingCloseAt, runCase } from '../../../test/support/case-helpers'
import { createScriptedHarness } from '../../../test/support/scripted-harness'
import { SimulatedDriverError } from '../../../test/support/simulated-server'
import { POOL_CASES } from './pool-cases'

import type { AcquireObservation as Acquire } from './support'
import type { IDatabaseAdapter } from '@bymax-one/nest-database'

/** What `poolSnapshot` returns. */
type Snapshot = ReturnType<IDatabaseAdapter['poolSnapshot']>

/** What a rewrite of one acquire observation produces. */
type Reports = readonly Acquire[]

/** How a test rewrites one acquire observation before the observer sees it. */
type Transform = (observation: Acquire) => readonly Acquire[]

/** How a test rewrites the classifier. */
type Classifier = IDatabaseAdapter['classifyError']

/**
 * Runs one pool case.
 *
 * @param id - The id of the case.
 * @param options - The options of the scripted harness.
 * @returns What the case rejected with, or `undefined`.
 */
function run(id: string, options?: Parameters<typeof createScriptedHarness>[0]): Promise<unknown> {
  return runCase(POOL_CASES, id, options)
}

/**
 * Lets a case that waits on fake timers run to its end.
 *
 * @param work - A pending case, started after the fake timers were installed.
 * @returns What the case rejected with, or `undefined`.
 */
async function settlingUnderFakeTimers(work: Promise<unknown>): Promise<unknown> {
  const progress = { isDone: false }
  const watched = work.finally(() => {
    progress.isDone = true
  })
  while (!progress.isDone) {
    await jest.advanceTimersByTimeAsync(5)
  }
  return watched
}

/** Classifiers that do not recognise a refused caller as `pool_exhausted`. */
const CLASSIFIERS: readonly (readonly [string, Classifier])[] = [
  ['null', (): null => null],
  ['another reason', (): 'timeout' => 'timeout']
]

/** Rewrites of the acquire reports that each break the rule. */
const TRANSFORMS: readonly (readonly [string, Transform])[] = [
  ['a duplicate report', (observation): Reports => [observation, observation]],
  ['no report', (): Reports => []],
  [
    'an error outcome for an acquired connection',
    (o): Reports => [{ ...o, outcome: o.outcome === 'acquired' ? 'error' : o.outcome }]
  ],
  ['a negative duration', (o): Reports => [{ ...o, durationMs: -1 }]],
  ['an infinite duration', (o): Reports => [{ ...o, durationMs: Number.POSITIVE_INFINITY }]],
  ['a duration that is not a number', (o): Reports => [{ ...o, durationMs: Number.NaN }]],
  [
    'a refusal reported as an error',
    (o): Reports => [{ ...o, outcome: o.outcome === 'timeout' ? 'error' : o.outcome }]
  ],
  ['a refusal reported twice', (o): Reports => (o.outcome === 'timeout' ? [o, o] : [o])],
  [
    'a refusal on the admin pool',
    (o): Reports => [{ ...o, pool: o.outcome === 'timeout' ? 'admin' : o.pool }]
  ],
  [
    'a negative duration only for the refusal',
    (o): Reports => [{ ...o, durationMs: o.outcome === 'timeout' ? -1 : o.durationMs }]
  ]
]

describe('POOL_CASES', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  /**
   * Catalogue order.
   *
   * The group lists its five cases in the order of the catalogue, frozen.
   */
  it('lists the five cases in the order of the catalogue', () => {
    // Arrange / Act
    const ids = POOL_CASES.map((conformanceCase) => conformanceCase.id)

    // Assert
    expect(ids).toEqual([
      'pool.snapshot-identity',
      'pool.limit-respected',
      'pool.exhausted-classified',
      'pool.acquire-observed',
      'pool.unsupported-option-refused'
    ])
    expect(Object.isFrozen(POOL_CASES)).toBe(true)
  })

  describe('pool.snapshot-identity', () => {
    const id = 'pool.snapshot-identity'

    /**
     * Conformant adapter.
     *
     * The identity holds on both pools at rest, while a connection is held and after its release.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * Skew at each of the three moments.
     *
     * The case reads the snapshot once per moment, so a snapshot wrong only at the nth read is wrong
     * only at that moment; it must fail whichever moment and whichever pool.
     */
    it.each([
      [1, 'application'],
      [2, 'application'],
      [3, 'application'],
      [1, 'admin'],
      [2, 'admin'],
      [3, 'admin']
    ] as const)(
      'fails when the %sth snapshot of the %s pool breaks the identity',
      async (nth, pool) => {
        // Arrange
        const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => {
          let reads = 0
          return {
            poolSnapshot: (): Snapshot => {
              reads += 1
              const snapshot = base.poolSnapshot()
              return reads === nth
                ? { ...snapshot, [pool]: { ...snapshot[pool], open: snapshot[pool].open + 1 } }
                : snapshot
            }
          }
        }

        // Act
        const error = await run(id, { patch })

        // Assert
        expect(error).toBeInstanceOf(AssertionError)
      }
    )

    /**
     * Figures that are not counts.
     *
     * A negative or fractional figure is not a count even when the identity holds.
     */
    it.each([
      ['negative', { open: 0, inUse: -1, idle: 1 }],
      ['fractional', { open: 0.5, inUse: 0, idle: 0.5 }]
    ])('fails when a figure is %s', async (_label, figures) => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => ({
        poolSnapshot: (): Snapshot => {
          const snapshot = base.poolSnapshot()
          return { ...snapshot, application: { ...snapshot.application, ...figures } }
        }
      })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('pool.limit-respected', () => {
    const id = 'pool.limit-respected'

    /**
     * Conformant adapter.
     *
     * The limit is the budget and eight concurrent pings never open more than two connections.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * Wrong limit.
     *
     * A `limit` that is not the configured budget breaks the rule at once.
     */
    it('fails when limit is not the configured budget', async () => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => ({
        poolSnapshot: (): Snapshot => {
          const snapshot = base.poolSnapshot()
          return { ...snapshot, application: { ...snapshot.application, limit: 3 } }
        }
      })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Pool above its limit.
     *
     * A pool that opens a connection per caller exceeds the budget, which the per-turn sampling sees.
     */
    it('fails when the pool opens more connections than its limit', async () => {
      // Act
      const error = await run(id, { flaws: { isLimitIgnored: true } })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Ping that fails.
     *
     * A ping that rejects under load fails the case: the callers are all expected to be served.
     */
    it('fails when a concurrent ping rejects', async () => {
      // Arrange
      const patch = (): Partial<IDatabaseAdapter> => ({
        ping: () => Promise.reject(new Error('ping failed'))
      })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(Error)
    })
  })

  describe('pool.exhausted-classified', () => {
    const id = 'pool.exhausted-classified'

    /**
     * Conformant adapter.
     *
     * With the one connection held, a ping is refused after the acquire timeout as `pool_exhausted`.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * Refusal without waiting.
     *
     * A caller refused at once, before `acquireTimeoutMs`, did not wait for a connection.
     */
    it('fails when the caller is refused before the acquire timeout', async () => {
      // Arrange
      const patch = (): Partial<IDatabaseAdapter> => ({
        ping: () => Promise.reject(new SimulatedDriverError('pool_exhausted'))
      })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Ping that is served.
     *
     * A ping that resolves while every connection is held was not refused.
     */
    it('fails when the ping is not refused', async () => {
      // Arrange
      const patch = (): Partial<IDatabaseAdapter> => ({ ping: () => Promise.resolve() })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * The edge of the tolerance.
     *
     * A refusal that arrives 50 ms before the acquire timeout is within the tolerance and one that
     * arrives 51 ms before is not.
     */
    it.each([
      [150, undefined],
      [149, AssertionError]
    ])('judges a refusal after %s ms', async (delayMs, expected) => {
      // Arrange
      jest.useFakeTimers()
      const patch = (): Partial<IDatabaseAdapter> => ({
        ping: () =>
          new Promise((_resolve, reject) => {
            setTimeout(() => {
              reject(new SimulatedDriverError('pool_exhausted'))
            }, delayMs)
          })
      })

      // Act
      const error = await settlingUnderFakeTimers(run(id, { patch }))

      // Assert
      if (expected === undefined) {
        expect(error).toBeUndefined()
      } else {
        expect(error).toBeInstanceOf(expected)
      }
    })

    /**
     * Refusal not classified.
     *
     * A classifier that does not recognise the refusal as `pool_exhausted` breaks the rule.
     */
    it.each(CLASSIFIERS)(
      'fails when the refusal classifies as %s',
      async (_label, classifyError) => {
        // Act
        const error = await run(id, { patch: () => ({ classifyError }) })

        // Assert
        expect(error).toBeInstanceOf(AssertionError)
      }
    )
  })

  describe('pool.acquire-observed', () => {
    const id = 'pool.acquire-observed'

    /**
     * Conformant adapter.
     *
     * One ping records one acquire; the refused caller records a timeout; durations are finite.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * A close that rejects.
     *
     * When the close of one adapter rejects, the other adapter of the case is still closed.
     */
    it.each([0, 1])(
      'closes the other adapter when the close of adapter %i rejects',
      async (position) => {
        // Act
        const error = await run(id, { patch: rejectingCloseAt(position) })

        // Assert
        expect(error).toEqual(new Error('broken close'))
      }
    )

    /**
     * Only the application pool is counted.
     *
     * An acquire on the admin pool next to the one of the ping is not a second checkout of the
     * application pool.
     */
    it('passes when an acquire of the admin pool is reported next to the application one', async () => {
      // Arrange
      const transformAcquire: Transform = (o) =>
        o.outcome === 'acquired' ? [o, { ...o, pool: 'admin' }] : [o]

      // Act / Assert
      expect(await run(id, { transformAcquire })).toBeUndefined()
    })

    /**
     * Two acquires for one checkout.
     *
     * Only the checkout of the first adapter is duplicated; the refused caller is reported once.
     */
    it('fails when only the checkout of the ping is reported twice', async () => {
      // Arrange
      const transformAcquire: Transform = (o) => (o.outcome === 'acquired' ? [o, o] : [o])

      // Act
      const error = await run(id, { transformAcquire })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A duration of zero.
     *
     * A checkout that took no measurable time is a finite, non-negative duration.
     */
    it('passes when every duration is zero', async () => {
      // Arrange
      const transformAcquire: Transform = (o) => [{ ...o, durationMs: 0 }]

      // Act / Assert
      expect(await run(id, { transformAcquire })).toBeUndefined()
    })

    /**
     * Reports that break the rule.
     *
     * Two reports for one checkout, a wrong outcome, a duration that is negative, infinite or not a
     * number, a refusal reported as an error, a refusal reported twice and a refusal on the wrong
     * pool all fail the case.
     */
    it.each(TRANSFORMS)('fails with %s', async (_label, transformAcquire) => {
      // Act
      const error = await run(id, { transformAcquire })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('pool.unsupported-option-refused', () => {
    const id = 'pool.unsupported-option-refused'

    /**
     * Conformant adapter.
     *
     * The two options given are applied and the others hold the library defaults.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * Invented default.
     *
     * An adapter that reports a `min` it was not given breaks the rule.
     */
    it('fails when describe reports a min the harness never gave', async () => {
      // Act
      const error = await run(id, { isMinInvented: true })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Overrides ignored.
     *
     * An adapter that drops the budget it was given reports the library default instead.
     */
    it('fails when the given budget is not applied', async () => {
      // Arrange
      const base = createScriptedHarness()
      const harness = { ...base, createAdapter: (): IDatabaseAdapter => base.createAdapter() }

      // Act
      const error = await failureOf(findCase(POOL_CASES, id), harness)

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })
})
