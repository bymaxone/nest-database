/**
 * Unit tests for `closeConnections`.
 *
 * Layer: unit.
 * Goal: connections close in reverse order within one shared deadline, `closing` and `closed`
 * surround each, `shutdown_timeout` reports a close that was not graceful or never answered, the
 * grace is spent once for the whole shutdown, the call never rejects and is memoised, and no timer
 * is left behind.
 * Mocks: fake adapters and jest fake timers.
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  buildRegistry,
  eventLabels,
  eventNames,
  withClose
} from '../../../test/support/registry-helpers'
import { SHUTDOWN_GRACE_MS, closeConnections, openConnections } from './connection-lifecycle'

import type {
  DatabaseCloseResult,
  IDatabaseAdapter
} from '../interfaces/database-adapter.interface'

/** The shutdown time limit the tests use unless they say otherwise. */
const LIMIT_MS = 5000

/** A `close` that never answers. */
const NEVER = (): Promise<DatabaseCloseResult> => new Promise<DatabaseCloseResult>(() => undefined)

/** What a graceful close answers. */
const GRACEFUL: DatabaseCloseResult = { isGraceful: true, destroyedConnections: 0 }

/**
 * Follows whether a promise has settled, without awaiting it.
 *
 * @param promise - The promise to follow.
 * @returns A function that tells whether the promise has settled so far.
 */
function follow(promise: Promise<unknown>): () => boolean {
  let isSettled = false
  const note = (): void => {
    isSettled = true
  }
  promise.then(note, note)
  return () => isSettled
}

/**
 * Builds an adapter whose `close` answers after a delay and records the deadline it was given.
 *
 * @param name - The label recorded with the deadline.
 * @param log - Where `name:deadline` is recorded.
 * @param delayMs - How long the close takes.
 * @param result - What it answers.
 * @returns The adapter.
 */
function slowClose(
  name: string,
  log: string[],
  delayMs: number,
  result: DatabaseCloseResult = GRACEFUL
): IDatabaseAdapter {
  return withClose(
    ({ deadlineMs }) =>
      new Promise<DatabaseCloseResult>((resolve) => {
        log.push(`${name}:${String(deadlineMs)}`)
        setTimeout(resolve, delayMs, result)
      })
  )
}

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  expect(jest.getTimerCount()).toBe(0)
  jest.useRealTimers()
})

/**
 * Builds a `close` that answers a value the contract does not allow.
 *
 * @param answer - What the close resolves with.
 * @returns The `close` function of a misbehaving adapter.
 */
function answering(answer: unknown): IDatabaseAdapter['close'] {
  return (): Promise<DatabaseCloseResult> => Promise.resolve(answer as DatabaseCloseResult)
}

/**
 * A `close` that rejects.
 *
 * @returns A rejected promise.
 */
function rejecting(): Promise<DatabaseCloseResult> {
  return Promise.reject(new Error('close failed'))
}

/**
 * A `close` that throws instead of returning a promise.
 *
 * @returns Never.
 */
function throwing(): never {
  throw new Error('close threw')
}

/**
 * A getter that throws.
 *
 * @returns Never.
 */
function throwingGetter(): never {
  throw new Error('getter failed')
}

/** Closes the core cannot read a count from, each with how it misbehaves. */
const UNKNOWN_CLOSES: readonly (readonly [string, IDatabaseAdapter['close']])[] = [
  ['rejects', rejecting],
  ['throws', throwing],
  ['answers undefined', answering(undefined)],
  ['answers null', answering(null)],
  ['answers a string', answering('closed')],
  ['answers an empty object', answering({})],
  ['answers a graceful flag that is not a boolean', answering({ isGraceful: 'yes' })],
  [
    'answers a throwing getter',
    answering(Object.defineProperty({}, 'isGraceful', { get: throwingGetter }))
  ],
  [
    'answers a count that is not a number',
    answering({ isGraceful: false, destroyedConnections: '3' })
  ]
]

