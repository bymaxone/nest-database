/**
 * Type-level test: the `./postgres` entry publishes the names of the specification (section 3.3)
 * with the shapes of sections 7.2 and 11.6, `postgresAdapter` returns the adapter contract typed by
 * the driver's pool, the provider helpers have the signatures of section 7.4, and the typed key of
 * each section carries its data type into the admin service's envelope.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import { POSTGRES_SECTIONS, postgresAdapter } from '@bymax-one/nest-database/postgres'

import type { Assignable, Equal, Expect, NotAssignable } from './equal'
import type { DatabasePoolOptions, IDatabaseAdapter } from '@bymax-one/nest-database'
import type { AdminReadEnvelope, DatabaseAdminService } from '@bymax-one/nest-database/admin'
import type {
  Pool,
  PoolClient,
  PostgresAdapterOptions,
  PostgresAdminOptions,
  PostgresAdminRole,
  PostgresBufferCacheSection,
  PostgresDatabaseActivitySection,
  PostgresServerSection,
  PostgresVacuumEntry,
  PostgresVacuumSection
} from '@bymax-one/nest-database/postgres'
import type * as PostgresEntry from '@bymax-one/nest-database/postgres'
import type { FactoryProvider } from '@nestjs/common'
import type * as Pg from 'pg'

declare const admin: DatabaseAdminService

/** The factory returns the adapter contract typed by the driver's pool. */
export const adapter = postgresAdapter({ host: 'db.example.test' })

/** The typed read of each section: the key's data type reaches the envelope. */
export const vacuum = admin.getEngineSection(POSTGRES_SECTIONS.vacuum, { limit: 20 })
export const bufferCache = admin.getEngineSection(POSTGRES_SECTIONS.bufferCache)
export const databaseActivity = admin.getEngineSection(POSTGRES_SECTIONS.databaseActivity)
export const server = admin.getEngineSection(POSTGRES_SECTIONS.server)

/** The pool types are the driver's own. */
export type PoolChecks = [
  Expect<Equal<Pool, Pg.Pool>>,
  Expect<Equal<PoolClient, Pg.PoolClient>>,
  Expect<Equal<typeof adapter, IDatabaseAdapter<Pg.Pool>>>
]

/** Each section read resolves the envelope of its own data. */
export type SectionReadChecks = [
  Expect<Equal<typeof vacuum, Promise<AdminReadEnvelope<PostgresVacuumSection>>>>,
  Expect<Equal<typeof bufferCache, Promise<AdminReadEnvelope<PostgresBufferCacheSection>>>>,
  Expect<
    Equal<typeof databaseActivity, Promise<AdminReadEnvelope<PostgresDatabaseActivitySection>>>
  >,
  Expect<Equal<typeof server, Promise<AdminReadEnvelope<PostgresServerSection>>>>
]

/** The runtime names the entry publishes, and no other. */
export type RuntimeNameChecks = [
  Expect<
    Equal<
      keyof typeof PostgresEntry,
      | 'postgresAdapter'
      | 'parsePoolParametersFromUrl'
      | 'getPostgresPoolToken'
      | 'InjectPostgresPool'
      | 'providePostgresPool'
      | 'POSTGRES_SECTIONS'
    >
  >
]

/** The signatures of the provider helpers (section 7.4). */
export type HelperChecks = [
  Expect<Equal<Parameters<typeof PostgresEntry.getPostgresPoolToken>, [name?: string | undefined]>>,
  Expect<Equal<ReturnType<typeof PostgresEntry.getPostgresPoolToken>, symbol>>,
  Expect<Equal<ReturnType<typeof PostgresEntry.providePostgresPool>, FactoryProvider<Pg.Pool>>>,
  Expect<Equal<ReturnType<typeof PostgresEntry.InjectPostgresPool>, ParameterDecorator>>,
  Expect<Equal<ReturnType<typeof PostgresEntry.parsePoolParametersFromUrl>, DatabasePoolOptions>>
]

/** The options of the adapter (section 7.2): one connection form is enough, the rest is optional. */
export type OptionChecks = [
  Expect<Assignable<{ host: string }, PostgresAdapterOptions>>,
  Expect<Assignable<{ connectionString: string }, PostgresAdapterOptions>>,
  Expect<Assignable<{ password: () => Promise<string> }, PostgresAdapterOptions>>,
  Expect<Assignable<{ ssl: { rejectUnauthorized: boolean } }, PostgresAdapterOptions>>,
  Expect<NotAssignable<{ host: number }, PostgresAdapterOptions>>,
  Expect<NotAssignable<{ query: string }, PostgresAdapterOptions>>,
  Expect<Assignable<{ maxConnections: number; user: string }, PostgresAdminOptions>>,
  Expect<NotAssignable<{ maxConnections: string }, PostgresAdminOptions>>
]

/** The section types (section 11.6): an absent figure is `null`, never a missing member. */
export type SectionShapeChecks = [
  Expect<Equal<PostgresVacuumSection['items'], readonly PostgresVacuumEntry[]>>,
  Expect<Equal<PostgresVacuumEntry['lastVacuumAt'], string | null>>,
  Expect<Equal<PostgresVacuumEntry['deadRatio'], number | null>>,
  Expect<Equal<PostgresVacuumSection['isTruncated'], boolean>>,
  Expect<Equal<PostgresBufferCacheSection['blocksHit'], number>>,
  Expect<Equal<PostgresServerSection['isInRecovery'], boolean>>,
  Expect<Equal<PostgresServerSection['adminRole'], PostgresAdminRole>>
]
