/**
 * The guarantees of the admin surface, proved against PostgreSQL 15 and 19 with statement logging
 * on: it sends only its constants, its cache saves server reads, a hostile parameter never reaches
 * the server, the two pools keep their budgets apart, the server's time limits end a slow read,
 * and a role that cannot write runs the whole API while a planted write is refused.
 *
 * The server is the witness: what the library sent is read from the server's own log.
 */
import { randomBytes } from 'node:crypto'

import { Pool } from 'pg'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'
import { POSTGRES_SECTIONS } from '@bymax-one/nest-database/postgres'

import { runInReadEnvelope } from '../../../src/postgres/read-envelope'
import * as adminAccessSql from '../../../src/postgres/sql/admin-access.sql'
import * as datasetsSql from '../../../src/postgres/sql/datasets.sql'
import * as pingSql from '../../../src/postgres/sql/ping.sql'
import * as readEnvelopeSql from '../../../src/postgres/sql/read-envelope.sql'
import * as sectionsSql from '../../../src/postgres/sql/sections.sql'
import * as serverVersionSql from '../../../src/postgres/sql/server-version.sql'
import * as sessionsSql from '../../../src/postgres/sql/sessions.sql'
import * as slowOperationsSql from '../../../src/postgres/sql/slow-operations.sql'
import * as storeSizeSql from '../../../src/postgres/sql/store-size.sql'
import { POSTGRES_MAJORS } from '../support/images'
import { pollUntil } from '../support/poll'
import {
  SUITE_SETUP_TIMEOUT_MS,
  TEST_TIMEOUT_MS,
  bootAdminApp,
  connectAs,
  createPlainRole,
  dataOf,
  dropRole,
  recordFinding,
  requireApp,
  requireFixture,
  rowsOf,
  scalarOf,
  startAdminServer,
  uniqueName
} from './admin-fixture'
import {
  LOGGING_SETTINGS,
  markLog,
  normaliseStatement,
  readEntries,
  readRawLines,
  readServerStatements
} from './server-log'

import type { AdminApp, AdminServer } from './admin-fixture'
import type { DatabaseAdminService } from '@bymax-one/nest-database/admin'

/** The most application connections the booted application opens. */
const APPLICATION_POOL_MAX = 5

/** The admin pool's default number of connections. */
const ADMIN_POOL_MAX = 2

/** How long the cache keeps a result in the cache test, in milliseconds. */
const CACHE_TTL_MS = 2000

/** The shortest read limit the library allows, in milliseconds. */
const SHORTEST_READ_TIMEOUT_MS = 100

/** A catalog is grown until a dataset read takes at least this long, in milliseconds. */
const SLOW_READ_FLOOR_MS = 400

/** The most tables the catalog may be grown to, so a fast machine cannot loop for ever. */
const MAX_TABLES = 60_000

/** How many tables one batch creates. */
const TABLES_PER_BATCH = 500

/** The sentinel pattern the second application adds; it must reach no statement, no parameter. */
const SENTINEL_PATTERN = 'zq_sentinel_pattern'

/**
 * Pauses.
 *
 * @param milliseconds - How long.
 * @returns Resolves after the delay.
 */
function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

/**
 * Reads the code of a rejection.
 *
 * @param error - Whatever a promise rejected with.
 * @returns The `code` of a library exception.
 */
function codeOfRejection(error: unknown): unknown {
  if (!(error instanceof DatabaseException)) {
    throw new Error(`Expected a DatabaseException, got ${String(error)}`)
  }
  return error.code
}

/**
 * Converts a value of a hostile type into the parameter type a call declares.
 *
 * @param value - What a hostile caller passes.
 * @returns The same value, typed as the parameter object.
 */
function hostileParams(value: Record<string, unknown>): never {
  return value as never
}

/**
 * Collects every statement constant of the PostgreSQL adapter.
 *
 * @param quotedSchema - The schema that holds `pg_stat_statements`, as the server quotes it.
 * @returns The whitespace-normalised texts, `{schema}` completed.
 */