describe('closeConnections order and events', () => {
  /**
   * Reverse order.
   *
   * The last declared connection closes first; `closing` and `closed` surround each, with
   * `connection` and `engine`; a graceful close reports no `shutdown_timeout`; the registry ends
   * closed.
   */
  it('closes in reverse declaration order and surrounds each close with closing and closed', async () => {
    // Arrange
    const order: string[] = []
    const adapterFor = (name: string): IDatabaseAdapter =>
      withClose(() => {
        order.push(name)
        return Promise.resolve(GRACEFUL)
      }, `engine_${name}`)
    const { registry, events } = buildRegistry([
      { name: 'a', adapter: adapterFor('a') },
      { name: 'b', adapter: adapterFor('b') },
      { name: 'c', adapter: adapterFor('c') }
    ])

    // Act
    await closeConnections(registry)

    // Assert
    expect(order).toStrictEqual(['c', 'b', 'a'])
    expect(events).toStrictEqual([
      ['closing', { connection: 'c', engine: 'engine_c' }],
      ['closed', { connection: 'c', engine: 'engine_c' }],
      ['closing', { connection: 'b', engine: 'engine_b' }],
      ['closed', { connection: 'b', engine: 'engine_b' }],
      ['closing', { connection: 'a', engine: 'engine_a' }],
      ['closed', { connection: 'a', engine: 'engine_a' }]
    ])
    expect(registry.state).toBe('closed')
  })

  /**
   * The adapter is closed between the two events.
   *
   * `closing` is emitted before the adapter's `close` and `closed` after it.
   */
  it('emits closing before the adapter closes and closed after', async () => {
    // Arrange
    const seen: string[][] = []
    const rig = buildRegistry([
      {
        name: 'a',
        adapter: withClose(() => {
          seen.push(eventNames(rig.events))
          return Promise.resolve(GRACEFUL)
        })
      }
    ])

    // Act
    await closeConnections(rig.registry)

    // Assert
    expect(seen).toStrictEqual([['closing']])
    expect(eventNames(rig.events)).toStrictEqual(['closing', 'closed'])
  })

  /**
   * The state while closing.
   *
   * The registry is `closing` while an adapter closes and `closed` afterwards.
   */
  it('is closing while an adapter closes and closed afterwards', async () => {
    // Arrange
    const states: string[] = []
    const rig = buildRegistry([
      {
        name: 'a',
        adapter: withClose(() => {
          states.push(rig.registry.state)
          return Promise.resolve(GRACEFUL)
        })
      }
    ])

    // Act
    await closeConnections(rig.registry)

    // Assert
    expect(states).toStrictEqual(['closing'])
    expect(rig.registry.state).toBe('closed')
  })

  /**
   * Opened and then closed.
   *
   * After a normal open, a close runs each fake adapter's own close and leaves it closed.
   */
  it('closes the adapters that were opened', async () => {
    // Arrange
    const adapter = createFakeAdapter()
    const { registry } = buildRegistry([{ name: 'a', adapter }])
    await openConnections(registry)

    // Act
    await closeConnections(registry)

    // Assert
    expect(() => adapter.handle()).toThrow()
    expect(registry.state).toBe('closed')
  })

  /**
   * Never opened.
   *
   * A registry that was never opened still closes every connection and ends closed.
   */
  it('closes a registry that was never opened', async () => {
    // Arrange
    const { registry, events } = buildRegistry([{ name: 'a' }, { name: 'b' }])

    // Act
    await closeConnections(registry)

    // Assert
    expect(eventLabels(events)).toStrictEqual(['closing:b', 'closed:b', 'closing:a', 'closed:a'])
    expect(registry.state).toBe('closed')
  })

  /**
   * Memoised.
   *
   * A second call, while the first is pending or after it ended, returns the same promise and
   * closes nothing twice.
   */
  it('returns the same promise on a second call', async () => {
    // Arrange
    const log: string[] = []
    const { registry } = buildRegistry([{ name: 'a', adapter: slowClose('a', log, 100) }])

    // Act
    const first = closeConnections(registry)
    const second = closeConnections(registry)
    await jest.advanceTimersByTimeAsync(100)
    await first

    // Assert
    expect(second).toBe(first)
    expect(closeConnections(registry)).toBe(first)
    expect(log).toStrictEqual(['a:5000'])
  })
})

