/**
 * Scenarios that hold the hand-written `pg` double to the real driver.
 *
 * Each scenario drives a `Pool` class through its public surface only and returns a plain
 * observation: numbers, event names in order, error messages, booleans. The end-to-end suite runs
 * every scenario on the real `pg.Pool` against a server and the unit suite runs the same scenarios
 * on the double, and both assert the same expected observation. A scenario the double cannot
 * express is a defect of the double.
 */
import type { EventEmitter } from 'node:events'
import type { Pool, PoolClient, PoolConfig } from 'pg'

/** What a scenario needs from the pool class under test and its surroundings. */
export interface ParityDriver {
  /** The class under test: the real `pg.Pool`, or the double's class. */
  readonly Pool: typeof Pool
  /** Completes a scenario's pool settings with whatever the class needs to connect. */
  poolConfig(settings: PoolConfig): PoolConfig
  /** Makes the pool's next execution of a statement text answer with these rows. */
  scriptRows(pool: Pool, text: string, rows: readonly Record<string, unknown>[]): void
  /** Breaks a client the pool keeps idle, as a server dropping its connection does. */
  failIdleClient(pool: Pool, client: PoolClient, backendPid: number): Promise<void>
}

/** A plain, comparable record of what a scenario saw. */
export type ParityObservation = Readonly<Record<string, unknown>>

/** One named scenario and the observation both implementations must produce. */
export interface ParityScenario {
  /** A stable name for the test title. */
  readonly name: string
  /** What the observation must equal. */
  readonly expected: ParityObservation
  /** Runs the scenario. */
  run(driver: ParityDriver): Promise<ParityObservation>
}

/** The pool events a scenario records, in the order the driver documents them. */
const POOL_EVENTS = ['connect', 'acquire', 'release', 'remove', 'error'] as const

/** The deadline for an event a scenario waits for, in milliseconds. */
const EVENT_DEADLINE_MS = 10_000

/** The wait limit a scenario that provokes a wait timeout uses, in milliseconds. */
const WAIT_LIMIT_MS = 150

/** The statement a scenario scripts and runs through `pool.query`. */
const QUERY_TEXT = 'SELECT 1 AS n'

/** The statement a scenario uses to learn which backend a client is. */
const BACKEND_PID_TEXT = 'SELECT pg_backend_pid() AS pid'

/** The message of the error a pool raises when a second `end` is called. */
const ENDED_TWICE_MESSAGE = 'Called end on pool more than once'

/** The message of the error a pool raises when it is used after `end`. */
const USED_AFTER_END_MESSAGE = 'Cannot use a pool after calling end on the pool'

/**
 * Reads the three counters of a pool.
 *
 * @param pool - The pool to read.
 * @returns The total, idle and waiting counts.
 */
function counters(pool: Pool): ParityObservation {
  return { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount }
}

/**
 * Waits for the next emission of an event, within a deadline.
 *
 * `events.once` is not used: waiting for another event it also rejects when `error` is emitted,
 * which the idle-error scenario emits on purpose while it waits for `remove`.
 *
 * @param emitter - The pool.
 * @param event - The event name.
 * @returns The arguments of the emission.
 */
async function nextEvent(emitter: EventEmitter, event: string): Promise<unknown[]> {
  return new Promise<unknown[]>((resolve, reject) => {
    const timer = setTimeout(() => {
      emitter.removeListener(event, onEvent)
      reject(new Error(`The event ${event} did not fire within ${String(EVENT_DEADLINE_MS)} ms`))
    }, EVENT_DEADLINE_MS)
    const onEvent = (...args: unknown[]): void => {
      clearTimeout(timer)
      resolve(args)
    }
    emitter.once(event, onEvent)
  })
}

/**
 * Lets pending microtasks and one turn of the event loop run.
 *
 * @returns Resolves after a macrotask.
 */
