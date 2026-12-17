/**
 * The admin reads through PgBouncer in transaction pooling mode, on PostgreSQL 19.
 *
 * PgBouncer is the one pooler the specification names (§14.8). It is started on a Docker network
 * beside the server, with `pool_mode = transaction`, and the application and the admin pool both
 * connect to it. The suite proves that every read works through it, that the envelope's
 * transaction-local limits hold when two applications with different limits share one server
 * connection, that the sessions read describes the pooler's server connections, and records what
 * the pooler does with a startup parameter.
 *
 * Configuration keys used, from https://www.pgbouncer.org/config.html:
 * `listen_addr`, `listen_port`, `unix_socket_dir`, `auth_type = scram-sha-256` (the `auth_file`
 * then holds plain-text passwords or SCRAM secrets), `auth_file`, `pool_mode = transaction`,
 * `default_pool_size`, `max_client_conn`, `ignore_startup_parameters`, and `pool_size` in the
 * `[users]` section ("the maximum size of pools for all connections from this user").
 */
import { Client } from 'pg'
import { GenericContainer, Network, Wait } from 'testcontainers'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'
import { POSTGRES_SECTIONS } from '@bymax-one/nest-database/postgres'

import * as datasetsSql from '../../../src/postgres/sql/datasets.sql'
import { PGBOUNCER_IMAGE } from '../support/images'
import {
  SUITE_SETUP_TIMEOUT_MS,
  TEST_TIMEOUT_MS,
  bootAdminApp,
  dataOf,
  recordFinding,
  requireFixture,
  rowsOf,
  startAdminServer
} from './admin-fixture'

import type { AdminApp, AdminServer } from './admin-fixture'
import type { Account } from './admin-fixture'
import type { DatabaseAdminService } from '@bymax-one/nest-database/admin'
import type { StartedNetwork, StartedTestContainer } from 'testcontainers'

/** The name the database container answers to on the network. */
const DATABASE_ALIAS = 'db'

/** The port PgBouncer listens on inside its container. */
const POOLER_PORT = 5432

/** The most server connections PgBouncer opens for the application role. */
const APPLICATION_POOL_SIZE = 5

/** The server connections PgBouncer opens for the monitoring role: one, so reads take turns. */
const MONITOR_POOL_SIZE = 1

/** A catalog is grown until the dataset statement takes at least this long, in milliseconds. */
const SLOW_READ_FLOOR_MS = 300

/** The longest the dataset statement may take, so the default limit of 2000 ms stays far above. */
const SLOW_READ_CEILING_MS = 1200

/** How many tables one batch creates. */
const TABLES_PER_BATCH = 500

/** How many application transactions the sessions test holds open. */
const HELD_TRANSACTIONS = 3

/** How many rounds the limit-isolation test repeats. */
const ROUNDS = 3

/** A running PgBouncer. */
interface Pooler {
  /** The container. */
  readonly container: StartedTestContainer
  /** The host the test reaches it on. */
  readonly host: string
  /** The mapped port the test reaches it on. */
  readonly port: number
  /** Its address on the Docker network, which the server sees as the client address. */
  readonly address: string
}

/**
 * Builds the configuration file of a PgBouncer.
 *
 * @param monitor - The monitoring role, whose pool is kept at one server connection.
 * @param extra - Lines added to the `[pgbouncer]` section.
 * @returns The `pgbouncer.ini` text.
 */
function poolerConfiguration(monitor: Account, extra: readonly string[]): string {
  return [
    '[databases]',
    `app = host=${DATABASE_ALIAS} port=5432 dbname=app`,
    '',
    '[pgbouncer]',
    'listen_addr = 0.0.0.0',
    `listen_port = ${String(POOLER_PORT)}`,
    'unix_socket_dir =',
    'auth_type = scram-sha-256',
    'auth_file = /etc/pgbouncer/userlist.txt',
    'pool_mode = transaction',
    `default_pool_size = ${String(APPLICATION_POOL_SIZE)}`,
    'max_client_conn = 100',
    ...extra,
    '',
    '[users]',
    `${monitor.user} = pool_size=${String(MONITOR_POOL_SIZE)}`,
    ''
  ].join('\n')
}

