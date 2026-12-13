/**
 * Unit tests for the instrumented pool.
 *
 * Layer: unit.
 * Goal: every acquisition is timed in the promise form, the callback form and through `pool.query`;
 * the outcome follows the error's message by equality; the original error and the original
 * callback arguments reach the caller untouched; the pool events and the figures map as the
 * specification states; and nothing the observer does can change what a caller sees.
 * Mocks: the `pg` double stands in for the driver's pool; the clock is injected.
 */
import { PoolDouble, poolDoubleClass } from '../../test/doubles/pg.double'
import { POOL_CONNECT_TIMEOUT_MESSAGE } from './driver-messages'
import { attachPoolEvents, createInstrumentedPoolClass, readPoolFigures } from './instrumented-pool'

import type { IDatabaseAdapterObserver } from '@bymax-one/nest-database'
import type { Pool, PoolClient } from 'pg'

/** One observation as the spy recorded it. */
type AcquireObservation = Parameters<IDatabaseAdapterObserver['acquire']>[0]
type EventObservation = Parameters<IDatabaseAdapterObserver['event']>[0]

/** A observer that records what it is told. */
interface ObserverSpy {
  readonly observer: IDatabaseAdapterObserver
  readonly acquires: AcquireObservation[]
  readonly events: EventObservation[]
}

/**
 * Builds an observer that records every observation.
 *
 * @returns The observer and its two logs.
 */
function spyObserver(): ObserverSpy {
  const acquires: AcquireObservation[] = []
  const events: EventObservation[] = []
  return {
    observer: {
      acquire: (observation): void => {
        acquires.push(observation)
      },
      event: (observation): void => {
        events.push(observation)
      }
    },
    acquires,
    events
  }
}

/**
 * Builds a clock that reads the given instants in order.
 *
 * @param instants - The values `now()` returns, one per call.
 * @returns The clock.
 */
function clockOf(...instants: number[]): () => number {
  const queue = [...instants]
  return (): number => queue.shift() ?? Number.NaN
}

/** An instrumented pool over the double, with the spy and the double's own handle. */
interface Fixture extends ObserverSpy {
  readonly pool: Pool
  readonly double: PoolDouble
}

/**
 * Builds an instrumented pool over the double.
 *
 * @param now - The clock; the default clock when omitted.
 * @param observer - The observer the pool reports into; a recording one when omitted.
 * @returns The pool, the double behind it and the observer spy.
 */
function build(now?: () => number, observer?: IDatabaseAdapterObserver): Fixture {
  const spy = spyObserver()
  const InstrumentedPool = createInstrumentedPoolClass(poolDoubleClass())
  const pool = new InstrumentedPool(
    { max: 3 },
    {
      pool: 'application',
      observer: observer ?? spy.observer,
      ...(now === undefined ? {} : { now })
    }
  )
  return { ...spy, pool, double: pool as unknown as PoolDouble }
}

/** An observer that throws from both methods, as a broken one would. */
const THROWING_OBSERVER: IDatabaseAdapterObserver = {
  acquire: (): void => {
    throw new Error('observer failure')
  },
  event: (): void => {
    throw new Error('observer failure')
  }
}

/** Waits for the callback form of `connect` and returns the arguments it was called with. */
function connectWithCallback(pool: Pool): Promise<Parameters<Parameters<Pool['connect']>[0]>> {
  return new Promise((resolve) => {
    pool.connect((...args) => {
      resolve(args)
    })
  })
}

/**
 * Builds an error whose message is the given text.
 *
 * @param message - The message.
 * @returns The error.
 */
function errorWith(message: string): Error {
  return new Error(message)
}

