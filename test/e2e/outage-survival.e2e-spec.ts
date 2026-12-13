/**
 * The process survives what a server does to it: idle connections that die with a restart, a
 * connection dropped in the middle of a ping or of an admin read, and a shutdown that starts while a
 * statement is still running. None of them may raise an uncaught exception or an unhandled
 * rejection, and the adapter must keep serving afterwards without being reopened.
 *
 * The check that nothing escapes is Jest's own: its runner listens on the real process and fails the
 * test that was running when an uncaught exception or an unhandled rejection arrives, whereas a
 * listener a test installs on `process` only sees the sandbox's copy and never fires.
 */
import { randomBytes } from 'node:crypto'

import { Test } from '@nestjs/testing'

import { BymaxDatabaseModule, DatabaseException, DatabaseService } from '@bymax-one/nest-database'
import { BymaxDatabaseAdminModule, DatabaseAdminService } from '@bymax-one/nest-database/admin'
import { postgresAdapter } from '@bymax-one/nest-database/postgres'

import { runSetup } from './support/admin-client'
import { bootService, rejectionOf } from './support/outage-support'
import { pollUntil } from './support/poll'
import { adapterOptions } from './support/postgres-adapter'
import { startPostgres } from './support/postgres-container'
import { startTcpProxy } from './support/tcp-proxy'

import type { BootedService } from './support/outage-support'
import type { PostgresServer } from './support/postgres-container'
import type { TcpProxy } from './support/tcp-proxy'
import type { TestingModule } from '@nestjs/testing'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one test may take, a server restart included. */
const TEST_TIMEOUT_MS = 120_000

/** The time a shutdown allows its connections before it destroys them. */
const CLOSE_DEADLINE_MS = 300

/** The idle connections a restart must find. */
const IDLE_CONNECTIONS = 3

/**
 * Builds a statement that keeps a backend busy and that no other test's statement equals.
 *
 * @returns A long-running statement text, unique to the call.
 */
function longStatement(): string {
  return `SELECT pg_sleep(30) AS "s${randomBytes(6).toString('hex')}"`
}

