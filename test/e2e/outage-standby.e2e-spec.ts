/**
 * What a hot standby does to a client: it refuses a write with SQLSTATE 25006, and it cancels a read
 * that conflicts with recovery. The first is an outage the adapter classifies as `read_only`; the
 * second is neither an outage nor a timeout, so the admin service reports `admin_read_failed`.
 */

import { Test } from '@nestjs/testing'
import { Client } from 'pg'
import { Network } from 'testcontainers'

import { BymaxDatabaseModule, DatabaseException, DatabaseService } from '@bymax-one/nest-database'
import { BymaxDatabaseAdminModule, DatabaseAdminService } from '@bymax-one/nest-database/admin'
import { postgresAdapter } from '@bymax-one/nest-database/postgres'

import { runSetup } from './support/admin-client'
import { DRIVER_MESSAGES } from './support/driver-messages'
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
import { startStandby } from './support/postgres-standby'

import type { PostgresMajor } from './support/images'
import type { BootedService } from './support/outage-support'
import type { PostgresServer } from './support/postgres-container'
import type { PostgresStandby } from './support/postgres-standby'
import type { TestingModule } from '@nestjs/testing'
import type { StartedNetwork } from 'testcontainers'

/** Pulling images and taking a base backup are slow. */
const SUITE_SETUP_TIMEOUT_MS = 360_000

/** The most one test may take. */
const TEST_TIMEOUT_MS = 120_000

/**
 * How long the standby lets a conflicting read run before it cancels it. It must be shorter than
 * the admin read's `lock_timeout` (at most one second), or a read blocked on a lock ends with
 * `55P03` before the standby cancels it.
 */
const STANDBY_DELAY = '100ms'

/** The admin read's time limit; it must outlast the standby's delay for the standby to cancel. */
const ADMIN_READ_TIMEOUT_MS = 20_000

/** The primary's name on the Docker network. */
const PRIMARY_ALIAS = 'primary'

