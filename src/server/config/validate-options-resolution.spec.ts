/**
 * Unit tests for `validateOptions`: the resolution.
 *
 * Layer: unit.
 * Goal: names resolve and stay unique, an adapter is never shared, the defaults of the
 * specification are applied, the declaration order is kept, the result is frozen and every
 * property is read once.
 * Mocks: none; the adapters are fake adapters.
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  NO_HOOK,
  NO_OUTAGE,
  RULE,
  SECRET,
  build,
  expectRefused,
  withConnection
} from '../../../test/support/option-helpers'
import { DEFAULT_DATABASE_CONNECTION } from '../bymax-database.constants'
import { validateOptions } from './validate-options'

import type { DatabaseOutageClassifier } from '../outage/classify'

describe('validateOptions names and adapters', () => {
  /**
   * One unnamed connection.
   *
   * It resolves to `default`.
   */
  it('resolves one unnamed connection to the default name', () => {
    // Act
    const resolved = validateOptions(build())

    // Assert
    expect(resolved.connections[0]?.name).toBe(DEFAULT_DATABASE_CONNECTION)
  })

  /**
   * Two connections that resolve to one name.
   *
   * Two unnamed ones, an unnamed one beside `default`, and two with the same name are all refused,
   * and the path is that of the second.
   */
  it.each([
    ['two unnamed connections', [{}, {}]],
    ['an unnamed connection and one named default', [{}, { name: 'default' }]],
    ['one named default and an unnamed connection', [{ name: 'default' }, {}]],
    ['two connections named alike', [{ name: 'main' }, { name: 'other' }, { name: 'main' }]]
  ] as const)('refuses %s', (_, entries) => {
    // Arrange
    const connections = entries.map((entry) => ({ ...entry, adapter: createFakeAdapter() }))

    // Act / Assert
    expectRefused({ connections }, `connections[${String(entries.length - 1)}].name`, RULE.unique)
  })

  /**
   * Different names.
   *
   * Names that differ are accepted, and the declaration order is kept.
   */
  it('keeps the declaration order of connections with different names', () => {
    // Arrange
    const names = ['zeta', 'alpha', 'default', 'mid']

    // Act
    const resolved = validateOptions({
      connections: names.map((name) => ({ name, adapter: createFakeAdapter() }))
    })

    // Assert
    expect(resolved.connections.map((connection) => connection.name)).toStrictEqual(names)
  })

  /**
   * The same adapter twice.
   *
   * An adapter owns its pools: the instance given to an earlier connection is refused.
   */
  it('refuses an adapter instance that two connections share', () => {
    // Arrange
    const adapter = createFakeAdapter()
    const options = build({
      connections: [
        { name: 'a', adapter },
        { name: 'b', adapter }
      ]
    })

    // Act / Assert
    expectRefused(options, 'connections[1].adapter', RULE.shared)
  })

  /**
   * Two adapters of one engine.
   *
   * Distinct instances that look alike are accepted.
   */
  it('accepts two distinct adapters of one engine', () => {
    // Arrange
    const options = build({
      connections: [
        { name: 'a', adapter: createFakeAdapter({ engine: 'postgres' }) },
        { name: 'b', adapter: createFakeAdapter({ engine: 'postgres' }) }
      ]
    })

    // Act
    const resolved = validateOptions(options)

    // Assert
    expect(resolved.connections).toHaveLength(2)
  })
})

