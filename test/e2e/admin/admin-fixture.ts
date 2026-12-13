/**
 * The fixture the admin end-to-end suites share.
 *
 * It starts a pinned PostgreSQL server (preloaded with `pg_stat_statements` or stock), keeps one
 * superuser `pg.Client` for the test's own facts, creates roles the way the setup guide does, and
 * boots a Nest application with the core, admin and PostgreSQL modules. Every privilege, table and
 * setting the suites need on the server is made through the superuser client; the library only
 * reads. Passwords are generated for each run, so no secret is a literal in the repository.
 */
import { randomBytes } from 'node:crypto'

import { Test } from '@nestjs/testing'
import { Client } from 'pg'

import { BymaxDatabaseModule, DatabaseService } from '@bymax-one/nest-database'
import { BymaxDatabaseAdminModule, DatabaseAdminService } from '@bymax-one/nest-database/admin'
import { postgresAdapter } from '@bymax-one/nest-database/postgres'

import { uniqueApplicationName } from '../support/postgres-adapter'
import { generateSecret, startPostgres } from '../support/postgres-container'

import type { PostgresMajor } from '../support/images'
import type { PostgresServer } from '../support/postgres-container'
import type {
  AdminReadEnvelope,
  BymaxDatabaseAdminModuleOptions
} from '@bymax-one/nest-database/admin'
import type { Pool, PostgresAdapterOptions } from '@bymax-one/nest-database/postgres'
import type { TestingModule } from '@nestjs/testing'
import type { QueryResult, QueryResultRow } from 'pg'
import type { StartedNetwork } from 'testcontainers'

/** Pulling an image is slow the first time. */
export const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one test may take. */
export const TEST_TIMEOUT_MS = 120_000

/** A role's credentials. */
export interface Account {
  /** The role name. */
  readonly user: string
  /** The role's password, generated for this run. */
  readonly password: string
}

/** What a suite may ask of the server it starts. */
export interface AdminServerOptions {
  /** Whether the server preloads `pg_stat_statements` and has the extension created. Default: `true`. */
  readonly isPreloaded?: boolean
  /** Extra server settings, each passed as `-c name=value`. */
  readonly settings?: Readonly<Record<string, string>>
  /** A Docker network to join, so another container can reach the server by its alias. */
  readonly network?: StartedNetwork
  /** The name other containers on the network reach the server by. Needs `network`. */
  readonly networkAlias?: string
}

/** A running server, and the superuser client a test reads the truth from. */
export interface AdminServer {
  /** The running server. */
  readonly server: PostgresServer
  /** A connected superuser client: the test's own, never handed to the library. */
  readonly superuser: Client
  /** Ends the client and removes the container. Safe to call more than once. */
  close(): Promise<void>
}

/** What a suite may choose when it boots the application. */
export interface BootOptions {
  /** The account of the application pool. Default: the superuser. */
  readonly application?: Account
  /** The account of the admin pool. Default: the monitoring role the server was started with. */
  readonly admin?: Account
  /** Options of the admin module. */
  readonly adminModule?: BymaxDatabaseAdminModuleOptions
  /** Options of the adapter that replace or extend the ones the fixture builds. */
  readonly adapter?: Partial<PostgresAdapterOptions>
  /** Whether the connection skips the boot-time ping. Default: `false`. */
  readonly isLazy?: boolean
}

/** A booted application. */
export interface AdminApp {
  /** The admin service under test. */
  readonly admin: DatabaseAdminService
  /** The core service, for the connection's adapter and its pools. */
  readonly database: DatabaseService
  /** The application's `pg.Pool`. */
  readonly pool: Pool
  /** The application name of the application pool's sessions. */
  readonly applicationName: string
  /** Shuts the application down. Safe to call more than once. */
  close(): Promise<void>
}

/**
 * Generates a lowercase role or table name that cannot collide with another run.
 *
 * @param prefix - A readable stem.
 * @returns The stem and random hexadecimal characters.
 */
export function uniqueName(prefix: string): string {
  return `${prefix}_${randomBytes(4).toString('hex')}`
}

/**
 * Absorbs the `error` event of a client a test holds.
 *
 * A client the server drops emits `error`; with no listener that event is an uncaught exception.
 * The statement in flight on the client carries the failure itself.
 */
function absorbClientError(): void {
  // Nothing to do: the failure reaches whoever runs a statement on the client.
}

/**
 * Connects a client to the server's database.
 *
 * @param server - The server.
 * @param account - The role to log in as.
 * @param applicationName - The `application_name` of the session.
 * @returns The connected client; the caller ends it.
 */
