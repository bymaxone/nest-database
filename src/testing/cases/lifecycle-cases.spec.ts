/**
 * Unit tests for the lifecycle cases of the conformance kit.
 *
 * Layer: unit.
 * Goal: each case resolves on a conformant scripted adapter and fails, with an `AssertionError`, on
 * a scripted adapter that breaks the rule it asserts.
 * Mocks: none; the scripted harness stands in for a server. Fake timers drive the one case whose
 * defect is a close that never settles.
 */
import { AssertionError } from 'node:assert'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  NO_COMMON_READS,
  failureOf,
  runCase,
  findCase,
  readerPatch,
  rejectingCloseAt
} from '../../../test/support/case-helpers'
import { createScriptedHarness } from '../../../test/support/scripted-harness'
import { LIFECYCLE_CASES } from './lifecycle-cases'

import type { DatabaseCloseResult, IDatabaseAdapter } from '@bymax-one/nest-database'

/** What `poolSnapshot` returns. */
type Snapshot = ReturnType<IDatabaseAdapter['poolSnapshot']>

/** The reader methods, each of which must reject after `close`. */
const READER_METHODS = [
  'readStoreSize',
  'readDatasets',
  'readSessions',
  'readAdminAccess',
  'readSlowOperationSource',
  'readServerVersion',
  'readSlowOperations',
  'readSection'
] as const

/**
 * Runs one lifecycle case.
 *
 * @param id - The id of the case.
 * @param options - The options of the scripted harness.
 * @returns What the case rejected with, or `undefined`.
 */
function run(id: string, options?: Parameters<typeof createScriptedHarness>[0]): Promise<unknown> {
  return runCase(LIFECYCLE_CASES, id, options)
}

/**
 * Runs one lifecycle case whose defect leaves a session or a connection behind, so the checks of
 * `runCase` on what a case leaves behind do not apply.
 *
 * @param id - The id of the case.
 * @param options - The options of the scripted harness.
 * @returns What the case rejected with, or `undefined`.
 */
function runLeaving(
  id: string,
  options: Parameters<typeof createScriptedHarness>[0]
): Promise<unknown> {
  return failureOf(findCase(LIFECYCLE_CASES, id), createScriptedHarness(options))
}

/**
 * A close that reports the given result after really closing.
 *
 * @param base - The adapter being replaced.
 * @param result - What the replacement reports.
 * @returns The patch.
 */
function closeReporting(
  base: IDatabaseAdapter,
  result: { isGraceful: boolean; destroyedConnections: number }
): Partial<IDatabaseAdapter> {
  return { close: async (options) => ({ ...(await base.close(options)), ...result }) }
}