describe.each<PostgresMajor>([15, 19])('a hot standby of PostgreSQL %i', (major) => {
  let network: StartedNetwork | undefined
  let primary: PostgresServer | undefined
  let standby: PostgresStandby | undefined
  let booted: BootedService | undefined
  let adminModule: TestingModule | undefined
  let primarySessions: Client[] = []

  /**
   * Narrows the primary `beforeAll` started.
   *
   * @returns The running primary.
   */
  function theHost(): PostgresServer {
    if (primary === undefined) {
      throw new Error('The primary did not start')
    }
    return primary
  }

  /**
   * Narrows the standby `beforeAll` started.
   *
   * @returns The running standby.
   */
  function theStandby(): PostgresStandby {
    if (standby === undefined) {
      throw new Error('The standby did not start')
    }
    return standby
  }

  /**
   * Adapter options that reach the standby with the primary's credentials.
   *
   * @returns The options.
   */
  function standbyOptions(): ReturnType<typeof adapterOptions> {
    return adapterOptions(theHost(), { host: theStandby().host, port: theStandby().port })
  }

  /**
   * Creates the tables of a conflict on the primary and waits for the standby to hold them.
   *
   * @returns Resolves when the standby replayed them.
   */
  async function seedTables(): Promise<void> {
    await runSetup(theHost(), 'DROP TABLE IF EXISTS conflict_rows, conflict_lock')
    await runSetup(
      theHost(),
      'CREATE TABLE conflict_rows AS SELECT g AS id FROM generate_series(1, 2000) AS g'
    )
    await runSetup(theHost(), 'CREATE TABLE conflict_lock (id integer)')
    await theStandby().waitUntilCaughtUp()
  }

  /**
   * Opens a session on the primary that the test closes after the scenario.
   *
   * @returns The connected session.
   */
  async function openPrimarySession(): Promise<Client> {
    const session = new Client({
      host: theHost().host,
      port: theHost().port,
      user: theHost().superuser.user,
      password: theHost().superuser.password,
      database: theHost().database
    })
    await session.connect()
    primarySessions = [...primarySessions, session]
    return session
  }

  /**
   * Removes the rows a standby read still sees and vacuums them away on the primary.
   *
   * @returns Resolves when the primary has done both.
   */
  async function removeRowsOnPrimary(): Promise<void> {
    await runSetup(theHost(), 'DELETE FROM conflict_rows')
    await runSetup(theHost(), 'VACUUM conflict_rows')
  }

  beforeAll(async () => {
    network = await new Network().start()
    primary = await startPostgres(major, { network, networkAlias: PRIMARY_ALIAS })
    standby = await startStandby(primary, network, {
      max_standby_streaming_delay: STANDBY_DELAY,
      hot_standby_feedback: 'off'
    })
  }, SUITE_SETUP_TIMEOUT_MS)

  afterEach(async () => {
    await Promise.all(primarySessions.map((session) => session.end().catch(() => undefined)))
    primarySessions = []
    await adminModule?.close().catch(() => undefined)
    adminModule = undefined
    await booted?.moduleRef.close().catch(() => undefined)
    booted = undefined
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    try {
      await standby?.close()
    } finally {
      try {
        await primary?.close()
      } finally {
        await network?.stop()
      }
    }
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'refuses a write with 25006, which the adapter classifies as read_only',
    async () => {
      booted = await bootService(standbyOptions())

      const error = await rejectionOf(booted.pool.query('CREATE TABLE refused_write (id integer)'))

      expect(codeOf(error)).toBe('25006')
      expectOutage(booted, error, 'read_only', [theStandby().host, String(theStandby().port)])
    },
    TEST_TIMEOUT_MS
  )

  it(
    'ends the session of an idle transaction whose snapshot conflicts with recovery',
    async () => {
      // Scenario: a transaction holds an old snapshot on the standby and sits idle while the primary
      // removes the rows it could still read; the standby cannot cancel a statement, so it ends the
      // session, and the client sees a connection error with the conflict's SQLSTATE.
      await seedTables()
      booted = await bootService(standbyOptions())
      const client = await booted.pool.connect()
      const raised: unknown[] = []
      client.on('error', (error) => raised.push(error))
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
        await client.query('SELECT count(*) FROM conflict_rows')
        await removeRowsOnPrimary()
        await pollUntil('the standby to end the session', () => raised.length > 0)

        const next = await rejectionOf(client.query('SELECT count(*) FROM conflict_rows'))

        expect(codeOf(raised[0])).toBe('40001')
        expectNotAnOutage(booted, raised[0])
        expect(messageOf(next)).toBe(DRIVER_MESSAGES.clientNotQueryable)
        expectOutage(booted, next, 'connection_lost', [theStandby().host])
      } finally {
        client.release(true)
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'maps a recovery conflict that cancels an admin read to database.admin_read_failed',
    async () => {
      // Scenario: the primary holds an exclusive lock on one table and the standby replays it, so the
      // admin reader blocks on that table's size while its snapshot is old; the primary then commits
      // a delete and vacuums the rows away, and the standby cancels the blocked reader.
      await seedTables()
      // The deleting transaction takes its transaction id before the locking one, so that when it
      // commits, the rows it deleted are older than everything still open on the primary and a
      // vacuum may remove them while the lock is still held.
      const deleter = await openPrimarySession()
      await deleter.query('BEGIN')
      await deleter.query('DELETE FROM conflict_rows')
      const locker = await openPrimarySession()
      await locker.query('BEGIN')
      await locker.query('LOCK TABLE conflict_lock IN ACCESS EXCLUSIVE MODE')
      await pollUntil('the standby to hold the replayed lock', async () => {
        const held = await runSetup(
          theStandby(),
          "SELECT 1 FROM pg_locks WHERE locktype = 'relation' AND mode = 'AccessExclusiveLock' AND relation = 'conflict_lock'::regclass"
        )
        return held.rowCount === 1
      })
      adminModule = await Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [{ adapter: postgresAdapter(standbyOptions()) }]
          }),
          BymaxDatabaseAdminModule.forRoot({ readTimeoutMs: ADMIN_READ_TIMEOUT_MS })
        ]
      }).compile()
      await adminModule.init()
      const admin = adminModule.get(DatabaseAdminService)
      const database = adminModule.get(DatabaseService)

      const reading = rejectionOf(admin.listDatasets({ shouldBypassCache: true }))
      await pollUntil('the admin read to wait for the replayed lock', async () => {
        const waiting = await runSetup(
          theStandby(),
          "SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%pg_total_relation_size%' AND pid <> pg_backend_pid()"
        )
        return (waiting.rowCount ?? 0) >= 1
      })
      await deleter.query('COMMIT')
      await runSetup(theHost(), 'VACUUM conflict_rows')
      const error = await reading

      expect(error).toBeInstanceOf(DatabaseException)
      expect(error).toMatchObject({ code: 'database.admin_read_failed' })
      const cause: unknown = (error as DatabaseException).cause
      expect(codeOf(cause)).toBe('40001')
      expect(database.adapter().classifyError(cause)).toBeNull()
      expect(database.toUnavailable(cause)).toBeNull()
      expect(codeOf(cause)).not.toBe('57014')
      expect(codeOf(cause)).not.toBe('55P03')
    },
    TEST_TIMEOUT_MS
  )
})
