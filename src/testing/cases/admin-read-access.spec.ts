/**
 * Unit tests for the session client, admin access, server version, timeout and abort admin read
 * cases of the conformance kit.
 *
 * Layer: unit.
 * Goal: each case resolves on a conformant scripted adapter and fails on a scripted adapter that
 * breaks the rule it asserts: a client list at limit zero, a list that is too long or unsorted, a
 * read-only account that can write, a version that changes, a connection that is not given back,
 * an aborted read that resolves.
 * Mocks: none; the scripted harness stands in for a server. Fake timers drive the cases whose
 * defect makes a bounded wait run to its bound.
 */
import { AssertionError } from 'node:assert'

import {
  NO_COMMON_READS,
  mapOutcome,
  readerPatchFor,
  resolvingPatch,
  runCase
} from '../../../test/support/case-helpers'
import { ADMIN_READ_CASES } from './admin-read-cases'

import type { AdapterKind, ScriptedOptions } from '../../../test/support/scripted-harness'
import type {
  AdminReadOutcome,
  DatabaseReadContext,
  IDatabaseAdapter
} from '@bymax-one/nest-database'
import type { AdminAccess, RawSessions } from '@bymax-one/nest-database/shared'

/**
 * Runs one admin read case.
 *
 * @param id - The id of the case.
 * @param options - The defects and the capabilities of the scripted harness.
 * @returns What the case rejected with, or `undefined`.
 */
function run(id: string, options?: ScriptedOptions): Promise<unknown> {
  return runCase(ADMIN_READ_CASES, id, options)
}

/** Both kinds of adapter a case may build. */
const BOTH = ['standard', 'read_only'] as const

/** A pool snapshot. */
type Snapshot = ReturnType<IDatabaseAdapter['poolSnapshot']>

/**
 * Builds a patch that changes the sessions every adapter returns, given the limit of the read.
 *
 * @param change - Builds the sessions a flawed adapter returns.
 * @returns A patch for the scripted harness.
 */
function sessionsPatch(
  change: (sessions: RawSessions, clientAddressLimit: number) => RawSessions
): NonNullable<ScriptedOptions['patch']> {
  return readerPatchFor(BOTH, (real) => ({
    readSessions: (params, context): Promise<AdminReadOutcome<RawSessions>> =>
      mapOutcome(real.readSessions(params, context), (data) =>
        change(data, params.clientAddressLimit)
      )
  }))
}

/**
 * Builds a patch that changes what the admin pool reports.
 *
 * @param admin - Builds the admin pool's figures from the real ones.
 * @returns A patch for the scripted harness.
 */
function adminSnapshot(
  admin: (real: Snapshot['admin']) => Snapshot['admin']
): NonNullable<ScriptedOptions['patch']> {
  return (base) => ({
    poolSnapshot: (): Snapshot => {
      const snapshot = base.poolSnapshot()
      return { ...snapshot, admin: admin(snapshot.admin) }
    }
  })
}

/**
 * Builds a patch that makes the version every adapter of some kinds reports.
 *
 * @param kinds - The kinds of adapter it applies to.
 * @param version - Called on every read; returns what the read resolves.
 * @returns A patch for the scripted harness.
 */
function versionPatch(
  kinds: readonly AdapterKind[],
  version: (read: number) => unknown
): NonNullable<ScriptedOptions['patch']> {
  let reads = 0
  return readerPatchFor(kinds, () => ({
    readServerVersion: (): Promise<string> => {
      reads += 1
      return Promise.resolve(version(reads) as string)
    }
  }))
}

/**
 * Runs a case under fake timers, advancing them until it ends.
 *
 * @param start - Starts the case.
 * @param advanceMs - How far to advance the timers, in total.
 * @returns What the case rejected with, or `undefined`.
 */
async function underFakeTimers(start: () => Promise<unknown>, advanceMs: number): Promise<unknown> {
  jest.useFakeTimers()
  const outcome = start()
  await jest.advanceTimersByTimeAsync(advanceMs)
  return outcome
}