describe('LIFECYCLE_CASES', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  /**
   * Catalogue order.
   *
   * The group lists its six cases in the order of the catalogue, frozen.
   */
  it('lists the six cases in the order of the catalogue', () => {
    // Arrange / Act
    const ids = LIFECYCLE_CASES.map((conformanceCase) => conformanceCase.id)

    // Assert
    expect(ids).toEqual([
      'lifecycle.handle-before-open',
      'lifecycle.open-opens-no-socket',
      'lifecycle.close-idle-graceful',
      'lifecycle.close-past-deadline-destroys',
      'lifecycle.close-idempotent',
      'lifecycle.reads-after-close-rejected'
    ])
    expect(Object.isFrozen(LIFECYCLE_CASES)).toBe(true)
  })

  describe('every adapter a case opened', () => {
    /**
     * A close that rejects.
     *
     * When the close of one adapter rejects, the other adapter of the case is still closed. The
     * idempotence case calls `close` of its first adapter without awaiting it, so only its second
     * adapter, the one never opened, is made to reject there.
     */
    it.each([
      ['lifecycle.open-opens-no-socket', [0, 1]],
      ['lifecycle.close-idle-graceful', [0, 1]],
      ['lifecycle.close-idempotent', [1]]
    ] as const)('is closed in %s when the other close rejects', async (id, positions) => {
      for (const position of positions) {
        // Act
        const error = await run(id, { patch: rejectingCloseAt(position) })

        // Assert
        expect(error).toEqual(new Error('broken close'))
      }
    })
  })

  describe('lifecycle.handle-before-open', () => {
    const id = 'lifecycle.handle-before-open'

    /**
     * Conformant adapter.
     *
     * `handle()` before `open` throws `database.not_ready`.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * Handle returned early.
     *
     * An adapter that hands out its handle before `open` breaks the rule.
     */
    it('fails when handle() returns before open', async () => {
      // Arrange / Act
      const error = await run(id, {
        patch: (): Partial<IDatabaseAdapter> => ({ handle: (): object => ({}) })
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Wrong error.
     *
     * A throw that is not a `DatabaseException`, and one with another code, both break the rule.
     */
    it.each([
      ['an error that is not a DatabaseException', (): Error => new Error('not ready')],
      [
        'another code',
        (): DatabaseException =>
          new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, { reason: 'closed' })
      ]
    ])('fails when handle() throws %s', async (_label, build) => {
      // Arrange / Act
      const error = await run(id, {
        patch: () => ({
          handle: (): never => {
            throw build()
          }
        })
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('lifecycle.open-opens-no-socket', () => {
    const id = 'lifecycle.open-opens-no-socket'

    /**
     * Conformant adapter.
     *
     * Opening leaves both pools empty and the server's session count unchanged until the first ping.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * Sessions not readable.
     *
     * With `commonReads.sessions` false the session part is a refusal, and the pool part still holds.
     */
    it('passes when the engine cannot read sessions', async () => {
      // Act / Assert
      expect(await run(id, { capabilities: NO_COMMON_READS })).toBeUndefined()
    })

    /**
     * Eager connection.
     *
     * An adapter that opens a connection in `open` has a non-empty pool and reported an opening.
     */
    it('fails when open opens a connection', async () => {
      // Act
      const error = await run(id, { isOpeningEagerly: true })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Eager connection with sessions unreadable.
     *
     * The pool figures alone expose the defect when the server cannot be asked for sessions.
     */
    it('fails on an eager connection even when sessions are not readable', async () => {
      // Act
      const error = await run(id, { isOpeningEagerly: true, capabilities: NO_COMMON_READS })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Hidden admin connection.
     *
     * A snapshot that shows an open admin connection after `open` breaks the rule on the second pool.
     */
    it('fails when the admin pool reports a connection after open', async () => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => ({
        poolSnapshot: (): Snapshot => {
          const snapshot = base.poolSnapshot()
          return { ...snapshot, admin: { ...snapshot.admin, open: 1, idle: 1 } }
        }
      })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Reported opening.
     *
     * An observer told of a `connection_opened` during `open` breaks the rule even with empty pools.
     */
    it('fails when open reports a connection_opened event', async () => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => ({
        open: async (context): Promise<void> => {
          await base.open(context)
          context.observer.event({ pool: 'admin', event: 'connection_opened' })
        }
      })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Session the pools do not show.
     *
     * A server session that appears at `open` while the figures stay zero is caught by the sessions.
     */
    it('fails when the server reports a new session after open', async () => {
      // Act
      const error = await runLeaving(id, { isOpenLeakingSession: true })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Ping without a connection.
     *
     * A ping that opens no session leaves the total unchanged, so the first use did not connect.
     */
    it('fails when the first ping opens no session', async () => {
      // Arrange
      const patch = (): Partial<IDatabaseAdapter> => ({ ping: () => Promise.resolve() })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('lifecycle.close-idle-graceful', () => {
    const id = 'lifecycle.close-idle-graceful'

    /**
     * Conformant adapter.
     *
     * Closing idle pools is graceful, zeroes the figures and leaves no session behind.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * Sessions not readable.
     *
     * The session count is skipped as a refusal; the close result and the figures still hold.
     */
    it('passes when the engine cannot read sessions', async () => {
      // Act / Assert
      expect(await run(id, { capabilities: NO_COMMON_READS })).toBeUndefined()
    })

    /**
     * Wrong close result.
     *
     * A close that reports "not graceful", or a destroyed connection, with everything idle breaks it.
     */
    it.each([
      ['not graceful', { isGraceful: false, destroyedConnections: 0 }],
      ['a destroyed connection', { isGraceful: true, destroyedConnections: 1 }]
    ])('fails when close reports %s', async (_label, result) => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> =>
        closeReporting(base, result)

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Figures after close.
     *
     * Each of `open`, `inUse` and `idle` must be zero on both pools once the adapter is closed.
     */
    it.each([
      ['application', 'open'],
      ['application', 'inUse'],
      ['application', 'idle'],
      ['admin', 'open'],
      ['admin', 'inUse'],
      ['admin', 'idle']
    ] as const)('fails when the %s pool still reports %s after close', async (pool, figure) => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => ({
        poolSnapshot: (): Snapshot => {
          const snapshot = base.poolSnapshot()
          return {
            ...snapshot,
            [pool]: { ...snapshot[pool], [figure]: 1 }
          }
        }
      })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Session left behind.
     *
     * A close that leaves its sessions on the server changes the total the observer sees.
     */
    it('fails when close leaves sessions on the server', async () => {
      // Act
      const error = await runLeaving(id, { flaws: { isCloseLeavingSessions: true } })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('lifecycle.close-past-deadline-destroys', () => {
    const id = 'lifecycle.close-past-deadline-destroys'

    /**
     * Conformant adapter.
     *
     * A held connection is destroyed at the deadline; the case then tolerates the late release.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * Wrong close result.
     *
     * A close that reports graceful, or no destroyed connection, though one was held, breaks it.
     */
    it.each([
      ['graceful', { isGraceful: true, destroyedConnections: 1 }],
      ['no destroyed connection', { isGraceful: false, destroyedConnections: 0 }]
    ])('fails when close reports %s', async (_label, result) => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> =>
        closeReporting(base, result)

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Late release that fails.
     *
     * A release function that rejects once the connection is destroyed does not fail the case.
     */
    it('tolerates a release that fails after the destroy', async () => {
      // Arrange
      const base = createScriptedHarness()
      const harness = {
        ...base,
        holdConnection: async (adapter: IDatabaseAdapter) => {
          await base.holdConnection(adapter)
          return (): Promise<void> => Promise.reject(new Error('connection destroyed'))
        }
      }

      // Act
      const error = await failureOf(findCase(LIFECYCLE_CASES, id), harness)

      // Assert
      expect(error).toBeUndefined()
    })

    /**
     * Close that never settles.
     *
     * A close that ignores its deadline fails the case within a bound instead of hanging the run.
     */
    it('fails within a bound when close never settles', async () => {
      // Arrange
      jest.useFakeTimers()
      const outcome = runLeaving(id, { isCloseHanging: true })
      const expectation = expect(outcome).resolves.toBeInstanceOf(AssertionError)

      // Act
      await jest.advanceTimersByTimeAsync(30_000)

      // Assert
      await expectation
    })
  })

  describe('lifecycle.close-idempotent', () => {
    const id = 'lifecycle.close-idempotent'

    /**
     * Conformant adapter.
     *
     * Two closes return one promise and one result; closing an adapter never opened resolves.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * New promise per call.
     *
     * A `close` that starts over on every call returns a different promise.
     */
    it('fails when close returns a different promise on each call', async () => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => ({
        close: async (options) => base.close(options)
      })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Close of an adapter never opened.
     *
     * A `close` that rejects before `open` breaks the second half of the rule.
     */
    it('fails when close rejects on an adapter never opened', async () => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => {
        let isOpened = false
        return {
          open: async (context): Promise<void> => {
            isOpened = true
            await base.open(context)
          },
          close: (options) =>
            isOpened ? base.close(options) : Promise.reject(new Error('never opened'))
        }
      }

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(Error)
    })
  })

  describe('lifecycle.reads-after-close-rejected', () => {
    const id = 'lifecycle.reads-after-close-rejected'

    /**
     * Conformant adapter.
     *
     * After `close`, `handle()`, `ping` and every reader method refuse with `not_ready`.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(id)).toBeUndefined()
    })

    /**
     * No declared section.
     *
     * An adapter without sections has no section read to check; the others still are.
     */
    it('passes when the adapter declares no section', async () => {
      // Act / Assert
      expect(await run(id, { capabilities: { sections: [] } })).toBeUndefined()
    })

    /**
     * Handle after close.
     *
     * A `handle()` that still returns, or throws another reason, breaks the rule.
     */
    it.each([
      ['returns', (): object => ({})],
      [
        'throws another reason',
        (): never => {
          throw new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, { reason: 'not_open' })
        }
      ]
    ])('fails when handle() after close %s', async (_label, handle) => {
      // Act
      const error = await run(id, { patch: () => ({ handle }) })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Ping after close.
     *
     * A ping that resolves, or rejects with another code, after `close` breaks the rule.
     */
    it.each([
      ['resolves', (): Promise<void> => Promise.resolve()],
      [
        'rejects with another code',
        (): Promise<void> => Promise.reject(new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE))
      ]
    ])('fails when ping after close %s', async (_label, ping) => {
      // Act
      const error = await run(id, { patch: () => ({ ping }) })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Reader method after close.
     *
     * Each reader method that still resolves after `close` breaks the rule, whichever it is.
     */
    it.each(READER_METHODS)('fails when %s resolves after close', async (method) => {
      // Arrange
      const patch = readerPatch({ [method]: () => Promise.resolve(null) })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Reader method that rejects with another reason.
     *
     * The rejection must be `not_ready` with `reason: 'closed'`.
     */
    it('fails when a reader rejects with a reason other than closed', async () => {
      // Arrange
      const patch = readerPatch({
        readServerVersion: () =>
          Promise.reject(
            new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, { reason: 'not_open' })
          )
      })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('what a failing case leaves behind', () => {
    /**
     * A failure before the close.
     *
     * A case that fails after it opened an adapter and before its body closes it still closes it,
     * so a defect never leaves a connection pool open.
     */
    it.each([
      [
        'lifecycle.close-past-deadline-destroys',
        (): Parameters<typeof runCase>[3] => () => ({
          holdConnection: (): Promise<() => Promise<void>> =>
            Promise.reject(new Error('no connection to hold'))
        })
      ]
    ])('closes the adapters of %s when the harness fails', async (id, wrapping) => {
      // Act
      const error = await runCase(LIFECYCLE_CASES, id, {}, wrapping())

      // Assert
      expect(error).toEqual(new Error('no connection to hold'))
    })

    /**
     * An adapter that cannot open.
     *
     * The adapter the case built is closed although `open` rejected.
     */
    it('closes the adapter of lifecycle.reads-after-close-rejected when open rejects', async () => {
      // Arrange
      const failure = new Error('cannot open')
      const patch = (): Partial<IDatabaseAdapter> => ({ open: () => Promise.reject(failure) })

      // Act
      const error = await run('lifecycle.reads-after-close-rejected', { patch })

      // Assert
      expect(error).toBe(failure)
    })
  })

  describe('boundaries of lifecycle.open-opens-no-socket', () => {
    const id = 'lifecycle.open-opens-no-socket'

    /**
     * Only the application pool.
     *
     * A snapshot that shows an open application connection after `open` fails the case, with the
     * admin pool at zero and no event.
     */
    it('fails when only the application pool reports a connection after open', async () => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => ({
        poolSnapshot: (): Snapshot => {
          const snapshot = base.poolSnapshot()
          return { ...snapshot, application: { ...snapshot.application, open: 1, idle: 1 } }
        }
      })

      // Act
      const error = await run(id, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Another event.
     *
     * Only an opening is an event the rule forbids at `open`; the closing of a connection is not.
     */
    it('passes when open reports an event that is not an opening', async () => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => ({
        open: async (context): Promise<void> => {
          await base.open(context)
          context.observer.event({ pool: 'admin', event: 'connection_closed' })
        }
      })

      // Act / Assert
      expect(await run(id, { patch })).toBeUndefined()
    })
  })

  describe('boundaries of lifecycle.close-idempotent', () => {
    /**
     * Only the second call differs.
     *
     * A `close` that answers the first and the third call with one promise and the second with
     * another breaks the rule at the second call.
     */
    it('fails when only the second call returns another promise', async () => {
      // Arrange
      const patch = (base: IDatabaseAdapter): Partial<IDatabaseAdapter> => {
        let calls = 0
        let first: Promise<DatabaseCloseResult> | undefined
        return {
          close: (options): Promise<DatabaseCloseResult> => {
            calls += 1
            first ??= base.close(options)
            return calls === 2 ? first.then((result) => result) : first
          }
        }
      }

      // Act
      const error = await run('lifecycle.close-idempotent', { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })
})