describe('createInstrumentedPoolClass', () => {
  describe('the promise form', () => {
    /**
     * An acquisition that succeeds is reported as `acquired`.
     *
     * The duration is the clock's difference between the call and the outcome, and the client the
     * caller receives is the one the pool handed out.
     */
    it('reports acquired with the measured duration and resolves the client', async () => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(100, 142.5))
      const client = double.createClient()
      double.queueConnect({ kind: 'client', client })

      // Act
      const got = await pool.connect()

      // Assert
      expect(got).toBe(client as unknown as PoolClient)
      expect(acquires).toStrictEqual([
        { pool: 'application', durationMs: 42.5, outcome: 'acquired' }
      ])
    })

    /** The wait-timeout error is reported as `timeout`, and the same error is rejected. */
    it('reports timeout for the pool wait-timeout error and rethrows the same error', async () => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(10, 25))
      double.queueConnect({ kind: 'timeout' })

      // Act
      const failure = await pool.connect().catch((error: unknown) => error)

      // Assert
      expect(failure).toBeInstanceOf(Error)
      expect((failure as Error).message).toBe(POOL_CONNECT_TIMEOUT_MESSAGE)
      expect(acquires).toStrictEqual([{ pool: 'application', durationMs: 15, outcome: 'timeout' }])
    })

    /** Any other failure is reported as `error`, and the same error object is rejected. */
    it('reports error for another failure and rethrows the error by identity', async () => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(0, 3))
      const failure = errorWith('password authentication failed')
      double.queueConnect({ kind: 'error', error: failure })

      // Act
      const outcome = await pool.connect().catch((error: unknown) => error)

      // Assert
      expect(outcome).toBe(failure)
      expect(acquires).toStrictEqual([{ pool: 'application', durationMs: 3, outcome: 'error' }])
    })

    /**
     * The timeout message is matched by equality.
     *
     * A message that contains the text, extends it, shortens it or differs in case is another
     * error.
     */
    it.each([
      ['a suffix', `${POOL_CONNECT_TIMEOUT_MESSAGE}.`],
      ['a prefix', `Error: ${POOL_CONNECT_TIMEOUT_MESSAGE}`],
      ['the text inside a longer message', `x ${POOL_CONNECT_TIMEOUT_MESSAGE} y`],
      ['another case', POOL_CONNECT_TIMEOUT_MESSAGE.toUpperCase()],
      ['a shorter message', 'timeout exceeded when trying to'],
      ['an empty message', '']
    ])('reports error for %s', async (_label, message) => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(0, 1))
      double.queueConnect({ kind: 'error', error: errorWith(message) })

      // Act
      await pool.connect().catch(() => undefined)

      // Assert
      expect(acquires.map((observation) => observation.outcome)).toStrictEqual(['error'])
    })

    /**
     * Only an object whose `message` equals the text is a wait timeout.
     *
     * A rejection that is a bare string, `null`, `undefined` or an object with no message is an
     * `error`; an object that carries the exact message is a `timeout`.
     */
    it.each([
      ['a bare string', POOL_CONNECT_TIMEOUT_MESSAGE, 'error'],
      ['null', null, 'error'],
      ['undefined', undefined, 'error'],
      ['an object with no message', { code: 'X' }, 'error'],
      ['an object with a non-string message', { message: 42 }, 'error'],
      ['an object with the exact message', { message: POOL_CONNECT_TIMEOUT_MESSAGE }, 'timeout']
    ])('classifies a rejection of %s as %s', async (_label, rejection, outcome) => {
      // Arrange
      const { pool, acquires } = build(clockOf(0, 1))
      jest.spyOn(PoolDouble.prototype, 'connect').mockRejectedValueOnce(rejection as never)

      // Act
      const failure = await pool.connect().catch((error: unknown) => error)

      // Assert
      expect(failure).toBe(rejection)
      expect(acquires.map((observation) => observation.outcome)).toStrictEqual([outcome])
    })
  })

  describe('the callback form', () => {
    /**
     * A successful acquisition is reported before the caller's callback runs.
     *
     * The callback receives the original arguments: no error, the client and the release function.
     */
    it('reports acquired, then calls back with the original arguments', async () => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(5, 9))
      const client = double.createClient()
      double.queueConnect({ kind: 'client', client })
      let reportedBefore = 0

      // Act
      const [error, got, done] = await new Promise<Parameters<Parameters<Pool['connect']>[0]>>(
        (resolve) => {
          pool.connect((...args) => {
            reportedBefore = acquires.length
            resolve(args)
          })
        }
      )

      // Assert
      expect(reportedBefore).toBe(1)
      expect(error).toBeUndefined()
      expect(got).toBe(client as unknown as PoolClient)
      expect(typeof done).toBe('function')
      expect(acquires).toStrictEqual([{ pool: 'application', durationMs: 4, outcome: 'acquired' }])
    })

    /** The wait-timeout error reaches the callback as the first argument and is reported as `timeout`. */
    it('reports timeout and passes the error to the callback by identity', async () => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(0, 2000))
      const failure = errorWith(POOL_CONNECT_TIMEOUT_MESSAGE)
      double.queueConnect({ kind: 'error', error: failure })

      // Act
      const [error, client] = await connectWithCallback(pool)

      // Assert
      expect(error).toBe(failure)
      expect(client).toBeUndefined()
      expect(acquires).toStrictEqual([
        { pool: 'application', durationMs: 2000, outcome: 'timeout' }
      ])
    })

    /** Another failure reaches the callback by identity and is reported as `error`. */
    it('reports error and passes the error to the callback by identity', async () => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(0, 1))
      const failure = errorWith('connect ECONNREFUSED')
      double.queueConnect({ kind: 'error', error: failure })

      // Act
      const [error] = await connectWithCallback(pool)

      // Assert
      expect(error).toBe(failure)
      expect(acquires.map((observation) => observation.outcome)).toStrictEqual(['error'])
    })

    /** A pool that has ended calls the callback at once; that failure is reported as `error`. */
    it('reports a closed pool as error', async () => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(0, 0))
      await double.end()

      // Act
      const [error] = await connectWithCallback(pool)

      // Assert
      expect(error?.message).toBe('Cannot use a pool after calling end on the pool')
      expect(acquires.map((observation) => observation.outcome)).toStrictEqual(['error'])
    })
  })

  describe('pool.query', () => {
    /**
     * A query issued on the pool is measured once.
     *
     * The double's `query` obtains its client through `this.connect`, as the driver's does, so the
     * override sees it.
     */
    it('measures the acquisition of a query exactly once', async () => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(0, 7))
      double.scriptStatement('SELECT 1', { rows: [{ ok: 1 }] })

      // Act
      const result = await pool.query('SELECT 1')

      // Assert
      expect(result.rows).toStrictEqual([{ ok: 1 }])
      expect(acquires).toStrictEqual([{ pool: 'application', durationMs: 7, outcome: 'acquired' }])
    })

    /** A query whose acquisition times out is reported as `timeout` and rejects. */
    it('measures a query whose acquisition times out', async () => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(0, 10_000))
      double.queueConnect({ kind: 'timeout' })

      // Act
      const failure = await pool.query('SELECT 1').catch((error: unknown) => error)

      // Assert
      expect((failure as Error).message).toBe(POOL_CONNECT_TIMEOUT_MESSAGE)
      expect(acquires).toStrictEqual([
        { pool: 'application', durationMs: 10_000, outcome: 'timeout' }
      ])
    })

    /** A statement that fails after the client was acquired is still an `acquired` outcome. */
    it('reports acquired when only the statement fails', async () => {
      // Arrange
      const { pool, double, acquires } = build(clockOf(0, 1))
      double.scriptStatement('SELECT 1', { error: errorWith('canceling statement') })

      // Act
      await pool.query('SELECT 1').catch(() => undefined)

      // Assert
      expect(acquires.map((observation) => observation.outcome)).toStrictEqual(['acquired'])
    })
  })

  describe('the clock', () => {
    /** Without an injected clock the default is `performance.now`: a finite, non-negative duration. */
    it('uses performance.now by default', async () => {
      // Arrange
      const { pool, acquires } = build()

      // Act
      await pool.connect()

      // Assert
      const [observation] = acquires
      expect(Number.isFinite(observation?.durationMs)).toBe(true)
      expect(observation?.durationMs).toBeGreaterThanOrEqual(0)
    })

    /** The default clock is the global `performance.now`, called as a method. */
    it('reads the global performance clock', async () => {
      // Arrange
      const now = jest.spyOn(performance, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(1250)
      const { pool, acquires } = build()

      // Act
      await pool.connect()

      // Assert
      expect(now).toHaveBeenCalledTimes(2)
      expect(acquires[0]?.durationMs).toBe(250)
    })
  })

  describe('an observer that throws', () => {
    /** The promise form still resolves the client. */
    it('resolves the client in the promise form', async () => {
      // Arrange
      const { pool, double } = build(clockOf(0, 1), THROWING_OBSERVER)
      const client = double.createClient()
      double.queueConnect({ kind: 'client', client })

      // Act
      const got = await pool.connect()

      // Assert
      expect(got).toBe(client as unknown as PoolClient)
    })

    /** The promise form still rejects with the original error. */
    it('rejects with the original error in the promise form', async () => {
      // Arrange
      const { pool, double } = build(clockOf(0, 1), THROWING_OBSERVER)
      const failure = errorWith('refused')
      double.queueConnect({ kind: 'error', error: failure })

      // Act
      const outcome = await pool.connect().catch((error: unknown) => error)

      // Assert
      expect(outcome).toBe(failure)
    })

    /** The callback form is still called back with the original arguments, success and failure. */
    it('calls the callback back in the callback form', async () => {
      // Arrange
      const { pool, double } = build(clockOf(0, 1, 2, 3), THROWING_OBSERVER)
      const client = double.createClient()
      const failure = errorWith('refused')
      double.queueConnect({ kind: 'client', client })
      double.queueConnect({ kind: 'error', error: failure })

      // Act
      const [, first] = await connectWithCallback(pool)
      const [second] = await connectWithCallback(pool)

      // Assert
      expect(first).toBe(client as unknown as PoolClient)
      expect(second).toBe(failure)
    })

    /** A query on the pool still returns its rows. */
    it('returns the rows of a query', async () => {
      // Arrange
      const { pool, double } = build(clockOf(0, 1), THROWING_OBSERVER)
      double.scriptStatement('SELECT 1', { rows: [{ n: 1 }] })

      // Act
      const result = await pool.query('SELECT 1')

      // Assert
      expect(result.rows).toStrictEqual([{ n: 1 }])
    })
  })

  describe('the checked-out clients', () => {
    /** Builds a pool whose probe keeps the clients it hands out. */
    function buildTracked(): {
      pool: Pool
      double: PoolDouble
      checkedOut: Map<PoolClient, () => void>
    } {
      const checkedOut = new Map<PoolClient, () => void>()
      const InstrumentedPool = createInstrumentedPoolClass(poolDoubleClass())
      const pool = new InstrumentedPool(
        { max: 3 },
        { pool: 'application', observer: spyObserver().observer, checkedOut }
      )
      return { pool, double: pool as unknown as PoolDouble, checkedOut }
    }

    /** A client of the promise form is recorded until it is released. */
    it('records a client of the promise form until it is released', async () => {
      // Scenario: the adapter can count what is still checked out at close.
      const { pool, checkedOut } = buildTracked()

      const client = await pool.connect()
      const sizeWhileHeld = checkedOut.size
      const isRecorded = checkedOut.has(client)
      client.release()

      expect(sizeWhileHeld).toBe(1)
      expect(isRecorded).toBe(true)
      expect(checkedOut.size).toBe(0)
    })

    /** A client of the callback form is recorded before the caller's callback runs. */
    it('records a client of the callback form before the callback runs', async () => {
      // Scenario: the caller's callback already sees the client in the set.
      const { pool, checkedOut } = buildTracked()
      let sizeInCallback = -1

      await new Promise<void>((resolve) => {
        pool.connect((_error, client, done) => {
          sizeInCallback = checkedOut.size
          done()
          expect(client).toBeDefined()
          resolve()
        })
      })

      expect(sizeInCallback).toBe(1)
      expect(checkedOut.size).toBe(0)
    })

    /** A query on the pool records its client and drops it when the query finishes. */
    it('drops the client of a query once the query finished', async () => {
      // Scenario: pool.query checks a client out and releases it itself.
      const { pool, checkedOut } = buildTracked()

      await pool.query('SELECT 1')

      expect(checkedOut.size).toBe(0)
    })

    /** A destroyed release drops the client as well. */
    it('drops a client released with the destroy flag', async () => {
      // Scenario: release(true) is a release like any other for the record.
      const { pool, checkedOut } = buildTracked()
      const client = await pool.connect()

      client.release(true)

      expect(checkedOut.size).toBe(0)
    })

    /** A failed acquisition records nothing. */
    it('records nothing when the acquisition fails', async () => {
      // Scenario: no client arrived, so there is nothing to destroy at close.
      const { pool, double, checkedOut } = buildTracked()
      double.queueConnect({ kind: 'error', error: new Error('refused') })

      await pool.connect().catch(() => undefined)

      expect(checkedOut.size).toBe(0)
    })

    /** A callback with neither an error nor a client records nothing. */
    it('records nothing when the callback form delivers no client', () => {
      // Scenario: the driver's types allow an absent client; the pool must not record `undefined`.
      const { pool, checkedOut } = buildTracked()
      jest.spyOn(PoolDouble.prototype, 'connect').mockImplementation(((
        callback: (
          error: Error | undefined,
          client: PoolClient | undefined,
          done: () => void
        ) => void
      ) => {
        callback(undefined, undefined, () => undefined)
      }) as never)
      const callback = jest.fn()

      pool.connect(callback)

      expect(callback).toHaveBeenCalledTimes(1)
      expect(checkedOut.size).toBe(0)
    })

    /** The destroyer of a tracked client destroys it and marks the checkout. */
    it('keeps a destroyer that destroys the client and absorbs its owner release', async () => {
      // Scenario: the adapter destroys a client at its deadline; the owner's release must not throw.
      const { pool, double, checkedOut } = buildTracked()
      const client = await pool.connect()

      checkedOut.get(client)?.()

      expect(double.board.releases).toStrictEqual([{ isDestroyed: true }])
      expect(checkedOut.size).toBe(0)
      expect(() => {
        client.release()
      }).not.toThrow()
      expect(double.board.releases).toHaveLength(1)
    })

    /** A second release the adapter did not cause is still the driver's error. */
    it('keeps the driver error for an ordinary second release', async () => {
      // Scenario: only a destroy by the adapter is absorbed; an application bug stays visible.
      const { pool } = buildTracked()
      const client = await pool.connect()
      client.release()

      expect(() => {
        client.release()
      }).toThrow('Release called on client which has already been released to the pool.')
    })

    /** The release of a callback checkout is the wrapped one. */
    it('absorbs the callback form done after the client was destroyed', async () => {
      // Scenario: `done` and `client.release` must absorb the owner's release after a destroy.
      const { pool, checkedOut } = buildTracked()
      const outcome = await new Promise<{ client: PoolClient; done: () => void }>((resolve) => {
        pool.connect((_error, client, done) => {
          if (client !== undefined) {
            resolve({ client, done })
          }
        })
      })

      checkedOut.get(outcome.client)?.()

      expect(() => {
        outcome.done()
      }).not.toThrow()
    })

    /** A query in flight when the client is destroyed settles and throws nothing. */
    it('settles a query whose client was destroyed under it', async () => {
      // Scenario: pool.query releases the destroyed client when its statement fails.
      const { pool, double, checkedOut } = buildTracked()
      const statement = Promise.withResolvers<never>()
      const client = double.createClient()
      jest.spyOn(client, 'query').mockReturnValue(statement.promise)
      double.queueConnect({ kind: 'client', client })
      const settled = pool.query('SELECT 1').then(
        () => 'resolved',
        (error: unknown) => (error as Error).message
      )
      await new Promise<void>((resolve) => {
        setImmediate(resolve)
      })
      expect(checkedOut.size).toBe(1)
      for (const destroyClient of checkedOut.values()) {
        destroyClient()
      }
      statement.reject(new Error('Connection terminated'))

      await expect(settled).resolves.toBe('Connection terminated')
    })

    /** A pool whose probe has no record still works. */
    it('works without a record to keep', async () => {
      // Scenario: the record is optional; release has nothing to drop.
      const { pool } = build()

      const client = await pool.connect()

      expect(() => {
        client.release()
      }).not.toThrow()
    })
  })

  describe('end', () => {
    /** The driver's end runs once; every call returns that promise. */
    it('starts the driver end once and returns the same promise to a second call', async () => {
      // Scenario: the application ends the pool, then the adapter does; neither rejects.
      const { pool, double } = build()
      const endSpy = jest.spyOn(PoolDouble.prototype, 'end')

      const first = pool.end()
      const second = pool.end()
      await Promise.all([first, second])

      expect(second).toBe(first)
      expect(endSpy).toHaveBeenCalledTimes(1)
      expect(double.ended).toBe(true)
    })

    /** The callback form is called once the pool ended, also when the pool was already ending. */
    it('calls the callback form back after the end, also on a second call', async () => {
      // Scenario: the callback form shares the first end.
      const { pool } = build()
      const first = jest.fn()
      const second = jest.fn()

      pool.end(first)
      pool.end(second)
      await Promise.resolve()
      await Promise.resolve()

      expect(first).toHaveBeenCalledTimes(1)
      expect(second).toHaveBeenCalledTimes(1)
    })

    /** The promise returned to a call waits for the clients checked out. */
    it('waits for a client that is still checked out', async () => {
      // Scenario: end settles only after the held client is released.
      const { pool, double } = build()
      const client = await pool.connect()
      const settled = jest.fn()

      const ending = pool.end().then(settled)
      await Promise.resolve()
      const callsWhileHeld = settled.mock.calls.length
      client.release()
      await ending

      expect(callsWhileHeld).toBe(0)
      expect(settled).toHaveBeenCalledTimes(1)
      expect(double.ended).toBe(true)
    })
  })

  describe('the subclass', () => {
    /** The subclass extends the class it was given. */
    it('extends the class it is given', () => {
      // Arrange
      const InstrumentedPool = createInstrumentedPoolClass(poolDoubleClass())

      // Act
      const pool = new InstrumentedPool({}, { pool: 'admin', observer: spyObserver().observer })

      // Assert
      expect(pool).toBeInstanceOf(PoolDouble)
    })

    /** It overrides `connect` and `end` and defines nothing else on its prototype. */
    it('defines only connect and end beside the constructor', () => {
      // Arrange
      const InstrumentedPool = createInstrumentedPoolClass(poolDoubleClass())

      // Act
      const names = Object.getOwnPropertyNames(InstrumentedPool.prototype).sort()

      // Assert
      expect(names).toStrictEqual(['connect', 'constructor', 'end'])
    })

    /** An instance has no own property the base class does not give it: the probe is private. */
    it('adds no own property to an instance', () => {
      // Arrange
      const InstrumentedPool = createInstrumentedPoolClass(poolDoubleClass())
      const config = { max: 3 }

      // Act
      const instrumented = new InstrumentedPool(config, {
        pool: 'admin',
        observer: spyObserver().observer
      })
      const plain = new PoolDouble(config)

      // Assert
      expect(Reflect.ownKeys(instrumented)).toStrictEqual(Reflect.ownKeys(plain))
    })

    /** The configuration reaches the base class constructor. */
    it('passes the configuration to the base class', () => {
      // Arrange
      const InstrumentedPool = createInstrumentedPoolClass(poolDoubleClass())

      // Act
      const pool = new InstrumentedPool(
        { max: 7, application_name: 'shop' },
        { pool: 'admin', observer: spyObserver().observer }
      )

      // Assert
      expect((pool as unknown as PoolDouble).options).toMatchObject({
        max: 7,
        application_name: 'shop'
      })
    })
  })
})

