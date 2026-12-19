/**
 * Unit tests for the `pg` double.
 *
 * Layer: unit (test support).
 * Goal: the double behaves as the members of `pg-pool` it stands for, and its script API (queued
 * connect outcomes, scripted statements, emitted events, the logs of statements and releases)
 * does what the specs of the adapter rely on.
 * Mocks: none; delays run on fake timers.
 */
import { asClientDouble, asDouble } from '../support/casts'
import { ClientDouble, PoolDouble, StatementBoard, poolDoubleClass } from './pg.double'

import type { PoolClient } from 'pg'

/** The messages the driver uses, written out so the double is checked against the source text. */
const MESSAGES = {
  waitTimeout: 'timeout exceeded when trying to connect',
  closedPool: 'Cannot use a pool after calling end on the pool',
  endedTwice: 'Called end on pool more than once',
  doubleRelease: 'Release called on client which has already been released to the pool.'
}

/**
 * Obtains a client in the promise form and returns it as the double.
 *
 * @param pool - The pool to connect to.
 * @returns The client the pool handed out.
 */
async function connectClient(pool: PoolDouble): Promise<ClientDouble> {
  return asClientDouble(await pool.connect())
}

describe('PoolDouble', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  describe('the pool state', () => {
    /** The configuration is copied, as the driver copies its options. */
    it('copies the configuration it was built with', () => {
      // Arrange
      const config = { max: 3, host: 'db.example' }

      // Act
      const pool = new PoolDouble(config)

      // Assert
      expect(pool.options).toMatchObject(config)
      expect(pool.options).not.toBe(config)
    })

    /** A pool built with no configuration has the driver's defaults. */
    it('builds with the driver defaults when given no configuration', () => {
      // Arrange / Act
      const pool = new PoolDouble()

      // Assert
      expect(pool.options).toStrictEqual({
        max: 10,
        min: 0,
        maxUses: Infinity,
        allowExitOnIdle: false,
        maxLifetimeSeconds: 0,
        idleTimeoutMillis: 10_000
      })
    })

    /** The three counters start at zero and `setCounts` changes only the ones it names. */
    it('starts the counters at zero and sets only the named ones', () => {
      // Arrange
      const pool = new PoolDouble()

      // Act
      const before = [pool.totalCount, pool.idleCount, pool.waitingCount]
      pool.setCounts({ total: 4, idle: 1 })
      const afterFirst = [pool.totalCount, pool.idleCount, pool.waitingCount]
      pool.setCounts({ waiting: 2 })

      // Assert
      expect(before).toStrictEqual([0, 0, 0])
      expect(afterFirst).toStrictEqual([4, 1, 0])
      expect([pool.totalCount, pool.idleCount, pool.waitingCount]).toStrictEqual([4, 1, 2])
    })

    /** The pool is not ending until `end` is called. */
    it('is neither ending nor ended at first', () => {
      // Arrange / Act
      const pool = new PoolDouble()

      // Assert
      expect(pool.ending).toBe(false)
      expect(pool.ended).toBe(false)
    })

    /** The class handed to the adapter is the double's own. */
    it('presents its class as the driver class', () => {
      // Arrange / Act
      const PoolClass = poolDoubleClass()

      // Assert
      expect(PoolClass).toBe(PoolDouble)
    })
  })

  describe('connect', () => {
    /** The promise form resolves with a fresh client by default. */
    it('resolves a fresh client when nothing is queued', async () => {
      // Arrange
      const pool = new PoolDouble()

      // Act
      const client = await connectClient(pool)

      // Assert
      expect(client).toBeInstanceOf(ClientDouble)
      expect(pool.connectCalls).toBe(1)
    })

    /** The callback form calls back with no error, the client and a release function. */
    it('calls back with the client and a release that releases it', async () => {
      // Arrange
      const pool = new PoolDouble()
      const client = pool.createClient()
      pool.queueConnect({ kind: 'client', client })

      // Act
      const [error, got, done] = await new Promise<
        Parameters<Parameters<PoolDouble['connect']>[0]>
      >((resolve) => {
        pool.connect((...args) => {
          resolve(args)
        })
      })
      done(true)

      // Assert
      expect(error).toBeUndefined()
      expect(got).toBe(client)
      expect(pool.board.releases).toStrictEqual([{ isDestroyed: true }])
    })

    /** Queued outcomes play in order and the queue then falls back to a fresh client. */
    it('plays queued outcomes first in, first out', async () => {
      // Arrange
      const pool = new PoolDouble()
      const first = pool.createClient()
      const failure = new Error('refused')
      pool.queueConnect({ kind: 'client', client: first })
      pool.queueConnect({ kind: 'error', error: failure })

      // Act
      const one = await connectClient(pool)
      const two = await pool.connect().catch((error: unknown) => error)
      const three = await connectClient(pool)

      // Assert
      expect(one).toBe(first)
      expect(two).toBe(failure)
      expect(three).not.toBe(first)
    })

    /** The wait-timeout outcome rejects with the driver's message. */
    it('rejects with the pool wait-timeout error', async () => {
      // Arrange
      const pool = new PoolDouble()
      pool.queueConnect({ kind: 'timeout' })

      // Act
      const failure = await pool.connect().catch((error: unknown) => error)

      // Assert
      expect(failure).toBeInstanceOf(Error)
      expect((failure as Error).message).toBe(MESSAGES.waitTimeout)
    })

    /** A scripted error reaches the callback form as the first argument, with no client. */
    it('calls back with a scripted error and no client', async () => {
      // Arrange
      const pool = new PoolDouble()
      const failure = new Error('refused')
      pool.queueConnect({ kind: 'error', error: failure })

      // Act
      const [error, client] = await new Promise<Parameters<Parameters<PoolDouble['connect']>[0]>>(
        (resolve) => {
          pool.connect((...args) => {
            resolve(args)
          })
        }
      )

      // Assert
      expect(error).toBe(failure)
      expect(client).toBeUndefined()
    })

    /** A delayed outcome stays pending until the timer is advanced. */
    it('waits out a delay on the fake timer', async () => {
      // Arrange
      jest.useFakeTimers()
      const pool = new PoolDouble()
      pool.queueConnect({ kind: 'client', delayMs: 500 })
      let isSettled = false

      // Act
      const pending = pool.connect().then(() => {
        isSettled = true
      })
      await jest.advanceTimersByTimeAsync(499)
      const isSettledBeforeDelay = isSettled
      await jest.advanceTimersByTimeAsync(1)
      await pending

      // Assert
      expect(isSettledBeforeDelay).toBe(false)
      expect(isSettled).toBe(true)
    })

    /** After `end` the promise form rejects with the driver's closed-pool message. */
    it('rejects the promise form after end', async () => {
      // Arrange
      const pool = new PoolDouble()
      await pool.end()

      // Act
      const failure = await pool.connect().catch((error: unknown) => error)

      // Assert
      expect((failure as Error).message).toBe(MESSAGES.closedPool)
    })

    /** After `end` the callback form is called at once with the closed-pool error. */
    it('calls the callback form back at once after end', async () => {
      // Arrange
      const pool = new PoolDouble()
      await pool.end()
      const callback = jest.fn()

      // Act
      pool.connect(callback)

      // Assert
      expect(callback).toHaveBeenCalledTimes(1)
      const [error, client] = callback.mock.calls[0] as [Error, unknown]
      expect(error.message).toBe(MESSAGES.closedPool)
      expect(client).toBeUndefined()
    })
  })

  describe('query', () => {
    /**
     * The driver's `query` obtains its client through `this.connect`.
     *
     * The double does the same, in the callback form, so a `connect` override sees the query.
     */
    it('obtains its client through connect in the callback form', async () => {
      // Arrange
      const pool = new PoolDouble()
      const connect = jest.spyOn(pool, 'connect')

      // Act
      await pool.query('SELECT 1')

      // Assert
      expect(connect).toHaveBeenCalledTimes(1)
      expect(typeof connect.mock.calls[0]?.[0]).toBe('function')
    })

    /** The statement and its values are logged and the client is released without destroy. */
    it('logs the statement with its values and releases the client', async () => {
      // Arrange
      const pool = new PoolDouble()
      pool.scriptStatement('SELECT $1', { rows: [{ answer: 42 }] })

      // Act
      const result = await pool.query('SELECT $1', [42])

      // Assert
      expect(result.rows).toStrictEqual([{ answer: 42 }])
      expect(result.rowCount).toBe(1)
      expect(pool.board.statements).toStrictEqual([{ text: 'SELECT $1', values: [42] }])
      expect(pool.board.releases).toStrictEqual([{ isDestroyed: false }])
    })

    /** A statement with no values is logged with `undefined` values. */
    it('logs a statement without values', async () => {
      // Arrange
      const pool = new PoolDouble()

      // Act
      await pool.query('SELECT 1')

      // Assert
      expect(pool.board.statements).toStrictEqual([{ text: 'SELECT 1', values: undefined }])
    })

    /** A failed statement rejects with its error and destroys the client, as the driver does. */
    it('rejects with the statement error and destroys the client', async () => {
      // Arrange
      const pool = new PoolDouble()
      const failure = new Error('canceling statement due to statement timeout')
      pool.scriptStatement('SELECT 1', { error: failure })

      // Act
      const outcome = await pool.query('SELECT 1').catch((error: unknown) => error)

      // Assert
      expect(outcome).toBe(failure)
      expect(pool.board.releases).toStrictEqual([{ isDestroyed: true }])
    })

    /** A statement that rejects with a non-error value is wrapped as an error. */
    it('wraps a rejection that is not an error', async () => {
      // Arrange
      const pool = new PoolDouble()
      const client = pool.createClient()
      jest.spyOn(client, 'query').mockRejectedValueOnce('plain text')
      pool.queueConnect({ kind: 'client', client })

      // Act
      const outcome = await pool.query('SELECT 1').catch((error: unknown) => error)

      // Assert
      expect(outcome).toBeInstanceOf(Error)
      expect((outcome as Error).message).toBe('plain text')
    })

    /** When no client can be had the query rejects with the connect error. */
    it('rejects with the connect error when no client is handed out', async () => {
      // Arrange
      const pool = new PoolDouble()
      pool.queueConnect({ kind: 'timeout' })

      // Act
      const outcome = await pool.query('SELECT 1').catch((error: unknown) => error)

      // Assert
      expect((outcome as Error).message).toBe(MESSAGES.waitTimeout)
      expect(pool.board.statements).toStrictEqual([])
    })

    /** When the callback arrives with neither error nor client the query still rejects. */
    it('rejects when connect calls back with neither an error nor a client', async () => {
      // Arrange
      const pool = new PoolDouble()
      const connect = (callback: (error?: Error, client?: PoolClient) => void): void => {
        callback()
      }
      pool.connect = asDouble<PoolDouble['connect']>(connect)

      // Act
      const outcome = await pool.query('SELECT 1').catch((error: unknown) => error)

      // Assert
      expect(outcome).toBeInstanceOf(Error)
    })
  })

  describe('end', () => {
    /** The first `end` resolves and marks the pool as ending and ended. */
    it('resolves the first end', async () => {
      // Arrange
      const pool = new PoolDouble()

      // Act
      await pool.end()

      // Assert
      expect(pool.ending).toBe(true)
      expect(pool.ended).toBe(true)
    })

    /** As the driver's pool does, `end` waits for the clients it handed out. */
    it('settles the end only once every checked-out client was released', async () => {
      // Arrange
      const pool = new PoolDouble()
      const client = await connectClient(pool)
      const settled = jest.fn()

      // Act
      const ending = pool.end().then(settled)
      await Promise.resolve()
      const isEndedWhileHeld = pool.ended
      client.release()
      await ending

      // Assert
      expect(isEndedWhileHeld).toBe(false)
      expect(pool.ended).toBe(true)
      expect(settled).toHaveBeenCalledTimes(1)
    })

    /** The callback form waits for the held client as well. */
    it('calls the callback form back after the held client was released', async () => {
      // Arrange
      const pool = new PoolDouble()
      const client = await connectClient(pool)
      const callback = jest.fn()

      // Act
      pool.end(callback)
      await Promise.resolve()
      const callsWhileHeld = callback.mock.calls.length
      client.release(true)
      await Promise.resolve()

      // Assert
      expect(callsWhileHeld).toBe(0)
      expect(callback).toHaveBeenCalledTimes(1)
    })

    /** A second `end` rejects with the driver's message instead of being absorbed. */
    it('rejects a second end with the driver message', async () => {
      // Arrange
      const pool = new PoolDouble()
      await pool.end()

      // Act
      const failure = await pool.end().catch((error: unknown) => error)

      // Assert
      expect((failure as Error).message).toBe(MESSAGES.endedTwice)
    })

    /** The callback form calls back once the pool ended, with no argument. */
    it('calls the callback form back with no error the first time', async () => {
      // Arrange
      const pool = new PoolDouble()
      const callback = jest.fn()

      // Act
      pool.end(callback)
      await Promise.resolve()

      // Assert
      expect(callback).toHaveBeenCalledTimes(1)
      expect(callback).toHaveBeenCalledWith()
    })

    /** The callback form of a second `end` receives the driver's error. */
    it('calls the callback form back with the error the second time', async () => {
      // Arrange
      const pool = new PoolDouble()
      await pool.end()
      const callback = jest.fn()

      // Act
      pool.end(callback)

      // Assert
      expect(callback).toHaveBeenCalledTimes(1)
      const [error] = callback.mock.calls[0] as [Error]
      expect(error.message).toBe(MESSAGES.endedTwice)
    })
  })

  describe('the release event', () => {
    /** The pool emits `release` with the destroy flag and the client, as the driver does. */
    it.each([[undefined], [true]])('emits release with the flag %p', async (isFlagged) => {
      // Arrange
      const pool = new PoolDouble()
      const listener = jest.fn()
      pool.on('release', listener)
      const client = await connectClient(pool)

      // Act
      client.release(isFlagged)

      // Assert
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(isFlagged, client)
    })

    /** A client built apart from any pool releases without a listener. */
    it('releases a client that no pool handed out', () => {
      // Arrange
      const client = new ClientDouble()

      // Act
      const release = (): void => {
        client.release()
      }

      // Assert
      expect(release).not.toThrow()
    })
  })

  describe('events', () => {
    /** `emitConnect` and `emitRemove` emit the pool events with a client. */
    it.each([
      ['connect', 'emitConnect'],
      ['remove', 'emitRemove']
    ] as const)('emits %s with the client', (event, method) => {
      // Arrange
      const pool = new PoolDouble()
      const listener = jest.fn()
      const client = pool.createClient()
      pool.on(event, listener)

      // Act
      pool[method](client)

      // Assert
      expect(listener).toHaveBeenCalledWith(client)
    })

    /** Without a client argument a fresh client is emitted. */
    it.each([
      ['connect', 'emitConnect'],
      ['remove', 'emitRemove']
    ] as const)('emits %s with a fresh client by default', (event, method) => {
      // Arrange
      const pool = new PoolDouble()
      const listener = jest.fn()
      pool.on(event, listener)

      // Act
      pool[method]()

      // Assert
      const [client] = listener.mock.calls[0] as [unknown]
      expect(client).toBeInstanceOf(ClientDouble)
    })

    /** An idle failure is emitted as `error` with the error and the client. */
    it('emits an idle error with the error and the client', () => {
      // Arrange
      const pool = new PoolDouble()
      const listener = jest.fn()
      const failure = new Error('Connection terminated unexpectedly')
      const client = pool.createClient()
      pool.on('error', listener)

      // Act
      pool.emitIdleError(failure, client)

      // Assert
      expect(listener).toHaveBeenCalledWith(failure, client)
    })

    /** Like the driver's emitter, an `error` with no listener throws. */
    it('throws an idle error nobody listens to', () => {
      // Arrange
      const pool = new PoolDouble()

      // Act
      const emit = (): void => {
        pool.emitIdleError(new Error('idle'))
      }

      // Assert
      expect(emit).toThrow('idle')
    })
  })
})

