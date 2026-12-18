/**
 * Unit tests for `createAdapterObserver`.
 *
 * Layer: unit.
 * Goal: the observer counts what is inside a closed set, announces acquisitions to the listeners,
 * emits pool events through the hook with the original error for `idle_error` only, drops what is
 * outside a set, and never throws, even for a hostile observation.
 * Mocks: a recording hook; the tally and the listeners are the real ones.
 */
import { AcquisitionListeners } from './acquisition-listeners'
import { createAdapterObserver } from './adapter-observer'
import { ConnectionTally } from './connection-tally'

import type { DatabaseAcquireObservation, DatabaseEventName } from '../../shared'
import type { DatabaseEventHook } from '../connection/database-event-hook'
import type { IDatabaseAdapterObserver } from '../interfaces/database-adapter.interface'

/** One event the hook received. */
type Emitted = readonly [DatabaseEventName, Readonly<Record<string, unknown>>]

/** Everything a test needs around one observer. */
interface Rig {
  observer: IDatabaseAdapterObserver
  tally: ConnectionTally
  emitted: Emitted[]
  heard: DatabaseAcquireObservation[]
}

/**
 * Builds an observer on a real tally and real listeners, with a hook that records.
 *
 * @returns The observer and what it reports into.
 */
function rig(): Rig {
  const tally = new ConnectionTally('main', 'fake')
  const listeners = new AcquisitionListeners()
  const emitted: Emitted[] = []
  const heard: DatabaseAcquireObservation[] = []
  listeners.add((observation) => heard.push(observation))
  const hook: DatabaseEventHook = {
    emit: (event, data): void => {
      emitted.push([event, data])
    }
  }
  const observer = createAdapterObserver({
    connection: 'main',
    engine: 'fake',
    tally,
    listeners,
    hook
  })
  return { observer, tally, emitted, heard }
}

/**
 * Builds a proxy that throws on every trap.
 *
 * @returns An object whose every operation throws.
 */
function hostileProxy(): never {
  const trap = (): never => {
    throw new Error('hostile')
  }
  return new Proxy(
    {},
    {
      get: trap,
      has: trap,
      ownKeys: trap,
      getOwnPropertyDescriptor: trap,
      getPrototypeOf: trap
    }
  ) as never
}

/**
 * Builds an observation whose getter throws.
 *
 * @param key - The member that throws when read.
 * @param base - The other members.
 * @returns The observation.
 */
function throwingGetter(key: string, base: Record<string, unknown>): never {
  return Object.defineProperty({ ...base }, key, {
    enumerable: true,
    get: () => {
      throw new Error('getter failed')
    }
  }) as never
}

