/**
 * Unit tests for `createFakeAdapter`: lifecycle, ping, error classification and close.
 *
 * Layer: unit.
 * Goal: the state machine of the specification holds, the never-throwing members never throw,
 * and `close` is memoised and never rejects.
 * Mocks: `jest.fn` scripts only; no socket, timer or environment variable is used.
 */
import { DATABASE_ERROR_CODES } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  CLOSED,
  NOT_OPEN,
  OPEN_CONTEXT,
  READER_CALLS,
  openAdapter,
  openAdapterWithPendingClose,
  readContext,
  rejectionOf,
  thrownBy
} from '../../test/support/fake-adapter-helpers'

import type { DatabaseCloseResult } from '@bymax-one/nest-database'

describe('createFakeAdapter lifecycle', () => {
  /**
   * Before `open`.
   *
   * Use of the handle, a ping or any read rejects with `not_ready` and `reason: 'not_open'`.
   */
  it('refuses the handle, the ping and every read with not_open before open', async () => {
    // Arrange
    const adapter = createFakeAdapter()

    // Act / Assert
    expect(thrownBy(() => adapter.handle())).toMatchObject(NOT_OPEN)
    expect(await rejectionOf(adapter.ping(readContext()))).toMatchObject(NOT_OPEN)
    for (const [, call] of READER_CALLS) {
      expect(await rejectionOf(call(adapter.admin(), readContext()))).toMatchObject(NOT_OPEN)
    }
  })

  /**
   * After `close` began.
   *
   * Use of the handle, a ping or any read rejects with `not_ready` and `reason: 'closed'`, in the
   * `closing` state as in the `closed` one.
   */
  it.each(['closing', 'closed'] as const)(
    'refuses the handle, the ping and every read with closed in the %s state',
    async (phase) => {
      // Arrange
      const { adapter, release } = await openAdapterWithPendingClose()
      const closing = adapter.close({ deadlineMs: 10 })
      if (phase === 'closed') {
        release()
        await closing
      }

      // Act / Assert
      expect(thrownBy(() => adapter.handle())).toMatchObject(CLOSED)
      expect(await rejectionOf(adapter.ping(readContext()))).toMatchObject(CLOSED)
      for (const [, call] of READER_CALLS) {
        expect(await rejectionOf(call(adapter.admin(), readContext()))).toMatchObject(CLOSED)
      }
      release()
      await closing
    }
  )

  /**
   * Open state.
   *
   * Once open, the handle, the ping and the reads work.
   */
  it('serves the handle, the ping and every read once open', async () => {
    // Arrange
    const adapter = await openAdapter()

    // Act / Assert
    expect(adapter.handle()).toBeDefined()
    await expect(adapter.ping(readContext())).resolves.toBeUndefined()
    for (const [, call] of READER_CALLS) {
      await expect(call(adapter.admin(), readContext())).resolves.toBeDefined()
    }
  })

  /**
   * No reopening.
   *
   * An adapter is single-use: `open` after `close` began rejects with `closed`, in either state.
   */
  it.each(['closing', 'closed'] as const)(
    'rejects open with closed once close has started (%s)',
    async (phase) => {
      // Arrange
      const { adapter, release } = await openAdapterWithPendingClose()
      const closing = adapter.close({ deadlineMs: 10 })
      if (phase === 'closed') {
        release()
        await closing
      }

      // Act
      const reopening = adapter.open(OPEN_CONTEXT)

      // Assert
      await expect(reopening).rejects.toMatchObject({
        code: DATABASE_ERROR_CODES.NOT_READY,
        details: { reason: 'closed' }
      })
      release()
      await closing
    }
  )

  /**
   * Repeated open.
   *
   * A second `open` while open (or while opening) resolves without effect: the hook and the
   * script ran once.
   */
  it('runs the open hook and script once for repeated and concurrent opens', async () => {
    // Arrange
    const onOpen = jest.fn()
    const open = jest.fn(() => Promise.resolve())
    const adapter = createFakeAdapter({ onOpen, open })

    // Act
    const first = adapter.open(OPEN_CONTEXT)
    const concurrent = adapter.open(OPEN_CONTEXT)
    await Promise.all([first, concurrent])
    await adapter.open(OPEN_CONTEXT)

    // Assert
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(1)
  })

  /**
   * Observer hand-off.
   *
   * `onOpen` receives the very context the core handed `open`, so a test can drive acquisitions
   * and pool events through its observer; the hook runs before the open script.
   */
  it('hands the open context to onOpen before it runs the open script', async () => {
    // Arrange
    const order: string[] = []
    const onOpen = jest.fn((): void => {
      order.push('onOpen')
    })
    const adapter = createFakeAdapter({
      onOpen,
      open: () => {
        order.push('open')
        return Promise.resolve()
      }
    })

    // Act
    await adapter.open(OPEN_CONTEXT)

    // Assert
    expect(onOpen).toHaveBeenCalledWith(OPEN_CONTEXT)
    expect(order).toEqual(['onOpen', 'open'])
  })

  /**
   * Boot failure.
   *
   * A rejecting open script makes `open` reject with it, and the adapter stays unopened.
   */
  it('rejects open with the script failure and stays not open', async () => {
    // Arrange
    const failure = new Error('boot failed')
    const adapter = createFakeAdapter({ open: () => Promise.reject(failure) })

    // Act
    const opening = adapter.open(OPEN_CONTEXT)

    // Assert
    await expect(opening).rejects.toBe(failure)
    expect(thrownBy(() => adapter.handle())).toMatchObject(NOT_OPEN)
  })

  /**
   * Close during open.
   *
   * A `close` that begins while the open script is pending wins: `open` rejects with `closed`
   * instead of reviving the adapter.
   */
  it('rejects a pending open when close began meanwhile', async () => {
    // Arrange
    let finishOpen: () => void = () => undefined
    const adapter = createFakeAdapter({
      open: () =>
        new Promise<void>((resolve) => {
          finishOpen = resolve
        })
    })
    const opening = adapter.open(OPEN_CONTEXT)
    await adapter.close({ deadlineMs: 10 })

    // Act
    finishOpen()

    // Assert
    await expect(opening).rejects.toMatchObject({ details: { reason: 'closed' } })
    expect(thrownBy(() => adapter.handle())).toMatchObject(CLOSED)
  })
})