describe('ClientDouble', () => {
  /** A client built alone has a board of its own. */
  it('records on a board of its own when built alone', async () => {
    // Arrange
    const client = new ClientDouble()

    // Act
    const result = await client.query('SELECT 1', [1])
    client.release()

    // Assert
    expect(result.rows).toStrictEqual([])
    expect(result.command).toBe('SELECT')
  })

  /** Clients built on one board share its log. */
  it('shares the board it was built on', async () => {
    // Arrange
    const board = new StatementBoard()
    const first = new ClientDouble(board)
    const second = new ClientDouble(board)

    // Act
    await first.query('SELECT 1')
    await second.query('SELECT 2', [2])

    // Assert
    expect(board.statements.map((statement) => statement.text)).toStrictEqual([
      'SELECT 1',
      'SELECT 2'
    ])
  })

  /** Every form of the destroy argument is logged as destroy or not. */
  it.each([
    [undefined, false],
    [false, false],
    [true, true],
    [new Error('boom'), true]
  ])('logs a release with %p as destroyed: %p', (destroy, isDestroyed) => {
    // Arrange
    const board = new StatementBoard()
    const client = new ClientDouble(board)

    // Act
    client.release(destroy)

    // Assert
    expect(board.releases).toStrictEqual([{ isDestroyed }])
  })

  /** A second release fails with the driver's message. */
  it('refuses a second release', () => {
    // Arrange
    const client = new ClientDouble()
    client.release()

    // Act
    const release = (): void => {
      client.release()
    }

    // Assert
    expect(release).toThrow(MESSAGES.doubleRelease)
  })
})

