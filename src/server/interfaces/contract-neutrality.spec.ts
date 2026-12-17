/**
 * The runtime half of the contract-neutrality check: the closed sets and behaviours the verdict of
 * the engine comparison relies on.
 *
 * Layer: unit.
 * Goal: the closed sets hold the members the comparison of three engines required (points 4 and 8
 * of the verdict), the contract names no driver (point 3), an adapter can refuse a neutral option
 * it cannot honour without echoing its value (point 11), and the engine internals of the shipped
 * adapter are sections that the capabilities declare, never members of the common model (point 10).
 * The type-level points are asserted by `test/types/contract-neutrality.typetest.ts`.
 * Mocks: none.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import {
  DATABASE_ENGINES,
  DATABASE_ERROR_CODES,
  DATABASE_OUTAGE_REASONS,
  DatabaseException,
  validatePoolOptions
} from '@bymax-one/nest-database'
import { postgresAdapter } from '@bymax-one/nest-database/postgres'
import {
  DATASET_KINDS,
  OPERATION_TEXT_WITHHELD_REASONS,
  SESSION_STATES
} from '@bymax-one/nest-database/shared'

import type { DatabasePoolOptions } from '@bymax-one/nest-database'

/** The files that make up the contract: the interfaces and the shared types and constants. */
const CONTRACT_DIRECTORIES = ['src/server/interfaces', 'src/shared/types', 'src/shared/constants']

/** The package names of the drivers of the three engines. */
const DRIVER_PACKAGES = ['pg', 'mongodb', 'mysql', 'mysql2']

/**
 * Lists the module specifiers a source text imports or re-exports from.
 *
 * @param source - The text of a TypeScript file.
 * @returns The specifiers, in order of appearance.
 */
function specifiersOf(source: string): string[] {
  return [...source.matchAll(/\bfrom\s+'([^']+)'/g)].flatMap(([, specifier]) =>
    specifier === undefined ? [] : [specifier]
  )
}

/**
 * Lists the source files of the contract, without the specs.
 *
 * @returns The paths relative to the repository root.
 */
function contractFiles(): string[] {
  return CONTRACT_DIRECTORIES.flatMap((directory) =>
    readdirSync(directory)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'))
      .map((name) => join(directory, name))
  )
}

/**
 * Applies the pool options and returns what the refusal says, or `undefined` when accepted.
 *
 * @param options - The options.
 * @param unsupported - The options the simulated adapter cannot honour.
 * @returns The exception the validation threw, if any.
 */
function refusalOf(
  options: DatabasePoolOptions,
  unsupported: readonly (keyof DatabasePoolOptions)[]
): DatabaseException | undefined {
  try {
    validatePoolOptions(options, { unsupported })
    return undefined
  } catch (error) {
    return error instanceof DatabaseException ? error : undefined
  }
}

describe('contract neutrality: the closed sets', () => {
  it('has the ten outage reasons of the three engines, read_only among them (point 4)', () => {
    // Assert
    expect([...DATABASE_OUTAGE_REASONS]).toStrictEqual([
      'unreachable',
      'timeout',
      'pool_exhausted',
      'connection_lost',
      'server_unavailable',
      'too_many_connections',
      'read_only',
      'closed',
      'authentication_failed',
      'store_not_found'
    ])
    expect(DATABASE_OUTAGE_REASONS).toContain('read_only')
  })

  it('has possible_literal among the reasons an operation text is withheld (point 8)', () => {
    // Assert
    expect([...OPERATION_TEXT_WITHHELD_REASONS]).toStrictEqual([
      'server_withheld',
      'not_recorded',
      'possible_literal',
      'sensitive_pattern'
    ])
  })

  it('names the three engines, and a dataset kind for each of them', () => {
    // Assert
    expect([...DATABASE_ENGINES]).toStrictEqual(['postgres', 'mongodb', 'mysql'])
    expect([...DATASET_KINDS]).toStrictEqual(['table', 'collection'])
  })

  it('keeps idle_in_transaction as a state an engine may leave out of its capabilities', () => {
    // Assert
    expect([...SESSION_STATES]).toStrictEqual([
      'active',
      'idle',
      'idle_in_transaction',
      'other',
      'unknown'
    ])
  })
})