async function yieldTurn(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

/** The pool events a scenario recorded. */
interface EventRecording {
  /** Returns the event names logged since the last call, and clears the log. */
  take(): string[]
  /** The first argument of every `release` event, in order. */
  readonly releaseArguments: unknown[]
}

/**
 * Records the names of the pool events as they fire.
 *
 * @param pool - The pool to watch.
 * @returns The recording.
 */
function recordEvents(pool: Pool): EventRecording {
  const log: string[] = []
  const releaseArguments: unknown[] = []
  for (const name of POOL_EVENTS) {
    pool.on(name, (...args: unknown[]) => {
      log.push(name)
      if (name === 'release') {
        releaseArguments.push(args[0])
      }
    })
  }
  return { take: () => log.splice(0), releaseArguments }
}

/**
 * Runs a scenario body on a pool and ends the pool afterwards, also when the body throws.
 *
 * @param pool - The pool to end.
 * @param run - The scenario body.
 * @returns What the body returns.
 */
async function ending<T>(pool: Pool, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } finally {
    if (!pool.ending) {
      await pool.end()
    }
  }
}

/**
 * Reads the message of a rejection.
 *
 * @param settled - A promise that is expected to reject.
 * @returns The error message, or `null` when it resolved or rejected with a non-error.
 */
async function rejectionMessage(settled: Promise<unknown>): Promise<string | null> {
  try {
    await settled
    return null
  } catch (error) {
    return error instanceof Error ? error.message : null
  }
}

/**
 * Picks the options of a pool the scenarios compare.
 *
 * @param pool - The pool to read.
 * @returns The comparable options.
 */
function pickOptions(pool: Pool): ParityObservation {
  const options = pool.options
  return {
    max: options.max,
    min: options.min,
    idleTimeoutMillis: options.idleTimeoutMillis,
    connectionTimeoutMillis: options.connectionTimeoutMillis,
    maxUses: options.maxUses,
    allowExitOnIdle: options.allowExitOnIdle,
    maxLifetimeSeconds: options.maxLifetimeSeconds
  }
}

const CONSTRUCTOR_OPTIONS: ParityScenario = {
  name: 'constructor options: given values kept, defaults applied, password hidden',
  expected: {
    given: {
      max: 3,
      min: 1,
      idleTimeoutMillis: 5000,
      connectionTimeoutMillis: 700,
      maxUses: 4,
      allowExitOnIdle: false,
      maxLifetimeSeconds: 0
    },
    defaults: {
      max: 10,
      min: 0,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: undefined,
      maxUses: Infinity,
      allowExitOnIdle: false,
      maxLifetimeSeconds: 0
    },
    isPasswordEnumerable: false,
    isPasswordKept: true
  },
  async run(driver) {
    const settings = {
      max: 3,
      min: 1,
      idleTimeoutMillis: 5000,
      connectionTimeoutMillis: 700,
      maxUses: 4
    }
    const given = new driver.Pool(driver.poolConfig(settings))
    const defaults = new driver.Pool(driver.poolConfig({}))
    const observation = {
      given: pickOptions(given),
      defaults: pickOptions(defaults),
      isPasswordEnumerable: Object.keys(given.options).includes('password'),
      isPasswordKept: typeof given.options.password === 'string'
    }
    await given.end()
    await defaults.end()
    return observation
  }
}

const COUNTERS: ParityScenario = {
  name: 'counters: at rest, held, waiting and released',
  expected: {
    rest: { total: 0, idle: 0, waiting: 0 },
    held: { total: 1, idle: 0, waiting: 0 },
    waiting: { total: 2, idle: 0, waiting: 1 },
    served: { total: 2, idle: 0, waiting: 0 },
    released: { total: 2, idle: 2, waiting: 0 }
  },
  async run(driver) {
    const pool = new driver.Pool(driver.poolConfig({ max: 2, connectionTimeoutMillis: 5000 }))
    return ending(pool, async () => {
      const rest = counters(pool)
      const first = await pool.connect()
      const held = counters(pool)
      const second = await pool.connect()
      const waiter = pool.connect()
      const waiting = counters(pool)
      first.release()
      const third = await waiter
      const served = counters(pool)
      second.release()
      third.release()
      return { rest, held, waiting, served, released: counters(pool) }
    })
  }
}