describe('createAdapterObserver acquire', () => {
  /**
   * A valid acquisition.
   *
   * It is counted and announced to the listeners with the connection, the engine and the three
   * figures, in a frozen object.
   */
  it('counts the acquisition and announces it to the listeners', () => {
    // Arrange
    const { observer, tally, heard } = rig()

    // Act
    observer.acquire({ pool: 'admin', durationMs: 7.5, outcome: 'timeout' })

    // Assert
    expect(heard).toStrictEqual([
      {
        connection: 'main',
        engine: 'fake',
        pool: 'admin',
        durationMs: 7.5,
        outcome: 'timeout'
      }
    ])
    expect(Object.isFrozen(heard[0])).toBe(true)
    expect(tally.snapshot().admin.acquisitions.timeout).toStrictEqual({ count: 1, totalMs: 7.5 })
  })

  /**
   * Extra members.
   *
   * A member the contract does not define is not passed on.
   */
  it('announces nothing but the five members', () => {
    // Arrange
    const { observer, heard } = rig()
    const observation = { pool: 'application', durationMs: 1, outcome: 'acquired', note: 'x' }

    // Act
    observer.acquire(observation as never)

    // Assert
    expect(Object.keys(heard[0] ?? {})).toStrictEqual([
      'connection',
      'engine',
      'pool',
      'durationMs',
      'outcome'
    ])
  })

  /**
   * Refused values.
   *
   * A pool, an outcome or a duration outside its set is dropped: nothing is counted and no listener
   * is called.
   */
  it.each([
    ['an unknown pool', { pool: 'replica', durationMs: 1, outcome: 'acquired' }],
    ['an unknown outcome', { pool: 'application', durationMs: 1, outcome: 'slow' }],
    ['a negative duration', { pool: 'application', durationMs: -1, outcome: 'acquired' }],
    ['a duration of NaN', { pool: 'application', durationMs: Number.NaN, outcome: 'acquired' }],
    ['an infinite duration', { pool: 'application', durationMs: Infinity, outcome: 'acquired' }],
    ['a string duration', { pool: 'application', durationMs: '1', outcome: 'acquired' }],
    ['an empty object', {}]
  ])('drops %s', (_, observation) => {
    // Arrange
    const { observer, tally, heard } = rig()
    const before = tally.snapshot()

    // Act
    observer.acquire(observation as never)

    // Assert
    expect(heard).toStrictEqual([])
    expect(tally.snapshot()).toStrictEqual(before)
  })

  /**
   * Hostile observations.
   *
   * A Proxy that throws on every trap, a getter that throws, `null` and `undefined` never make the
   * observer throw, and nothing is counted.
   */
  it.each([
    ['a proxy', hostileProxy()],
    ['a throwing pool getter', throwingGetter('pool', { durationMs: 1, outcome: 'acquired' })],
    [
      'a throwing duration getter',
      throwingGetter('durationMs', { pool: 'admin', outcome: 'acquired' })
    ],
    ['a throwing outcome getter', throwingGetter('outcome', { pool: 'admin', durationMs: 1 })],
    ['null', null],
    ['undefined', undefined]
  ])('never throws for %s', (_, observation) => {
    // Arrange
    const { observer, tally, heard } = rig()

    // Act / Assert
    expect(() => {
      observer.acquire(observation as never)
    }).not.toThrow()
    expect(heard).toStrictEqual([])
    expect(tally.snapshot().application.acquisitions.acquired.count).toBe(0)
  })

  /**
   * Each member is read once.
   *
   * A getter that answers differently the second time cannot change what is counted.
   */
  it('reads each member of the observation once', () => {
    // Arrange
    const { observer } = rig()
    const reads: string[] = []
    const observation = {}
    for (const [key, value] of Object.entries({
      pool: 'admin',
      durationMs: 2,
      outcome: 'acquired'
    })) {
      Object.defineProperty(observation, key, {
        get: () => {
          reads.push(key)
          return value
        }
      })
    }

    // Act
    observer.acquire(observation as never)

    // Assert
    expect(reads).toStrictEqual(['pool', 'durationMs', 'outcome'])
  })
})