/**
 * Starts a PgBouncer in front of the server.
 *
 * @param network - The network the server joined under {@link DATABASE_ALIAS}.
 * @param accounts - The roles allowed through, with their plain-text passwords.
 * @param monitor - The monitoring role.
 * @param extra - Lines added to the `[pgbouncer]` section.
 * @returns The running pooler.
 */
async function startPooler(
  network: StartedNetwork,
  accounts: readonly Account[],
  monitor: Account,
  extra: readonly string[] = []
): Promise<Pooler> {
  const userlist = accounts.map((account) => `"${account.user}" "${account.password}"`).join('\n')
  const container = await new GenericContainer(PGBOUNCER_IMAGE)
    .withNetwork(network)
    .withExposedPorts(POOLER_PORT)
    .withCopyContentToContainer([
      {
        content: poolerConfiguration(monitor, extra),
        target: '/etc/pgbouncer/pgbouncer.ini',
        mode: 0o644
      },
      { content: `${userlist}\n`, target: '/etc/pgbouncer/userlist.txt', mode: 0o644 }
    ])
    .withWaitStrategy(Wait.forLogMessage(/process up/))
    .start()
  return {
    container,
    host: container.getHost(),
    port: container.getMappedPort(POOLER_PORT),
    address: container.getIpAddress(network.getName())
  }
}

/**
 * Masks an IPv4 address the way the library does.
 *
 * @param address - A dotted address.
 * @returns The first three numbers and `x`.
 */
function maskOf(address: string): string {
  return `${address.split('.').slice(0, 3).join('.')}.x`
}

/**
 * Runs every common read and section once, and reports what each answered.
 *
 * @param admin - The admin service.
 * @returns A label and the status of each read, in order.
 */
async function statusesOf(admin: DatabaseAdminService): Promise<readonly string[]> {
  const bypass = { shouldBypassCache: true }
  const reads: readonly (readonly [string, Promise<{ status: string }>])[] = [
    ['store size', admin.getStoreSize(bypass)],
    ['datasets by size', admin.listDatasets({ ...bypass, sortBy: 'total_bytes' })],
    ['datasets by rows', admin.listDatasets({ ...bypass, sortBy: 'record_estimate' })],
    ['operations by total', admin.listSlowOperations({ ...bypass, sortBy: 'total_time' })],
    ['operations by mean', admin.listSlowOperations({ ...bypass, sortBy: 'mean_time' })],
    ['operations by calls', admin.listSlowOperations({ ...bypass, sortBy: 'calls' })],
    ['sessions', admin.getSessionsByState(bypass)],
    ['vacuum', admin.getEngineSection(POSTGRES_SECTIONS.vacuum, bypass)],
    ['buffer cache', admin.getEngineSection(POSTGRES_SECTIONS.bufferCache, bypass)],
    ['database activity', admin.getEngineSection(POSTGRES_SECTIONS.databaseActivity, bypass)],
    ['server', admin.getEngineSection(POSTGRES_SECTIONS.server, bypass)]
  ]
  const statuses: string[] = []
  for (const [label, read] of reads) {
    statuses.push(`${label}: ${(await read).status}`)
  }
  return statuses
}

/**
 * Waits for a statement of an application's admin sessions to be running on the server.
 *
 * @param fixture - The server and its superuser client.
 * @param applicationName - The admin sessions' `application_name`.
 * @param isSettled - Tells whether the read being watched has already finished.
 * @returns `true` when the statement was seen running, `false` when the read finished first.
 */
async function waitForRunningRead(
  fixture: AdminServer,
  applicationName: string,
  isSettled: () => boolean
): Promise<boolean> {
  const deadline = Date.now() + 5000
  while (!isSettled() && Date.now() < deadline) {
    const rows = await rowsOf(
      fixture,
      `SELECT 1 FROM pg_stat_activity
        WHERE application_name = $1 AND state = 'active' AND query LIKE '%pg_total_relation_size%'`,
      [applicationName]
    )
    if (rows.length > 0) {
      return true
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 10))
  }
  return false
}

