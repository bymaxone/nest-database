/**
 * Every outage reason a container can produce, against a real PostgreSQL server and the real `pg`
 * driver: each reason is produced for real, classified by the adapter, translated by the service
 * and checked for secrets; the errors the adapter deliberately leaves alone stay `null`; and every
 * driver message the classifier matches by equality is produced by the driver itself.
 */
import { randomBytes } from 'node:crypto'

import { Client } from 'pg'

import * as library from '../../src/postgres/driver-messages'
import { runSetup } from './support/admin-client'
import { classifyMessages, DRIVER_MESSAGES } from './support/driver-messages'
import {
  bootService,
  codeOf,
  expectNotAnOutage,
  expectOutage,
  messageOf,
  rejectionOf
} from './support/outage-support'
import { pollUntil } from './support/poll'
import { adapterOptions } from './support/postgres-adapter'
import { startPostgres } from './support/postgres-container'
import { pickClosedPort } from './support/postgres-harness'

import type { BootedService } from './support/outage-support'
import type { PostgresServer } from './support/postgres-container'
import type { PostgresAdapterOptions } from '@bymax-one/nest-database/postgres'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one test may take, a server restart included. */
const TEST_TIMEOUT_MS = 120_000

/** The beginning of every statement that keeps a backend busy until it is cancelled. */
const LONG_STATEMENT_PREFIX = 'SELECT pg_sleep(30) AS '

/**
 * Builds a statement that keeps a backend busy and that no other test's statement equals, so that
 * the server's session list tells it from a backend an earlier test left sleeping.
 *
 * @returns A long-running statement text, unique to the call.
 */
function longStatement(): string {
  return `${LONG_STATEMENT_PREFIX}"s${randomBytes(6).toString('hex')}"`
}

/** The messages the driver produced in this run, by scenario. */
const produced = new Map<string, string>()

