/**
 * Unit tests for `ConnectionRegistry`.
 *
 * Layer: unit.
 * Goal: the registry holds one frozen entry per connection in declaration order, wires each
 * entry's observer to its own tally and to the shared listeners, resolves a name with the `default`
 * rule and refuses an unknown one without echoing it, and keeps its state and its close once.
 * Mocks: none; the adapters are fake adapters.
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { thrownBy } from '../../../test/support/fake-adapter-helpers'
import { buildRegistry, eventNames } from '../../../test/support/registry-helpers'
import { validateOptions } from '../config/validate-options'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import { ConnectionRegistry } from './connection-registry'
import { createDatabaseEventHook } from './database-event-hook'

import type { DatabaseAcquireObservation } from '../../shared'
import type { DatabaseOutageClassifier } from '../outage/classify'

/** A caller's string that must never be echoed. */
const SECRET = 'postgres://user:s3cret@db.internal/app'

/** A classifier that recognises nothing. */
const CLASSIFIER: DatabaseOutageClassifier = () => null

describe('ConnectionRegistry entries', () => {
  /**
   * The entries.
   *
   * One entry per connection, in declaration order, each carrying the adapter by identity, the
   * engine, the flags and the classifiers; the list and each entry are frozen.
   */
  it('holds one frozen entry per connection in declaration order', () => {
    // Arrange
    const first = createFakeAdapter({ engine: 'postgres' })
    const second = createFakeAdapter({ engine: 'mysql' })

    // Act
    const { registry } = buildRegistry([
      { name: 'zeta', adapter: first },
      { name: 'alpha', adapter: second, isLazy: true }
    ])

    // Assert
    expect(registry.entries.map((entry) => entry.name)).toStrictEqual(['zeta', 'alpha'])
    expect(registry.entries[0]).toMatchObject({
      adapter: first,
      engine: 'postgres',
      isLazy: false,
      isRequiredForReadiness: true,
      outageClassifiers: []
    })
    expect(registry.entries[1]).toMatchObject({ adapter: second, engine: 'mysql', isLazy: true })
    expect(Object.isFrozen(registry.entries)).toBe(true)
    expect(registry.entries.every((entry) => Object.isFrozen(entry))).toBe(true)
  })

  /**
   * The flags and classifiers of the options.
   *
   * What the resolved options hold for a connection is what its entry holds.
   */
  it('carries the readiness flag and the classifiers of the options', () => {
    // Arrange
    const adapter = createFakeAdapter()
    const { registry } = buildRegistry([
      {
        name: 'main',
        adapter,
        isRequiredForReadiness: false,
        outageClassifiers: [CLASSIFIER]
      }
    ])

    // Act
    const entry = registry.resolve('main')

    // Assert
    expect(entry.isRequiredForReadiness).toBe(false)
    expect(entry.outageClassifiers).toStrictEqual([CLASSIFIER])
  })

  /**
   * The engine is read once.
   *
   * The registry reads `adapter.engine` one time per adapter, whatever the number of entries it
   * builds.
   */
  it('reads the engine of each adapter once', () => {
    // Arrange
    let reads = 0
    const adapter = { ...createFakeAdapter() }
    Object.defineProperty(adapter, 'engine', {
      enumerable: true,
      get: () => {
        reads += 1
        return 'fake'
      }
    })
    const options = validateOptions({ connections: [{ name: 'main', adapter }] })
    const readsByValidation = reads

    // Act
    new ConnectionRegistry(options, createDatabaseEventHook({}))

    // Assert
    expect(reads - readsByValidation).toBe(1)
  })

  /**
   * One tally per connection.
   *
   * Each entry's tally names its connection and engine, and the tallies are separate objects.
   */
  it('gives each connection its own tally', () => {
    // Act
    const { registry } = buildRegistry([
      { name: 'a', adapter: createFakeAdapter({ engine: 'postgres' }) },
      { name: 'b', adapter: createFakeAdapter({ engine: 'mysql' }) }
    ])

    // Assert
    const [a, b] = registry.entries
    expect(a?.tally.snapshot()).toMatchObject({ connection: 'a', engine: 'postgres' })
    expect(b?.tally.snapshot()).toMatchObject({ connection: 'b', engine: 'mysql' })
    expect(a?.tally).not.toBe(b?.tally)
  })

  /**
   * The observer of an entry.
   *
   * It counts into its own connection's tally only and emits pool events attributed to that
   * connection and its engine.
   */
  it('feeds each observer into its own tally and attributes its events', () => {
    // Arrange
    const { registry, events } = buildRegistry([
      { name: 'a', adapter: createFakeAdapter({ engine: 'postgres' }) },
      { name: 'b', adapter: createFakeAdapter({ engine: 'mysql' }) }
    ])
    const [a, b] = registry.entries

    // Act
    b?.observer.event({ pool: 'admin', event: 'connection_opened' })

    // Assert
    expect(a?.tally.snapshot().admin.events.connection_opened).toBe(0)
    expect(b?.tally.snapshot().admin.events.connection_opened).toBe(1)
    expect(events).toStrictEqual([
      ['connection_opened', { connection: 'b', engine: 'mysql', pool: 'admin' }]
    ])
  })

  /**
   * The shared listeners.
   *
   * One listener registered on the registry hears the acquisitions of every connection.
   */
  it('announces the acquisitions of every connection to one set of listeners', () => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'a' }, { name: 'b' }])
    const heard: DatabaseAcquireObservation[] = []
    registry.acquisitionListeners.add((observation) => heard.push(observation))

    // Act
    registry.entries[0]?.observer.acquire({
      pool: 'application',
      durationMs: 1,
      outcome: 'acquired'
    })
    registry.entries[1]?.observer.acquire({ pool: 'admin', durationMs: 2, outcome: 'timeout' })

    // Assert
    expect(heard.map(({ connection, pool }) => `${connection}:${pool}`)).toStrictEqual([
      'a:application',
      'b:admin'
    ])
  })

  /**
   * The settings the lifecycle reads.
   *
   * The shutdown time limit and the hook are those the registry was built with.
   */
  it('exposes the shutdown time limit and the hook it was built with', () => {
    // Act
    const { registry, events } = buildRegistry([{ name: 'a' }], 750)
    registry.hook.emit('ready', { connection: 'a' })

    // Assert
    expect(registry.shutdownTimeoutMs).toBe(750)
    expect(events).toStrictEqual([['ready', { connection: 'a' }]])
  })
})

