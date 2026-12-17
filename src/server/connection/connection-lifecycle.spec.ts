/**
 * Unit tests for `openConnections` and `verifyConnectionsAtBoot`.
 *
 * Layer: unit.
 * Goal: adapters open once each, in declaration order, with their name and observer, and
 * `pool_opened` follows each; a failing adapter rolls back the ones already open and its error is
 * rethrown by identity; the boot ping skips lazy connections, emits `ready` after each success and
 * stops at the first failure with the translated exception, or the original error when there is
 * none.
 * Mocks: fake adapters and jest fake timers; no timer is left pending.
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  buildRegistry,
  eventLabels,
  eventNames,
  withClose
} from '../../../test/support/registry-helpers'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import { closeConnections, openConnections, verifyConnectionsAtBoot } from './connection-lifecycle'

import type { RegistryRig } from '../../../test/support/registry-helpers'
import type {
  DatabaseAdapterContext,
  IDatabaseAdapter
} from '../interfaces/database-adapter.interface'

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  expect(jest.getTimerCount()).toBe(0)
  jest.useRealTimers()
})

/**
 * Builds a `close` that records the deadline it was given and closes gracefully.
 *
 * @param deadlines - Where the deadlines are recorded.
 * @returns The `close` function of an adapter.
 */
function withDeadlineLog(deadlines: number[]): IDatabaseAdapter['close'] {
  return (options) => {
    deadlines.push(options.deadlineMs)
    return Promise.resolve({ isGraceful: true, destroyedConnections: 0 })
  }
}

describe('openConnections', () => {
  /**
   * The order and the context.
   *
   * Each adapter is opened once, in declaration order, with its connection name and its own
   * observer, and `pool_opened` is emitted with `{ connection, engine }` after each `open`, before
   * the next one starts.
   */
  it('opens each adapter once in order and emits pool_opened after each', async () => {
    // Arrange
    const contexts: DatabaseAdapterContext[] = []
    const eventsSeenAtOpen: string[][] = []
    const adapterFor = (engine: string): ReturnType<typeof createFakeAdapter> =>
      createFakeAdapter({
        engine,
        onOpen: (context) => contexts.push(context),
        open: () => {
          eventsSeenAtOpen.push(eventLabels(rig.events))
          return Promise.resolve()
        }
      })
    const rig: RegistryRig = buildRegistry([
      { name: 'a', adapter: adapterFor('postgres') },
      { name: 'b', adapter: adapterFor('mysql') },
      { name: 'c', adapter: adapterFor('mongodb') }
    ])

    // Act
    await openConnections(rig.registry)

    // Assert
    expect(contexts.map((context) => context.connectionName)).toStrictEqual(['a', 'b', 'c'])
    expect(contexts.map((context) => context.observer)).toStrictEqual(
      rig.registry.entries.map((entry) => entry.observer)
    )
    expect(eventsSeenAtOpen).toStrictEqual([
      [],
      ['pool_opened:a'],
      ['pool_opened:a', 'pool_opened:b']
    ])
    expect(rig.events).toStrictEqual([
      ['pool_opened', { connection: 'a', engine: 'postgres' }],
      ['pool_opened', { connection: 'b', engine: 'mysql' }],
      ['pool_opened', { connection: 'c', engine: 'mongodb' }]
    ])
  })

  /**
   * The state.
   *
   * The registry is `created` while adapters open and `open` once all have.
   */
  it('moves the registry to open only after every adapter opened', async () => {
    // Arrange
    const states: string[] = []
    const { registry } = buildRegistry([
      { name: 'a', adapter: createFakeAdapter({ onOpen: () => states.push(registry.state) }) },
      { name: 'b', adapter: createFakeAdapter({ onOpen: () => states.push(registry.state) }) }
    ])

    // Act
    await openConnections(registry)

    // Assert
    expect(states).toStrictEqual(['created', 'created'])
    expect(registry.state).toBe('open')
  })

  /**
   * An adapter that fails.
   *
   * The second of three rejects: the first is closed with the full shutdown time limit, the third
   * is never opened, the original error is rethrown by identity, and the registry ends closed.
   */
  it('closes the opened connections and rethrows the original error by identity', async () => {
    // Arrange
    const failure = new DatabaseException(DATABASE_ERROR_CODES.DRIVER_MISSING)
    const deadlines: number[] = []
    const opened: string[] = []
    const { registry, events } = buildRegistry(
      [
        {
          name: 'a',
          adapter: {
            ...createFakeAdapter({ onOpen: () => opened.push('a') }),
            close: withDeadlineLog(deadlines)
          }
        },
        { name: 'b', adapter: createFakeAdapter({ open: () => Promise.reject(failure) }) },
        { name: 'c', adapter: createFakeAdapter({ onOpen: () => opened.push('c') }) }
      ],
      3000
    )

    // Act
    const error = await openConnections(registry).catch((caught: unknown) => caught)

    // Assert
    expect(error).toBe(failure)
    expect(opened).toStrictEqual(['a'])
    expect(deadlines).toStrictEqual([3000])
    expect(eventLabels(events)).toStrictEqual(['pool_opened:a', 'closing:a', 'closed:a'])
    expect(registry.state).toBe('closed')
  })

  /**
   * The close that follows.
   *
   * After a failed open the shutdown close returns the rollback's promise and does not close the
   * connections a second time.
   */
  it('does not close the rolled-back connections again at shutdown', async () => {
    // Arrange
    let closes = 0
    const { registry, events } = buildRegistry([
      {
        name: 'a',
        adapter: withClose(() => {
          closes += 1
          return Promise.resolve({ isGraceful: true, destroyedConnections: 0 })
        })
      },
      { name: 'b', adapter: createFakeAdapter({ open: () => Promise.reject(new Error('down')) }) }
    ])
    await openConnections(registry).catch(() => undefined)

    // Act
    await closeConnections(registry)

    // Assert
    expect(closes).toBe(1)
    expect(eventNames(events)).toStrictEqual(['pool_opened', 'closing', 'closed'])
  })

  /**
   * The first adapter fails.
   *
   * Nothing is open, so nothing is closed and no event is emitted; the registry ends closed.
   */
  it('closes nothing when the first adapter fails', async () => {
    // Arrange
    const failure = new Error('first failed')
    const { registry, events } = buildRegistry([
      { name: 'a', adapter: createFakeAdapter({ open: () => Promise.reject(failure) }) },
      { name: 'b' }
    ])

    // Act
    const error = await openConnections(registry).catch((caught: unknown) => caught)

    // Assert
    expect(error).toBe(failure)
    expect(events).toStrictEqual([])
    expect(registry.state).toBe('closed')
  })

  /**
   * Values that are not errors.
   *
   * Whatever the adapter rejected with is rethrown as the same value.
   */
  it.each([['text'], [42], [null], [undefined], [{ code: 'X' }]])(
    'rethrows the rejection %p by identity',
    async (reason: unknown) => {
      // Arrange
      const { registry } = buildRegistry([
        { name: 'a', adapter: createFakeAdapter({ open: () => Promise.reject(reason as Error) }) }
      ])

      // Act / Assert
      await expect(openConnections(registry)).rejects.toBe(reason)
    }
  )

  /**
   * An adapter that throws instead of rejecting.
   *
   * A synchronous throw from `open` is handled like a rejection.
   */
  it('treats a synchronous throw from open like a rejection', async () => {
    // Arrange
    const failure = new Error('sync failure')
    const { registry, events } = buildRegistry([
      { name: 'a' },
      {
        name: 'b',
        adapter: {
          ...createFakeAdapter(),
          open: (): never => {
            throw failure
          }
        }
      }
    ])

    // Act
    const error = await openConnections(registry).catch((caught: unknown) => caught)

    // Assert
    expect(error).toBe(failure)
    expect(eventLabels(events)).toStrictEqual(['pool_opened:a', 'closing:a', 'closed:a'])
  })
})

