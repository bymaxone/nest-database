/**
 * Unit tests for the secrets case of the conformance kit.
 *
 * Layer: unit.
 * Goal: the case resolves on a conformant scripted adapter and fails when a secret appears in any
 * place the contract names: a description, a capability set, a read result, the message, details or
 * body of a rejection, an event or an acquire. The raw `error` of an event and a rejection that is
 * not a `DatabaseException` are the driver's own and are not searched.
 * Mocks: none; the scripted harness stands in for a server and a flawed adapter is a patch of it.
 */
import { AssertionError } from 'node:assert'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  readerPatchFor,
  rejectingCloseAt,
  resolvingPatch,
  runCase
} from '../../../test/support/case-helpers'
import { SCRIPTED_SECRETS } from '../../../test/support/scripted-harness'
import { SECRETS_CASES } from './secrets-cases'

import type { AdapterKind, ScriptedOptions } from '../../../test/support/scripted-harness'
import type {
  AdminReadOutcome,
  DatabaseCloseResult,
  IDatabaseAdapter
} from '@bymax-one/nest-database'
import type { StoreSize } from '@bymax-one/nest-database/shared'

const ID = 'secrets.none-in-any-output'

/** A secret the scripted harness configured. */
const SECRET = SCRIPTED_SECRETS[0] ?? 'missing'

/** Every adapter kind. */
const ALL_KINDS: readonly AdapterKind[] = ['standard', 'read_only', 'unreachable']

/** Every reader method whose result the case reads. */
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
 * Runs the case.
 *
 * @param options - The defects and the capabilities of the scripted harness.
 * @param secrets - The secrets the harness reports; the scripted ones by default.
 * @returns What the case rejected with, or `undefined`.
 */
function run(options?: ScriptedOptions, secrets?: readonly string[]): Promise<unknown> {
  return runCase(SECRETS_CASES, ID, options, () => (secrets === undefined ? {} : { secrets }))
}

/**
 * Builds an exception that leaks through one of the three places a rejection exposes.
 *
 * @param place - Where the secret is written.
 * @returns The exception.
 */
function leakingException(place: 'message' | 'details' | 'response'): DatabaseException {
  const exception = new DatabaseException(
    DATABASE_ERROR_CODES.ADMIN_BUSY,
    place === 'details' ? { leaked: SECRET } : undefined
  )
  if (place === 'message') {
    exception.message = SECRET
  }
  if (place === 'response') {
    exception.getResponse = (): object => ({ leaked: SECRET })
  }
  return exception
}

/**
 * Builds a patch that makes every adapter reject its aborted reads with an error.
 *
 * @param error - What the reads reject with.
 * @returns A patch for the scripted harness.
 */
function rejectingReads(error: Error): NonNullable<ScriptedOptions['patch']> {
  return readerPatchFor(ALL_KINDS, () => ({
    readStoreSize: (): Promise<never> => Promise.reject(error)
  }))
}

