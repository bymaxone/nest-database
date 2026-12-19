/**
 * Unit tests for `validateOptions`: the refusals.
 *
 * Layer: unit.
 * Goal: every rule of the option validation is refused with its code, its option path and a fixed
 * rule, on both sides of every bound and in the order the rules are listed, and no value a caller
 * gave ever reaches the exception.
 * Mocks: none; the adapters are fake adapters.
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { thrownBy } from '../../../test/support/fake-adapter-helpers'
import {
  ADAPTER_FUNCTIONS,
  MAX_TIMEOUT,
  NO_OUTAGE,
  RULE,
  SECRET_FUNCTION,
  SECRET,
  SECRET_NUMBER,
  build,
  expectNoTrace,
  expectRefused,
  refusal,
  withConnection
} from '../../../test/support/option-helpers'
import {
  DATABASE_ADAPTER_CONTRACT_VERSION,
  MAX_DATABASE_CONNECTIONS
} from '../bymax-database.constants'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { validateOptions } from './validate-options'

/** One refused case: label, options, path, rule and the value planted in the refused field. */
type Refusal = [label: string, options: unknown, option: string, rule: string, trace: string | null]

/**
 * Builds a connection list with a hole in its first position.
 *
 * @returns A sparse array of two slots whose first is empty.
 */
function withHole(): unknown[] {
  const list = new Array<unknown>(2)
  list[1] = { adapter: createFakeAdapter() }
  return list
}

/**
 * Builds options whose first two connections share one adapter built for another contract version.
 *
 * @returns The options.
 */
function sharedIncompatible(): Record<string, unknown> {
  const adapter = createFakeAdapter({ contractVersion: 2 })
  return build({
    connections: [
      { name: 'a', adapter },
      { name: 'b', adapter }
    ]
  })
}

/** The path of the first connection's name. */
const NAME_PATH = 'connections[0].name'

/** The path of the first connection's adapter. */
const ADAPTER_PATH = 'connections[0].adapter'

/** The rule of an `events` value that is not an object. */
const EVENTS_RULE = 'must be an object that holds the hook'

/**
 * Names the value a refusal must not carry, when it is long enough to be told from the rest of
 * the exception.
 *
 * @param value - A string or a number planted in a field.
 * @returns Its text, or `null` for one too short to be searched for.
 */
function planted(value: string | number): string | null {
  const text = String(value)
  return text.length >= 4 ? text : null
}

/**
 * Builds one row per bad value of one option.
 *
 * @param what - The words that name the option in the label.
 * @param values - The bad values with the words that name each.
 * @param make - Builds the options that carry one bad value.
 * @param option - The path the refusal names.
 * @param rule - The rule the refusal carries.
 * @returns The rows; a string value is also the sentinel the refusal must not carry.
 */
function rowsOf(
  what: string,
  values: readonly (readonly [string, unknown])[],
  make: (value: unknown) => unknown,
  option: string,
  rule: string
): Refusal[] {
  return values.map(([how, value]) => [
    `${what} as ${how}`,
    make(value),
    option,
    rule,
    typeof value === 'string' || typeof value === 'number' ? planted(value) : null
  ])
}

/** Values that are not a boolean. */
const NOT_BOOLEANS: readonly (readonly [string, unknown])[] = [
  ['a secret', SECRET],
  ['the string false', 'false'],
  ['the string true', 'true'],
  ['zero', 0],
  ['null', null]
]

/** Values that are not an integer from 100 to 2147483647. */
const NOT_TIMEOUTS: readonly (readonly [string, unknown])[] = [
  ['a secret', SECRET],
  ['a numeric string', '5000'],
  ['null', null],
  ['99', 99],
  ['zero', 0],
  ['a negative secret number', -SECRET_NUMBER],
  ['2147483648', MAX_TIMEOUT + 1],
  ['a fraction', 100.5],
  ['NaN', Number.NaN],
  ['Infinity', Number.POSITIVE_INFINITY]
]

/** Names the pattern refuses. */
const BAD_NAMES: readonly (readonly [string, unknown])[] = [
  ['a secret', SECRET],
  ['a secret number', SECRET_NUMBER],
  ['null', null],
  ['an empty string', ''],
  ['capitals', 'Main'],
  ['a digit first', '1main'],
  ['an underscore first', '_main'],
  ['a hyphen', 'ma-in'],
  ['a trailing newline', 'main\n'],
  ['a leading space', ' main'],
  ['33 characters', `a${'b'.repeat(32)}`]
]

