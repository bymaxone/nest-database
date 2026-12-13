/**
 * The pool lifecycle against a real PostgreSQL server: the injected `pg.Pool`, the sessions the
 * library opens and closes, the order of the shutdown around an HTTP server, and a connection held
 * past the shutdown deadline.
 */
import { Controller, Get, Inject, Injectable } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BymaxDatabaseModule, DatabaseService } from '@bymax-one/nest-database'
import {
  InjectPostgresPool,
  postgresAdapter,
  providePostgresPool
} from '@bymax-one/nest-database/postgres'

import { runSetup } from './support/admin-client'
import { pollUntil } from './support/poll'
import { adapterOptions, uniqueApplicationName } from './support/postgres-adapter'
import { startPostgres } from './support/postgres-container'

import type { PostgresServer } from './support/postgres-container'
import type { DatabaseEventName } from '@bymax-one/nest-database'
import type { Pool } from '@bymax-one/nest-database/postgres'
import type { INestApplication } from '@nestjs/common'
import type { TestingModule } from '@nestjs/testing'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one test may take. */
const TEST_TIMEOUT_MS = 120_000

/** Where a route and the events write, in the order things happen. */
const ORDER = Symbol('E2E_ORDER')

/** One event the module reported. */
interface RecordedEvent {
  /** The event name. */
  readonly event: DatabaseEventName
  /** The event data. */
  readonly data: Readonly<Record<string, unknown>>
}

/** A consumer that receives the injected pool. */
@Injectable()
class PoolConsumer {
  /**
   * @param pool - The application pool of the default connection.
   */
  constructor(@InjectPostgresPool() readonly pool: Pool) {}
}

/** A route that keeps the server busy for a moment. */
@Controller()
class SleepController {
  /**
   * @param pool - The application pool.
   * @param order - The shared log.
   */
  constructor(
    @InjectPostgresPool() private readonly pool: Pool,
    @Inject(ORDER) private readonly order: string[]
  ) {}

  /**
   * Runs a half-second statement and answers.
   *
   * @returns A body the test can check.
   */
  @Get('sleep')
  async sleep(): Promise<{ readonly isDone: true }> {
    await this.pool.query('SELECT pg_sleep(0.5)')
    this.order.push('handler-done')
    return { isDone: true }
  }
}

/**
 * Builds the empty-argument read context of an admin read.
 *
 * @returns A read context with a generous deadline.
 */
function readContext(): { readonly timeoutMs: number; readonly signal: AbortSignal } {
  return { timeoutMs: 5000, signal: new AbortController().signal }
}