function allowedStatements(quotedSchema: string): Set<string> {
  const modules: readonly Record<string, unknown>[] = [
    adminAccessSql,
    datasetsSql,
    pingSql,
    readEnvelopeSql,
    sectionsSql,
    serverVersionSql,
    sessionsSql,
    slowOperationsSql,
    storeSizeSql
  ]
  const texts: string[] = []
  for (const module of modules) {
    for (const value of Object.values(module)) {
      if (typeof value === 'string') {
        texts.push(value)
      } else if (typeof value === 'object' && value !== null) {
        texts.push(
          ...Object.values(value).filter((member): member is string => typeof member === 'string')
        )
      }
    }
  }
  return new Set(
    texts.map((text) =>
      normaliseStatement(slowOperationsSql.completeWithSchema(text, quotedSchema))
    )
  )
}

/**
 * Runs every public read of the admin service and every section once, bypassing the cache.
 *
 * @param admin - The admin service.
 * @returns The envelopes and the configuration, in the order they were read.
 */
async function runWholeApi(admin: DatabaseAdminService): Promise<readonly { status: string }[]> {
  const bypass = { shouldBypassCache: true }
  const results: { status: string }[] = []
  results.push(await admin.getStoreSize(bypass))
  for (const sortBy of ['total_bytes', 'record_estimate'] as const) {
    results.push(await admin.listDatasets({ ...bypass, sortBy }))
  }
  for (const sortBy of ['total_time', 'mean_time', 'calls'] as const) {
    results.push(await admin.listSlowOperations({ ...bypass, sortBy, minCalls: 1 }))
  }
  results.push(await admin.getSessionsByState(bypass))
  results.push(await admin.getEngineSection(POSTGRES_SECTIONS.vacuum, bypass))
  results.push(await admin.getEngineSection(POSTGRES_SECTIONS.bufferCache, bypass))
  results.push(await admin.getEngineSection(POSTGRES_SECTIONS.databaseActivity, bypass))
  results.push(await admin.getEngineSection(POSTGRES_SECTIONS.server, bypass))
  const config = await admin.describeConfig(bypass)
  results.push({ status: config.isReachable ? 'ok' : 'unreachable' })
  return results
}