describe('attachPoolEvents', () => {
  /**
   * Each pool event maps to its observation.
   *
   * `connect` is `connection_opened`, `remove` is `connection_closed`; neither carries an error.
   */
  it('maps connect and remove to the connection events', () => {
    // Arrange
    const { observer, events } = spyObserver()
    const pool = new PoolDouble()
    attachPoolEvents(pool as unknown as Pool, 'admin', observer)

    // Act
    pool.emitConnect()
    pool.emitRemove()

    // Assert
    expect(events).toStrictEqual([
      { pool: 'admin', event: 'connection_opened' },
      { pool: 'admin', event: 'connection_closed' }
    ])
  })

  /** An idle failure is `idle_error` and carries the error itself. */
  it('maps an idle error to idle_error with the error', () => {
    // Arrange
    const { observer, events } = spyObserver()
    const pool = new PoolDouble()
    attachPoolEvents(pool as unknown as Pool, 'application', observer)
    const failure = errorWith('Connection terminated unexpectedly')

    // Act
    pool.emitIdleError(failure)

    // Assert
    expect(events).toStrictEqual([{ pool: 'application', event: 'idle_error', error: failure }])
    expect(events[0]?.error).toBe(failure)
  })

  /** With the listener attached an idle failure is not an unhandled event. */
  it('keeps an idle error from being thrown', () => {
    // Arrange
    const pool = new PoolDouble()
    attachPoolEvents(pool as unknown as Pool, 'application', spyObserver().observer)

    // Act
    const emit = (): void => {
      pool.emitIdleError(errorWith('idle failure'))
    }

    // Assert
    expect(emit).not.toThrow()
  })

  /** An observer that throws does not make an event throw into the pool. */
  it.each([
    ['connect', (pool: PoolDouble): boolean => pool.emit('connect', pool.createClient())],
    ['remove', (pool: PoolDouble): boolean => pool.emit('remove', pool.createClient())],
    [
      'error',
      (pool: PoolDouble): boolean => pool.emit('error', errorWith('idle'), pool.createClient())
    ]
  ])('absorbs a failure of the observer on %s', (_event, emit) => {
    // Arrange
    const pool = new PoolDouble()
    attachPoolEvents(pool as unknown as Pool, 'admin', THROWING_OBSERVER)

    // Act
    const run = (): boolean => emit(pool)

    // Assert
    expect(run).not.toThrow()
  })
})