describe('createFakeAdapter ping', () => {
  /**
   * Scripted ping.
   *
   * The ping script receives the read context and its resolution resolves the ping.
   */
  it('calls the ping script with the read context', async () => {
    // Arrange
    const ping = jest.fn(() => Promise.resolve())
    const adapter = await openAdapter({ ping })
    const context = readContext()

    // Act
    await adapter.ping(context)

    // Assert
    expect(ping).toHaveBeenCalledWith(context)
  })

  /**
   * Scripted failure.
   *
   * A ping script that rejects makes the ping reject with the same error, which the core
   * translates.
   */
  it('rejects with the error the ping script rejects with', async () => {
    // Arrange
    const failure = new Error('unreachable')
    const adapter = await openAdapter({ ping: () => Promise.reject(failure) })

    // Act / Assert
    await expect(adapter.ping(readContext())).rejects.toBe(failure)
  })

  /**
   * Aborted signal.
   *
   * A ping whose signal is already aborted rejects with the abort reason and never calls the
   * script.
   */
  it('rejects with the abort reason without calling the ping script', async () => {
    // Arrange
    const ping = jest.fn(() => Promise.resolve())
    const adapter = await openAdapter({ ping })
    const reason = new Error('caller left')
    const controller = new AbortController()
    controller.abort(reason)

    // Act / Assert
    await expect(adapter.ping(readContext(controller.signal))).rejects.toBe(reason)
    expect(ping).not.toHaveBeenCalled()
  })
})

describe('createFakeAdapter classifyError', () => {
  /** The hostile inputs of the outage case of the conformance kit. */
  const throwingGetter = {
    get code(): never {
      throw new Error('hostile getter')
    }
  }
  const throwingProxy = new Proxy(
    {},
    {
      get: (): never => {
        throw new Error('hostile trap')
      },
      has: (): never => {
        throw new Error('hostile trap')
      },
      ownKeys: (): never => {
        throw new Error('hostile trap')
      },
      getPrototypeOf: (): never => {
        throw new Error('hostile trap')
      },
      getOwnPropertyDescriptor: (): never => {
        throw new Error('hostile trap')
      }
    }
  )
  const HOSTILE_INPUTS: readonly (readonly [string, unknown])[] = [
    ['null', null],
    ['undefined', undefined],
    ['a string', 'refused'],
    ['a number', 503],
    ['an empty object', {}],
    ['a frozen object', Object.freeze({ code: 'ECONNREFUSED' })],
    ['an object with a throwing getter', throwingGetter],
    ['a proxy that throws on every trap', throwingProxy]
  ]

  /**
   * No script.
   *
   * Without a script the answer is `null` for every input, and nothing throws.
   */
  it.each(HOSTILE_INPUTS)('answers null for %s when there is no script', (_label, input) => {
    // Arrange
    const adapter = createFakeAdapter()

    // Act / Assert
    expect(() => adapter.classifyError(input)).not.toThrow()
    expect(adapter.classifyError(input)).toBeNull()
  })

  /**
   * A script that touches the input.
   *
   * A script that reads a property of its input may throw on a hostile value; the adapter turns
   * that into `null`.
   */
  it.each(HOSTILE_INPUTS)(
    'never throws for %s when the script reads the input',
    (_label, input) => {
      // Arrange
      const adapter = createFakeAdapter({
        classifyError: (error) => {
          Reflect.get(Object(error), 'code')
          return 'timeout'
        }
      })

      // Act
      const reason = ((): unknown => {
        try {
          return adapter.classifyError(input)
        } catch (error) {
          return error
        }
      })()

      // Assert
      expect(reason === 'timeout' || reason === null).toBe(true)
    }
  )

  /**
   * Hostile input, scripted throw.
   *
   * The two inputs that throw when read yield `null`, not the script's reason.
   */
  it('answers null when reading the input throws', () => {
    // Arrange
    const adapter = createFakeAdapter({
      classifyError: (error) => {
        Reflect.get(Object(error), 'code')
        return 'timeout'
      }
    })

    // Act / Assert
    expect(adapter.classifyError(throwingGetter)).toBeNull()
    expect(adapter.classifyError(throwingProxy)).toBeNull()
  })

  /**
   * Scripted reason.
   *
   * A member of the closed set is returned as the script gave it.
   */
  it('returns the reason the script gives', () => {
    // Arrange
    const adapter = createFakeAdapter({ classifyError: () => 'connection_lost' })

    // Act / Assert
    expect(adapter.classifyError(new Error('socket hang up'))).toBe('connection_lost')
  })

  /**
   * Outside the closed set.
   *
   * A script answer that is not a member of `DATABASE_OUTAGE_REASONS` is reported as `null`.
   */
  it.each([['banana'], [42], [undefined], [null], [{}]])(
    'answers null when the script answers %p',
    (answer) => {
      // Arrange
      const adapter = createFakeAdapter({
        classifyError: () => answer as unknown as 'timeout'
      })

      // Act / Assert
      expect(adapter.classifyError(new Error('x'))).toBeNull()
    }
  )
})