describe.each(POSTGRES_MAJORS)('PostgreSQL %i admin guarantees', (major) => {
  let fixture: AdminServer | undefined

  /** The text of a statement constant as the server logs it, for a count. */
  function countOf(statements: readonly string[], constant: string): number {
    const wanted = normaliseStatement(constant)
    return statements.filter((statement) => normaliseStatement(statement) === wanted).length
  }

  beforeAll(async () => {
    fixture = await startAdminServer(major, { settings: LOGGING_SETTINGS })
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await fixture?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'sends only the constants of the specification (AC-32)',
    async () => {
      // Scenario: a whole pass of the admin API; every statement the admin pool's sessions sent is
      // one of the constants (the schema-completed ones included), compared by whitespace-normalised
      // text, and the pass reached every constant but the rollback and the readiness ping.
      const { superuser, server } = requireFixture(fixture)
      const quoted = await scalarOf(
        requireFixture(fixture),
        `SELECT quote_ident(n.nspname) FROM pg_extension AS e
           JOIN pg_namespace AS n ON n.oid = e.extnamespace
          WHERE e.extname = 'pg_stat_statements'`
      )
      await superuser.query('SELECT pg_stat_statements_reset()')
      const app = await bootAdminApp(server)
      try {
        const since = await markLog(requireFixture(fixture))

        const results = await runWholeApi(app.admin)

        const logged = await readServerStatements(
          requireFixture(fixture),
          since,
          `${app.applicationName}:admin`
        )
        const allowed = allowedStatements(quoted)
        const normalised = logged.map((statement) => normaliseStatement(statement))
        const unknown = normalised.filter((statement) => !allowed.has(statement))
        const unreached = [...allowed].filter((constant) => !normalised.includes(constant))
        recordFinding(`statements PostgreSQL ${String(major)}`, {
          logged: logged.length,
          distinct: new Set(normalised).size,
          constants: allowed.size,
          unreached: unreached.map((constant) => constant.slice(0, 60))
        })
        expect(results.every((result) => result.status === 'ok')).toBe(true)
        expect(logged.length).toBeGreaterThan(20)
        expect(unknown).toEqual([])
        expect(unreached.toSorted()).toEqual(
          [
            normaliseStatement(readEnvelopeSql.READ_ENVELOPE_ROLLBACK),
            normaliseStatement(pingSql.PING)
          ].toSorted()
        )
      } finally {
        await app.close()
      }
    },
    TEST_TIMEOUT_MS
  )

  describe('the result cache (AC-49)', () => {
    it(
      'sends one statement for two reads within the lifetime, one more after it, and one for a bypass',
      async () => {
        // Scenario: cacheTtlMs is two seconds. Two reads in a row share one statement and one readAt;
        // a read after the lifetime sends a second; shouldBypassCache sends a third and replaces the
        // entry, which the next read then returns.
        const app = await bootAdminApp(requireFixture(fixture).server, {
          adminModule: { cacheTtlMs: CACHE_TTL_MS }
        })
        try {
          const since = await markLog(requireFixture(fixture))
          const countStatements = async (): Promise<number> =>
            countOf(
              await readServerStatements(
                requireFixture(fixture),
                since,
                `${app.applicationName}:admin`
              ),
              storeSizeSql.STORE_SIZE
            )

          const first = await app.admin.getStoreSize()
          const second = await app.admin.getStoreSize()

          expect(first.isCached).toBe(false)
          expect(second.isCached).toBe(true)
          expect(second.readAt).toBe(first.readAt)
          expect(await countStatements()).toBe(1)

          await pause(CACHE_TTL_MS + 200)
          const third = await app.admin.getStoreSize()

          expect(third.isCached).toBe(false)
          expect(third.readAt).not.toBe(first.readAt)
          expect(await countStatements()).toBe(2)

          const bypassed = await app.admin.getStoreSize({ shouldBypassCache: true })
          const after = await app.admin.getStoreSize()

          expect(bypassed.isCached).toBe(false)
          expect(await countStatements()).toBe(3)
          expect(after.isCached).toBe(true)
          expect(after.readAt).toBe(bypassed.readAt)
          expect(await countStatements()).toBe(3)
        } finally {
          await app.close()
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('hostile parameters (AC-39)', () => {
    it(
      'refuses a hostile value in every parameter and sends none of them to the server',
      async () => {
        // Scenario: each value carries a unique tag, so its appearance in the log is attributable.
        // Every parameter of every read refuses it with the code of the specification, the refusal
        // carries no part of it, and the tag is in no line the server wrote.
        const tag = `zqh${randomBytes(6).toString('hex')}`
        const hostile = [
          `${tag}'`,
          `${tag}\\`,
          `${tag}\n`,
          `${tag}\u0000`,
          `${tag}'; DROP TABLE x; --`,
          `${tag}${'a'.repeat(10_000)}`
        ]
        const app = await bootAdminApp(requireFixture(fixture).server)
        try {
          const { admin } = app
          const since = await markLog(requireFixture(fixture))
          const probes: readonly {
            readonly parameter: string
            readonly code: string
            readonly call: (value: string) => unknown
            readonly isEchoed?: boolean
          }[] = [
            {
              parameter: 'connection',
              code: DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND,
              call: (value) => admin.getStoreSize({ connection: value })
            },
            {
              parameter: 'connection of a list',
              code: DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND,
              call: (value) => admin.listDatasets({ connection: value })
            },
            {
              parameter: 'connection of a section',
              code: DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND,
              call: (value) =>
                admin.getEngineSection(POSTGRES_SECTIONS.server, { connection: value })
            },
            {
              parameter: 'connection of the configuration',
              code: DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND,
              call: (value) => admin.describeConfig({ connection: value })
            },
            {
              parameter: 'connection of the capabilities',
              code: DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND,
              call: (value) => admin.describeCapabilities(value)
            },
            {
              parameter: 'connection of the pool figures',
              code: DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND,
              call: (value) => admin.getPoolFigures(value)
            },
            {
              parameter: 'limit',
              code: DATABASE_ERROR_CODES.INVALID_QUERY,
              call: (value) => admin.listDatasets(hostileParams({ limit: value }))
            },
            {
              parameter: 'limit of an operation list',
              code: DATABASE_ERROR_CODES.INVALID_QUERY,
              call: (value) => admin.listSlowOperations(hostileParams({ limit: value }))
            },
            {
              parameter: 'limit of a section',
              code: DATABASE_ERROR_CODES.INVALID_QUERY,
              call: (value) =>
                admin.getEngineSection(POSTGRES_SECTIONS.vacuum, hostileParams({ limit: value }))
            },
            {
              parameter: 'sortBy',
              code: DATABASE_ERROR_CODES.INVALID_QUERY,
              call: (value) => admin.listDatasets(hostileParams({ sortBy: value }))
            },
            {
              parameter: 'sortBy of an operation list',
              code: DATABASE_ERROR_CODES.INVALID_QUERY,
              call: (value) => admin.listSlowOperations(hostileParams({ sortBy: value }))
            },
            {
              parameter: 'minCalls',
              code: DATABASE_ERROR_CODES.INVALID_QUERY,
              call: (value) => admin.listSlowOperations(hostileParams({ minCalls: value }))
            },
            {
              parameter: 'shouldBypassCache',
              code: DATABASE_ERROR_CODES.INVALID_QUERY,
              call: (value) => admin.getStoreSize(hostileParams({ shouldBypassCache: value }))
            },
            {
              parameter: 'signal',
              code: DATABASE_ERROR_CODES.INVALID_QUERY,
              call: (value) => admin.getSessionsByState(hostileParams({ signal: value }))
            },
            {
              parameter: 'an extra property',
              code: DATABASE_ERROR_CODES.INVALID_QUERY,
              call: (value) => admin.getStoreSize(hostileParams({ [value]: true }))
            },
            {
              parameter: 'a section id',
              code: DATABASE_ERROR_CODES.UNKNOWN_SECTION,
              // The refusal of an unknown section names the id in `details.section`, as documented.
              isEchoed: true,
              call: (value) => admin.resolveEngineSection(undefined, value)
            }
          ]

          for (const probe of probes) {
            for (const value of hostile) {
              const outcome = await Promise.resolve()
                .then(() => probe.call(value))
                .then(
                  () => undefined,
                  (error: unknown) => error
                )
              expect([probe.parameter, codeOfRejection(outcome)]).toEqual([
                probe.parameter,
                probe.code
              ])
              if (probe.isEchoed !== true) {
                expect(
                  JSON.stringify([
                    (outcome as DatabaseException).message,
                    (outcome as DatabaseException).details
                  ])
                ).not.toContain(tag)
              }
            }
          }

          const lines = await readRawLines(requireFixture(fixture), since)
          expect(lines.filter((line) => line.includes(tag))).toEqual([])
        } finally {
          await app.close()
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'sends no additional sensitive pattern to the server in any statement or parameter',
      async () => {
        // Scenario: the application is configured with a pattern no statement of the library
        // contains; a whole pass of the API leaves it in no line of the server's log.
        const app = await bootAdminApp(requireFixture(fixture).server, {
          adminModule: { additionalSensitivePatterns: [SENTINEL_PATTERN] }
        })
        try {
          const since = await markLog(requireFixture(fixture))

          await runWholeApi(app.admin)

          const lines = await readRawLines(requireFixture(fixture), since)
          expect(lines.filter((line) => line.includes(SENTINEL_PATTERN))).toEqual([])
          expect(lines.some((line) => line.includes(`${app.applicationName}:admin`))).toBe(true)
        } finally {
          await app.close()
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('the two pools keep their budgets apart (AC-34)', () => {
    it(
      'answers every read with every application connection held',
      async () => {
        // Scenario: the application pool is at its maximum, all of it checked out; the admin pool
        // reads on connections of its own.
        const app = await bootAdminApp(requireFixture(fixture).server)
        const held = await Promise.all(
          Array.from({ length: APPLICATION_POOL_MAX }, () => app.pool.connect())
        )
        try {
          expect(app.database.poolSnapshot().application.idle).toBe(0)

          const results = await runWholeApi(app.admin)

          expect(results.every((result) => result.status === 'ok')).toBe(true)
        } finally {
          for (const client of held) {
            client.release()
          }
          await app.close()
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'keeps the application answering with every admin connection held',
      async () => {
        // Scenario: a table is locked, so every admin read blocks on it; both admin connections are
        // checked out and waiting on the lock, and the application's own query still answers.
        const { server } = requireFixture(fixture)
        const table = uniqueName('e2e_budget')
        await requireFixture(fixture).superuser.query(`CREATE TABLE ${table} (id integer)`)
        const locker = await connectAs(server, server.superuser, 'e2e-locker')
        const app = await bootAdminApp(server, { adminModule: { readTimeoutMs: 5000 } })
        try {
          await locker.query('BEGIN')
          await locker.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`)
          // Concurrent identical reads share one server read, so each asks for another limit.
          const blocked = Array.from({ length: ADMIN_POOL_MAX }, (_, index) =>
            app.admin.listDatasets({ shouldBypassCache: true, limit: index + 1 })
          ).map((read) =>
            read.then(
              () => 'resolved',
              () => 'rejected'
            )
          )
          await pollUntil('both admin connections to wait on the lock', async () => {
            const waiting = await scalarOf(
              requireFixture(fixture),
              `SELECT count(*)::text FROM pg_stat_activity
                WHERE application_name = $1 AND wait_event_type = 'Lock'`,
              [`${app.applicationName}:admin`]
            )
            return Number(waiting) === ADMIN_POOL_MAX
          })

          const answer = await app.pool.query<{ ok: number }>('SELECT 1 AS ok')

          expect(answer.rows).toEqual([{ ok: 1 }])
          expect(app.database.poolSnapshot().admin.idle).toBe(0)
          await locker.query('ROLLBACK')
          expect(await Promise.all(blocked)).toHaveLength(ADMIN_POOL_MAX)
        } finally {
          await locker.query('ROLLBACK').catch(() => undefined)
          await locker.end()
          await app.close()
          await requireFixture(fixture).superuser.query(`DROP TABLE ${table}`)
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('the lock limit (AC-35)', () => {
    it(
      'reports a read blocked on a lock past lock_timeout as read_timeout',
      async () => {
        // Scenario: readTimeoutMs is 2000, so lock_timeout is 1000. A superuser session holds ACCESS
        // EXCLUSIVE on a table; pg_total_relation_size takes ACCESS SHARE on it (dbsize.c, REL_15_STABLE
        // and master: try_relation_open(relOid, AccessShareLock)), so the dataset read blocks and the
        // server ends it with 55P03 after one second, well before the client's own deadline.
        const { server } = requireFixture(fixture)
        const table = uniqueName('e2e_locked')
        await requireFixture(fixture).superuser.query(`CREATE TABLE ${table} (id integer)`)
        const locker = await connectAs(server, server.superuser, 'e2e-locker')
        const app = await bootAdminApp(server, { adminModule: { readTimeoutMs: 2000 } })
        try {
          await locker.query('BEGIN')
          await locker.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`)
          const since = await markLog(requireFixture(fixture))
          const startedAt = Date.now()

          const error = await app.admin.listDatasets({ shouldBypassCache: true }).then(
            () => undefined,
            (rejection: unknown) => rejection
          )
          const elapsed = Date.now() - startedAt

          expect(codeOfRejection(error)).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
          expect(elapsed).toBeGreaterThanOrEqual(900)
          expect(elapsed).toBeLessThan(4500)
          const cancelled = await readEntries(
            requireFixture(fixture),
            since,
            'ERROR',
            'canceling statement due to lock timeout'
          )
          expect(cancelled.map((entry) => entry.application)).toEqual([
            `${app.applicationName}:admin`
          ])
        } finally {
          await locker.query('ROLLBACK').catch(() => undefined)
          await locker.end()
          await app.close()
          await requireFixture(fixture).superuser.query(`DROP TABLE ${table}`)
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('the read-only guarantee (AC-52)', () => {
    it(
      'runs the whole admin API under the role of the setup guide, which cannot write',
      async () => {
        // Scenario: the monitoring role has default_transaction_read_only, owns nothing and holds no
        // write privilege; every read still resolves ok.
        const { server } = requireFixture(fixture)
        const [settings] = await rowsOf<{ setconfig: string[] }>(
          requireFixture(fixture),
          `SELECT s.setconfig FROM pg_db_role_setting AS s
             JOIN pg_roles AS r ON r.oid = s.setrole WHERE r.rolname = $1`,
          [server.monitor.user]
        )
        const privileges = await rowsOf<{ can_create: boolean; is_superuser: boolean }>(
          requireFixture(fixture),
          `SELECT has_database_privilege($1, current_database(), 'CREATE') AS can_create,
                  r.rolsuper AS is_superuser FROM pg_roles AS r WHERE r.rolname = $1`,
          [server.monitor.user]
        )
        const app = await bootAdminApp(server)
        try {
          const results = await runWholeApi(app.admin)

          expect(settings?.setconfig).toContain('default_transaction_read_only=on')
          expect(privileges).toEqual([{ can_create: false, is_superuser: false }])
          expect(results.every((result) => result.status === 'ok')).toBe(true)
        } finally {
          await app.close()
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'refuses a planted write inside the envelope with 25006 and keeps the connection usable',
      async () => {
        // Scenario: the test sends an INSERT through the read envelope. A role that holds INSERT
        // proves that it is the read-only transaction, not a missing privilege, that refuses it (the table
        // is schema-qualified, because the envelope pins the search_path to pg_catalog); the
        // role of the setup guide is refused too. The next read on the same pool succeeds.
        const { server, superuser } = requireFixture(fixture)
        const table = uniqueName('e2e_plant')
        const writer = await createPlainRole(superuser, uniqueName('e2e_writer'), server.database)
        await superuser.query(`CREATE TABLE ${table} (id integer)`)
        await superuser.query(`GRANT INSERT, SELECT ON ${table} TO ${writer.user}`)
        const context = { timeoutMs: 2000, signal: new AbortController().signal }
        const pools = [
          { label: 'writer', account: writer },
          { label: 'monitor', account: server.monitor }
        ].map(({ label, account }) => ({
          label,
          pool: new Pool({
            host: server.host,
            port: server.port,
            database: server.database,
            user: account.user,
            password: account.password,
            max: 1
          })
        }))
        try {
          for (const { label, pool } of pools) {
            const refusal = await runInReadEnvelope(pool, context, (client) =>
              client.query(`INSERT INTO public.${table} VALUES (1)`)
            ).then(
              () => undefined,
              (error: unknown) => error
            )

            expect([label, (refusal as { code?: unknown }).code]).toEqual([label, '25006'])
            const next = await runInReadEnvelope(pool, context, (client) =>
              client.query<{ one: number }>('SELECT 1 AS one')
            )
            expect(next.rows).toEqual([{ one: 1 }])
            expect(pool.totalCount).toBe(1)
          }
          expect(await rowsOf(requireFixture(fixture), `SELECT 1 FROM ${table}`)).toEqual([])
        } finally {
          await Promise.all(pools.map(({ pool }) => pool.end()))
          await superuser.query(`DROP TABLE ${table}`)
          await dropRole(superuser, writer.user)
        }
      },
      TEST_TIMEOUT_MS
    )
  })
})

describe.each(POSTGRES_MAJORS)('PostgreSQL %i statement time limit', (major) => {
  let fixture: AdminServer | undefined
  let app: AdminApp | undefined
  let tableCount = 0
  let directMs = 0

  /**
   * Creates empty tables, in batches small enough for the lock table.
   *
   * @param superuserFixture - The server.
   * @param first - The number the first new table carries.
   * @param count - How many tables.
   */
  async function createTables(
    superuserFixture: AdminServer,
    first: number,
    count: number
  ): Promise<void> {
    await superuserFixture.superuser.query(
      `DO $$ BEGIN
         FOR i IN ${String(first)}..${String(first + count - 1)} LOOP
           EXECUTE format('CREATE TABLE %I (id integer)', 'bulk_' || i);
         END LOOP;
       END $$`
    )
  }

  beforeAll(async () => {
    fixture = await startAdminServer(major, { settings: LOGGING_SETTINGS })
    // Grow the catalog until the dataset statement, run directly, takes long enough that the
    // shortest limit the library allows (100 ms) is far below it.
    while (directMs < SLOW_READ_FLOOR_MS && tableCount < MAX_TABLES) {
      await createTables(fixture, tableCount + 1, TABLES_PER_BATCH)
      tableCount += TABLES_PER_BATCH
      const startedAt = Date.now()
      await fixture.superuser.query(datasetsSql.DATASETS_BY_TOTAL_BYTES, [11])
      directMs = Date.now() - startedAt
    }
    app = await bootAdminApp(fixture.server, {
      adminModule: { readTimeoutMs: SHORTEST_READ_TIMEOUT_MS }
    })
  }, SUITE_SETUP_TIMEOUT_MS * 2)

  afterAll(async () => {
    await app?.close()
    await fixture?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'has a catalog whose dataset read takes far longer than the limit',
    () => {
      // Scenario: the catalog was grown by measurement; the count is recorded for the report.
      recordFinding(`slow catalog PostgreSQL ${String(major)}`, {
        tables: tableCount,
        directReadMs: directMs
      })

      expect(directMs).toBeGreaterThanOrEqual(SLOW_READ_FLOOR_MS)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'ends a slow dataset read at readTimeoutMs with 57014 and reports read_timeout',
    async () => {
      // Scenario: the server cancels the statement at 100 ms, which the log confirms, long before
      // the client's own deadline (the limit plus a five-second grace) could fire.
      const running = requireApp(app)
      const since = await markLog(requireFixture(fixture))
      const startedAt = Date.now()

      const error = await running.admin.listDatasets({ shouldBypassCache: true }).then(
        () => undefined,
        (rejection: unknown) => rejection
      )
      const elapsed = Date.now() - startedAt

      expect(codeOfRejection(error)).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
      expect(elapsed).toBeLessThan(directMs)
      expect(elapsed).toBeLessThan(5000)
      const cancelled = await readEntries(
        requireFixture(fixture),
        since,
        'ERROR',
        'canceling statement due to statement timeout'
      )
      expect(cancelled.map((entry) => entry.application)).toEqual([
        `${running.applicationName}:admin`
      ])
      recordFinding(`statement timeout PostgreSQL ${String(major)}`, {
        tables: tableCount,
        elapsedMs: elapsed,
        directReadMs: directMs
      })
    },
    TEST_TIMEOUT_MS
  )

  it(
    'serves the next read on the connection the cancelled read used',
    async () => {
      // Scenario: the server's cancellation rolled the envelope back and returned the connection in a
      // clean state, so a cheap read right after resolves.
      const running = requireApp(app)

      const size = await running.admin.getStoreSize({ shouldBypassCache: true })

      expect(dataOf(size).totalBytes).toBeGreaterThan(0)
    },
    TEST_TIMEOUT_MS
  )
})