describe('closeConnections deadline', () => {
  /**
   * The shared deadline.
   *
   * Each connection is given what remains of the shutdown time limit: three closes of one second
   * each see 5000, 4000 and 3000 milliseconds.
   */
  it('gives each close the remaining share of the shutdown time limit', async () => {
    // Arrange
    const log: string[] = []
    const { registry } = buildRegistry(
      [
        { name: 'a', adapter: slowClose('a', log, 1000) },
        { name: 'b', adapter: slowClose('b', log, 1000) },
        { name: 'c', adapter: slowClose('c', log, 1000) }
      ],
      LIMIT_MS
    )

    // Act
    const closing = closeConnections(registry)
    await jest.advanceTimersByTimeAsync(3000)
    await closing

    // Assert
    expect(log).toStrictEqual(['c:5000', 'b:4000', 'a:3000'])
  })

  /**
   * Past the deadline.
   *
   * A connection reached after the deadline is given zero, never a negative number.
   */
  it('gives zero to a close that starts after the deadline', async () => {
    // Arrange
    const log: string[] = []
    const { registry } = buildRegistry(
      [
        { name: 'a', adapter: slowClose('a', log, 10) },
        { name: 'b', adapter: slowClose('b', log, LIMIT_MS + 500) }
      ],
      LIMIT_MS
    )

    // Act
    const closing = closeConnections(registry)
    await jest.advanceTimersByTimeAsync(LIMIT_MS + 510)
    await closing

    // Assert
    expect(log).toStrictEqual(['b:5000', 'a:0'])
  })

  /**
   * A close that is not graceful.
   *
   * `shutdown_timeout` carries the destroyed count, between `closing` and `closed`.
   */
  it('reports shutdown_timeout with the destroyed count of a close that was not graceful', async () => {
    // Arrange
    const { registry, events } = buildRegistry([
      {
        name: 'a',
        adapter: withClose(() => Promise.resolve({ isGraceful: false, destroyedConnections: 3 }))
      }
    ])

    // Act
    await closeConnections(registry)

    // Assert
    expect(events).toStrictEqual([
      ['closing', { connection: 'a', engine: 'fake' }],
      ['shutdown_timeout', { connection: 'a', engine: 'fake', destroyedConnections: 3 }],
      ['closed', { connection: 'a', engine: 'fake' }]
    ])
  })

  /**
   * A graceful close with a count.
   *
   * It reports nothing, whatever the count says.
   */
  it('reports nothing for a graceful close', async () => {
    // Arrange
    const { registry, events } = buildRegistry([
      {
        name: 'a',
        adapter: withClose(() => Promise.resolve({ isGraceful: true, destroyedConnections: 7 }))
      }
    ])

    // Act
    await closeConnections(registry)

    // Assert
    expect(eventNames(events)).toStrictEqual(['closing', 'closed'])
  })

  /**
   * A close that rejects, one that throws and malformed answers.
   *
   * None makes the call reject; each is reported as `shutdown_timeout` with a count of `null`.
   */
  it.each(UNKNOWN_CLOSES)(
    'never rejects and reports an unknown count when the close %s',
    async (_, close) => {
      // Arrange
      const { registry, events } = buildRegistry([{ name: 'a', adapter: withClose(close) }])

      // Act / Assert
      await expect(closeConnections(registry)).resolves.toBeUndefined()
      expect(events).toStrictEqual([
        ['closing', { connection: 'a', engine: 'fake' }],
        ['shutdown_timeout', { connection: 'a', engine: 'fake', destroyedConnections: null }],
        ['closed', { connection: 'a', engine: 'fake' }]
      ])
      expect(registry.state).toBe('closed')
    }
  )
})