describe('createFakeAdapter close', () => {
  /**
   * Never-opened adapter.
   *
   * Closing an adapter that never opened resolves graceful, destroys nothing, does not call the
   * script and ends in `closed`.
   */
  it('resolves graceful for an adapter never opened and skips the close script', async () => {
    // Arrange
    const close = jest.fn(() => Promise.resolve({ isGraceful: false, destroyedConnections: 5 }))
    const adapter = createFakeAdapter({ close })

    // Act
    const result = await adapter.close({ deadlineMs: 10 })

    // Assert
    expect(result).toEqual({ isGraceful: true, destroyedConnections: 0 })
    expect(close).not.toHaveBeenCalled()
    await expect(adapter.open(OPEN_CONTEXT)).rejects.toMatchObject({
      details: { reason: 'closed' }
    })
  })

  /**
   * Default result.
   *
   * An open adapter without a close script closes gracefully.
   */
  it('resolves graceful when open and no script is given', async () => {
    // Arrange
    const adapter = await openAdapter()

    // Act / Assert
    await expect(adapter.close({ deadlineMs: 10 })).resolves.toEqual({
      isGraceful: true,
      destroyedConnections: 0
    })
  })

  /**
   * Scripted result.
   *
   * The script receives the deadline and its result is the result of `close`.
   */
  it('returns the scripted result and passes the deadline to the script', async () => {
    // Arrange
    const result = { isGraceful: false, destroyedConnections: 3 }
    const close = jest.fn(() => Promise.resolve(result))
    const adapter = await openAdapter({ close })

    // Act
    const outcome = await adapter.close({ deadlineMs: 250 })

    // Assert
    expect(outcome).toBe(result)
    expect(close).toHaveBeenCalledWith({ deadlineMs: 250 })
  })

  /**
   * Memoised.
   *
   * A second call returns the first call's promise and runs the script once.
   */
  it('returns the first promise on a second call and runs the script once', async () => {
    // Arrange
    const close = jest.fn(() => Promise.resolve({ isGraceful: true, destroyedConnections: 0 }))
    const adapter = await openAdapter({ close })

    // Act
    const first = adapter.close({ deadlineMs: 10 })
    const second = adapter.close({ deadlineMs: 20 })
    await first

    // Assert
    expect(second).toBe(first)
    expect(close).toHaveBeenCalledTimes(1)
    expect(adapter.close({ deadlineMs: 30 })).toBe(first)
  })

  /**
   * Never rejects.
   *
   * A script that rejects or throws yields a non-graceful result with nothing destroyed.
   */
  it.each([
    ['rejects', (): Promise<DatabaseCloseResult> => Promise.reject(new Error('close failed'))],
    [
      'throws',
      (): Promise<DatabaseCloseResult> => {
        throw new Error('close failed')
      }
    ]
  ])('resolves a non-graceful result when the close script %s', async (_label, close) => {
    // Arrange
    const adapter = await openAdapter({ close })

    // Act
    const result = await adapter.close({ deadlineMs: 10 })

    // Assert
    expect(result).toEqual({ isGraceful: false, destroyedConnections: 0 })
  })
})
