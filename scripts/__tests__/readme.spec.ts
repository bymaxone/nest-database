/**
 * Completeness test of the README.
 *
 * Layer: unit (documentation gate).
 * Goal: `README.md` ships in the package, so a name a consumer depends on that is missing from it
 * is a defect. The test fails when an option, an error code, a metric, a remedy code, a withholding
 * reason or a required sentence is absent.
 * Mocks: none; the file is read from the repository root.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { DATABASE_ERROR_CODES } from '@bymax-one/nest-database'
import {
  DATABASE_ADMIN_CACHE_HITS_METRIC,
  DATABASE_ADMIN_READS_METRIC,
  DATABASE_POOL_ACQUIRE_DURATION_METRIC,
  DATABASE_POOL_CONNECTIONS_METRIC,
  DATABASE_POOL_EVENTS_METRIC,
  DATABASE_POOL_LIMIT_METRIC,
  DATABASE_POOL_WAITING_METRIC
} from '@bymax-one/nest-database/observability'
import { OPERATION_TEXT_WITHHELD_REASONS } from '@bymax-one/nest-database/shared'

const README = readFileSync(join(__dirname, '..', '..', 'README.md'), 'utf8')

/** Every option of the module options table: `connections[]` members carry their path. */
const MODULE_OPTIONS = [
  'connections',
  'connections[].name',
  'connections[].adapter',
  'connections[].isLazy',
  'connections[].isRequiredForReadiness',
  'connections[].outageClassifiers',
  'shutdownTimeoutMs',
  'events.onEvent',
  'isOutageTranslationEnabled',
  'isGlobal'
] as const

/** Every option of the pool budget and of the PostgreSQL adapter, the admin pool included. */
const POSTGRES_OPTIONS = [
  'pool.max',
  'pool.min',
  'pool.acquireTimeoutMs',
  'pool.idleTimeoutMs',
  'pool.maxLifetimeMs',
  'connectionString',
  'host',
  'port',
  'user',
  'password',
  'database',
  'ssl',
  'applicationName',
  'maxUses',
  'keepAlive',
  'keepAliveInitialDelayMs',
  'statementTimeoutMs',
  'lockTimeoutMs',
  'idleInTransactionSessionTimeoutMs',
  'queryTimeoutMs',
  'admin.connectionString',
  'admin.user',
  'admin.password',
  'admin.maxConnections'
] as const

/** Every option of the admin module. */
const ADMIN_OPTIONS = [
  'defaultLimit',
  'maxLimit',
  'readTimeoutMs',
  'deadlineGraceMs',
  'statementTextMaxLength',
  'clientLimit',
  'clientAddressLimit',
  'additionalSensitivePatterns',
  'cacheTtlMs',
  'minCallsDefault',
  'isGlobal'
] as const

/** The remedy codes the admin read can carry. */
const REMEDY_CODES = [
  'postgres.create_extension',
  'postgres.preload_library',
  'postgres.grant_pg_monitor'
] as const

/** The sentences the README must keep, in the words a reader looks for. */
const REQUIRED_PHRASES = [
  'does not authenticate',
  'does not write',
  'does not accept a query',
  'operator-only',
  'shouldBypassCache',
  'isCached',
  'readAt',
  'statementTextMaxLength: 0',
  'parsePoolParametersFromUrl',
  'ignore_startup_parameters',
  'partitioned parent'
] as const

describe('README.md', () => {
  it.each([...MODULE_OPTIONS, ...POSTGRES_OPTIONS, ...ADMIN_OPTIONS])(
    'documents the option %s',
    (option) => {
      // Scenario: an option of the module, of the PostgreSQL adapter or of the admin module is
      // absent from the README.
      expect(README).toContain(`\`${option}\``)
    }
  )

  it.each(Object.values(DATABASE_ERROR_CODES))('documents the error code %s', (code) => {
    // Scenario: a code of the catalogue is absent from the README.
    expect(README).toContain(`\`${code}\``)
  })

  it.each([
    DATABASE_POOL_CONNECTIONS_METRIC,
    DATABASE_POOL_WAITING_METRIC,
    DATABASE_POOL_LIMIT_METRIC,
    DATABASE_POOL_ACQUIRE_DURATION_METRIC,
    DATABASE_POOL_EVENTS_METRIC,
    DATABASE_ADMIN_READS_METRIC,
    DATABASE_ADMIN_CACHE_HITS_METRIC
  ])('documents the metric %s', (metric) => {
    // Scenario: a metric name is absent from the README.
    expect(README).toContain(`\`${metric}\``)
  })

  it.each([...REMEDY_CODES])('documents the remedy code %s', (code) => {
    // Scenario: a remedy code is absent from the README.
    expect(README).toContain(`\`${code}\``)
  })

  it.each([...OPERATION_TEXT_WITHHELD_REASONS])('documents the withholding reason %s', (reason) => {
    // Scenario: a reason an operation text is withheld is absent from the README.
    expect(README).toContain(`\`${reason}\``)
  })

  it.each([...REQUIRED_PHRASES])('keeps the phrase "%s"', (phrase) => {
    // Scenario: a statement the README must make is absent.
    expect(README).toContain(phrase)
  })

  it('names no phase and no task', () => {
    // Scenario: the README ships in the package and says nothing of how the library was built.
    expect(README).not.toMatch(/\b(phase|task) ?\d/i)
  })
})
