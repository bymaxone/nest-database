/**
 * Unit tests for the event hook wrapper.
 *
 * Layer: unit.
 * Goal: the hook is called synchronously with a frozen copy, a throw is absorbed and reported once
 * per run as `hook_failed` on the next call with the attribution of the failed event and nothing
 * else, and a returned promise is left to the host.
 * Mocks: scripted hook functions; no timer is used.
 */
import { createDatabaseEventHook } from './database-event-hook'

import type { DatabaseEventName } from '../../shared'

/** One delivery the hook received. */
type Call = readonly [DatabaseEventName, Readonly<Record<string, unknown>>]

/** `emit` seen through a type that lets a test read its (absent) result. */
type Emit = (event: DatabaseEventName, data: Record<string, unknown>) => unknown

/** A value the thrown error carries that must never be reported. */
const THROWN_SECRET = 'postgres://user:s3cret@db.internal/app'

/** The attribution of a connection. */
const MAIN = { connection: 'main', engine: 'postgres' } as const

/** The attribution of another connection. */
const OTHER = { connection: 'other', engine: 'mysql' } as const

/**
 * Builds a hook that records every delivery and throws on the calls the script names.
 *
 * @param throwingCalls - The 1-based positions of the deliveries that throw.
 * @returns The recorded deliveries and the wrapper.
 */
function scripted(throwingCalls: readonly number[] = []): {
  calls: Call[]
  emit: (event: DatabaseEventName, data: Record<string, unknown>) => void
} {
  const calls: Call[] = []
  const hook = createDatabaseEventHook({
    onEvent: (event, data) => {
      calls.push([event, data])
      if (throwingCalls.includes(calls.length)) {
        throw new Error(THROWN_SECRET)
      }
    }
  })
  return {
    calls,
    emit: (event, data): void => {
      hook.emit(event, data)
    }
  }
}

/**
 * Lists the event names of a recording.
 *
 * @param calls - The deliveries.
 * @returns The names, in order.
 */
function names(calls: readonly Call[]): DatabaseEventName[] {
  return calls.map(([event]) => event)
}

describe('createDatabaseEventHook delivery', () => {
  /**
   * No hook.
   *
   * An events object without `onEvent` makes `emit` do nothing and return nothing.
   */
  it('does nothing when the application gave no hook', () => {
    // Arrange
    const emit: Emit = createDatabaseEventHook({}).emit

    // Act
    const result = emit('ready', MAIN)

    // Assert
    expect(result).toBeUndefined()
  })

  /**
   * Synchronous delivery.
   *
   * The hook has been called, with the event and its data, before `emit` returns.
   */
  it('calls the hook synchronously with the event and its data', () => {
    // Arrange
    const { calls, emit } = scripted()

    // Act
    emit('pool_opened', MAIN)

    // Assert
    expect(calls).toStrictEqual([['pool_opened', MAIN]])
  })

  /**
   * A frozen copy.
   *
   * What the hook received is a frozen copy: changing the caller's object afterwards does not
   * change it, and the received object is not the caller's.
   */
  it('hands the hook a frozen copy of the data', () => {
    // Arrange
    const { calls, emit } = scripted()
    const data: Record<string, unknown> = { ...MAIN, pool: 'admin' }

    // Act
    emit('connection_opened', data)
    data.pool = 'application'

    // Assert
    const received = calls[0]?.[1]
    expect(received).toStrictEqual({ ...MAIN, pool: 'admin' })
    expect(received).not.toBe(data)
    expect(Object.isFrozen(received)).toBe(true)
  })

  /**
   * The error by identity.
   *
   * A value in the data, such as the original `error`, reaches the hook as the same object.
   */
  it('keeps a value of the data by identity', () => {
    // Arrange
    const { calls, emit } = scripted()
    const error = new Error('idle')

    // Act
    emit('idle_error', { ...MAIN, pool: 'application', error })

    // Assert
    expect(calls[0]?.[1].error).toBe(error)
  })

  /**
   * The receiver of the call.
   *
   * A hook written as a method of the events object is called on that object.
   */
  it('calls the hook on the events object', () => {
    // Arrange
    const receivers: unknown[] = []
    const events = {
      onEvent(this: unknown): void {
        receivers.push(this)
      }
    }

    // Act
    createDatabaseEventHook(events).emit('ready', MAIN)

    // Assert
    expect(receivers).toStrictEqual([events])
    expect(receivers[0]).toBe(events)
  })

  /**
   * No failure, no report.
   *
   * A hook that never throws receives only the events it was given.
   */
  it('reports nothing when the hook never throws', () => {
    // Arrange
    const { calls, emit } = scripted()

    // Act
    emit('ready', MAIN)
    emit('closing', MAIN)
    emit('closed', MAIN)

    // Assert
    expect(names(calls)).toStrictEqual(['ready', 'closing', 'closed'])
  })
})