export async function connectAs(
  server: PostgresServer,
  account: Account,
  applicationName = 'e2e-client'
): Promise<Client> {
  const client = new Client({
    host: server.host,
    port: server.port,
    database: server.database,
    user: account.user,
    password: account.password,
    application_name: applicationName
  })
  client.on('error', absorbClientError)
  await client.connect()
  return client
}

/**
 * Starts a pinned server and the superuser client of a suite.
 *
 * The caller closes it in `afterAll`, so a failing test still removes the container.
 *
 * @param version - The PostgreSQL major.
 * @param options - Whether to preload the extension, and extra settings.
 * @returns The server and its superuser client.
 */
export async function startAdminServer(
  version: PostgresMajor,
  options: AdminServerOptions = {}
): Promise<AdminServer> {
  const server = await startPostgres(version, {
    isPreloaded: options.isPreloaded ?? true,
    ...(options.settings === undefined ? {} : { settings: options.settings }),
    ...(options.network === undefined ? {} : { network: options.network }),
    ...(options.networkAlias === undefined ? {} : { networkAlias: options.networkAlias })
  })
  let superuser: Client
  try {
    superuser = await connectAs(server, server.superuser, 'e2e-fixture')
  } catch (error) {
    await server.close()
    throw error
  }
  let isClosed = false
  return {
    server,
    superuser,
    async close(): Promise<void> {
      if (isClosed) {
        return
      }
      isClosed = true
      try {
        await superuser.end().catch(() => undefined)
      } finally {
        await server.close()
      }
    }
  }
}

/**
 * Runs a statement through the superuser client and returns the rows.
 *
 * @param fixture - The server and its superuser client.
 * @param text - The statement; a test's own constant.
 * @param values - Bind values.
 * @returns The rows.
 */
export async function rowsOf<R extends QueryResultRow = QueryResultRow>(
  fixture: AdminServer,
  text: string,
  values: readonly unknown[] = []
): Promise<R[]> {
  const result: QueryResult<R> = await fixture.superuser.query<R>(text, [...values])
  return result.rows
}

/**
 * Reads one text value the server answers, through the superuser client.
 *
 * @param fixture - The server and its superuser client.
 * @param text - A statement that returns one row with one column.
 * @param values - Bind values.
 * @returns The value, as the driver returns it.
 */
export async function scalarOf(
  fixture: AdminServer,
  text: string,
  values: readonly unknown[] = []
): Promise<string> {
  const result = await fixture.superuser.query<string[]>({
    text,
    values: [...values],
    rowMode: 'array'
  })
  const value = result.rows[0]?.[0]
  if (typeof value !== 'string') {
    throw new Error(`The statement returned no text value: ${text}`)
  }
  return value
}

/**
 * Creates the monitoring role of the setup guide: the five statements of the guide, in order.
 *
 * `ALTER ROLE … CONNECTION LIMIT` is one of them, so this also exercises it on the server.
 *
 * @param client - A superuser client.
 * @param name - The role name.
 * @param database - The database the role may connect to.
 * @returns The role's credentials.
 */
export async function createMonitoringRole(
  client: Client,
  name: string,
  database: string
): Promise<Account> {
  const password = generateSecret()
  await client.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`)
  await client.query(`GRANT CONNECT ON DATABASE ${database} TO ${name}`)
  await client.query(`GRANT pg_monitor TO ${name}`)
  await client.query(`ALTER ROLE ${name} SET default_transaction_read_only = on`)
  await client.query(`ALTER ROLE ${name} CONNECTION LIMIT 5`)
  return { user: name, password }
}

/**
 * Creates a login role that may connect and holds nothing else, no `pg_monitor` included.
 *
 * @param client - A superuser client.
 * @param name - The role name.
 * @param database - The database the role may connect to.
 * @returns The role's credentials.
 */
export async function createPlainRole(
  client: Client,
  name: string,
  database: string
): Promise<Account> {
  const password = generateSecret()
  await client.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`)
  await client.query(`GRANT CONNECT ON DATABASE ${database} TO ${name}`)
  return { user: name, password }
}

/**
 * Removes a role and everything it owns or was granted.
 *
 * @param client - A superuser client.
 * @param name - The role name.
 * @returns Resolves when the role is gone.
 */
export async function dropRole(client: Client, name: string): Promise<void> {
  await client.query(`DROP OWNED BY ${name}`)
  await client.query(`DROP ROLE ${name}`)
}

/**
 * Builds the adapter options of an application against a server.
 *
 * @param server - The server.
 * @param options - The accounts and overrides.
 * @param applicationName - The `application_name` of the sessions.
 * @returns The options.
 */
