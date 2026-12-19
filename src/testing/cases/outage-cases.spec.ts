/**
 * Unit tests for the outage cases of the conformance kit.
 *
 * Layer: unit.
 * Goal: each case resolves on a conformant scripted adapter and fails, with an `AssertionError`, on
 * a scripted adapter or server that breaks the rule it asserts; every server a case stops is
 * started again and every adapter it built is closed, whether it passed or failed.
 * Mocks: none; the scripted harness stands in for a server. Fake timers drive the cases whose
 * defect makes a bounded wait run to its bound.
 */
import { AssertionError } from 'node:assert'
import { types } from 'node:util'

import { failureOf, findCase } from '../../../test/support/case-helpers'
import { createScriptedHarness } from '../../../test/support/scripted-harness'
import { SimulatedDriverError } from '../../../test/support/simulated-server'
import { CLASSIFY_INPUTS, OUTAGE_CASES } from './outage-cases'

import type { ScriptedHarness, ScriptedOptions } from '../../../test/support/scripted-harness'
import type {
  DatabaseAdapterContext,
  DatabaseOutageReason,
  IDatabaseAdapter
} from '@bymax-one/nest-database'

/** A patch for the members of every adapter the scripted harness builds. */
type Patch = NonNullable<ScriptedOptions['patch']>

/** A classifier. */
type Classifier = IDatabaseAdapter['classifyError']

/** The adapters a harness built, so a test can check they were closed. */
interface Tracked {
  harness: ScriptedHarness
  adapters: IDatabaseAdapter[]
}

/**
 * Builds a scripted harness that remembers every adapter it builds.
 *
 * @param options - The options of the scripted harness; its `patch` still applies.
 * @returns The harness and the adapters, filled as the case builds them.
 */
function track(options: ScriptedOptions = {}): Tracked {
  const adapters: IDatabaseAdapter[] = []
  const harness = createScriptedHarness({
    ...options,
    patch: (base, kind) => {
      adapters.push(base)
      return options.patch?.(base, kind) ?? {}
    }
  })
  return { harness, adapters }
}

/**
 * Tells why `handle()` refuses.
 *
 * @param adapter - An adapter.
 * @returns The `details.reason` of the refusal, or `undefined` when it did not refuse.
 */
function handleRefusal(adapter: IDatabaseAdapter): unknown {
  try {
    adapter.handle()
  } catch (error) {
    return (error as { details?: { reason?: unknown } }).details?.reason
  }
  return undefined
}

/**
 * Runs one outage case and checks that nothing is left behind.
 *
 * @param id - The id of the case.
 * @param options - The options of the scripted harness.
 * @returns What the case rejected with, or `undefined`; the adapters it built are all closed and
 *   the server is running.
 */
async function run(id: string, options?: ScriptedOptions): Promise<unknown> {
  const { harness, adapters } = track(options)
  const failure = await failureOf(findCase(OUTAGE_CASES, id), harness)
  expect(harness.server.isRunning).toBe(true)
  expect(harness.server.sessions.size).toBe(0)
  expect(adapters.length).toBeGreaterThan(0)
  for (const adapter of adapters) {
    expect(handleRefusal(adapter)).toBe('closed')
  }
  return failure
}

/**
 * Builds a patch that replaces the classifier.
 *
 * @param classifyError - The replacement.
 * @returns A patch for the scripted harness.
 */
function classifying(classifyError: Classifier): Patch {
  return () => ({ classifyError })
}

/**
 * Builds a classifier that misbehaves for one hostile input and is conformant otherwise.
 *
 * @param base - The conformant classifier.
 * @param isTarget - Tells which input to misbehave for.
 * @param misbehave - What to do for that input.
 * @returns The classifier.
 */
function misbehavingFor(
  base: Classifier,
  isTarget: (input: unknown) => boolean,
  misbehave: () => DatabaseOutageReason | null
): Classifier {
  return (input) => (isTarget(input) ? misbehave() : base(input))
}

/**
 * Throws, to stand for a classifier that does.
 *
 * @returns Never.
 */
function explode(): never {
  throw new Error('classifier failure')
}