describe('StatementBoard', () => {
  /** Scripted outcomes of one text play first in, first out and are then exhausted. */
  it('plays the scripted outcomes of a text in order, then answers with no rows', async () => {
    // Arrange
    const board = new StatementBoard()
    board.script('SELECT 1', { rows: [{ n: 1 }] })
    board.script('SELECT 1', { rows: [{ n: 2 }] })

    // Act
    const first = await board.run('SELECT 1', undefined)
    const second = await board.run('SELECT 1', undefined)
    const third = await board.run('SELECT 1', undefined)

    // Assert
    expect(first.rows).toStrictEqual([{ n: 1 }])
    expect(second.rows).toStrictEqual([{ n: 2 }])
    expect(third.rows).toStrictEqual([])
  })

  /** A script for one text does not answer another. */
  it('keeps the scripts of different texts apart', async () => {
    // Arrange
    const board = new StatementBoard()
    board.script('SELECT 1', { rows: [{ n: 1 }] })

    // Act
    const other = await board.run('SELECT 2', undefined)

    // Assert
    expect(other.rows).toStrictEqual([])
  })

  /** A scripted error rejects, and the statement is still logged. */
  it('rejects a scripted error and still logs the statement', async () => {
    // Arrange
    const board = new StatementBoard()
    const failure = new Error('boom')
    board.script('SELECT 1', { error: failure })

    // Act
    const outcome = await board.run('SELECT 1', [1]).catch((error: unknown) => error)

    // Assert
    expect(outcome).toBe(failure)
    expect(board.statements).toStrictEqual([{ text: 'SELECT 1', values: [1] }])
  })
})