function adapterOptionsFor(
  server: PostgresServer,
  options: BootOptions,
  applicationName: string
): PostgresAdapterOptions {
  const application = options.application ?? server.superuser
  const admin = options.admin ?? server.monitor
  return {
    host: server.host,
    port: server.port,
    user: application.user,
    password: application.password,
    database: server.database,
    applicationName,
    pool: { max: 5, acquireTimeoutMs: 10_000 },
    admin: { user: admin.user, password: admin.password },
    ...options.adapter
  }
}

/**
 * Boots a Nest application with the core, admin and PostgreSQL modules against a server.
 *
 * @param server - The server.
 * @param options - Accounts, admin module options and adapter overrides.
 * @returns The application's services, and a function that shuts it down.
 */
export async function bootAdminApp(
  server: PostgresServer,
  options: BootOptions = {}
): Promise<AdminApp> {
  const applicationName = uniqueApplicationName()
  const adapter = postgresAdapter(adapterOptionsFor(server, options, applicationName))
  const moduleRef: TestingModule = await Test.createTestingModule({
    imports: [
      BymaxDatabaseModule.forRoot({
        connections: [{ adapter, isLazy: options.isLazy ?? false }]
      }),
      BymaxDatabaseAdminModule.forRoot(options.adminModule ?? {})
    ]
  }).compile()
  try {
    await moduleRef.init()
  } catch (error) {
    await moduleRef.close().catch(() => undefined)
    throw error
  }
  let isClosed = false
  const database = moduleRef.get(DatabaseService)
  return {
    admin: moduleRef.get(DatabaseAdminService),
    database,
    pool: database.handle<Pool>(),
    applicationName,
    async close(): Promise<void> {
      if (isClosed) {
        return
      }
      isClosed = true
      await moduleRef.close()
    }
  }
}

/**
 * Collects every key and every string a value holds, at any depth.
 *
 * A secret check reads strings and keys, never numbers: a counter may equal a port by chance.
 *
 * @param value - Any JSON-like value.
 * @param into - Where the strings are collected.
 * @returns `into`.
 */
export function collectStrings(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') {
    into.push(value)
  } else if (Array.isArray(value)) {
    for (const element of value) {
      collectStrings(element, into)
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, member] of Object.entries(value)) {
      into.push(key)
      collectStrings(member, into)
    }
  }
  return into
}

/**
 * Narrows the fixture a `beforeAll` started; a missing one means setup failed.
 *
 * @param fixture - The fixture, or `undefined`.
 * @returns The fixture.
 */
export function requireFixture(fixture: AdminServer | undefined): AdminServer {
  if (fixture === undefined) {
    throw new Error('The PostgreSQL server did not start')
  }
  return fixture
}

/**
 * Narrows the application a `beforeAll` booted; a missing one means setup failed.
 *
 * @param app - The application, or `undefined`.
 * @returns The application.
 */
export function requireApp(app: AdminApp | undefined): AdminApp {
  if (app === undefined) {
    throw new Error('The application did not boot')
  }
  return app
}

/**
 * Narrows an element a test looked up; a missing one means the test's premise failed.
 *
 * @param value - The element, or `undefined`.
 * @param description - What was looked up, for the failure message.
 * @returns The element.
 */
export function requirePresent<T>(value: T | undefined, description: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${description} to be present`)
  }
  return value
}

/**
 * Returns the data of an envelope that resolved `ok`.
 *
 * @param envelope - What an admin read resolved with.
 * @returns The data.
 * @throws Error when the read did not resolve `ok`, naming its status and reason.
 */
export function dataOf<T>(envelope: AdminReadEnvelope<T>): T {
  if (envelope.status !== 'ok') {
    const reason = envelope.status === 'not_available' ? `: ${envelope.reason}` : ''
    throw new Error(`Expected an ok read, got ${envelope.status}${reason}`)
  }
  return envelope.data
}

/**
 * Prints what the server actually did, for the pull request that records the finding.
 *
 * The assertion that follows is the durable record; this line is how a person reads it in the run.
 *
 * @param label - The unconfirmed fact the finding settles, with the server version.
 * @param value - What was observed; JSON-serialisable.
 */
export function recordFinding(label: string, value: unknown): void {
  process.stdout.write(`[finding] ${label}: ${JSON.stringify(value)}\n`)
}

/**
 * Returns how a promise ended.
 *
 * @param promise - The promise.
 * @returns The rejection, or `undefined` when it resolved.
 */
export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error
  )
}

/**
 * Creates a login role with a generated password and nothing else: it holds no `CONNECT` of its
 * own, so it can connect only where `PUBLIC` may.
 *
 * @param client - A superuser client.
 * @param name - The role name.
 * @returns The role's credentials.
 */
export async function createBareRole(client: Client, name: string): Promise<Account> {
  const password = generateSecret()
  await client.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`)
  return { user: name, password }
}