describe('OUTAGE_CASES', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  /**
   * Catalogue.
   *
   * The group holds the six outage cases, in the order of the catalogue.
   */
  it('lists the six cases of the catalogue in order', () => {
    // Assert
    expect(OUTAGE_CASES.map((conformanceCase) => conformanceCase.id)).toEqual([
      'outage.classify-never-throws',
      'outage.unreachable-ping',
      'outage.server-stopped-held-connection',
      'outage.server-stopped-idle-connections',
      'outage.server-error-not-outage',
      'outage.recovers-after-restart'
    ])
    expect(Object.isFrozen(OUTAGE_CASES)).toBe(true)
  })

  describe('the hostile inputs', () => {
    /**
     * Coverage of the kinds of value.
     *
     * The cases of the specification: `null`, `undefined`, a string, a number, `{}`, a frozen
     * object, an object with a throwing getter and a Proxy that throws on every trap.
     */
    it('names the eight values of the specification', () => {
      // Assert
      expect(CLASSIFY_INPUTS.map(([label]) => label)).toEqual([
        'null',
        'undefined',
        'a string',
        'a number',
        'an empty object',
        'a frozen object',
        'an object with throwing getters',
        'a proxy that throws on every trap'
      ])
      expect(Object.isFrozen(CLASSIFY_INPUTS)).toBe(true)
    })

    /**
     * Hostile values are hostile.
     *
     * Touching a member of the last two throws, so a classifier that reads them unguarded fails.
     */
    it('makes the last two values throw when touched', () => {
      // Arrange
      const getters = CLASSIFY_INPUTS[6]?.[1] as { code: unknown; message: unknown; cause: unknown }
      const proxy = CLASSIFY_INPUTS[7]?.[1] as { anything: unknown }

      // Act / Assert
      expect(() => getters.code).toThrow('hostile')
      expect(() => getters.message).toThrow('hostile')
      expect(() => getters.cause).toThrow('hostile')
      expect(() => proxy.anything).toThrow('hostile')
      expect(() => Object.keys(proxy)).toThrow('hostile')
      expect(() => 'x' in proxy).toThrow('hostile')
      expect(() => Reflect.getPrototypeOf(proxy)).toThrow('hostile')
    })
  })

  describe('outage.classify-never-throws', () => {
    const ID = 'outage.classify-never-throws'

    /**
     * Values written out.
     *
     * The string and the frozen object the case passes are the ones the specification names, not
     * any string or any frozen object: a classifier that answers a reason for exactly these fails.
     */
    it.each([
      ['the string error', (input: unknown): boolean => input === 'error'],
      [
        'a frozen object whose code is x',
        (input: unknown): boolean =>
          typeof input === 'object' &&
          input !== null &&
          !types.isProxy(input) &&
          Object.isFrozen(input) &&
          'code' in input &&
          input.code === 'x'
      ]
    ])('fails when it answers a reason for input %#', async (_label, isTarget) => {
      // Arrange
      const patch: Patch = (base) => ({
        classifyError: misbehavingFor(
          (input) => base.classifyError(input),
          isTarget,
          (): DatabaseOutageReason => 'timeout'
        )
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * A classifier that reads every enumerable member.
     *
     * Copying the input touches the getters that are enumerable, so the object with throwing getters
     * fails the case before the proxy does.
     */
    it('fails for the object with throwing getters when the classifier copies its input', async () => {
      // Arrange
      const patch: Patch = () => ({
        classifyError: (input): null => {
          if (typeof input === 'object' && input !== null && !types.isProxy(input)) {
            Object.assign({}, input)
          }
          return null
        }
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
      expect((error as AssertionError).message).toContain('an object with throwing getters')
    })

    /**
     * Conformant adapter.
     *
     * A classifier that answers `null` for every hostile value, before and after `open`.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * A classifier that throws.
     *
     * It fails for each hostile input in turn, before and after `open`.
     */
    it.each(CLASSIFY_INPUTS.map(([label]) => label))(
      'fails when it throws for input %#',
      async (label) => {
        // Arrange
        const target = CLASSIFY_INPUTS.find(([name]) => name === label)?.[1]
        const patch: Patch = (base) => ({
          classifyError: misbehavingFor(
            (input) => base.classifyError(input),
            (input) => input === target,
            explode
          )
        })

        // Act
        const error = await run(ID, { patch })

        // Assert
        expect(error).toBeInstanceOf(AssertionError)
        expect((error as AssertionError).message).toContain(label)
      }
    )

    /**
     * A classifier that invents an outage.
     *
     * Any answer but `null` fails, for each hostile input.
     */
    it.each(CLASSIFY_INPUTS.map(([label]) => label))(
      'fails when it answers a reason for input %#',
      async (label) => {
        // Arrange
        const target = CLASSIFY_INPUTS.find(([name]) => name === label)?.[1]
        const patch: Patch = (base) => ({
          classifyError: misbehavingFor(
            (input) => base.classifyError(input),
            (input) => input === target,
            (): DatabaseOutageReason => 'timeout'
          )
        })

        // Act
        const error = await run(ID, { patch })

        // Assert
        expect(error).toBeInstanceOf(AssertionError)
        expect((error as AssertionError).message).toContain(label)
      }
    )

    /**
     * An answer that is not `null` but is falsy.
     *
     * `undefined` is not `null`, so a classifier that forgets to answer fails.
     */
    it('fails when the classifier answers undefined', async () => {
      // Act
      const error = await run(ID, { patch: classifying((): never => undefined as never) })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Only after `open`.
     *
     * A classifier that is correct until the adapter is open still fails the case.
     */
    it('fails when the classifier misbehaves only once the adapter is open', async () => {
      // Arrange
      const patch: Patch = (base) => {
        let isOpen = false
        return {
          open: async (context: DatabaseAdapterContext): Promise<void> => {
            await base.open(context)
            isOpen = true
          },
          classifyError: (input) => (isOpen ? 'timeout' : base.classifyError(input))
        }
      }

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Only before `open`.
     *
     * A classifier that is wrong only until the adapter is open still fails the case.
     */
    it('fails when the classifier misbehaves only before the adapter is open', async () => {
      // Arrange
      const patch: Patch = (base) => {
        let isOpen = false
        return {
          open: async (context: DatabaseAdapterContext): Promise<void> => {
            await base.open(context)
            isOpen = true
          },
          classifyError: (input) => (isOpen ? base.classifyError(input) : 'timeout')
        }
      }

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('outage.unreachable-ping', () => {
    const ID = 'outage.unreachable-ping'

    /**
     * Conformant adapter.
     *
     * Pinging an address with nothing listening rejects with an error that classifies as
     * `unreachable`.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * The other accepted reason.
     *
     * A connect that times out is an outage the adapter may report as `timeout`.
     */
    it('accepts timeout', async () => {
      // Act / Assert
      expect(
        await run(ID, { patch: classifying((): DatabaseOutageReason => 'timeout') })
      ).toBeUndefined()
    })

    /**
     * Reasons the case does not accept.
     *
     * A refusal to connect is neither a lost connection nor an exhausted pool, and an error that
     * classifies as nothing is not an outage at all.
     */
    it.each([
      ['connection_lost', (): DatabaseOutageReason => 'connection_lost'],
      ['pool_exhausted', (): DatabaseOutageReason => 'pool_exhausted'],
      ['null', (): null => null]
    ])('fails when the error classifies as %s', async (_label, answer) => {
      // Act
      const error = await run(ID, { patch: classifying(answer) })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Ping that resolves.
     *
     * An unreachable address must not answer a ping.
     */
    it('fails when the ping resolves', async () => {
      // Arrange
      const patch: Patch = (_base, kind) =>
        kind === 'unreachable' ? { ping: () => Promise.resolve() } : {}

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Cause chain.
     *
     * The classifier is applied along the chain of causes, so an adapter that wraps the driver's
     * error still passes.
     */
    it('classifies through a wrapped error', async () => {
      // Arrange
      const patch: Patch = (base, kind) =>
        kind === 'unreachable'
          ? {
              ping: async (context): Promise<void> => {
                try {
                  await base.ping(context)
                } catch (error) {
                  throw new Error('wrapped', { cause: error })
                }
              }
            }
          : {}

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })
  })

  describe('outage.server-stopped-held-connection', () => {
    const ID = 'outage.server-stopped-held-connection'

    /**
     * Conformant adapter.
     *
     * With a connection held and the server stopped, the next ping rejects with a reason of the
     * closed set; the server is started again afterwards.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Ping that resolves.
     *
     * With the server stopped a ping cannot succeed.
     */
    it('fails when the ping resolves while the server is stopped', async () => {
      // Act
      const error = await run(ID, {
        patch: () => ({ ping: (): Promise<void> => Promise.resolve() })
      })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Unclassified failure.
     *
     * An error that no link of the chain classifies is not an outage, so it fails.
     */
    it.each([
      ['null', (): null => null],
      [
        'a reason outside the closed set',
        (): DatabaseOutageReason => 'bogus' as DatabaseOutageReason
      ]
    ])('fails when the error classifies as %s', async (_label, answer) => {
      // Act
      const error = await run(ID, { patch: classifying(answer) })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Cleanup after a failure.
     *
     * The server is started again and the held connection released even when the case fails; the
     * shared `run` helper asserts both, this test pins the failing path.
     */
    it('starts the server again when the case fails', async () => {
      // Arrange
      const { harness } = track({ patch: () => ({ ping: (): Promise<void> => Promise.resolve() }) })

      // Act
      const error = await failureOf(findCase(OUTAGE_CASES, ID), harness)

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
      expect(harness.server.isRunning).toBe(true)
    })

    /**
     * Release that fails.
     *
     * A connection that cannot be released after the outage does not hide the verdict.
     */
    it('passes when releasing the held connection fails', async () => {
      // Arrange
      const options: ScriptedOptions = {
        harness: {
          holdConnection: () => Promise.resolve(() => Promise.reject(new Error('release failed')))
        }
      }

      // Act
      const { harness } = track(options)
      const error = await failureOf(findCase(OUTAGE_CASES, ID), harness)

      // Assert
      expect(error).toBeUndefined()
    })
  })

  describe('outage.server-stopped-idle-connections', () => {
    const ID = 'outage.server-stopped-idle-connections'

    /**
     * Conformant adapter.
     *
     * Stopping the server with an idle connection reports `idle_error` with its error and raises
     * nothing unhandled.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Escaping error.
     *
     * An idle connection's error that is reported and also escapes as an uncaught exception fails
     * the case.
     */
    it('fails when the idle error also escapes as an uncaught exception', async () => {
      // Act
      const error = await run(ID, { flaws: { idleErrors: 'both' } })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Unreported error, bounded wait.
     *
     * An adapter that never reports the idle error, or lets it escape instead, fails when the wait
     * of fifteen seconds ends, and not before.
     */
    it.each(['silent', 'escaping'] as const)(
      'fails after fifteen seconds when the idle error is %s',
      async (idleErrors) => {
        // Arrange
        jest.useFakeTimers()
        const outcome = run(ID, { flaws: { idleErrors } }).then(
          (error: unknown) => ({ error }),
          (error: unknown) => ({ error })
        )
        let isDone = false
        void outcome.then(() => {
          isDone = true
        })

        // Act
        await jest.advanceTimersByTimeAsync(14_000)
        const isDoneEarly = isDone
        await jest.advanceTimersByTimeAsync(2_000)
        const { error } = await outcome

        // Assert
        expect(isDoneEarly).toBe(false)
        expect(error).toBeInstanceOf(AssertionError)
        expect((error as AssertionError).message).toContain('idle_error')
      }
    )

    /**
     * Event without its error.
     *
     * An `idle_error` event that carries no error does not satisfy the case.
     */
    it('fails when the idle_error event carries no error', async () => {
      // Arrange
      jest.useFakeTimers()
      const patch: Patch = (base) => ({
        open: (context) =>
          base.open({
            ...context,
            observer: {
              acquire: (observation) => {
                context.observer.acquire(observation)
              },
              event: (observation) => {
                context.observer.event({ pool: observation.pool, event: observation.event })
              }
            }
          })
      })

      // Act
      const outcome = run(ID, { patch })
      await jest.advanceTimersByTimeAsync(16_000)

      // Assert
      expect(await outcome).toBeInstanceOf(AssertionError)
    })

    /**
     * Error on another event.
     *
     * An error attached to an event that is not `idle_error` does not satisfy the case.
     */
    it('fails when only another event carries an error', async () => {
      // Arrange
      jest.useFakeTimers()
      const patch: Patch = (base) => ({
        open: (context) =>
          base.open({
            ...context,
            observer: {
              acquire: (observation) => {
                context.observer.acquire(observation)
              },
              event: (observation) => {
                context.observer.event(
                  observation.event === 'idle_error'
                    ? { ...observation, event: 'connection_closed' }
                    : observation
                )
              }
            }
          })
      })

      // Act
      const outcome = run(ID, { patch })
      await jest.advanceTimersByTimeAsync(16_000)

      // Assert
      expect(await outcome).toBeInstanceOf(AssertionError)
    })

    /**
     * Error after the wait.
     *
     * The process trap is left as it was found, so a later failure is not attributed to the case.
     */
    it('removes its process listeners', async () => {
      // Arrange
      const before = [
        process.listenerCount('uncaughtException'),
        process.listenerCount('unhandledRejection')
      ]

      // Act
      await run(ID)

      // Assert
      expect([
        process.listenerCount('uncaughtException'),
        process.listenerCount('unhandledRejection')
      ]).toEqual(before)
    })
  })

  describe('outage.server-error-not-outage', () => {
    const ID = 'outage.server-error-not-outage'

    /**
     * Conformant adapter.
     *
     * A read cancelled by a time limit of one millisecond rejects with an error that classifies as
     * `null`.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Cancellation taken for an outage.
     *
     * An adapter whose classifier maps the server's cancellation to an outage reason fails.
     */
    it('fails when the cancellation classifies as an outage', async () => {
      // Act
      const error = await run(ID, { isCancellationAnOutage: true })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })

    /**
     * Which read.
     *
     * The first common read the adapter answers is the one cancelled, with a limit of one
     * millisecond, on the admin reader; the ping is never used.
     */
    it('cancels the first answered common read and never pings', async () => {
      // Arrange
      const calls: string[] = []
      const timeouts: number[] = []
      const record =
        (name: string) =>
        (...args: unknown[]): Promise<never> => {
          calls.push(name)
          timeouts.push((args[args.length - 1] as { timeoutMs: number }).timeoutMs)
          return Promise.reject(new SimulatedDriverError('cancelled'))
        }
      const patch: Patch = (base) => ({
        ping: (): Promise<void> => {
          calls.push('ping')
          return Promise.resolve()
        },
        admin: () => ({
          ...base.admin(),
          readStoreSize: record('readStoreSize'),
          readDatasets: record('readDatasets'),
          readSessions: record('readSessions'),
          readSlowOperations: record('readSlowOperations'),
          readAdminAccess: record('readAdminAccess')
        })
      })
      const commonReads = {
        store_size: false,
        datasets: false,
        sessions: true,
        slow_operations: true,
        admin_access: true
      }

      // Act
      const error = await run(ID, { patch, capabilities: { commonReads } })

      // Assert
      expect(error).toBeUndefined()
      expect(calls).toEqual(['readSessions'])
      expect(timeouts).toEqual([1])
    })

    /**
     * No answered common read.
     *
     * An adapter that answers none has nothing to cancel, and no read is made.
     */
    it('makes no read when the adapter answers no common read', async () => {
      // Arrange
      const reader = jest.fn((): Promise<never> => Promise.reject(new Error('unexpected read')))
      const patch: Patch = (base) => ({
        ping: reader,
        admin: () => ({
          ...base.admin(),
          readStoreSize: reader,
          readDatasets: reader,
          readSessions: reader,
          readSlowOperations: reader,
          readAdminAccess: reader,
          readServerVersion: reader,
          readSlowOperationSource: reader,
          readSection: reader
        })
      })
      const commonReads = {
        store_size: false,
        datasets: false,
        sessions: false,
        slow_operations: false,
        admin_access: false
      }

      // Act
      const error = await run(ID, { patch, capabilities: { commonReads } })

      // Assert
      expect(error).toBeUndefined()
      expect(reader).not.toHaveBeenCalled()
    })

    /**
     * Read that finishes inside the limit.
     *
     * A server fast enough to answer in a millisecond gives no verdict, and the case passes.
     */
    it('passes without a verdict when the read resolves', async () => {
      // Arrange
      const patch: Patch = (base) => ({
        admin: () => ({
          ...base.admin(),
          readStoreSize: () =>
            Promise.resolve({
              status: 'ok',
              data: { store: 's', totalBytes: 1, dataBytes: null, indexBytes: null }
            })
        })
      })

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })

    /**
     * Error that is not the driver's.
     *
     * Any rejection the classifier does not recognise is not an outage.
     */
    it('passes when the read rejects with an error nothing classifies', async () => {
      // Arrange
      const patch: Patch = (base) => ({
        admin: () => ({
          ...base.admin(),
          readStoreSize: () => Promise.reject(new Error('syntax error at or near'))
        })
      })

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })

    /**
     * Wrapped cancellation.
     *
     * A cancellation wrapped in another error is classified along the chain, so a classifier that
     * recognises only the cause still fails the case.
     */
    it('fails when the cause of the rejection classifies as an outage', async () => {
      // Arrange
      const patch: Patch = (base) => ({
        admin: () => ({
          ...base.admin(),
          readStoreSize: () =>
            Promise.reject(new Error('wrapped', { cause: new SimulatedDriverError('timeout') }))
        })
      })

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(AssertionError)
    })
  })

  describe('outage.recovers-after-restart', () => {
    const ID = 'outage.recovers-after-restart'

    /**
     * Conformant adapter.
     *
     * After the server starts again a ping succeeds on the same adapter.
     */
    it('passes on a conformant adapter', async () => {
      // Act / Assert
      expect(await run(ID)).toBeUndefined()
    })

    /**
     * Recovery that takes a few tries.
     *
     * The case polls, so a pool that needs more than one ping to recover still passes.
     */
    it('passes when the ping succeeds only on the third try after the restart', async () => {
      // Arrange
      const patch: Patch = (base) => {
        let pings = 0
        return {
          ping: (context): Promise<void> => {
            pings += 1
            return pings === 2 || pings === 3
              ? Promise.reject(new SimulatedDriverError('unreachable'))
              : base.ping(context)
          }
        }
      }

      // Act / Assert
      expect(await run(ID, { patch })).toBeUndefined()
    })

    /**
     * A ping before the stop that fails.
     *
     * The adapter must work before the outage, or the recovery proves nothing.
     */
    it('fails when the first ping, before the stop, rejects', async () => {
      // Arrange
      const patch: Patch = (base) => {
        let pings = 0
        return {
          ping: (context): Promise<void> => {
            pings += 1
            return pings === 1
              ? Promise.reject(new SimulatedDriverError('unreachable'))
              : base.ping(context)
          }
        }
      }

      // Act
      const error = await run(ID, { patch })

      // Assert
      expect(error).toBeInstanceOf(SimulatedDriverError)
    })

    /**
     * No recovery, bounded wait.
     *
     * An adapter that never serves a connection again fails when the wait of thirty seconds ends,
     * and not before.
     */
    it('fails after thirty seconds when the adapter never recovers', async () => {
      // Arrange
      jest.useFakeTimers()
      const outcome = run(ID, { flaws: { isRecoveryBroken: true } })
      let isDone = false
      void outcome.then(
        () => {
          isDone = true
        },
        () => {
          isDone = true
        }
      )
      // The ping before the stop is made while the server still serves.

      // Act
      await jest.advanceTimersByTimeAsync(29_000)
      const isDoneEarly = isDone
      await jest.advanceTimersByTimeAsync(2_000)
      const error = await outcome

      // Assert
      expect(isDoneEarly).toBe(false)
      expect(error).toBeInstanceOf(AssertionError)
      expect((error as AssertionError).message).toContain('a ping to succeed')
    })
  })
})