describe('createAdapterObserver event', () => {
  /**
   * The three pool events.
   *
   * Each is counted and emitted with the same name and `{ connection, engine, pool }`, with no
   * `error` key.
   */
  it.each(['connection_opened', 'connection_closed'] as const)(
    'counts %s and emits it without an error key',
    (event) => {
      // Arrange
      const { observer, tally, emitted } = rig()

      // Act
      observer.event({ pool: 'application', event, error: new Error('ignored') })

      // Assert
      expect(emitted).toStrictEqual([
        [event, { connection: 'main', engine: 'fake', pool: 'application' }]
      ])
      expect('error' in (emitted[0]?.[1] ?? {})).toBe(false)
      expect(tally.snapshot().application.events[event]).toBe(1)
    }
  )

  /**
   * An idle error.
   *
   * It is emitted with the original error, by identity, and counted; it is never rethrown.
   */
  it('emits idle_error with the original error by identity', () => {
    // Arrange
    const { observer, tally, emitted } = rig()
    const error = new Error('terminating connection due to administrator command')

    // Act / Assert
    expect(() => {
      observer.event({ pool: 'admin', event: 'idle_error', error })
    }).not.toThrow()
    expect(emitted).toHaveLength(1)
    expect(emitted[0]?.[0]).toBe('idle_error')
    expect(emitted[0]?.[1]).toStrictEqual({
      connection: 'main',
      engine: 'fake',
      pool: 'admin',
      error
    })
    expect(emitted[0]?.[1].error).toBe(error)
    expect(tally.snapshot().admin.events.idle_error).toBe(1)
  })

  /**
   * An idle error with no error value.
   *
   * The key is still present, holding what the adapter gave.
   */
  it('emits idle_error with an error key even when the adapter gave none', () => {
    // Arrange
    const { observer, emitted } = rig()

    // Act
    observer.event({ pool: 'application', event: 'idle_error' })

    // Assert
    expect(emitted[0]?.[1]).toHaveProperty('error', undefined)
  })

  /**
   * A cancel that was not sent.
   *
   * It is counted and emitted with the closed-set reason and nothing else the adapter handed over.
   */
  it.each(['unsupported', 'failed'] as const)(
    'counts cancel_not_sent with reason %s and emits only the reason',
    (reason) => {
      // Arrange
      const { observer, tally, emitted } = rig()
      const observation = {
        pool: 'admin',
        event: 'cancel_not_sent',
        reason,
        error: new Error('db.internal.example:5432'),
        host: 'db.internal.example'
      }

      // Act
      observer.event(observation as never)

      // Assert
      expect(emitted).toStrictEqual([
        ['cancel_not_sent', { connection: 'main', engine: 'fake', pool: 'admin', reason }]
      ])
      expect(tally.snapshot().admin.events.cancel_not_sent).toBe(1)
    }
  )

  /**
   * A reason outside its closed set.
   *
   * The observation is dropped whole: nothing is counted and nothing is emitted.
   */
  it.each([['sent'], ['connect ECONNREFUSED 10.0.0.1:5432'], [undefined], [null], [7]])(
    'drops cancel_not_sent with the reason %p',
    (reason) => {
      // Arrange
      const { observer, tally, emitted } = rig()
      const before = tally.snapshot()

      // Act
      observer.event({ pool: 'admin', event: 'cancel_not_sent', reason } as never)

      // Assert
      expect(emitted).toStrictEqual([])
      expect(tally.snapshot()).toStrictEqual(before)
    }
  )

  /**
   * A reason on another event.
   *
   * Only `cancel_not_sent` carries one: any other event is emitted without the key.
   */
  it('does not forward a reason on an event that has none', () => {
    // Arrange
    const { observer, emitted } = rig()

    // Act
    observer.event({ pool: 'admin', event: 'connection_opened', reason: 'failed' } as never)

    // Assert
    expect('reason' in (emitted[0]?.[1] ?? {})).toBe(false)
  })

  /**
   * Refused values.
   *
   * A pool or an event outside its set is dropped: nothing is counted and nothing is emitted.
   */
  it.each([
    ['an unknown pool', { pool: 'replica', event: 'idle_error' }],
    ['an unknown event', { pool: 'application', event: 'connection_lost' }],
    ['a hook event name', { pool: 'application', event: 'ready' }],
    ['an empty object', {}]
  ])('drops %s', (_, observation) => {
    // Arrange
    const { observer, tally, emitted } = rig()
    const before = tally.snapshot()

    // Act
    observer.event(observation as never)

    // Assert
    expect(emitted).toStrictEqual([])
    expect(tally.snapshot()).toStrictEqual(before)
  })

  /**
   * Hostile observations.
   *
   * A Proxy that throws on every trap, a getter that throws, `null` and `undefined` never make the
   * observer throw.
   */
  it.each([
    ['a proxy', hostileProxy()],
    ['a throwing pool getter', throwingGetter('pool', { event: 'idle_error' })],
    ['a throwing event getter', throwingGetter('event', { pool: 'admin' })],
    ['a throwing error getter', throwingGetter('error', { pool: 'admin', event: 'idle_error' })],
    ['null', null],
    ['undefined', undefined]
  ])('never throws for %s', (_, observation) => {
    // Arrange
    const { observer, emitted } = rig()

    // Act / Assert
    expect(() => {
      observer.event(observation as never)
    }).not.toThrow()
    expect(emitted).toStrictEqual([])
  })

  /**
   * Each member is read once.
   *
   * A getter that answers differently the second time cannot change what is counted.
   */
  it('reads each member of the observation once', () => {
    // Arrange
    const { observer } = rig()
    const reads: string[] = []
    const observation = {}
    for (const [key, value] of Object.entries({
      pool: 'admin',
      event: 'idle_error',
      error: new Error('x')
    })) {
      Object.defineProperty(observation, key, {
        get: () => {
          reads.push(key)
          return value
        }
      })
    }

    // Act
    observer.event(observation as never)

    // Assert
    expect(reads).toStrictEqual(['pool', 'event', 'error'])
  })

  /**
   * A hook that throws.
   *
   * The wrapper absorbs it, so the observer still counts and never throws; here the hook itself
   * throws, to show nothing escapes the observer.
   */
  it('does not let a throwing hook escape', () => {
    // Arrange
    const tally = new ConnectionTally('main', 'fake')
    const observer = createAdapterObserver({
      connection: 'main',
      engine: 'fake',
      tally,
      listeners: new AcquisitionListeners(),
      hook: {
        emit: (): void => {
          throw new Error('hook failed')
        }
      }
    })

    // Act / Assert
    expect(() => {
      observer.event({ pool: 'application', event: 'connection_opened' })
    }).not.toThrow()
    expect(tally.snapshot().application.events.connection_opened).toBe(1)
  })
})