/** Values that are not an object an adapter, a connection or an options bag may be. */
const NOT_OBJECTS: readonly (readonly [string, unknown])[] = [
  ['a secret', SECRET],
  ['an array', [SECRET]],
  ['null', null]
]

/** Every refusal of the shape rules, each with a value planted in the refused field. */
const REFUSALS: Refusal[] = [
  ...rowsOf('options', NOT_OBJECTS, (value) => value, 'options', RULE.object),
  ['connections missing', {}, 'connections', RULE.connections, null],
  ...rowsOf(
    'connections',
    [...NOT_OBJECTS.slice(0, 1), ['an object', { url: SECRET }], ['an empty list', []]],
    (value) => build({ connections: value }),
    'connections',
    RULE.connections
  ),
  [
    'connections over the limit',
    build({
      connections: Array.from({ length: MAX_DATABASE_CONNECTIONS + 1 }, (_, index) => ({
        name: `c${String(index)}`,
        adapter: createFakeAdapter()
      }))
    }),
    'connections',
    RULE.connections,
    null
  ],
  ...rowsOf(
    'a connection',
    NOT_OBJECTS,
    (value) => build({ connections: [{ adapter: createFakeAdapter() }, value] }),
    'connections[1]',
    RULE.object
  ),
  [
    'a hole in the connection list',
    build({ connections: withHole() }),
    'connections[0]',
    RULE.object,
    null
  ],
  ...rowsOf('a name', BAD_NAMES, (name) => withConnection({ name }), NAME_PATH, RULE.name),
  ['an adapter missing', { connections: [{}] }, ADAPTER_PATH, RULE.adapter, null],
  ...rowsOf(
    'an adapter',
    [...NOT_OBJECTS, ['a function', SECRET_FUNCTION]],
    (adapter) => withConnection({ adapter }),
    ADAPTER_PATH,
    RULE.adapter
  ),
  ...rowsOf(
    'an adapter engine',
    [['a number', SECRET_NUMBER]],
    (engine) => withConnection({ adapter: { ...createFakeAdapter(), engine } }),
    ADAPTER_PATH,
    RULE.adapter
  ),
  ...rowsOf(
    'an adapter contractVersion',
    [['a secret', SECRET]],
    (contractVersion) => withConnection({ adapter: { ...createFakeAdapter(), contractVersion } }),
    ADAPTER_PATH,
    RULE.adapter
  ),
  ...rowsOf(
    'isLazy',
    NOT_BOOLEANS,
    (isLazy) => withConnection({ isLazy }),
    'connections[0].isLazy',
    RULE.boolean
  ),
  ...rowsOf(
    'isRequiredForReadiness',
    NOT_BOOLEANS,
    (isRequiredForReadiness) => withConnection({ isRequiredForReadiness }),
    'connections[0].isRequiredForReadiness',
    RULE.boolean
  ),
  ...rowsOf(
    'outageClassifiers',
    [
      ...NOT_OBJECTS.slice(0, 1),
      ['an object', { a: SECRET }],
      ['a function', NO_OUTAGE],
      ['null', null]
    ],
    (outageClassifiers) => withConnection({ outageClassifiers }),
    'connections[0].outageClassifiers',
    RULE.classifiers
  ),
  ...rowsOf(
    'an outageClassifiers entry',
    [
      ['a secret', SECRET],
      ['null', null]
    ],
    (entry) => withConnection({ outageClassifiers: [NO_OUTAGE, entry] }),
    'connections[0].outageClassifiers[1]',
    RULE.function
  ),
  ...rowsOf(
    'shutdownTimeoutMs',
    NOT_TIMEOUTS,
    (shutdownTimeoutMs) => build({ shutdownTimeoutMs }),
    'shutdownTimeoutMs',
    RULE.timeout
  ),
  ...rowsOf('events', NOT_OBJECTS, (events) => build({ events }), 'events.onEvent', EVENTS_RULE),
  ...rowsOf(
    'onEvent',
    [
      ['a secret', SECRET],
      ['null', null]
    ],
    (onEvent) => build({ events: { onEvent } }),
    'events.onEvent',
    RULE.function
  ),
  ...rowsOf(
    'isOutageTranslationEnabled',
    NOT_BOOLEANS,
    (isOutageTranslationEnabled) => build({ isOutageTranslationEnabled }),
    'isOutageTranslationEnabled',
    RULE.boolean
  )
]