describe('PostgreSQL 19 behind PgBouncer in transaction mode', () => {
  let network: StartedNetwork | undefined
  let fixture: AdminServer | undefined
  let pooler: Pooler | undefined
  let extraPooler: Pooler | undefined
  let tableCount = 0
  let directMs = 0

  /** Narrows the pooler a `beforeAll` started. */
  function requirePooler(): Pooler {
    if (pooler === undefined) {
      throw new Error('PgBouncer did not start')
    }
    return pooler
  }

  /** The adapter options that send an application through the pooler. */
  function through(target: Pooler): { host: string; port: number } {
    return { host: target.host, port: target.port }
  }

  beforeAll(async () => {
    network = await new Network().start()
    fixture = await startAdminServer(19, { network, networkAlias: DATABASE_ALIAS })
    const { server, superuser } = fixture
    await superuser.query('CREATE TABLE seeded (id integer PRIMARY KEY, note text)')
    await superuser.query(
      `INSERT INTO seeded SELECT g, 'row ' || g FROM generate_series(1, 200) AS g`
    )
    pooler = await startPooler(network, [server.superuser, server.monitor], server.monitor)
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    try {
      await pooler?.container.stop({ timeout: 1 })
      await extraPooler?.container.stop({ timeout: 1 })
    } finally {
      await fixture?.close()
      await network?.stop()
    }
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'answers every common read and section with the status it has directly',
    async () => {
      // Scenario: the same data is read by one application connected straight to the server and
      // one connected through PgBouncer; every read has the same status, and what a read returns
      // that does not change between two reads is equal.
      const { server } = requireFixture(fixture)
      const direct = await bootAdminApp(server)
      const pooled = await bootAdminApp(server, { adapter: through(requirePooler()) })
      try {
        const directStatuses = await statusesOf(direct.admin)
        const pooledStatuses = await statusesOf(pooled.admin)
        const bypass = { shouldBypassCache: true }
        const directServer = await direct.admin.getEngineSection(POSTGRES_SECTIONS.server, bypass)
        const pooledServer = await pooled.admin.getEngineSection(POSTGRES_SECTIONS.server, bypass)
        const directNames = dataOf(await direct.admin.listDatasets(bypass)).items.map(
          (item) => item.name
        )
        const pooledNames = dataOf(await pooled.admin.listDatasets(bypass)).items.map(
          (item) => item.name
        )

        expect(pooledStatuses).toEqual(directStatuses)
        expect(pooledStatuses.every((line) => line.endsWith(': ok'))).toBe(true)
        expect(dataOf(pooledServer)).toEqual(dataOf(directServer))
        expect(pooledNames).toEqual(directNames)
        expect(pooledNames).toContain('seeded')
        expect((await pooled.admin.describeConfig(bypass)).isReachable).toBe(true)
        expect((await pooled.admin.describeConfig(bypass)).adminAccess).toEqual(
          (await direct.admin.describeConfig(bypass)).adminAccess
        )
      } finally {
        await pooled.close()
        await direct.close()
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'reports the pooler server connections and its masked address in the sessions read',
    async () => {
      // Scenario: the application holds three transactions open through the pooler, which gives it
      // three server connections; the sessions read counts the pooler's connections, not the
      // application's clients, and groups them under the pooler's address, masked.
      const { server } = requireFixture(fixture)
      const target = requirePooler()
      const app = await bootAdminApp(server, { adapter: through(target) })
      const held = await Promise.all(
        Array.from({ length: HELD_TRANSACTIONS }, async () => {
          const client = await app.pool.connect()
          await client.query('BEGIN')
          await client.query('SELECT 1')
          return client
        })
      )
      try {
        await app.admin.getStoreSize({ shouldBypassCache: true })
        const measure = async (): Promise<number> =>
          (
            await rowsOf<{ address: string; sessions: number }>(
              requireFixture(fixture),
              `SELECT host(client_addr) AS address, count(*)::int AS sessions
                 FROM pg_stat_activity
                WHERE datname = current_database() AND client_addr IS NOT NULL
                GROUP BY 1`
            )
          )
            .filter((row) => maskOf(row.address) === maskOf(target.address))
            .reduce((sum, row) => sum + row.sessions, 0)
        const before = await measure()

        const sessions = dataOf(await app.admin.getSessionsByState({ shouldBypassCache: true }))
        const after = await measure()

        const group = sessions.byClient?.groups.find(
          (entry) => entry.address === maskOf(target.address)
        )
        recordFinding('sessions through PgBouncer', {
          poolerAddressMask: maskOf(target.address),
          groups: sessions.byClient?.groups,
          total: sessions.total,
          byState: sessions.byState
        })
        expect(before).toBeGreaterThanOrEqual(HELD_TRANSACTIONS + MONITOR_POOL_SIZE)
        expect(after).toBe(before)
        expect(group?.count).toBe(before)
        expect(sessions.byClient?.hasExactCounts).toBe(true)
        expect(
          sessions.byState.find((entry) => entry.state === 'idle_in_transaction')?.count
        ).toBeGreaterThanOrEqual(HELD_TRANSACTIONS)
        expect(JSON.stringify(sessions)).not.toContain(target.address)
      } finally {
        for (const client of held) {
          await client.query('ROLLBACK').catch(() => undefined)
          client.release()
        }
        await app.close()
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'keeps each application on its own transaction-local limit while sharing one server connection',
    async () => {
      // Scenario: the monitoring role's pool holds one server connection. Application A reads with
      // readTimeoutMs 100 and application B with the default 2000, the same slow dataset read at
      // once. A's read is cancelled at its limit; B's, which runs on the connection A used, takes
      // longer than 100 ms and completes: A's limit did not outlive A's transaction.
      const { server, superuser } = requireFixture(fixture)
      while (directMs < SLOW_READ_FLOOR_MS) {
        await superuser.query(
          `DO $$ BEGIN
             FOR i IN ${String(tableCount + 1)}..${String(tableCount + TABLES_PER_BATCH)} LOOP
               EXECUTE format('CREATE TABLE %I (id integer)', 'bulk_' || i);
             END LOOP;
           END $$`
        )
        tableCount += TABLES_PER_BATCH
        const startedAt = Date.now()
        await superuser.query(datasetsSql.DATASETS_BY_TOTAL_BYTES, [11])
        directMs = Date.now() - startedAt
      }
      recordFinding('catalog for the pooler limit test', {
        tables: tableCount,
        directReadMs: directMs
      })
      expect(directMs).toBeLessThan(SLOW_READ_CEILING_MS)

      const target = requirePooler()
      const apps: AdminApp[] = []
      try {
        const a = await bootAdminApp(server, {
          adapter: through(target),
          adminModule: { readTimeoutMs: 100 }
        })
        apps.push(a)
        const b = await bootAdminApp(server, { adapter: through(target) })
        apps.push(b)
        // Each admin pool holds a connection already, so A's 100 ms is spent on the read.
        await a.admin.getStoreSize({ shouldBypassCache: true })
        await b.admin.getStoreSize({ shouldBypassCache: true })
        let overlaps = 0

        for (let round = 0; round < ROUNDS; round += 1) {
          let isASettled = false
          const readA = a.admin
            .listDatasets({ shouldBypassCache: true })
            .then(
              (value) => ({ value, error: undefined }),
              (error: unknown) => ({ value: undefined, error })
            )
            .finally(() => {
              isASettled = true
            })
          if (
            await waitForRunningRead(
              requireFixture(fixture),
              `${a.applicationName}:admin`,
              () => isASettled
            )
          ) {
            overlaps += 1
          }
          const readB = b.admin.listDatasets({ shouldBypassCache: true })

          const [resultA, resultB] = await Promise.all([readA, readB])

          expect(resultA.error).toBeInstanceOf(DatabaseException)
          expect((resultA.error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
          expect(resultB.status).toBe('ok')
        }
        recordFinding('limit isolation through PgBouncer', {
          rounds: ROUNDS,
          roundsWhereAWasRunning: overlaps
        })
      } finally {
        for (const app of apps) {
          await app.close()
        }
      }
    },
    TEST_TIMEOUT_MS
  )

  describe('startup parameters sent by the pool', () => {
    it(
      "carries the admin pool's options startup parameter through, and the session default holds",
      async () => {
        // Scenario: the admin pool sends `-c default_transaction_read_only=on` as the `options`
        // startup parameter. A role with no setting of its own (the superuser) connects through
        // PgBouncer with the same parameter, and the session reads back `on`.
        const { server } = requireFixture(fixture)
        const target = requirePooler()
        const client = new Client({
          host: target.host,
          port: target.port,
          database: server.database,
          user: server.superuser.user,
          password: server.superuser.password,
          options: '-c default_transaction_read_only=on'
        })
        client.on('error', () => undefined)
        await client.connect()
        try {
          const shown = await client.query<{ default_transaction_read_only: string }>(
            'SHOW default_transaction_read_only'
          )

          recordFinding('options startup parameter through PgBouncer', shown.rows)
          expect(shown.rows).toEqual([{ default_transaction_read_only: 'on' }])
        } finally {
          await client.end()
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'is refused by a pooler that does not list statement_timeout in ignore_startup_parameters',
      async () => {
        // Scenario: statementTimeoutMs is a startup parameter of the application pool's
        // connections. PgBouncer tracks only a fixed list of startup parameters and, by default,
        // raises an error for any other one.
        const { server } = requireFixture(fixture)
        const app = await bootAdminApp(server, {
          adapter: { ...through(requirePooler()), statementTimeoutMs: 7000 },
          isLazy: true
        })
        try {
          const error = await app.pool.query('SELECT 1').then(
            () => undefined,
            (rejection: unknown) => rejection
          )

          recordFinding('statementTimeoutMs through PgBouncer by default', {
            message: error instanceof Error ? error.message : String(error)
          })
          expect(error).toBeInstanceOf(Error)
          expect((error as Error).message).toContain('statement_timeout')
        } finally {
          await app.close()
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'is accepted but not applied by a pooler that ignores it, while a direct connection applies it',
      async () => {
        // Scenario: with `ignore_startup_parameters = statement_timeout` the connection opens, and
        // the server connection it is given runs with the server's own statement_timeout, not the
        // 7000 ms the pool asked for; the same option applied to a direct connection is honoured.
        const { server } = requireFixture(fixture)
        extraPooler = await startPooler(
          requireNetwork(network),
          [server.superuser, server.monitor],
          server.monitor,
          ['ignore_startup_parameters = statement_timeout']
        )
        const direct = await bootAdminApp(server, { adapter: { statementTimeoutMs: 7000 } })
        const pooled = await bootAdminApp(server, {
          adapter: { ...through(extraPooler), statementTimeoutMs: 7000 }
        })
        try {
          const show = 'SHOW statement_timeout'
          const directValue = (await direct.pool.query<{ statement_timeout: string }>(show)).rows[0]
          const pooledValue = (await pooled.pool.query<{ statement_timeout: string }>(show)).rows[0]

          recordFinding('statementTimeoutMs through PgBouncer that ignores it', {
            direct: directValue?.statement_timeout,
            pooled: pooledValue?.statement_timeout
          })
          expect(directValue?.statement_timeout).toBe('7s')
          expect(pooledValue?.statement_timeout).toBe('0')
        } finally {
          await pooled.close()
          await direct.close()
        }
      },
      TEST_TIMEOUT_MS
    )
  })
})

/**
 * Narrows the network a `beforeAll` started.
 *
 * @param network - The network, or `undefined`.
 * @returns The network.
 */
function requireNetwork(network: StartedNetwork | undefined): StartedNetwork {
  if (network === undefined) {
    throw new Error('The network did not start')
  }
  return network
}