describe('closeConnections grace', () => {
  /**
   * A close that never settles.
   *
   * It is awaited to the deadline plus the grace and not a moment less; it is reported with a count
   * of `null`, and it was given the full time limit.
   */
  it('waits for a silent close until the deadline plus the grace', async () => {
    // Arrange
    const log: number[] = []
    const { registry, events } = buildRegistry(
      [
        {
          name: 'a',
          adapter: withClose(({ deadlineMs }) => {
            log.push(deadlineMs)
            return NEVER()
          })
        }
      ],
      LIMIT_MS
    )

    // Act
    const closing = closeConnections(registry)
    const isSettled = follow(closing)
    await jest.advanceTimersByTimeAsync(LIMIT_MS + SHUTDOWN_GRACE_MS - 1)
    const isSettledEarly = isSettled()
    await jest.advanceTimersByTimeAsync(1)
    await closing

    // Assert
    expect(isSettledEarly).toBe(false)
    expect(log).toStrictEqual([LIMIT_MS])
    expect(events).toStrictEqual([
      ['closing', { connection: 'a', engine: 'fake' }],
      ['shutdown_timeout', { connection: 'a', engine: 'fake', destroyedConnections: null }],
      ['closed', { connection: 'a', engine: 'fake' }]
    ])
  })

  /**
   * Three silent closes.
   *
   * The grace is spent once for the whole shutdown, so all three resolve within the time limit
   * plus one grace, each reported with a count of `null`, and the later ones are given zero.
   */
  it('spends the grace once for the whole shutdown', async () => {
    // Arrange
    const log: string[] = []
    const silent = (name: string): IDatabaseAdapter =>
      withClose(({ deadlineMs }) => {
        log.push(`${name}:${String(deadlineMs)}`)
        return NEVER()
      })
    const { registry, events } = buildRegistry(
      [
        { name: 'a', adapter: silent('a') },
        { name: 'b', adapter: silent('b') },
        { name: 'c', adapter: silent('c') }
      ],
      LIMIT_MS
    )

    // Act
    const closing = closeConnections(registry)
    const isSettled = follow(closing)
    await jest.advanceTimersByTimeAsync(LIMIT_MS + SHUTDOWN_GRACE_MS - 1)
    const isSettledEarly = isSettled()
    await jest.advanceTimersByTimeAsync(1)
    const isSettledAtLimit = isSettled()
    await closing

    // Assert
    expect(isSettledEarly).toBe(false)
    expect(isSettledAtLimit).toBe(true)
    expect(log).toStrictEqual(['c:5000', 'b:0', 'a:0'])
    expect(
      events
        .filter(([event]) => event === 'shutdown_timeout')
        .map(([, data]) => [data.connection, data.destroyedConnections])
    ).toStrictEqual([
      ['c', null],
      ['b', null],
      ['a', null]
    ])
  })

  /**
   * A slow close first, a silent one second.
   *
   * What the first used is taken from the wait of the second: the second is given the remaining
   * deadline and is awaited only to the single hard limit.
   */
  it('takes the time already spent from the wait of the next close', async () => {
    // Arrange
    const log: string[] = []
    const { registry } = buildRegistry(
      [
        {
          name: 'a',
          adapter: withClose(({ deadlineMs }) => {
            log.push(`a:${String(deadlineMs)}`)
            return NEVER()
          })
        },
        { name: 'b', adapter: slowClose('b', log, 2000) }
      ],
      LIMIT_MS
    )

    // Act
    const closing = closeConnections(registry)
    const isSettled = follow(closing)
    await jest.advanceTimersByTimeAsync(LIMIT_MS + SHUTDOWN_GRACE_MS - 1)
    const isSettledEarly = isSettled()
    await jest.advanceTimersByTimeAsync(1)
    await closing

    // Assert
    expect(isSettledEarly).toBe(false)
    expect(log).toStrictEqual(['b:5000', 'a:3000'])
  })

  /**
   * The largest time limit.
   *
   * A deadline plus the grace is longer than one timer can wait; the wait is spent in more than
   * one, so a silent close is still awaited to the deadline plus the grace and not a moment less.
   */
  it('waits the full deadline plus the grace past the longest delay a timer takes', async () => {
    // Arrange
    const limit = 2_147_483_647
    const { registry } = buildRegistry([{ name: 'a', adapter: withClose(NEVER) }], limit)

    // Act
    const closing = closeConnections(registry)
    const isSettled = follow(closing)
    await jest.advanceTimersByTimeAsync(SHUTDOWN_GRACE_MS)
    const isSettledAtGrace = isSettled()
    await jest.advanceTimersByTimeAsync(limit - 1)
    const isSettledEarly = isSettled()
    await jest.advanceTimersByTimeAsync(1)
    await closing

    // Assert
    expect(isSettledAtGrace).toBe(false)
    expect(isSettledEarly).toBe(false)
  })

  /**
   * The timers.
   *
   * A graceful close leaves no timer behind, so nothing keeps the process alive.
   */
  it('leaves no timer pending after a graceful close', async () => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'a' }, { name: 'b' }])

    // Act
    await closeConnections(registry)

    // Assert
    expect(jest.getTimerCount()).toBe(0)
  })
})