const EVENTS: ParityScenario = {
  name: 'events: connect, acquire, release and remove in order',
  expected: {
    firstCheckout: ['connect', 'acquire'],
    release: ['release'],
    reuse: ['acquire'],
    destroy: ['release', 'remove'],
    releaseArguments: [undefined, true]
  },
  async run(driver) {
    const pool = new driver.Pool(driver.poolConfig({ max: 2 }))
    return ending(pool, async () => {
      const events = recordEvents(pool)
      const first = await pool.connect()
      const firstCheckout = events.take()
      first.release()
      const release = events.take()
      const second = await pool.connect()
      const reuse = events.take()
      const removed = nextEvent(pool, 'remove')
      second.release(true)
      await removed
      return {
        firstCheckout,
        release,
        reuse,
        destroy: events.take(),
        releaseArguments: events.releaseArguments
      }
    })
  }
}

const CONNECT_FORMS: ParityScenario = {
  name: 'connect: the promise form and the callback form',
  expected: {
    promise: { hasQuery: true, hasRelease: true },
    callback: { error: null, hasClient: true, hasQuery: true, isReleaseFunction: true },
    afterCallbackRelease: { total: 1, idle: 1, waiting: 0 }
  },
  async run(driver) {
    const pool = new driver.Pool(driver.poolConfig({ max: 2 }))
    return ending(pool, async () => {
      const viaPromise = await pool.connect()
      const promise = {
        hasQuery: typeof viaPromise.query === 'function',
        hasRelease: typeof viaPromise.release === 'function'
      }
      viaPromise.release()
      const callback = await new Promise<{ view: ParityObservation; release: () => void }>(
        (resolve) => {
          pool.connect((error, client, release) => {
            resolve({
              view: {
                error: error === undefined ? null : error.message,
                hasClient: client !== undefined,
                hasQuery: typeof client?.query === 'function',
                isReleaseFunction: typeof release === 'function'
              },
              release: () => {
                release()
              }
            })
          })
        }
      )
      callback.release()
      return { promise, callback: callback.view, afterCallbackRelease: counters(pool) }
    })
  }
}

const RELEASE_DESTROY: ParityScenario = {
  name: 'release: the destroy flag, an error, and a second release',
  expected: {
    afterTrue: { total: 0, idle: 0, waiting: 0 },
    afterError: { total: 0, idle: 0, waiting: 0 },
    afterPlain: { total: 1, idle: 1, waiting: 0 },
    secondRelease: 'Release called on client which has already been released to the pool.'
  },
  async run(driver) {
    const pool = new driver.Pool(driver.poolConfig({ max: 2 }))
    return ending(pool, async () => {
      const first = await pool.connect()
      first.release(true)
      const afterTrue = counters(pool)
      const second = await pool.connect()
      second.release(new Error('discard'))
      const afterError = counters(pool)
      const third = await pool.connect()
      third.release()
      const afterPlain = counters(pool)
      let secondRelease = 'no error'
      try {
        third.release()
      } catch (error) {
        secondRelease = error instanceof Error ? error.message : 'not an error'
      }
      return { afterTrue, afterError, afterPlain, secondRelease }
    })
  }
}

const QUERY_THROUGH_CONNECT: ParityScenario = {
  name: 'query: obtains its client through the pool connect, in the callback form',
  expected: {
    connectArguments: ['function'],
    rows: [{ n: 1 }],
    after: { total: 1, idle: 1, waiting: 0 }
  },
  async run(driver) {
    const connectArguments: string[] = []
    class CountingPool extends driver.Pool {
      override connect(): Promise<PoolClient>
      override connect(callback: Parameters<Pool['connect']>[0]): void
      override connect(callback?: Parameters<Pool['connect']>[0]): Promise<PoolClient> | void {
        connectArguments.push(typeof callback)
        if (callback === undefined) {
          return super.connect()
        }
        super.connect(callback)
      }
    }
    const pool = new CountingPool(driver.poolConfig({ max: 2 }))
    return ending(pool, async () => {
      driver.scriptRows(pool, QUERY_TEXT, [{ n: 1 }])
      const result = await pool.query<{ n: number }>(QUERY_TEXT)
      return { connectArguments, rows: result.rows, after: counters(pool) }
    })
  }
}