describe('verifyConnectionsAtBoot', () => {
  /** A translator that recognises nothing. */
  const NO_TRANSLATION = (): null => null

  /**
   * Eager and lazy connections.
   *
   * Two eager and one lazy: two pings, in declaration order, and two `ready` events, each emitted
   * after its ping.
   */
  it('pings the eager connections in order, skips the lazy one and emits ready after each', async () => {
    // Arrange
    const { registry, events } = buildRegistry([
      { name: 'a' },
      { name: 'b', isLazy: true },
      { name: 'c' }
    ])
    const seen: string[][] = []
    const ping = jest.fn((name: string) => {
      seen.push([name, ...eventLabels(events)])
      return Promise.resolve()
    })

    // Act
    await verifyConnectionsAtBoot(registry, { ping, translate: NO_TRANSLATION })

    // Assert
    expect(ping.mock.calls).toStrictEqual([['a'], ['c']])
    expect(seen).toStrictEqual([['a'], ['c', 'ready:a']])
    expect(events).toStrictEqual([
      ['ready', { connection: 'a', engine: 'fake' }],
      ['ready', { connection: 'c', engine: 'fake' }]
    ])
  })

  /**
   * Only lazy connections.
   *
   * Nothing is pinged and nothing is emitted.
   */
  it('does nothing when every connection is lazy', async () => {
    // Arrange
    const { registry, events } = buildRegistry([
      { name: 'a', isLazy: true },
      { name: 'b', isLazy: true }
    ])
    const ping = jest.fn(() => Promise.resolve())

    // Act
    await verifyConnectionsAtBoot(registry, { ping, translate: NO_TRANSLATION })

    // Assert
    expect(ping).not.toHaveBeenCalled()
    expect(events).toStrictEqual([])
  })

  /**
   * A failure the translator recognises.
   *
   * The exception it returns is thrown, the translator is given the original error and the
   * connection name, and no later connection is pinged.
   */
  it('throws the translated exception and pings nothing after the failure', async () => {
    // Arrange
    const { registry, events } = buildRegistry([{ name: 'a' }, { name: 'b' }, { name: 'c' }])
    const original = new Error('ECONNREFUSED')
    const outage = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, { connection: 'b' })
    const ping = jest.fn((name: string) =>
      name === 'b' ? Promise.reject(original) : Promise.resolve()
    )
    const translate = jest.fn(() => outage)

    // Act
    const error = await verifyConnectionsAtBoot(registry, { ping, translate }).catch(
      (caught: unknown) => caught
    )

    // Assert
    expect(error).toBe(outage)
    expect(translate.mock.calls).toStrictEqual([[original, 'b']])
    expect(ping.mock.calls).toStrictEqual([['a'], ['b']])
    expect(eventLabels(events)).toStrictEqual([
      'ready:a',
      'closing:c',
      'closed:c',
      'closing:b',
      'closed:b',
      'closing:a',
      'closed:a'
    ])
  })

  /**
   * The pools the boot opened.
   *
   * A failed ping stops the application from starting, so no shutdown hook follows: every adapter
   * is closed once, in reverse order, before the error is thrown.
   */
  it('closes every opened adapter, in reverse order, when a ping fails', async () => {
    // Arrange
    const closed: string[] = []
    const adapterFor = (name: string): ReturnType<typeof createFakeAdapter> =>
      createFakeAdapter({
        close: () => {
          closed.push(name)
          return Promise.resolve({ isGraceful: true, destroyedConnections: 0 })
        }
      })
    const { registry } = buildRegistry([
      { name: 'a', adapter: adapterFor('a') },
      { name: 'b', adapter: adapterFor('b') }
    ])
    await openConnections(registry)
    const original = new Error('boot ping failed')

    // Act
    const error = await verifyConnectionsAtBoot(registry, {
      ping: (name) => (name === 'b' ? Promise.reject(original) : Promise.resolve()),
      translate: NO_TRANSLATION
    }).catch((caught: unknown) => caught)

    // Assert
    expect(error).toBe(original)
    expect(closed).toStrictEqual(['b', 'a'])
    expect(registry.state).toBe('closed')
  })

  /**
   * A failure the translator does not recognise.
   *
   * The original error is thrown by identity, and no later connection is pinged.
   */
  it('throws the original error by identity when the translator has no answer', async () => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'a' }, { name: 'b' }])
    const original = new Error('password authentication failed')
    const ping = jest.fn(() => Promise.reject(original))

    // Act
    const error = await verifyConnectionsAtBoot(registry, {
      ping,
      translate: NO_TRANSLATION
    }).catch((caught: unknown) => caught)

    // Assert
    expect(error).toBe(original)
    expect(ping).toHaveBeenCalledTimes(1)
  })

  /**
   * A translator that throws.
   *
   * It is treated as having no answer: the original error is thrown.
   */
  it('throws the original error when the translator throws', async () => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'a' }])
    const original = new Error('boot ping failed')

    // Act
    const error = await verifyConnectionsAtBoot(registry, {
      ping: () => Promise.reject(original),
      translate: () => {
        throw new Error('translator bug')
      }
    }).catch((caught: unknown) => caught)

    // Assert
    expect(error).toBe(original)
  })

  /**
   * A rejection that is not an error.
   *
   * The same value is thrown.
   */
  it.each([['text'], [7], [null]])(
    'throws the rejection %p by identity',
    async (reason: unknown) => {
      // Arrange
      const { registry } = buildRegistry([{ name: 'a' }])

      // Act / Assert
      await expect(
        verifyConnectionsAtBoot(registry, {
          ping: () => Promise.reject(reason as Error),
          translate: NO_TRANSLATION
        })
      ).rejects.toBe(reason)
    }
  )

  /**
   * The boot with the fake adapter.
   *
   * A ping that rejects through the adapter's own script reaches the translator.
   */
  it('hands the translator the error an adapter ping rejected with', async () => {
    // Arrange
    const original = new Error('connect ETIMEDOUT')
    const adapter = createFakeAdapter({ ping: () => Promise.reject(original) })
    const { registry } = buildRegistry([{ name: 'a', adapter }])
    await openConnections(registry)
    const translate = jest.fn(() => null)

    // Act
    await verifyConnectionsAtBoot(registry, {
      ping: () => adapter.ping({ timeoutMs: 1000, signal: new AbortController().signal }),
      translate
    }).catch(() => undefined)

    // Assert
    expect(translate.mock.calls).toStrictEqual([[original, 'a']])
  })
})