describe('the pool lifecycle against PostgreSQL 19', () => {
  let started: PostgresServer | undefined
  let moduleRef: TestingModule | undefined
  let app: INestApplication | undefined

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
   * Counts the server sessions that carry an application name of this run, as the superuser.
   *
   * @param name - The application name of the application pool; the admin pool adds `:admin`.
   * @returns How many sessions the server shows for the two names.
   */
  async function sessionsNamed(name: string): Promise<number> {
    const result = await runSetup<{ count: string }>(
      server(),
      'SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name IN ($1::text, $1::text || $2::text)',
      [name, ':admin']
    )
    return Number(result.rows[0]?.count)
  }

  beforeAll(async () => {
    started = await startPostgres(19)
  }, SUITE_SETUP_TIMEOUT_MS)

  afterEach(async () => {
    await app?.close().catch(() => undefined)
    await moduleRef?.close().catch(() => undefined)
    app = undefined
    moduleRef = undefined
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    await started?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'injects the adapter pool, answers through it, and leaves no session after close',
    async () => {
      // Scenario: the pool a provider receives is the handle; its sessions and the admin pool's are
      // visible while the application runs and gone after it closed.
      const name = uniqueApplicationName()
      const adapter = postgresAdapter(adapterOptions(server(), { applicationName: name }))
      const closeSpy = jest.spyOn(adapter, 'close')
      moduleRef = await Test.createTestingModule({
        imports: [BymaxDatabaseModule.forRoot({ connections: [{ adapter }] })],
        providers: [providePostgresPool(), PoolConsumer]
      }).compile()
      await moduleRef.init()
      const database = moduleRef.get(DatabaseService)
      const consumer = moduleRef.get(PoolConsumer)

      expect(consumer.pool).toBe(database.handle())
      const answer = await consumer.pool.query<{ one: number }>('SELECT 1 AS one')
      expect(answer.rows[0]?.one).toBe(1)
      await database.ping()
      await database.adapter().admin().readServerVersion(readContext())
      expect(await sessionsNamed(name)).toBeGreaterThanOrEqual(2)
      const names = await runSetup<{ application_name: string }>(
        server(),
        'SELECT DISTINCT application_name FROM pg_stat_activity WHERE application_name IN ($1::text, $1::text || $2::text) ORDER BY 1',
        [name, ':admin']
      )
      expect(names.rows.map((row) => row.application_name)).toStrictEqual([name, `${name}:admin`])

      await moduleRef.close()

      expect(closeSpy).toHaveBeenCalledTimes(1)
      await pollUntil('the sessions of the closed module to leave the server', async () => {
        return (await sessionsNamed(name)) === 0
      })
    },
    TEST_TIMEOUT_MS
  )

  it(
    'finishes a request in flight and closes the pools after the HTTP server',
    async () => {
      // Scenario: app.close() waits for the running request; the pools close only after it.
      const order: string[] = []
      const name = uniqueApplicationName()
      moduleRef = await Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [
              { adapter: postgresAdapter(adapterOptions(server(), { applicationName: name })) }
            ],
            events: {
              onEvent: (event) => {
                if (event === 'closing' || event === 'closed') {
                  order.push(`event:${event}`)
                }
              }
            }
          })
        ],
        providers: [providePostgresPool(), { provide: ORDER, useValue: order }],
        controllers: [SleepController]
      }).compile()
      app = moduleRef.createNestApplication()
      await app.init()
      await app.listen(0, '127.0.0.1')
      const url = await app.getUrl()

      const response = fetch(`${url}/sleep`)
      await pollUntil('the half-second statement to reach the server', async () => {
        const running = await runSetup(
          server(),
          "SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND state = 'active' AND query LIKE '%pg_sleep%'",
          [name]
        )
        return running.rowCount === 1
      })
      await app.close()
      app = undefined

      const settled = await response
      expect(settled.status).toBe(200)
      expect(await settled.json()).toStrictEqual({ isDone: true })
      expect(order).toStrictEqual(['handler-done', 'event:closing', 'event:closed'])
    },
    TEST_TIMEOUT_MS
  )

  it(
    'closes the connections in reverse declaration order',
    async () => {
      // Scenario: two connections are declared first, second; they close second, first.
      const events: RecordedEvent[] = []
      moduleRef = await Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [
              { name: 'first', adapter: postgresAdapter(adapterOptions(server())) },
              { name: 'second', adapter: postgresAdapter(adapterOptions(server())) }
            ],
            events: { onEvent: (event, data) => events.push({ event, data }) }
          })
        ]
      }).compile()
      await moduleRef.init()

      await moduleRef.close()
      moduleRef = undefined

      const shutdown = events
        .filter((entry) => entry.event === 'closing' || entry.event === 'closed')
        .map((entry) => `${entry.event}:${String(entry.data.connection)}`)
      expect(shutdown).toStrictEqual([
        'closing:second',
        'closed:second',
        'closing:first',
        'closed:first'
      ])
    },
    TEST_TIMEOUT_MS
  )

  it(
    'destroys a connection held past the deadline and reports it',
    async () => {
      // Scenario: a client the application never releases is destroyed at shutdownTimeoutMs and the
      // count is reported; shutdown completes and the server shows the session gone.
      const events: RecordedEvent[] = []
      moduleRef = await Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [{ adapter: postgresAdapter(adapterOptions(server())) }],
            shutdownTimeoutMs: 300,
            events: { onEvent: (event, data) => events.push({ event, data }) }
          })
        ]
      }).compile()
      await moduleRef.init()
      const pool = moduleRef.get(DatabaseService).handle<Pool>()
      const held = await pool.connect()
      // The pool removes its own listener while a client is checked out; the library destroys this
      // client at the deadline, and the driver may report it.
      held.on('error', () => undefined)
      const backend = await held.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      const pid = backend.rows[0]?.pid

      await moduleRef.close()
      moduleRef = undefined

      const timeout = events.find((entry) => entry.event === 'shutdown_timeout')
      expect(timeout?.data.destroyedConnections).toBe(1)
      await pollUntil('the destroyed session to leave the server', async () => {
        const rows = await runSetup(server(), 'SELECT 1 FROM pg_stat_activity WHERE pid = $1', [
          pid
        ])
        return rows.rowCount === 0
      })
    },
    TEST_TIMEOUT_MS
  )
})