describe('validateOptions resolution', () => {
  /**
   * The defaults.
   *
   * Options that give only an adapter resolve to the defaults of the specification.
   */
  it('applies every default', () => {
    // Act
    const resolved = validateOptions(build())

    // Assert
    expect(resolved).toMatchObject({
      shutdownTimeoutMs: 5000,
      isOutageTranslationEnabled: true,
      events: {},
      connections: [
        {
          name: 'default',
          isLazy: false,
          isRequiredForReadiness: true,
          outageClassifiers: []
        }
      ]
    })
    expect(Object.keys(resolved.events)).toStrictEqual([])
  })

  /**
   * Values the application gave.
   *
   * Every given value is kept as written.
   */
  it('keeps every value the application gave', () => {
    // Arrange
    const adapter = createFakeAdapter()
    const classifier: DatabaseOutageClassifier = () => 'connection_lost'
    const other: DatabaseOutageClassifier = () => null

    // Act
    const resolved = validateOptions({
      connections: [
        {
          name: 'main',
          adapter,
          isLazy: true,
          isRequiredForReadiness: false,
          outageClassifiers: [classifier, other]
        }
      ],
      shutdownTimeoutMs: 250,
      isOutageTranslationEnabled: false
    })

    // Assert
    expect(resolved.shutdownTimeoutMs).toBe(250)
    expect(resolved.isOutageTranslationEnabled).toBe(false)
    expect(resolved.connections[0]?.name).toBe('main')
    expect(resolved.connections[0]?.adapter).toBe(adapter)
    expect(resolved.connections[0]?.isLazy).toBe(true)
    expect(resolved.connections[0]?.isRequiredForReadiness).toBe(false)
    expect(resolved.connections[0]?.outageClassifiers).toStrictEqual([classifier, other])
  })

  /**
   * Explicit defaults.
   *
   * `false` and `true` given on purpose are kept, not replaced by a default.
   */
  it.each([
    [true, false],
    [false, true]
  ] as const)('keeps isLazy %s and isRequiredForReadiness %s', (isLazy, isRequiredForReadiness) => {
    // Act
    const resolved = validateOptions(withConnection({ isLazy, isRequiredForReadiness }))

    // Assert
    expect(resolved.connections[0]).toMatchObject({ isLazy, isRequiredForReadiness })
  })

  /**
   * The outage translation flag.
   *
   * `true` is kept as written.
   */
  it('keeps isOutageTranslationEnabled true', () => {
    // Act
    const resolved = validateOptions(build({ isOutageTranslationEnabled: true }))

    // Assert
    expect(resolved.isOutageTranslationEnabled).toBe(true)
  })

  /**
   * The classifier list is copied.
   *
   * Changing the application's array afterwards does not change the resolved classifiers.
   */
  it('copies the classifier list', () => {
    // Arrange
    const given: DatabaseOutageClassifier[] = [NO_OUTAGE]

    // Act
    const resolved = validateOptions(withConnection({ outageClassifiers: given }))
    given.push(NO_OUTAGE)

    // Assert
    expect(resolved.connections[0]?.outageClassifiers).toHaveLength(1)
    expect(resolved.connections[0]?.outageClassifiers).not.toBe(given)
  })

  /**
   * The result is frozen.
   *
   * The options, the connection list, each connection, its classifiers and the events are frozen;
   * the adapter is not.
   */
  it('freezes the resolved options at every level but the adapter', () => {
    // Arrange
    const adapter = createFakeAdapter()
    const options = {
      connections: [
        { adapter, outageClassifiers: [NO_OUTAGE] },
        { name: 'b', adapter: createFakeAdapter() }
      ],
      events: { onEvent: NO_HOOK }
    }

    // Act
    const resolved = validateOptions(options)

    // Assert
    expect(Object.isFrozen(resolved)).toBe(true)
    expect(Object.isFrozen(resolved.connections)).toBe(true)
    expect(Object.isFrozen(resolved.connections[0])).toBe(true)
    expect(Object.isFrozen(resolved.connections[0]?.outageClassifiers)).toBe(true)
    expect(Object.isFrozen(resolved.connections[1]?.outageClassifiers)).toBe(true)
    expect(Object.isFrozen(resolved.events)).toBe(true)
    expect(Object.isFrozen(adapter)).toBe(false)
  })

  /**
   * An empty events object.
   *
   * It resolves to a frozen empty object.
   */
  it.each([[{}], [{ onEvent: undefined }]])(
    'resolves events %j to a frozen empty object',
    (events) => {
      // Act
      const resolved = validateOptions(build({ events }))

      // Assert
      expect(resolved.events).toStrictEqual({})
      expect(Object.isFrozen(resolved.events)).toBe(true)
    }
  )

  /**
   * The hook keeps its `this`.
   *
   * A hook written as a method of an object is bound to that object.
   */
  it('binds the hook to the object that carried it', () => {
    // Arrange
    const seen: unknown[] = []
    const events = {
      label: 'logger',
      onEvent(this: { label: string }, event: string): void {
        seen.push([this.label, event])
      }
    }

    // Act
    validateOptions(build({ events })).events.onEvent?.('ready', {})

    // Assert
    expect(seen).toStrictEqual([['logger', 'ready']])
  })

  /**
   * Properties the options do not define.
   *
   * They are ignored, and `isGlobal` is never read.
   */
  it('ignores a property it does not define and never reads isGlobal', () => {
    // Arrange
    const options = build({ extra: SECRET })
    Object.defineProperty(options, 'isGlobal', {
      enumerable: true,
      get: () => {
        throw new Error('isGlobal was read')
      }
    })

    // Act
    const resolved = validateOptions(options)

    // Assert
    expect(resolved.connections).toHaveLength(1)
    expect(Object.keys(resolved)).not.toContain('extra')
  })

  /**
   * One read per property.
   *
   * A getter that answers differently the second time cannot change what was validated: every
   * property of the options, of a connection and of the events is read exactly once.
   */
  it('reads every property of the options once', () => {
    // Arrange
    const reads: string[] = []
    const once = (target: Record<string, unknown>, key: string, value: unknown): void => {
      Object.defineProperty(target, key, {
        enumerable: true,
        get: () => {
          reads.push(key)
          return value
        }
      })
    }
    const connection: Record<string, unknown> = {}
    once(connection, 'name', 'main')
    once(connection, 'adapter', createFakeAdapter())
    once(connection, 'isLazy', true)
    once(connection, 'isRequiredForReadiness', false)
    once(connection, 'outageClassifiers', [NO_OUTAGE])
    const events: Record<string, unknown> = {}
    once(events, 'onEvent', NO_HOOK)
    const options: Record<string, unknown> = {}
    once(options, 'connections', [connection])
    once(options, 'shutdownTimeoutMs', 300)
    once(options, 'events', events)
    once(options, 'isOutageTranslationEnabled', false)

    // Act
    validateOptions(options)

    // Assert
    expect([...reads].sort()).toStrictEqual([
      'adapter',
      'connections',
      'events',
      'isLazy',
      'isOutageTranslationEnabled',
      'isRequiredForReadiness',
      'name',
      'onEvent',
      'outageClassifiers',
      'shutdownTimeoutMs'
    ])
  })

  /**
   * The members of the adapter are read once.
   *
   * `engine` and `contractVersion` are each read once by the validation.
   */
  it('reads the engine and the contract version of the adapter once', () => {
    // Arrange
    const reads: string[] = []
    const adapter = createFakeAdapter()
    const watched = { ...adapter }
    for (const key of ['engine', 'contractVersion'] as const) {
      const value = adapter[key]
      Object.defineProperty(watched, key, {
        enumerable: true,
        get: () => {
          reads.push(key)
          return value
        }
      })
    }

    // Act
    validateOptions(withConnection({ adapter: watched }))

    // Assert
    expect(reads).toStrictEqual(['engine', 'contractVersion'])
  })
})