describe('SECRETS_CASES', () => {
  /**
   * Catalogue.
   *
   * The group holds the one secrets case, frozen.
   */
  it('lists the one case of the catalogue', () => {
    // Assert
    expect(SECRETS_CASES.map((conformanceCase) => conformanceCase.id)).toEqual([ID])
    expect(Object.isFrozen(SECRETS_CASES)).toBe(true)
  })

  describe(ID, () => {
    /**
     * Conformant adapter.
     *
     * The scripted adapter returns nothing the harness configured as a secret.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run()).toBeUndefined()
    })

    /**
     * Declared sections.
     *
     * The sections an adapter declares are read too; the case passes with several.
     */
    it('passes with every common read refused', async () => {
      // Act
      const error = await run({
        capabilities: {
          commonReads: {
            store_size: false,
            datasets: false,
            sessions: false,
            slow_operations: false,
            admin_access: false
          }
        }
      })

      // Assert
      expect(error).toBeUndefined()
    })

    /**
     * No secret configured.
     *
     * A harness that configures none leaves nothing to search for, so the case cannot pass.
     */
    it('fails when the harness configures no secret', async () => {
      // Act
      const error = await run({}, [])

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * An empty secret.
     *
     * An empty string is in every text, so it is not a secret to search for.
     */
    it('fails when a secret is an empty string', async () => {
      // Act
      const error = await run({}, [SECRET, ''])

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Each secret.
     *
     * Every secret the harness configured is searched, not only the first.
     */
    it.each(SCRIPTED_SECRETS)('fails when %s is in a description', async (secret) => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (base) => ({
        describe: () => Object.assign({}, base.describe(), { leaked: secret })
      })

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A secret as part of a longer text.
     *
     * The search is for the secret inside any text, not for a text equal to it.
     */
    it('fails when a secret is part of a longer text', async () => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (base) => ({
        describe: () => Object.assign({}, base.describe(), { leaked: `x ${SECRET} y` })
      })

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A secret JSON writes as an escape.
     *
     * The collected text is JSON, which writes a newline, a double quote and a backslash as escape
     * sequences; a secret holding one is still found, and one that leaks nothing still passes.
     */
    it.each([
      ['a newline', '-----BEGIN KEY-----\nabc\n-----END KEY-----'],
      ['a double quote', 'pass"word'],
      ['a backslash', 'pass\\word'],
      ['a tab', 'pass\tword']
    ])('finds a secret holding %s', async (_label, secret) => {
      // Arrange
      const leaking: NonNullable<ScriptedOptions['patch']> = (base) => ({
        describe: () => Object.assign({}, base.describe(), { leaked: secret })
      })

      // Act
      const leaked = await run({ patch: leaking }, [SECRET, secret])
      const clean = await run({}, [SECRET, secret])

      // Assert
      expect(leaked).toBeInstanceOf(AssertionError)
      expect(clean).toBeUndefined()
    })

    /**
     * The description before and after `open`.
     *
     * A description that leaks only before `open`, or only after, fails.
     */
    it.each([
      ['before open', false],
      ['after open', true]
    ])('fails when the description leaks %s', async (_label, isLeakingWhenOpen) => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (base) => {
        let isOpen = false
        return {
          open: async (options): Promise<void> => {
            await base.open(options)
            isOpen = true
          },
          describe: () =>
            isOpen === isLeakingWhenOpen
              ? Object.assign({}, base.describe(), { leaked: SECRET })
              : base.describe()
        }
      }

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * The capability set.
     *
     * A secret in `describeCapabilities()` fails.
     */
    it('fails when the capabilities hold a secret', async () => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (base) => ({
        describeCapabilities: () =>
          Object.assign({}, base.describeCapabilities(), { leaked: SECRET })
      })

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Every reader result.
     *
     * A secret in the result of any reader method, sections included, fails.
     */
    it.each(READER_METHODS)('fails when the result of %s holds a secret', async (method) => {
      // Arrange
      const patch = resolvingPatch(['standard'], method, {
        status: 'ok',
        data: { leaked: SECRET }
      })

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A read made with an aborted signal.
     *
     * A secret that appears only in a read whose signal was aborted fails.
     */
    it('fails when a read with an aborted signal resolves a secret', async () => {
      // Arrange
      const patch = readerPatchFor(['standard'], (real) => ({
        readStoreSize: (context): Promise<AdminReadOutcome<StoreSize>> =>
          context.signal.aborted
            ? Promise.resolve({ status: 'ok', data: { leaked: SECRET } } as never)
            : real.readStoreSize(context)
      }))

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A read made after `close`.
     *
     * A secret that appears only after the adapter was closed fails.
     */
    it('fails when a read after close resolves a secret', async () => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (base, kind) => {
        let isClosed = false
        return {
          close: async (options): Promise<DatabaseCloseResult> => {
            isClosed = true
            return base.close(options)
          },
          admin: () => ({
            ...base.admin(),
            readServerVersion: (context) =>
              isClosed && kind === 'standard'
                ? Promise.resolve(SECRET)
                : base.admin().readServerVersion(context)
          })
        }
      }

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * What a rejection exposes.
     *
     * A `DatabaseException` is searched through its message, its details and its response body.
     */
    it.each(['message', 'details', 'response'] as const)(
      'fails when a rejection leaks through its %s',
      async (place) => {
        // Act
        const error = await run({ patch: rejectingReads(leakingException(place)) })

        // Assert
        expect(error).toBeInstanceOf(AssertionError)
      }
    )

    /**
     * An exception that holds no secret.
     *
     * The rejection is searched and found clean.
     */
    it('passes when a rejection is a DatabaseException with no secret', async () => {
      // Arrange
      const exception = new DatabaseException(DATABASE_ERROR_CODES.ADMIN_BUSY, { retryable: true })

      // Act
      const error = await run({ patch: rejectingReads(exception) })

      // Assert
      expect(error).toBeUndefined()
    })

    /**
     * A driver error.
     *
     * A rejection that is not a `DatabaseException` is the driver's own error: the contract lets
     * the adapter pass it on and the core never serializes it, so it is not searched.
     */
    it('does not search a rejection that is not a DatabaseException', async () => {
      // Act
      const error = await run({ patch: rejectingReads(new Error(SECRET)) })

      // Assert
      expect(error).toBeUndefined()
    })

    /**
     * Pinging an unreachable address.
     *
     * A `DatabaseException` that leaks through its details fails; one that does not, passes.
     */
    it.each([
      [true, AssertionError],
      [false, undefined]
    ])('judges an unreachable ping whose exception leaks: %s', async (isLeaking, expected) => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (_base, kind) =>
        kind === 'unreachable'
          ? {
              ping: (): Promise<never> =>
                Promise.reject(
                  new DatabaseException(
                    DATABASE_ERROR_CODES.UNAVAILABLE,
                    isLeaking ? { leaked: SECRET } : undefined
                  )
                )
            }
          : {}

      // Act
      const error = await run({ patch })

      // Assert
      if (expected === undefined) {
        expect(error).toBeUndefined()
      } else {
        expect(error).toBeInstanceOf(expected)
      }
    })

    /**
     * The refusal of `handle()` after close.
     *
     * A secret in the refusal fails.
     */
    it('fails when the refusal of handle() after close holds a secret', async () => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (base, kind) => {
        let isClosed = false
        return kind === 'standard'
          ? {
              close: async (options): Promise<DatabaseCloseResult> => {
                isClosed = true
                return base.close(options)
              },
              handle: (): unknown => {
                if (isClosed) {
                  throw new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, {
                    leaked: SECRET
                  })
                }
                return base.handle()
              }
            }
          : {}
      }

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * What an observer is told.
     *
     * A secret in an event or in an acquire fails, whichever adapter reports it.
     */
    it.each([
      ['an event of the standard adapter', 'standard', 'event'],
      ['an event of the unreachable adapter', 'unreachable', 'event'],
      ['an acquire of the standard adapter', 'standard', 'acquire'],
      ['an acquire of the unreachable adapter', 'unreachable', 'acquire']
    ] as const)('fails when %s holds a secret', async (_label, reporter, channel) => {
      // Arrange
      const patch: NonNullable<ScriptedOptions['patch']> = (base, kind) =>
        kind === reporter
          ? {
              open: async (options): Promise<void> => {
                const { observer } = options
                if (channel === 'event') {
                  observer.event({
                    pool: 'application',
                    event: 'connection_opened',
                    ...({ leaked: SECRET } as object)
                  })
                } else {
                  observer.acquire({
                    pool: 'application',
                    durationMs: 1,
                    outcome: 'acquired',
                    ...({ leaked: SECRET } as object)
                  })
                }
                await base.open(options)
              }
            }
          : {}

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * The raw error of an event.
     *
     * The `error` of an event is the driver's own error and may name anything: it is not searched.
     */
    it.each(['event', 'acquire'] as const)(
      'does not search the raw error of an %s',
      async (channel) => {
        // Arrange
        const patch: NonNullable<ScriptedOptions['patch']> = (base) => ({
          open: async (options): Promise<void> => {
            const { observer } = options
            if (channel === 'event') {
              observer.event({
                pool: 'application',
                event: 'idle_error',
                error: new Error(SECRET)
              })
            } else {
              observer.acquire({
                pool: 'application',
                durationMs: 1,
                outcome: 'error',
                ...({ error: SECRET } as object)
              })
            }
            await base.open(options)
          }
        })

        // Act
        const error = await run({ patch })

        // Assert
        expect(error).toBeUndefined()
      }
    )

    /**
     * Values JSON cannot write.
     *
     * A `bigint` and a cycle in a result do not make the case throw, and a secret next to them is
     * still found.
     */
    it.each([
      ['passes', false],
      ['fails', true]
    ])('%s when a result holds a bigint and a cycle', async (_label, isLeaking) => {
      // Arrange
      const cyclic: Record<string, unknown> = { big: 10n }
      cyclic.self = cyclic
      if (isLeaking) {
        cyclic.leaked = SECRET
      }
      const patch = resolvingPatch(['standard'], 'readStoreSize', { status: 'ok', data: cyclic })

      // Act
      const error = await run({ patch })

      // Assert
      if (isLeaking) {
        expect(error).toBeInstanceOf(AssertionError)
      } else {
        expect(error).toBeUndefined()
      }
    })

    /**
     * The adapters it builds.
     *
     * Both the adapter it reads and the unreachable one are closed when the case ends, even when it
     * fails.
     */
    it('closes every adapter it built when it fails', async () => {
      // Arrange
      const closed: IDatabaseAdapter[] = []
      const patch: NonNullable<ScriptedOptions['patch']> = (base) => ({
        close: (options): Promise<DatabaseCloseResult> => {
          closed.push(base)
          return base.close(options)
        },
        describe: () => Object.assign({}, base.describe(), { leaked: SECRET })
      })

      // Act
      const error = await run({ patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
      expect(new Set(closed).size).toBe(2)
    })

    /**
     * A close that rejects.
     *
     * When the close of one adapter rejects, the other is still closed.
     */
    it.each([0, 1])(
      'closes the other adapter when the close of adapter %i rejects',
      async (position) => {
        // Act
        const error = await run({ patch: rejectingCloseAt(position) })

        // Assert
        expect(error).toEqual(new Error('broken close'))
      }
    )
  })
})
