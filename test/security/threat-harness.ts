/**
 * The applications the threat tests run.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). One
 * application is built over the `pg` double and one over a fake adapter, each with the admin module,
 * so that a threat test reaches the library through its public entries. The spec that imports this
 * file must replace `pg` with `createMockPgModule()` itself, because `jest.mock` acts on the file
 * that calls it.
 */
import 'reflect-metadata'

import { Test } from '@nestjs/testing'

import { BymaxDatabaseModule, DatabaseService } from '@bymax-one/nest-database'
import { BymaxDatabaseAdminModule, DatabaseAdminService } from '@bymax-one/nest-database/admin'
import { POSTGRES_SECTIONS, postgresAdapter } from '@bymax-one/nest-database/postgres'

import { AdminReadCache } from '../../src/admin/cache/admin-read-cache'
import {
  completeWithSchema,
  SLOW_OPERATION_SOURCE,
  SLOW_OPERATION_STATEMENTS,
  SLOW_OPERATIONS_INFO
} from '../../src/postgres/sql/slow-operations.sql'
import { mockPgState, resetMockPg } from '../support/pg-adapter-helpers'
import { EXTENSION_SCHEMA } from './sql-constants'

import type { RecordingPool } from '../support/pg-adapter-helpers'
import type { DatabaseConnectionOptions, IDatabaseAdapter } from '@bymax-one/nest-database'
import type { BymaxDatabaseAdminModuleOptions } from '@bymax-one/nest-database/admin'
import type { AdminReadEnvelope } from '@bymax-one/nest-database/shared'
import type { Provider } from '@nestjs/common'
import type { TestingModule } from '@nestjs/testing'

/** The services of one application and what it left behind. */
export interface ThreatApp {
  readonly moduleRef: TestingModule
  readonly database: DatabaseService
  readonly admin: DatabaseAdminService
  /** Every `set` the admin cache received: the key and the stored entry. */
  readonly stored: jest.SpyInstance
}

/** An application over the `pg` double, with the two pools of its only connection. */
export interface PostgresThreatApp extends ThreatApp {
  readonly application: RecordingPool
  readonly adminPool: RecordingPool
}

/**
 * Compiles and opens an application.
 *
 * @param connections - The connections of the application.
 * @param admin - The options of the admin module.
 * @param providers - Further providers of the testing module.
 * @returns The services.
 */
async function open(
  connections: readonly DatabaseConnectionOptions[],
  admin: BymaxDatabaseAdminModuleOptions,
  providers: readonly Provider[] = []
): Promise<ThreatApp> {
  const stored = jest.spyOn(AdminReadCache.prototype, 'set')
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxDatabaseModule.forRoot({ connections: [...connections] }),
      BymaxDatabaseAdminModule.forRoot(admin)
    ],
    providers: [...providers]
  }).compile()
  await moduleRef.init()
  return {
    moduleRef,
    database: moduleRef.get(DatabaseService),
    admin: moduleRef.get(DatabaseAdminService),
    stored
  }
}

/**
 * Starts an application whose only connection is a PostgreSQL adapter over the `pg` double.
 *
 * @param admin - The options of the admin module.
 * @returns The services and the two pool doubles.
 */
export async function startPostgresApp(
  admin: BymaxDatabaseAdminModuleOptions = {}
): Promise<PostgresThreatApp> {
  resetMockPg()
  const app = await open(
    [
      {
        name: 'default',
        adapter: postgresAdapter({
          host: 'threat-db.invalid',
          port: 5432,
          user: 'threat_app',
          password: 'threat-password',
          database: 'threat_db'
        })
      }
    ],
    admin
  )
  const [application, adminPool] = mockPgState.pools
  if (application === undefined || adminPool === undefined) {
    throw new Error('The adapter did not build two pools.')
  }
  return { ...app, application, adminPool }
}

/**
 * Starts an application over adapters that are not PostgreSQL.
 *
 * @param adapters - One adapter per connection; the first is `default`.
 * @param admin - The options of the admin module.
 * @param providers - Further providers of the testing module.
 * @returns The services.
 */
export async function startAdapterApp(
  adapters: readonly IDatabaseAdapter[],
  admin: BymaxDatabaseAdminModuleOptions = {},
  providers: readonly Provider[] = []
): Promise<ThreatApp> {
  resetMockPg()
  return open(
    adapters.map((adapter, index) => ({
      name: index === 0 ? 'default' : `store_${String(index)}`,
      adapter
    })),
    admin,
    providers
  )
}

/**
 * Closes an application.
 *
 * @param app - The application.
 */
export async function stopApp(app: ThreatApp): Promise<void> {
  await app.moduleRef.close()
}

/** How the rows of a slow-operation read are written: the fields the statement selects. */
export interface RankedRow {
  readonly id: string
  readonly text: string | null
}

/**
 * Queues the three steps of a slow-operation read on a pool, once per sort key, with the rows the
 * test gives for the ranking.
 *
 * @param pool - The admin pool double.
 * @param rows - The ranked rows the server returns.
 * @param quotedSchema - The `quoted_schema` the first step reports.
 */
export function scriptSlowOperations(
  pool: RecordingPool,
  rows: readonly RankedRow[],
  quotedSchema: string = EXTENSION_SCHEMA
): void {
  pool.scriptStatement(SLOW_OPERATION_SOURCE, {
    rows: [{ version: '1.11', quoted_schema: quotedSchema }]
  })
  const ranked = rows.map(({ id, text }) => ({
    hidden_entries: '0',
    id,
    text,
    calls: '10',
    total_time_ms: 250.5,
    mean_time_ms: 25.05,
    records: '10'
  }))
  for (const statement of Object.values(SLOW_OPERATION_STATEMENTS)) {
    pool.scriptStatement(completeWithSchema(statement, EXTENSION_SCHEMA), { rows: ranked })
  }
  pool.scriptStatement(completeWithSchema(SLOW_OPERATIONS_INFO, EXTENSION_SCHEMA), {
    rows: [{ since: new Date('2026-12-01T10:00:00.000Z'), evictions: '0' }]
  })
}

/**
 * Calls every read of the admin service once, with every sort key and every section, the way a
 * dashboard does.
 *
 * @param app - The application.
 */
export async function runAdminPass(app: ThreatApp): Promise<void> {
  const { admin } = app
  await admin.getStoreSize()
  await admin.listDatasets({ limit: 5, sortBy: 'total_bytes' })
  await admin.listDatasets({ limit: 5, sortBy: 'record_estimate' })
  await admin.getSessionsByState()
  for (const sortBy of ['total_time', 'mean_time', 'calls'] as const) {
    await admin.listSlowOperations({ limit: 5, sortBy, minCalls: 2 })
  }
  await admin.getEngineSection(POSTGRES_SECTIONS.vacuum)
  await admin.getEngineSection(POSTGRES_SECTIONS.bufferCache)
  await admin.getEngineSection(POSTGRES_SECTIONS.databaseActivity)
  await admin.getEngineSection(POSTGRES_SECTIONS.server)
  await admin.describeConfig()
}

/**
 * Takes the data of an envelope that answered.
 *
 * @param envelope - An admin envelope.
 * @returns The data.
 * @throws Error when the read did not answer with data.
 */
export function dataOfEnvelope<T>(envelope: AdminReadEnvelope<T>): T {
  if (envelope.status !== 'ok') {
    throw new Error(`The read answered ${envelope.status}.`)
  }
  return envelope.data
}