describe('createDatabaseEventHook failures', () => {
  /**
   * A throw is absorbed.
   *
   * `emit` returns normally and the caller carries on.
   */
  it('absorbs a throw and returns normally', () => {
    // Arrange
    const { emit } = scripted([1])

    // Act / Assert
    expect(() => {
      emit('ready', MAIN)
    }).not.toThrow()
  })

  /**
   * The report on the next call.
   *
   * The next `emit` delivers `hook_failed` first, with exactly the attribution of the event whose
   * delivery threw, then the event itself; the thrown value and the failed event's name appear in
   * no payload.
   */
  it('reports the failure as hook_failed before the next event', () => {
    // Arrange
    const { calls, emit } = scripted([1])
    emit('ready', MAIN)

    // Act
    emit('closing', OTHER)

    // Assert
    expect(calls).toStrictEqual([
      ['ready', MAIN],
      ['hook_failed', MAIN],
      ['closing', OTHER]
    ])
    expect(Object.isFrozen(calls[1]?.[1])).toBe(true)
    expect(JSON.stringify(calls.slice(1))).not.toContain(THROWN_SECRET)
    expect(JSON.stringify(calls[1]?.[1])).not.toContain('ready')
  })

  /**
   * Only the attribution travels.
   *
   * The failed event's other keys, such as `pool` and `error`, are not copied into the report.
   */
  it('keeps every key but connection and engine out of the report', () => {
    // Arrange
    const { calls, emit } = scripted([1])
    emit('idle_error', { ...MAIN, pool: 'admin', error: new Error('idle') })

    // Act
    emit('closing', OTHER)

    // Assert
    expect(calls[1]).toStrictEqual(['hook_failed', MAIN])
  })

  /**
   * A failed event with no attribution.
   *
   * The report takes the `connection` and `engine` of the event it precedes.
   */
  it('takes the attribution of the next event when the failed one carried none', () => {
    // Arrange
    const { calls, emit } = scripted([1])
    emit('unavailable', { reason: 'connection_lost', error: new Error('lost') })

    // Act
    emit('closing', OTHER)

    // Assert
    expect(calls[1]).toStrictEqual(['hook_failed', OTHER])
  })

  /**
   * No attribution anywhere.
   *
   * The report is still delivered on the next call, with an empty frozen payload.
   */
  it('delivers an empty report when neither event carries an attribution', () => {
    // Arrange
    const { calls, emit } = scripted([1])
    emit('unavailable', { reason: 'connection_lost' })

    // Act
    emit('unavailable', { reason: 'server_unavailable' })

    // Assert
    expect(names(calls)).toStrictEqual(['unavailable', 'hook_failed', 'unavailable'])
    expect(calls[1]?.[1]).toStrictEqual({})
    expect(Object.isFrozen(calls[1]?.[1])).toBe(true)
  })

  /**
   * An attribution of one key.
   *
   * Only the key the event carried is reported; the report never takes the other from the next
   * event.
   */
  it.each([
    ['connection', { connection: 'main' }],
    ['engine', { engine: 'postgres' }]
  ] as const)('reports only the %s the failed event carried', (_, origin) => {
    // Arrange
    const { calls, emit } = scripted([1])
    emit('closing', origin)

    // Act
    emit('closed', OTHER)

    // Assert
    expect(calls[1]).toStrictEqual(['hook_failed', origin])
  })

  /**
   * An attribution that is not a string.
   *
   * A value that is not a string is not an attribution: the report falls back to the next event.
   */
  it('ignores an attribution that is not a string', () => {
    // Arrange
    const { calls, emit } = scripted([1])
    emit('closing', { connection: 7, engine: null })

    // Act
    emit('closed', OTHER)

    // Assert
    expect(calls[1]).toStrictEqual(['hook_failed', OTHER])
  })

  /**
   * A run of throws is reported once.
   *
   * A hook that always throws receives one `hook_failed` over five calls, and nothing else
   * changes.
   */
  it('attempts one report for a hook that always throws', () => {
    // Arrange
    const { calls, emit } = scripted([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

    // Act
    for (let index = 0; index < 5; index += 1) {
      emit('closing', MAIN)
    }

    // Assert
    expect(names(calls).filter((event) => event === 'hook_failed')).toHaveLength(1)
    expect(calls).toHaveLength(6)
  })

  /**
   * The run ends with a call that returns.
   *
   * Throw, success, throw: the second throw is reported too.
   */
  it('reports again after a call that returned normally', () => {
    // Arrange
    const { calls, emit } = scripted([1, 4])

    // Act
    emit('ready', MAIN)
    emit('closing', MAIN)
    emit('closed', MAIN)
    emit('ready', OTHER)

    // Assert
    expect(names(calls)).toStrictEqual([
      'ready',
      'hook_failed',
      'closing',
      'closed',
      'hook_failed',
      'ready'
    ])
    expect(calls[4]).toStrictEqual(['hook_failed', MAIN])
  })

  /**
   * A report that throws.
   *
   * A throw while delivering `hook_failed` is absorbed and not recorded again; the event that
   * follows is still delivered, and a normal return ends the run.
   */
  it('absorbs a throwing report and still delivers the event', () => {
    // Arrange
    const { calls, emit } = scripted([1, 2])

    // Act
    emit('ready', MAIN)
    emit('closing', MAIN)
    emit('closed', MAIN)

    // Assert
    expect(names(calls)).toStrictEqual(['ready', 'hook_failed', 'closing', 'closed'])
  })

  /**
   * A failure after a report that returned.
   *
   * The report returned normally and the event after it threw: that throw is a new failure and is
   * reported on the next call.
   */
  it('records a failure of the event that follows a report that returned', () => {
    // Arrange
    const { calls, emit } = scripted([1, 3])
    emit('ready', MAIN)
    emit('closing', OTHER)

    // Act
    emit('closed', MAIN)

    // Assert
    expect(names(calls)).toStrictEqual(['ready', 'hook_failed', 'closing', 'hook_failed', 'closed'])
    expect(calls[3]).toStrictEqual(['hook_failed', OTHER])
  })

  /**
   * A report that throws, then a call that returns, then a throw.
   *
   * The call that returned ended the run, so the next throw is reported.
   */
  it('reports a throw that follows a run ended by a returning call', () => {
    // Arrange
    const { calls, emit } = scripted([1, 2, 4])
    emit('ready', MAIN)
    emit('closing', MAIN)
    emit('closed', MAIN)

    // Act
    emit('ready', OTHER)

    // Assert
    expect(names(calls)).toStrictEqual([
      'ready',
      'hook_failed',
      'closing',
      'closed',
      'hook_failed',
      'ready'
    ])
  })
})

describe('createDatabaseEventHook promises', () => {
  /**
   * A rejected promise.
   *
   * The wrapper neither awaits it nor handles it: `emit` returns normally, the rejection reaches
   * the host untouched, and it counts as a call that returned, so nothing is reported.
   */
  it('leaves a rejected promise to the host', async () => {
    // Arrange
    const reason = new Error('async failure')
    const returned: Promise<never>[] = []
    const seen: DatabaseEventName[] = []
    const hook = createDatabaseEventHook({
      onEvent: (event) => {
        seen.push(event)
        const promise = Promise.reject(reason)
        returned.push(promise)
        return promise as unknown as undefined
      }
    })

    const emit: Emit = hook.emit

    // Act
    const result = emit('ready', MAIN)
    const handled = returned[0]?.catch((error: unknown) => error)
    hook.emit('closing', MAIN)
    returned[1]?.catch(() => undefined)

    // Assert
    expect(result).toBeUndefined()
    expect(await handled).toBe(reason)
    expect(seen).toStrictEqual(['ready', 'closing'])
  })
})