const WAIT_TIMEOUT: ParityScenario = {
  name: 'wait timeout: the error message of a checkout refused at the limit',
  expected: {
    message: 'timeout exceeded when trying to connect',
    afterRefusal: { total: 1, idle: 0, waiting: 0 }
  },
  async run(driver) {
    const pool = new driver.Pool(
      driver.poolConfig({ max: 1, connectionTimeoutMillis: WAIT_LIMIT_MS })
    )
    return ending(pool, async () => {
      const held = await pool.connect()
      const message = await rejectionMessage(pool.connect())
      const afterRefusal = counters(pool)
      held.release()
      return { message, afterRefusal }
    })
  }
}

const END_TWICE: ParityScenario = {
  name: 'end: twice, and connect after it',
  expected: {
    beforeEnd: { ending: false, ended: false },
    afterEnd: { ending: true, ended: true },
    second: ENDED_TWICE_MESSAGE,
    connectPromise: USED_AFTER_END_MESSAGE,
    connectCallback: { message: USED_AFTER_END_MESSAGE, hasClient: false }
  },
  async run(driver) {
    const pool = new driver.Pool(driver.poolConfig({ max: 2 }))
    const idle = await pool.connect()
    idle.release()
    const beforeEnd = { ending: pool.ending, ended: pool.ended }
    await pool.end()
    const afterEnd = { ending: pool.ending, ended: pool.ended }
    const second = await rejectionMessage(pool.end())
    const connectPromise = await rejectionMessage(pool.connect())
    const connectCallback = await new Promise<ParityObservation>((resolve) => {
      pool.connect((error, client) => {
        resolve({ message: error?.message ?? null, hasClient: client !== undefined })
      })
    })
    return { beforeEnd, afterEnd, second, connectPromise, connectCallback }
  }
}

const END_WAITS: ParityScenario = {
  name: 'end: waits for a client that is still held',
  expected: {
    whileHeld: { ending: true, ended: false, isSettled: false },
    afterRelease: { ending: true, ended: true }
  },
  async run(driver) {
    const pool = new driver.Pool(driver.poolConfig({ max: 2 }))
    const held = await pool.connect()
    let isSettled = false
    const ended = pool.end().then(() => {
      isSettled = true
    })
    await yieldTurn()
    const whileHeld = { ending: pool.ending, ended: pool.ended, isSettled }
    held.release()
    await ended
    return { whileHeld, afterRelease: { ending: pool.ending, ended: pool.ended } }
  }
}

const IDLE_ERROR: ParityScenario = {
  name: 'idle error: the pool forgets the client, emits error with it, then remove',
  expected: {
    errors: [{ isError: true, isSameClient: true, isClientOnError: true }],
    afterError: { total: 0, idle: 0, waiting: 0 }
  },
  async run(driver) {
    const pool = new driver.Pool(driver.poolConfig({ max: 2 }))
    return ending(pool, async () => {
      driver.scriptRows(pool, BACKEND_PID_TEXT, [{ pid: 1 }])
      const client = await pool.connect()
      const pidRow = (await client.query<{ pid: number }>(BACKEND_PID_TEXT)).rows[0]
      client.release()
      const errors: ParityObservation[] = []
      pool.on('error', (error: Error & { client?: unknown }, failed: PoolClient) => {
        errors.push({
          isError: error instanceof Error,
          isSameClient: failed === client,
          isClientOnError: error.client === client
        })
      })
      const errored = nextEvent(pool, 'error')
      const removed = nextEvent(pool, 'remove')
      await driver.failIdleClient(pool, client, pidRow?.pid ?? 0)
      await errored
      const afterError = counters(pool)
      await removed
      return { errors, afterError }
    })
  }
}

/** Every scenario, in a fixed order. */
export const PARITY_SCENARIOS: readonly ParityScenario[] = Object.freeze([
  CONSTRUCTOR_OPTIONS,
  COUNTERS,
  EVENTS,
  CONNECT_FORMS,
  RELEASE_DESTROY,
  QUERY_THROUGH_CONNECT,
  WAIT_TIMEOUT,
  END_TWICE,
  END_WAITS,
  IDLE_ERROR
])