describe('the process survives the outages against PostgreSQL 19', () => {
  let started: PostgresServer | undefined
  let booted: BootedService | undefined
  let proxy: TcpProxy | undefined
  let proxied: TestingModule | undefined

  /**
   * Narrows the server `beforeAll` started.
   *
   * @returns The running server.
   */
  function server(): PostgresServer {
    if (started === undefined) {
      throw new Error('The PostgreSQL server did not start')
    }
    return started
  }

  /**
   * Narrows the proxy a scenario started.
   *
   * @returns The running proxy.
   */
  function theProxy(): TcpProxy {
    if (proxy === undefined) {
      throw new Error('The proxy did not start')
    }
    return proxy
  }

  /**
   * Waits until the server shows a backend running the statement.
   *
   * @param text - The statement text.
   * @returns Resolves once a backend other than the setup client runs it.
   */
  async function untilRunning(text: string): Promise<void> {
    await pollUntil('the statement to run on the server', async () => {
      const running = await runSetup(
        server(),
        "SELECT 1 FROM pg_stat_activity WHERE state = 'active' AND query = $1 AND pid <> pg_backend_pid()",
        [text]
      )
      return running.rowCount === 1
    })
  }

  /**
   * Boots a module with the database and admin modules around an adapter that reaches the server
   * through the proxy.
   *
   * @returns The service and the admin service.
   */
  async function bootProxied(): Promise<{
    readonly database: DatabaseService
    readonly admin: DatabaseAdminService
  }> {
    proxy = await startTcpProxy(server())
    proxied = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [
            {
              adapter: postgresAdapter(
                adapterOptions(server(), {
                  host: proxy.host,
                  port: proxy.port,
                  pool: { max: 2, acquireTimeoutMs: 5000 }
                })
              )
            }
          ]
        }),
        BymaxDatabaseAdminModule.forRoot({ readTimeoutMs: 5000 })
      ]
    }).compile()
    await proxied.init()
    return { database: proxied.get(DatabaseService), admin: proxied.get(DatabaseAdminService) }
  }

  beforeAll(async () => {
    started = await startPostgres(19)
  }, SUITE_SETUP_TIMEOUT_MS)

  afterEach(async () => {
    // An error that is about to escape needs a moment to do so while the test still owns it.
    await new Promise<void>((resolve) => setTimeout(resolve, 200))
    await booted?.moduleRef.close().catch(() => undefined)
    booted = undefined
    await proxied?.close().catch(() => undefined)
    proxied = undefined
    await proxy?.close()
    proxy = undefined
    await started?.startServer()
    await runSetup(
      server(),
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE $1 AND pid <> pg_backend_pid()',
      ['SELECT pg_sleep(30) AS%']
    )
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    await started?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'reports idle_error for every idle connection a restart kills and serves again afterwards',
    async () => {
      // Scenario: three connections idle in the pool, the server stops, then starts again.
      booted = await bootService(adapterOptions(server()))
      const { database, pool, events } = booted
      const clients = await Promise.all(
        Array.from({ length: IDLE_CONNECTIONS }, () => pool.connect())
      )
      for (const client of clients) {
        client.release()
      }
      const before = database.tallySnapshot().application.events.idle_error

      await server().stopServer()
      await pollUntil(
        'every idle connection to report its failure',
        () => events.filter((entry) => entry.event === 'idle_error').length >= IDLE_CONNECTIONS
      )
      await server().startServer()
      await database.ping()

      const reported = events.filter((entry) => entry.event === 'idle_error')
      expect(reported.length).toBeGreaterThanOrEqual(IDLE_CONNECTIONS)
      for (const entry of reported) {
        expect(entry.data).toHaveProperty('error')
      }
      expect(database.tallySnapshot().application.events.idle_error - before).toBe(reported.length)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'turns a connection dropped in the middle of a ping into database.unavailable',
    async () => {
      // Scenario: the ping's bytes are held at the proxy, so the connection is certainly mid-ping
      // when it is dropped.
      const { database } = await bootProxied()
      await database.ping()
      theProxy().hold()

      const pinging = rejectionOf(database.ping({ timeoutMs: 5000 }))
      await pollUntil('the ping to reach the proxy', () => theProxy().heldBytes() > 0)
      theProxy().drop()
      const error = await pinging

      expect(error).toBeInstanceOf(DatabaseException)
      expect(error).toMatchObject({ code: 'database.unavailable' })
      expect((error as DatabaseException).details).toMatchObject({ reason: 'connection_lost' })
      theProxy().release()
      await database.ping()
    },
    TEST_TIMEOUT_MS
  )

  it(
    'turns a connection dropped in the middle of an admin read into database.unavailable',
    async () => {
      // Scenario: the admin read's bytes are held at the proxy, then the connection is dropped.
      const { database, admin } = await bootProxied()
      await admin.listDatasets({ shouldBypassCache: true })
      theProxy().hold()

      const reading = rejectionOf(admin.listDatasets({ shouldBypassCache: true }))
      await pollUntil('the read to reach the proxy', () => theProxy().heldBytes() > 0)
      theProxy().drop()
      const error = await reading

      expect(error).toBeInstanceOf(DatabaseException)
      expect(error).toMatchObject({ code: 'database.unavailable' })
      expect((error as DatabaseException).details).toMatchObject({ reason: 'connection_lost' })
      theProxy().release()
      await admin.listDatasets({ shouldBypassCache: true })
      await database.ping()
    },
    TEST_TIMEOUT_MS
  )

  it(
    'closes with a statement in flight: the deadline destroys the connection and nothing escapes',
    async () => {
      // Scenario: a shutdown starts while a statement is still running on the server.
      booted = await bootService(adapterOptions(server()))
      const { adapter, pool } = booted
      await pool.query('SELECT 1')
      const text = longStatement()
      const running = rejectionOf(pool.query(text))
      await untilRunning(text)

      const result = await adapter.close({ deadlineMs: CLOSE_DEADLINE_MS })
      const error = await running

      expect(result.isGraceful).toBe(false)
      expect(result.destroyedConnections).toBeGreaterThanOrEqual(1)
      expect(error).toBeInstanceOf(Error)
      // The server notices the closed socket only when the statement ends (no
      // `client_connection_check_interval` is set), so the check is on the client's side.
      expect(pool.totalCount).toBe(0)
    },
    TEST_TIMEOUT_MS
  )
})
