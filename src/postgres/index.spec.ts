/**
 * Export-surface tests for the `@bymax-one/nest-database/postgres` entry.
 *
 * Layer: unit.
 * Goal: the entry loads without loading the driver and its runtime export list equals the expected
 * list, so a name cannot be exported by accident.
 * Mocks: `pg` is replaced by a module whose factory records that it ran.
 */
import * as entry from '@bymax-one/nest-database/postgres'

import { createMockPgModule, mockPgState } from '../../test/support/pg-adapter-helpers'

jest.mock('pg', () => createMockPgModule())

/** The runtime export names the entry publishes. */
const EXPECTED_EXPORTS: readonly string[] = [
  'getPostgresPoolToken',
  'InjectPostgresPool',
  'parsePoolParametersFromUrl',
  'postgresAdapter',
  'POSTGRES_SECTIONS',
  'providePostgresPool'
]

describe('@bymax-one/nest-database/postgres entry', () => {
  /**
   * Export surface.
   *
   * The entry publishes exactly the listed runtime names: anything else is an unreviewed public
   * addition.
   */
  it('exports exactly the expected runtime names', () => {
    // Arrange
    const expected = [...EXPECTED_EXPORTS].sort()

    // Act
    const actual = Object.keys(entry).sort()

    // Assert
    expect(actual).toEqual(expected)
  })

  /** Loading the entry never requires the optional peer. */
  it('does not load pg when the entry is imported', () => {
    // Scenario: a process that never opens the adapter does not need the driver installed.
    expect(mockPgState.factoryRuns).toBe(0)
    expect(mockPgState.poolReads).toBe(0)
  })

  /** Each name is the right kind of value. */
  it('exports functions and the section keys', () => {
    // Scenario: the helpers are functions; the sections are the frozen map of typed keys.
    expect(typeof entry.postgresAdapter).toBe('function')
    expect(typeof entry.parsePoolParametersFromUrl).toBe('function')
    expect(typeof entry.getPostgresPoolToken).toBe('function')
    expect(typeof entry.providePostgresPool).toBe('function')
    expect(typeof entry.InjectPostgresPool).toBe('function')
    expect(Object.keys(entry.POSTGRES_SECTIONS).sort()).toStrictEqual([
      'bufferCache',
      'databaseActivity',
      'server',
      'vacuum'
    ])
  })
})