describe('validateOptions refusals', () => {
  /**
   * Every shape rule.
   *
   * Each case is refused with `database.invalid_options`, the option path and the fixed rule, with
   * nothing else in `details`; the value the caller planted appears in no part of the exception.
   */
  it.each(REFUSALS)(
    'refuses case %# with its path and rule and leaks no value',
    (_, options, option, rule, trace) => {
      // Act
      const error = refusal(options)

      // Assert
      expect(error.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
      expect(error.details).toStrictEqual({ option, rule })
      if (trace !== null) {
        expectNoTrace(error, trace)
      }
    }
  )

  /**
   * Every adapter member.
   *
   * An adapter that lacks any one of the nine functions is refused, whichever it is.
   */
  it.each(ADAPTER_FUNCTIONS)('refuses an adapter whose %s is not a function', (member) => {
    // Arrange
    const adapter = { ...createFakeAdapter(), [member]: SECRET }

    // Act / Assert
    expectRefused(withConnection({ adapter }), 'connections[0].adapter', RULE.adapter)
  })

  /**
   * A missing engine or version.
   *
   * An adapter that does not carry `engine` or `contractVersion` at all is refused as malformed,
   * not as incompatible.
   */
  it.each(['engine', 'contractVersion'] as const)('refuses an adapter without %s', (member) => {
    // Arrange
    const adapter = { ...createFakeAdapter(), [member]: undefined }

    // Act / Assert
    expectRefused(withConnection({ adapter }), 'connections[0].adapter', RULE.adapter)
  })
})

describe('validateOptions adapter members', () => {
  /**
   * The members the validation looks for.
   *
   * The functions of a fake adapter are the nine of the contract, so the list the tests iterate is
   * the contract's own.
   */
  it('looks for the nine functions of the contract', () => {
    // Assert
    expect([...ADAPTER_FUNCTIONS].sort()).toStrictEqual([
      'admin',
      'classifyError',
      'close',
      'describe',
      'describeCapabilities',
      'handle',
      'open',
      'ping',
      'poolSnapshot'
    ])
  })
})

describe('validateOptions bounds', () => {
  /**
   * The size of the connection list.
   *
   * Zero connections are refused; one and eight are accepted; nine are refused.
   */
  it.each([
    [0, false],
    [1, true],
    [8, true],
    [9, false]
  ] as const)('handles a list of %s connections: accepted is %s', (count, isAccepted) => {
    // Arrange
    const connections = Array.from({ length: count }, (_, index) => ({
      name: `c${String(index)}`,
      adapter: createFakeAdapter()
    }))

    // Act
    const error = thrownBy(() => validateOptions({ connections }))

    // Assert
    expect(error === undefined).toBe(isAccepted)
  })

  /**
   * The length of a name.
   *
   * One and 32 characters are accepted, 33 are refused.
   */
  it.each([
    [1, true],
    [31, true],
    [32, true],
    [33, false]
  ] as const)('handles a name of %s characters: accepted is %s', (length, isAccepted) => {
    // Arrange
    const name = `a${'b'.repeat(length - 1)}`

    // Act
    const error = thrownBy(() => validateOptions(withConnection({ name })))

    // Assert
    expect(error === undefined).toBe(isAccepted)
  })

  /**
   * The alphabet of a name.
   *
   * Digits and underscores are accepted after the first letter.
   */
  it('accepts digits and underscores after the first letter', () => {
    // Act
    const resolved = validateOptions(withConnection({ name: 'a_1_z9' }))

    // Assert
    expect(resolved.connections[0]?.name).toBe('a_1_z9')
  })

  /**
   * The bounds of the shutdown time limit.
   *
   * 99 is refused; 100 and 2147483647 are accepted; 2147483648 and a fraction are refused.
   */
  it.each([
    [99, false],
    [100, true],
    [101, true],
    [MAX_TIMEOUT - 1, true],
    [MAX_TIMEOUT, true],
    [MAX_TIMEOUT + 1, false],
    [100.5, false]
  ] as const)('handles shutdownTimeoutMs %s: accepted is %s', (value, isAccepted) => {
    // Act
    const error = thrownBy(() => validateOptions(build({ shutdownTimeoutMs: value })))

    // Assert
    expect(error === undefined).toBe(isAccepted)
  })
})

describe('validateOptions contract version', () => {
  /**
   * Another contract version.
   *
   * The refusal is `database.adapter_incompatible`, with the path, the engine, the version the core
   * expects and the one the adapter reported, and nothing else.
   */
  it.each([0, 2, DATABASE_ADAPTER_CONTRACT_VERSION + 1])(
    'refuses an adapter written for contract version case %#',
    (contractVersion) => {
      // Arrange
      const adapter = createFakeAdapter({ contractVersion, engine: 'fake_engine' })

      // Act
      const error = refusal(withConnection({ adapter }))

      // Assert
      expect(error.code).toBe(DATABASE_ERROR_CODES.ADAPTER_INCOMPATIBLE)
      expect(error.details).toStrictEqual({
        option: 'connections[0].adapter',
        engine: 'fake_engine',
        expected: DATABASE_ADAPTER_CONTRACT_VERSION,
        received: contractVersion
      })
    }
  )

  /**
   * The version of the second connection.
   *
   * The path names the connection that holds the incompatible adapter.
   */
  it('names the connection of the incompatible adapter', () => {
    // Arrange
    const options = build({
      connections: [
        { name: 'a', adapter: createFakeAdapter() },
        { name: 'b', adapter: createFakeAdapter({ contractVersion: 2 }) }
      ]
    })

    // Act
    const error = refusal(options)

    // Assert
    expect(error.details).toMatchObject({ option: 'connections[1].adapter' })
  })

  /**
   * The adapter of the current version.
   *
   * A fake adapter at the contract version the core speaks is accepted.
   */
  it('accepts an adapter written for the current contract version', () => {
    // Act
    const resolved = validateOptions(build())

    // Assert
    expect(resolved.connections).toHaveLength(1)
  })
})

describe('validateOptions order of the rules', () => {
  /**
   * The first failure wins.
   *
   * Two broken rules are in the options; the one earlier in the list is the one reported.
   */
  it.each([
    ['options before everything', null, 'options'],
    [
      'connections before shutdownTimeoutMs',
      { connections: [], shutdownTimeoutMs: 1, events: 1, isOutageTranslationEnabled: 1 },
      'connections'
    ],
    [
      'the connection before shutdownTimeoutMs',
      { connections: [1], shutdownTimeoutMs: 1, events: 1, isOutageTranslationEnabled: 1 },
      'connections[0]'
    ],
    [
      'shutdownTimeoutMs before events',
      build({ shutdownTimeoutMs: 1, events: 1, isOutageTranslationEnabled: 1 }),
      'shutdownTimeoutMs'
    ],
    [
      'events before isOutageTranslationEnabled',
      build({ events: 1, isOutageTranslationEnabled: 1 }),
      'events.onEvent'
    ],
    [
      'the name before the adapter',
      withConnection({ name: 'Bad', adapter: 1, isLazy: 1 }),
      'connections[0].name'
    ],
    [
      'the adapter before isLazy',
      withConnection({ adapter: 1, isLazy: 1, isRequiredForReadiness: 1 }),
      'connections[0].adapter'
    ],
    [
      'isLazy before isRequiredForReadiness',
      withConnection({ isLazy: 1, isRequiredForReadiness: 1, outageClassifiers: 1 }),
      'connections[0].isLazy'
    ],
    [
      'isRequiredForReadiness before outageClassifiers',
      withConnection({ isRequiredForReadiness: 1, outageClassifiers: 1 }),
      'connections[0].isRequiredForReadiness'
    ],
    [
      'the first connection before the second',
      build({ connections: [{ adapter: 1 }, { adapter: 2 }] }),
      'connections[0].adapter'
    ],
    [
      'the contract version before a shared instance',
      sharedIncompatible(),
      'connections[0].adapter'
    ],
    [
      'every connection before the duplicate names',
      build({
        connections: [
          { name: 'a', adapter: createFakeAdapter() },
          { name: 'a', adapter: createFakeAdapter() },
          { name: 'Bad', adapter: createFakeAdapter() }
        ]
      }),
      'connections[2].name'
    ]
  ] as const)('reports %s', (_, options, option) => {
    // Act
    const error = refusal(options)

    // Assert
    expect((error.details as { option: string }).option).toBe(option)
  })
})