describe('readPoolFigures', () => {
  /** The figures come from the three public counters and the resolved limit. */
  it('reads the figures from the public counters', () => {
    // Arrange
    const pool = new PoolDouble()
    pool.setCounts({ total: 5, idle: 2, waiting: 3 })

    // Act
    const figures = readPoolFigures(pool, 10)

    // Assert
    expect(figures).toStrictEqual({ limit: 10, open: 5, inUse: 3, idle: 2, waiting: 3 })
  })

  /** `open === inUse + idle` holds for every combination of the counters. */
  it.each([
    [0, 0],
    [1, 0],
    [1, 1],
    [10, 4],
    [10, 10]
  ])('keeps open equal to inUse plus idle for %d open and %d idle', (total, idle) => {
    // Arrange
    const pool = new PoolDouble()
    pool.setCounts({ total, idle, waiting: 0 })

    // Act
    const figures = readPoolFigures(pool, 10)

    // Assert
    expect(figures.open).toBe(figures.inUse + figures.idle)
    expect(figures.open).toBe(total)
    expect(figures.idle).toBe(idle)
  })

  /** A pool that waits for nothing reports `0`, not `null`. */
  it('reports zero waiting callers as zero', () => {
    // Arrange
    const pool = new PoolDouble()

    // Act
    const figures = readPoolFigures(pool, 3)

    // Assert
    expect(figures).toStrictEqual({ limit: 3, open: 0, inUse: 0, idle: 0, waiting: 0 })
  })

  /** Only the three public counters are read: a pool exposing nothing else is enough. */
  it('needs nothing but the three counters', () => {
    // Arrange
    const counters = { totalCount: 4, idleCount: 1, waitingCount: 0 }

    // Act
    const figures = readPoolFigures(counters, 8)

    // Assert
    expect(figures).toStrictEqual({ limit: 8, open: 4, inUse: 3, idle: 1, waiting: 0 })
  })
})