describe('the client, access, version, timeout and abort admin read cases', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  describe('admin-reads.session-clients-bounded', () => {
    const ID = 'admin-reads.session-clients-bounded'

    /**
     * Conformant adapter.
     *
     * No list at limit 0, a bounded and ranked list at the other limits.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * An engine that cannot group by client.
     *
     * With `hasSessionClients: false` the list is `null` at every limit, and the case passes.
     */
    it('passes when the engine has no session clients', async () => {
      // Act / Assert
      expect(await run(ID, { capabilities: { hasSessionClients: false } })).toBeUndefined()
    })

    /**
     * Limits.
     *
     * The case reads with the limit 0, the smallest and the largest the options accept.
     */
    it('reads with the limits 0, 1 and 10000', async () => {
      // Arrange
      const limits: number[] = []
      const patch = sessionsPatch((sessions, limit) => {
        limits.push(limit)
        return sessions
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeUndefined()
      expect(limits).toEqual([0, 1, 10_000])
    })

    /**
     * A list at limit zero.
     *
     * Even an empty list is not `null`, and `null` is what limit 0 asks for.
     */
    it('fails when limit 0 returns a list', async () => {
      // Arrange
      const patch = sessionsPatch((sessions, limit) =>
        limit === 0 ? { ...sessions, byClient: [] } : sessions
      )

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A list that is too long.
     *
     * At limit `n`, `n + 1` entries are allowed and more are not.
     */
    it.each([
      [1, 2, undefined],
      [1, 3, AssertionError],
      [10_000, 4, undefined]
    ])('with the limit %s, %s entries are judged %s', async (limit, entries, expected) => {
      // Arrange
      const patch = sessionsPatch((sessions, requested) => ({
        ...sessions,
        byClient:
          requested === limit
            ? Array.from({ length: entries }, (_unused, index) => ({
                address: `192.0.2.${String(index + 1)}`,
                count: entries - index
              }))
            : sessions.byClient
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      if (expected === undefined) {
        expect(error).toBeUndefined()
      } else {
        expect(error).toBeInstanceOf(expected)
      }
    })

    /**
     * An order that is not most sessions first.
     *
     * Ascending counts fail; equal counts pass.
     */
    it.each([
      ['ascending counts', [1, 2], true],
      ['descending counts', [2, 1], false],
      ['equal counts', [2, 2], false]
    ])('judges %s', async (_label, counts, shouldFail) => {
      // Arrange
      const patch = sessionsPatch((sessions, limit) => ({
        ...sessions,
        byClient:
          limit === 10_000
            ? counts.map((count, index) => ({ address: `192.0.2.${String(index + 1)}`, count }))
            : sessions.byClient
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      if (shouldFail) {
        expect(error).toBeInstanceOf(AssertionError)
      } else {
        expect(error).toBeUndefined()
      }
    })

    /**
     * No list where one is declared.
     *
     * An engine that declares session clients and returns `null` at a limit above zero fails.
     */
    it('fails when a positive limit returns null although session clients are declared', async () => {
      // Arrange
      const patch = sessionsPatch((sessions, limit) =>
        limit > 0 ? { ...sessions, byClient: null } : sessions
      )

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A list where none is declared.
     *
     * An engine that declares no session clients and returns a list fails.
     */
    it('fails when a list is returned although session clients are not declared', async () => {
      // Arrange
      const patch = sessionsPatch((sessions) => ({ ...sessions, byClient: [] }))

      // Act
      const error = await run(ID, { capabilities: { hasSessionClients: false }, patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('admin-reads.admin-access-shape', () => {
    const ID = 'admin-reads.admin-access-shape'

    /**
     * Conformant adapter.
     *
     * The access has the declared shape; under the read-only account it cannot write.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Read refused.
     *
     * With the capability `false`, both reads are refused and the case passes.
     */
    it('passes when the read is refused', async () => {
      // Act / Assert
      expect(await run(ID, { capabilities: NO_COMMON_READS })).toBeUndefined()
    })

    /**
     * One read per account.
     *
     * The access is read once on the adapter of each kind.
     */
    it('reads the access once on each kind of adapter', async () => {
      // Arrange
      const kinds: string[] = []
      const patch: NonNullable<ScriptedOptions['patch']> = (base, kind) => ({
        admin: () => ({
          ...base.admin(),
          readAdminAccess: (context): Promise<AdminReadOutcome<AdminAccess>> => {
            kinds.push(kind)
            return base.admin().readAdminAccess(context)
          }
        })
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeUndefined()
      expect(kinds).toEqual(['standard', 'read_only'])
    })

    /**
     * A read-only account that can write.
     *
     * `canWrite: true` under the read-only account fails; `false` and `null` pass.
     */
    it.each([
      [true, true],
      [false, false],
      [null, false]
    ])('judges canWrite %s under the read-only account', async (canWrite, shouldFail) => {
      // Arrange
      const patch = resolvingPatch(['read_only'], 'readAdminAccess', {
        status: 'ok',
        data: { isSuperuser: false, canWrite }
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      if (shouldFail) {
        expect(error).toBeInstanceOf(AssertionError)
      } else {
        expect(error).toBeUndefined()
      }
    })

    /**
     * The other account.
     *
     * The account that can write may say so.
     */
    it('passes when the account that can write says so', async () => {
      // Arrange
      const patch = resolvingPatch(['standard'], 'readAdminAccess', {
        status: 'ok',
        data: { isSuperuser: true, canWrite: true }
      })

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })

    /**
     * A malformed access.
     *
     * A member that is not `true`, `false` or `null` fails, on either account.
     */
    it.each([['standard'], ['read_only']] as const)(
      'fails when the %s account answers a malformed access',
      async (kind) => {
        // Arrange
        const patch = resolvingPatch([kind], 'readAdminAccess', {
          status: 'ok',
          data: { isSuperuser: 'yes', canWrite: false }
        })

        // Act
        const error = await run(ID, { patch })

        // Assert
        expect(error).toBeInstanceOf(AssertionError)
      }
    )
  })

  describe('admin-reads.server-version-stable', () => {
    const ID = 'admin-reads.server-version-stable'

    /**
     * Conformant adapter.
     *
     * The version is a non-empty string, the same four times.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Four reads.
     *
     * Two on each kind of adapter.
     */
    it('reads the version twice on each kind of adapter', async () => {
      // Arrange
      const kinds: AdapterKind[] = []
      const patch: NonNullable<ScriptedOptions['patch']> = (base, kind) => ({
        admin: () => ({
          ...base.admin(),
          readServerVersion: (context: DatabaseReadContext): Promise<string | null> => {
            kinds.push(kind)
            return base.admin().readServerVersion(context)
          }
        })
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeUndefined()
      expect(kinds).toEqual(['standard', 'standard', 'read_only', 'read_only'])
    })

    /**
     * A version that is `null`.
     *
     * An engine that does not report a version passes.
     */
    it('passes when the version is null everywhere', async () => {
      // Act / Assert
      expect(await run(ID, { patch: versionPatch(BOTH, () => null) })).toBeUndefined()
    })

    /**
     * Versions that are not acceptable.
     *
     * An empty string, a number and a string that is only a number's text are judged.
     */
    it.each([
      ['an empty string', '', true],
      ['a number', 42, true],
      ['a non-empty string', '16.3', false]
    ])('judges %s', async (_label, version, shouldFail) => {
      // Act
      const error = await run(ID, { patch: versionPatch(BOTH, () => version) })

      // Assert
      if (shouldFail) {
        expect(error).toBeInstanceOf(AssertionError)
      } else {
        expect(error).toBeUndefined()
      }
    })

    /**
     * A version that changes.
     *
     * Between two reads, between the two accounts, and from a string to `null`.
     */
    it.each([
      ['between two reads', versionPatch(['standard'], (read) => `1.${String(read)}`)],
      ['between the accounts', versionPatch(['read_only'], () => '2.0')],
      ['from a string to null', versionPatch(['read_only'], () => null)]
    ])('fails when the version changes %s', async (_label, patch) => {
      // Arrange
      const base = versionPatch(['standard'], () => '1.0')

      // Act
      const error = await run(ID, {
        patch: (adapter, kind) => ({ ...base(adapter, kind), ...patch(adapter, kind) })
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('admin-reads.timeout-frees-connection', () => {
    const ID = 'admin-reads.timeout-frees-connection'

    /**
     * Conformant adapter.
     *
     * A read cancelled by a 1 ms limit gives its connection back; the next read succeeds.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Every supported read.
     *
     * Each is read with the limit of 1 ms and then with the usual limit.
     */
    it('reads each supported read with 1 ms and then with the usual limit', async () => {
      // Arrange
      const timeouts: number[] = []
      const patch = readerPatchFor(['standard'], (real) => ({
        readServerVersion: (context): Promise<string | null> => {
          timeouts.push(context.timeoutMs)
          return real.readServerVersion(context)
        }
      }))

      // Act
      const error = await run(ID, { capabilities: NO_COMMON_READS, patch })

      // Assert
      expect(error).toBeUndefined()
      expect(timeouts).toEqual([1, 5000])
    })

    /**
     * A read that finishes inside the limit.
     *
     * A server fast enough to answer in a millisecond gives no verdict, and the case goes on.
     */
    it('passes when the read finishes before its limit', async () => {
      // Arrange
      const patch = resolvingPatch(['standard'], 'readServerVersion', '1.0')

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })

    /**
     * A next read that fails.
     *
     * The connection of the cancelled read is in an unknown state: the next read rejects.
     */
    it('fails when the next read rejects', async () => {
      // Arrange
      const patch = readerPatchFor(['standard'], (real) => ({
        readStoreSize: (context): Promise<AdminReadOutcome<never>> =>
          context.timeoutMs === 1
            ? (real.readStoreSize(context) as Promise<AdminReadOutcome<never>>)
            : Promise.reject(new Error('connection in an unknown state'))
      }))

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A connection that is not given back.
     *
     * The case waits two seconds for the admin pool to take it back, and not longer.
     */
    it('fails after two seconds when the connection is not given back', async () => {
      // Arrange
      const start = (): Promise<unknown> => run(ID, { isCancelledReadLeaking: true })
      let isDone = false

      // Act
      jest.useFakeTimers()
      const outcome = start()
      void outcome.then(() => {
        isDone = true
      })
      await jest.advanceTimersByTimeAsync(1_900)
      const isDoneEarly = isDone
      await jest.advanceTimersByTimeAsync(300)
      // The adapter still holds the leaked connection, so closing it waits for its deadline.
      await jest.advanceTimersByTimeAsync(6_000)
      const error = await outcome

      // Assert
      expect(isDoneEarly).toBe(false)
      expect(error).toBeInstanceOf(AssertionError)
      expect((error as AssertionError).message).toContain('take its connection back')
    })

    /**
     * A connection that comes back late.
     *
     * The pool is looked at again until it is at rest.
     */
    it('passes when the connection comes back after a few looks', async () => {
      // Arrange
      let looks = 0
      const patch = adminSnapshot((admin) => {
        looks += 1
        return looks < 4 ? { ...admin, inUse: 1 } : admin
      })

      // Act / Assert
      expect(await underFakeTimers(() => run(ID, { patch }), 500)).toBeUndefined()
    })
  })

  describe('admin-reads.pre-aborted-signal', () => {
    const ID = 'admin-reads.pre-aborted-signal'

    /**
     * Conformant adapter.
     *
     * Each read with an aborted signal rejects and no admin session is opened.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Every supported read, aborted.
     *
     * Each is called with a signal that is already aborted.
     */
    it('calls each supported read with an aborted signal', async () => {
      // Arrange
      const aborted: boolean[] = []
      const patch = readerPatchFor(['standard'], (real) => ({
        readServerVersion: (context): Promise<string | null> => {
          aborted.push(context.signal.aborted)
          return real.readServerVersion(context)
        }
      }))

      // Act
      const error = await run(ID, { capabilities: NO_COMMON_READS, patch })

      // Assert
      expect(error).toBeUndefined()
      expect(aborted).toEqual([true])
    })

    /**
     * A read that ignores the abort.
     *
     * A read that resolves although its signal was aborted fails the case.
     */
    it('fails when a read resolves although its signal is aborted', async () => {
      // Arrange
      const patch = resolvingPatch(['standard'], 'readServerVersion', '1.0')

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A session opened for nothing.
     *
     * The admin pool must still be empty after the aborted reads.
     */
    it('fails when an admin session was opened', async () => {
      // Act
      const error = await run(ID, { patch: adminSnapshot((admin) => ({ ...admin, open: 1 })) })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })
})