describe('contract neutrality: no driver in the contract (point 3)', () => {
  it('finds the files of the contract', () => {
    // Act
    const files = contractFiles()

    // Assert
    expect(files).toEqual(
      expect.arrayContaining([
        'src/server/interfaces/database-adapter.interface.ts',
        'src/shared/types/read-model.ts',
        'src/shared/constants/outage-reasons.ts'
      ])
    )
  })

  it.each(contractFiles())('imports no driver in %s', (file) => {
    // Act
    const specifiers = specifiersOf(readFileSync(file, 'utf8'))

    // Assert
    expect(specifiers.filter((specifier) => DRIVER_PACKAGES.includes(specifier))).toStrictEqual([])
    expect(
      specifiers.filter((specifier) =>
        DRIVER_PACKAGES.some((name) => specifier.startsWith(`${name}/`))
      )
    ).toStrictEqual([])
  })
})

describe('contract neutrality: an adapter refuses an option it cannot honour (point 11)', () => {
  it.each([
    ['MongoDB', 'maxLifetimeMs'],
    ['MySQL', 'maxLifetimeMs']
  ] as const)(
    'refuses a non-default %s %s and names the option, never the value',
    (_engine, option) => {
      // Act
      const refusal = refusalOf({ [option]: 987654 }, [option])

      // Assert
      expect(refusal?.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
      expect(refusal?.details).toStrictEqual({
        option: `pool.${option}`,
        rule: 'is not supported by this adapter'
      })
      expect(JSON.stringify(refusal?.getResponse())).not.toContain('987654')
    }
  )

  it('accepts the same option given its default or left out', () => {
    // Act / Assert
    expect(refusalOf({ maxLifetimeMs: 0 }, ['maxLifetimeMs'])).toBeUndefined()
    expect(refusalOf({}, ['maxLifetimeMs'])).toBeUndefined()
  })
})

describe('contract neutrality: engine internals are sections (point 10)', () => {
  /** What the PostgreSQL adapter declares, read before any connection is made. */
  const capabilities = postgresAdapter({
    host: 'localhost',
    database: 'app',
    user: 'app',
    password: 'secret'
  }).describeCapabilities()

  it('declares the four PostgreSQL sections of the specification, each under its engine prefix', () => {
    // Assert
    expect(capabilities.sections.map(({ id }) => id)).toStrictEqual([
      'postgres.vacuum',
      'postgres.buffer_cache',
      'postgres.database_activity',
      'postgres.server'
    ])
    for (const section of capabilities.sections) {
      expect(section.id.startsWith(`${capabilities.engine}.`)).toBe(true)
      expect(Object.keys(section).sort()).toStrictEqual(['description', 'id', 'isList', 'title'])
    }
  })

  it('declares for PostgreSQL the figures the comparison table gives it', () => {
    // Assert
    expect(capabilities.commonReads).toStrictEqual({
      store_size: true,
      datasets: true,
      sessions: true,
      slow_operations: true,
      admin_access: true
    })
    expect(capabilities.datasetKinds).toStrictEqual(['table'])
    expect(capabilities.datasetNamespaceKind).toBe('schema')
    expect(capabilities.slowOperations.isAggregated).toBe(true)
    expect(capabilities.slowOperations.sortKeys).toStrictEqual(['total_time', 'mean_time', 'calls'])
    expect(capabilities.sessionStates).toContain('idle_in_transaction')
  })

  it('has no common-model key that names a section of an engine', () => {
    // Act
    const keys = Object.keys(capabilities).concat(Object.keys(capabilities.commonReads))

    // Assert
    expect(
      keys.filter((key) => /vacuum|cache|replication|wiredtiger|innodb/i.test(key))
    ).toStrictEqual([])
  })
})