describe('every outage reason against PostgreSQL 19', () => {
  let started: PostgresServer | undefined
  let booted: BootedService | undefined
  let closedPort = 0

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
   * Boots a module around an adapter for the test, closing the previous one.
   *
   * @param options - Adapter options replacing the defaults.
   * @returns The booted service.
   */
  async function boot(options: Partial<PostgresAdapterOptions> = {}): Promise<BootedService> {
    booted = await bootService(adapterOptions(server(), options))
    return booted
  }

  /**
   * Reads what an in-flight statement needs: waits until it is running on the server.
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
   * Notes the message a scenario produced.
   *
   * @param scenario - The scenario's name.
   * @param error - The error the driver raised.
   */
  function note(scenario: string, error: unknown): void {
    produced.set(scenario, messageOf(error))
  }

  beforeAll(async () => {
    started = await startPostgres(19)
    closedPort = await pickClosedPort()
  }, SUITE_SETUP_TIMEOUT_MS)

  afterEach(async () => {
    await booted?.moduleRef.close().catch(() => undefined)
    booted = undefined
    // A scenario that paused, stopped or killed the server leaves it running for the next one.
    await started?.unpause()
    await started?.startServer()
    // A client that ended while its statement ran leaves the backend sleeping until it is done.
    await runSetup(
      server(),
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE $1 AND pid <> pg_backend_pid()',
      [`${LONG_STATEMENT_PREFIX}%`]
    )
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    await started?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  describe('unreachable', () => {
    it(
      'classifies a closed port (ECONNREFUSED)',
      async () => {
        const service = await boot({ host: '127.0.0.1', port: closedPort })

        const error = await rejectionOf(service.pool.connect())

        expect(codeOf(error)).toBe('ECONNREFUSED')
        expectOutage(service, error, 'unreachable', ['127.0.0.1', String(closedPort)])
      },
      TEST_TIMEOUT_MS
    )

    it(
      'classifies a name that does not resolve (ENOTFOUND, or EAI_AGAIN where the resolver says so)',
      async () => {
        const service = await boot({ host: 'nonexistent.invalid' })

        const error = await rejectionOf(service.pool.connect())

        expect(['ENOTFOUND', 'EAI_AGAIN']).toContain(codeOf(error))
        expectOutage(service, error, 'unreachable', ['nonexistent.invalid'])
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('timeout', () => {
    it(
      'classifies a paused server as a connection timeout through the pool',
      async () => {
        const service = await boot({ pool: { max: 2, acquireTimeoutMs: 500 } })
        await server().pause()

        const error = await rejectionOf(service.pool.connect())

        note('pool-connection-timeout', error)
        expect(messageOf(error)).toBe(DRIVER_MESSAGES.connectionTimeoutTerminated)
        expectOutage(service, error, 'timeout', [server().host, String(server().port)])
      },
      TEST_TIMEOUT_MS
    )

    it(
      'classifies the connect timeout of a bare client',
      async () => {
        const service = await boot()
        const client = new Client({
          host: server().host,
          port: server().port,
          user: server().superuser.user,
          password: server().superuser.password,
          database: server().database,
          connectionTimeoutMillis: 500
        })
        await server().pause()

        const error = await rejectionOf(client.connect())

        note('client-connect-timeout', error)
        expect(messageOf(error)).toBe(DRIVER_MESSAGES.clientConnectTimeout)
        expectOutage(service, error, 'timeout', [server().host, String(server().port)])
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('pool_exhausted', () => {
    it(
      'classifies a checkout refused while the only connection is held',
      async () => {
        const service = await boot({ pool: { max: 1, acquireTimeoutMs: 200 } })
        const held = await service.pool.connect()
        try {
          const error = await rejectionOf(service.pool.connect())

          note('pool-wait-timeout', error)
          expect(messageOf(error)).toBe(DRIVER_MESSAGES.poolWaitTimeout)
          expectOutage(service, error, 'pool_exhausted', [server().host])
        } finally {
          held.release()
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('connection_lost', () => {
    it(
      'classifies a query running when the server process is killed',
      async () => {
        const service = await boot()
        await service.pool.query('SELECT 1')
        const text = longStatement()
        const running = rejectionOf(service.pool.query(text))
        await untilRunning(text)

        await server().killServer()
        const error = await running

        note('killed-in-flight', error)
        expect(messageOf(error)).toBe(DRIVER_MESSAGES.connectionTerminatedUnexpectedly)
        expectOutage(service, error, 'connection_lost', [server().host, String(server().port)])
      },
      TEST_TIMEOUT_MS
    )

    it(
      'classifies a client used after its backend was terminated while it was held',
      async () => {
        const service = await boot()
        const client = await service.pool.connect()
        const raised: unknown[] = []
        client.on('error', (error) => raised.push(error))
        const backend = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
        await runSetup(server(), 'SELECT pg_terminate_backend($1::integer)', [backend.rows[0]?.pid])
        await pollUntil('the client to report the lost connection', () => raised.length > 0)

        const error = await rejectionOf(client.query('SELECT 1'))

        client.release(true)
        note('held-after-terminate', error)
        expect(messageOf(error)).toBe(DRIVER_MESSAGES.clientNotQueryable)
        expectOutage(service, error, 'connection_lost', [server().host])
        expect(codeOf(raised[0])).toBe('57P01')
      },
      TEST_TIMEOUT_MS
    )

    it(
      'classifies a query that the client ends while it runs',
      async () => {
        const service = await boot()
        const client = new Client({
          host: server().host,
          port: server().port,
          user: server().superuser.user,
          password: server().superuser.password,
          database: server().database
        })
        await client.connect()
        const text = longStatement()
        const running = rejectionOf(client.query(text))
        await untilRunning(text)

        await client.end()
        const error = await running

        note('ended-in-flight', error)
        expect(messageOf(error)).toBe(DRIVER_MESSAGES.connectionTerminated)
        expectOutage(service, error, 'connection_lost', [server().host])
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('server_unavailable', () => {
    it(
      'classifies 57P01 when the superuser terminates a running query',
      async () => {
        const service = await boot()
        const client = await service.pool.connect()
        client.on('error', () => undefined)
        const backend = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
        const text = longStatement()
        const running = rejectionOf(client.query(text))
        await untilRunning(text)

        await runSetup(server(), 'SELECT pg_terminate_backend($1::integer)', [backend.rows[0]?.pid])
        const error = await running
        client.release(true)

        expect(codeOf(error)).toBe('57P01')
        expectOutage(service, error, 'server_unavailable', [server().host])
      },
      TEST_TIMEOUT_MS
    )

    it(
      'classifies 57P01 when the server is stopped with a query running',
      async () => {
        const service = await boot()
        await service.pool.query('SELECT 1')
        const text = longStatement()
        const running = rejectionOf(service.pool.query(text))
        await untilRunning(text)

        await server().stopServer()
        const error = await running

        expect(codeOf(error)).toBe('57P01')
        expectOutage(service, error, 'server_unavailable', [server().host])
      },
      TEST_TIMEOUT_MS
    )

    it(
      'classifies 57P03 for a connection made while the server recovers from a crash',
      async () => {
        // Scenario: a server killed with a long stretch of unflushed work replays it on the next
        // start, and refuses clients with 57P03 until it is consistent; the window lasts seconds.
        const service = await boot()
        await runSetup(
          server(),
          'CREATE TABLE recovery_load AS SELECT g AS id, repeat(md5(g::text), 4) AS pad FROM generate_series(1, 1500000) AS g'
        )
        await runSetup(server(), 'CHECKPOINT')
        await runSetup(server(), 'UPDATE recovery_load SET pad = pad || $1::text', ['x'])
        await server().killServer()
        const restarting = server().startServer()

        let refusal: unknown
        await pollUntil(
          'a connection refused with 57P03',
          async () => {
            const client = new Client({
              host: server().host,
              port: server().port,
              user: server().superuser.user,
              password: server().superuser.password,
              database: server().database,
              connectionTimeoutMillis: 2000
            })
            client.on('error', () => undefined)
            try {
              await client.connect()
              await client.end()
              return false
            } catch (error) {
              refusal = error
              return codeOf(error) === '57P03'
            }
          },
          30_000
        )
        await restarting

        expectOutage(service, refusal, 'server_unavailable', [server().host])
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('closed', () => {
    it(
      'classifies a query on a pool that was ended',
      async () => {
        const service = await boot()
        const { pool } = service
        await service.adapter.close({ deadlineMs: 1000 })

        const error = await rejectionOf(pool.query('SELECT 1'))

        note('pool-ended', error)
        expect(messageOf(error)).toBe(DRIVER_MESSAGES.poolEnded)
        expectOutage(service, error, 'closed', [server().host])
      },
      TEST_TIMEOUT_MS
    )

    it(
      'classifies a query on a client that was ended',
      async () => {
        const service = await boot()
        const client = new Client({
          host: server().host,
          port: server().port,
          user: server().superuser.user,
          password: server().superuser.password,
          database: server().database
        })
        await client.connect()
        await client.end()

        const error = await rejectionOf(client.query('SELECT 1'))

        note('client-ended', error)
        expect(messageOf(error)).toBe(DRIVER_MESSAGES.clientClosed)
        expectOutage(service, error, 'closed', [server().host])
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('errors the adapter deliberately leaves alone', () => {
    it(
      '57014: a statement cancelled by its own time limit',
      async () => {
        const service = await boot()
        const client = await service.pool.connect()
        try {
          await client.query('SET statement_timeout = 100')

          const error = await rejectionOf(client.query(longStatement()))

          expect(codeOf(error)).toBe('57014')
          expectNotAnOutage(service, error)
        } finally {
          client.release()
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      '28P01: a wrong password',
      async () => {
        const service = await boot({ password: 'not-the-password' })

        const error = await rejectionOf(service.pool.connect())

        expect(codeOf(error)).toBe('28P01')
        expectOutage(service, error, 'authentication_failed', [
          server().superuser.user,
          'not-the-password',
          server().database
        ])
      },
      TEST_TIMEOUT_MS
    )

    it(
      '3D000: a database that does not exist',
      async () => {
        const service = await boot({ database: 'no_such_database' })

        const error = await rejectionOf(service.pool.connect())

        expect(codeOf(error)).toBe('3D000')
        expectOutage(service, error, 'store_not_found', [
          'no_such_database',
          server().superuser.user
        ])
      },
      TEST_TIMEOUT_MS
    )

    it(
      '42501: a role without the privilege to read a table',
      async () => {
        const password = randomBytes(18).toString('hex')
        await runSetup(server(), `CREATE ROLE unprivileged LOGIN PASSWORD '${password}'`)
        await runSetup(server(), 'CREATE TABLE privileged_table (id integer)')
        const service = await boot({ user: 'unprivileged', password })

        const error = await rejectionOf(service.pool.query('SELECT id FROM privileged_table'))

        expect(codeOf(error)).toBe('42501')
        expectNotAnOutage(service, error)
      },
      TEST_TIMEOUT_MS
    )

    it(
      '42601: a syntax error',
      async () => {
        const service = await boot()

        const error = await rejectionOf(service.pool.query('SELEC 1'))

        expect(codeOf(error)).toBe('42601')
        expectNotAnOutage(service, error)
      },
      TEST_TIMEOUT_MS
    )
  })

  it('has produced every driver message the classifier matches by equality', () => {
    // Scenario: each message of the classifier's table came out of the real driver, by equality.
    expect(classifyMessages([...produced.values()])).toStrictEqual({ missing: [] })
    // And the classifier's own table holds those messages and no others.
    expect(new Set(Object.values(library))).toStrictEqual(new Set(Object.values(DRIVER_MESSAGES)))
  })
})