describe('ConnectionRegistry lookup', () => {
  /**
   * Names.
   *
   * `names()` lists the registered names in declaration order and `has` finds exactly those.
   */
  it('lists the names in declaration order and finds only a registered one', () => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'zeta' }, { name: 'alpha' }])

    // Assert
    expect(registry.names()).toStrictEqual(['zeta', 'alpha'])
    expect(registry.has('zeta')).toBe(true)
    expect(registry.has('alpha')).toBe(true)
    expect(registry.has('default')).toBe(false)
    expect(registry.has('constructor')).toBe(false)
    expect(registry.has('')).toBe(false)
  })

  /**
   * An omitted name.
   *
   * One connection with no name is `default`, and `resolve()` returns it.
   */
  it('resolves an omitted name to the default connection', () => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'default' }])

    // Act
    const entry = registry.resolve()

    // Assert
    expect(entry.name).toBe('default')
    expect(registry.resolve(undefined)).toBe(entry)
    expect(registry.resolve('default')).toBe(entry)
  })

  /**
   * A named connection.
   *
   * `resolve(name)` returns that entry, whatever its position.
   */
  it('resolves a name to its entry', () => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'default' }, { name: 'reports' }])

    // Act / Assert
    expect(registry.resolve('reports')).toBe(registry.entries[1])
  })

  /**
   * An unknown name.
   *
   * It throws `database.connection_not_found` with no `details` and the caller's string appears in
   * no part of the exception.
   */
  it.each([SECRET, 'missing', 'constructor', '__proto__', ''])(
    'refuses the unknown name %j without echoing it',
    (name) => {
      // Arrange
      const { registry } = buildRegistry([{ name: 'default' }])

      // Act
      const error = thrownBy(() => registry.resolve(name))

      // Assert
      expect(error).toBeInstanceOf(DatabaseException)
      const exception = error as DatabaseException
      expect(exception.code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
      expect(exception.details).toBeNull()
      expect(JSON.stringify([exception.message, exception.getResponse()])).not.toContain(
        name === '' ? SECRET : name
      )
    }
  )

  /**
   * No default among several.
   *
   * With several connections and none named `default`, an omitted name is not found.
   */
  it('refuses an omitted name when no connection is named default', () => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'a' }, { name: 'b' }])

    // Act
    const error = thrownBy(() => registry.resolve())

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
  })
})

describe('ConnectionRegistry state', () => {
  /**
   * The state.
   *
   * A new registry is `created`, and `setState` moves it.
   */
  it.each(['open', 'closing', 'closed'] as const)('starts created and moves to %s', (state) => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'a' }])
    expect(registry.state).toBe('created')

    // Act
    registry.setState(state)

    // Assert
    expect(registry.state).toBe(state)
  })

  /**
   * Close once.
   *
   * The first call runs; every later call returns the first call's promise without running again.
   */
  it('runs the close once and returns the same promise', async () => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'a' }])
    const run = jest.fn(() => Promise.resolve())

    // Act
    const first = registry.closeOnce(run)
    const second = registry.closeOnce(run)
    await first

    // Assert
    expect(second).toBe(first)
    expect(registry.closeOnce(run)).toBe(first)
    expect(run).toHaveBeenCalledTimes(1)
  })

  /**
   * The events of an unused registry.
   *
   * Building a registry opens nothing and emits nothing.
   */
  it('emits nothing and opens nothing when it is built', () => {
    // Act
    const { events } = buildRegistry([{ name: 'a' }])

    // Assert
    expect(eventNames(events)).toStrictEqual([])
  })
})
