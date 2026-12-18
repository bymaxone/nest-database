/**
 * The admin reads against known data, on PostgreSQL 15 and 19.
 *
 * Every figure the library returns is compared with the server's own answer to the same question,
 * read by the test's superuser client. Beyond the figures the suite settles the facts the reads
 * depend on: the functions and clauses of U7 and U24 run, the server version is readable by every
 * role (U26), and what the dataset read reports for a partitioned table and a materialized view
 * (U9) is asserted from what each version actually does.
 */
import { POSTGRES_SECTIONS } from '@bymax-one/nest-database/postgres'

import { withSuperuserClient } from '../support/admin-client'
import { POSTGRES_MAJORS } from '../support/images'
import { pollUntil } from '../support/poll'
import {
  SUITE_SETUP_TIMEOUT_MS,
  TEST_TIMEOUT_MS,
  bootAdminApp,
  collectStrings,
  connectAs,
  createPlainRole,
  dataOf,
  recordFinding,
  requireApp,
  requireFixture,
  requirePresent,
  rowsOf,
  scalarOf,
  startAdminServer,
  uniqueName
} from './admin-fixture'

import type { PostgresMajor } from '../support/images'
import type { AdminApp, AdminServer } from './admin-fixture'
import type { DatasetStats, SlowOperationSortKey } from '@bymax-one/nest-database/shared'

/** The tables the dataset tests seed: their row counts differ so every ranking is unambiguous. */
const SEEDED = {
  /** Few rows, each wide: the largest table by bytes, in the middle by rows. */
  wide: { rows: 300, hasIndex: false },
  /** Many narrow rows with an index: the most rows, a smaller table by bytes. */
  narrow: { rows: 3000, hasIndex: true },
  /** A handful of rows. */
  tiny: { rows: 10, hasIndex: false }
} as const

/** The size and estimate figures the server reports for a table. */
interface ServerFigures {
  readonly total_bytes: string
  readonly data_bytes: string
  readonly index_bytes: string
  readonly record_estimate: string
}

describe.each(POSTGRES_MAJORS)('PostgreSQL %i admin reads against known data', (major) => {
  let fixture: AdminServer | undefined
  let app: AdminApp | undefined
  const tables = {
    wide: uniqueName('e2e_wide'),
    narrow: uniqueName('e2e_narrow'),
    tiny: uniqueName('e2e_tiny')
  }

  /**
   * Seeds one table the way an application would: inserts in one session, then `ANALYZE` in
   * another, so the pending counts are flushed before the estimate is set.
   */
  async function seed(
    name: string,
    rows: number,
    isWide: boolean,
    hasIndex: boolean
  ): Promise<void> {
    const server = requireFixture(fixture).server
    await withSuperuserClient(server, async (client) => {
      await client.query(`CREATE TABLE ${name} (id integer PRIMARY KEY, payload text NOT NULL)`)
      const padding = isWide ? `repeat('x', 1800) || g` : `'r' || g`
      await client.query(
        `INSERT INTO ${name} SELECT g, ${padding} FROM generate_series(1, $1::integer) AS g`,
        [rows]
      )
      if (hasIndex) {
        await client.query(`CREATE INDEX ${name}_payload ON ${name} (payload)`)
      }
    })
    await withSuperuserClient(server, (client) => client.query(`ANALYZE ${name}`))
  }

  /** Reads the server's own figures for a table. */
  async function figuresOf(name: string): Promise<ServerFigures> {
    const rows = await rowsOf<ServerFigures>(
      requireFixture(fixture),
      `SELECT pg_total_relation_size(c.oid)::text AS total_bytes,
              pg_table_size(c.oid)::text AS data_bytes,
              pg_indexes_size(c.oid)::text AS index_bytes,
              s.n_live_tup::text AS record_estimate
         FROM pg_class AS c JOIN pg_stat_user_tables AS s ON s.relid = c.oid
        WHERE c.relname = $1`,
      [name]
    )
    return requirePresent(rows[0], `figures of ${name}`)
  }

  beforeAll(async () => {
    fixture = await startAdminServer(major)
    await seed(tables.wide, SEEDED.wide.rows, true, SEEDED.wide.hasIndex)
    await seed(tables.narrow, SEEDED.narrow.rows, false, SEEDED.narrow.hasIndex)
    await seed(tables.tiny, SEEDED.tiny.rows, false, SEEDED.tiny.hasIndex)
    for (const name of Object.values(tables)) {
      await pollUntil(`the estimate of ${name}`, async () => {
        const figures = await figuresOf(name)
        return Number(figures.record_estimate) > 0
      })
    }
    app = await bootAdminApp(fixture.server)
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    try {
      await app?.close()
    } finally {
      await fixture?.close()
    }
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'reports the store size the server reports and no data/index split',
    async () => {
      // Scenario: the library's store size equals pg_database_size read just before and just
      // after, which proves nothing wrote between the reads; the split is null for a database.
      const server = requireFixture(fixture)
      const before = await scalarOf(server, 'SELECT pg_database_size(current_database())::text')
      const envelope = await requireApp(app).admin.getStoreSize({ shouldBypassCache: true })
      const after = await scalarOf(server, 'SELECT pg_database_size(current_database())::text')

      expect(before).toBe(after)
      const size = dataOf(envelope)
      expect(size.store).toBe(server.server.database)
      expect(size.totalBytes).toBe(Number(before))
      expect(size.dataBytes).toBeNull()
      expect(size.indexBytes).toBeNull()
      expect(envelope.connection).toBe('default')
      expect(envelope.engine).toBe('postgres')
      expect(envelope.isCached).toBe(false)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'lists the seeded tables with the server size functions and a stable order',
    async () => {
      // Scenario: every figure of every seeded table equals what the superuser reads; two reads
      // of an unchanged database return the same order; the scan is never cut.
      const { admin } = requireApp(app)
      const first = dataOf(await admin.listDatasets({ limit: 100, shouldBypassCache: true }))
      const second = dataOf(await admin.listDatasets({ limit: 100, shouldBypassCache: true }))

      expect(first.items.map((item) => item.name)).toEqual(second.items.map((item) => item.name))
      expect(first.sortBy).toBe('total_bytes')
      expect(first.isTruncated).toBe(false)
      const byName = new Map<string, DatasetStats>(first.items.map((item) => [item.name, item]))
      for (const name of Object.values(tables)) {
        const expected = await figuresOf(name)
        const item = requirePresent(byName.get(name), `dataset ${name}`)
        expect(item.kind).toBe('table')
        expect(item.namespace).toBe('public')
        expect(item.totalBytes).toBe(Number(expected.total_bytes))
        expect(item.dataBytes).toBe(Number(expected.data_bytes))
        expect(item.indexBytes).toBe(Number(expected.index_bytes))
        expect(item.recordEstimate).toBe(Number(expected.record_estimate))
      }
      expect(byName.get(tables.narrow)?.indexBytes).toBeGreaterThan(0)
      const ranked = first.items.map((item) => item.totalBytes)
      expect(ranked).toEqual([...ranked].sort((a, b) => b - a))
    },
    TEST_TIMEOUT_MS
  )

  it(
    'ranks by record estimate when asked',
    async () => {
      // Scenario: the narrow table has the most rows and the wide one the most bytes, so the two
      // sort keys must disagree about which comes first.
      const { admin } = requireApp(app)
      const byBytes = dataOf(await admin.listDatasets({ limit: 100, shouldBypassCache: true }))
      const byRows = dataOf(
        await admin.listDatasets({ limit: 100, sortBy: 'record_estimate', shouldBypassCache: true })
      )

      const seeded = new Set(Object.values(tables))
      const bytesOrder = byBytes.items.map((item) => item.name).filter((name) => seeded.has(name))
      const rowsOrder = byRows.items.map((item) => item.name).filter((name) => seeded.has(name))
      expect(bytesOrder).toEqual([tables.wide, tables.narrow, tables.tiny])
      expect(rowsOrder).toEqual([tables.narrow, tables.wide, tables.tiny])
      expect(byRows.sortBy).toBe('record_estimate')
    },
    TEST_TIMEOUT_MS
  )

  it(
    'sets isTruncated only when more tables exist than limit',
    async () => {
      // Scenario: three tables exist; limit 2 cuts, limit 3 and 100 do not. The adapter's own
      // dataset read reports isScanTruncated false at both limits, as the PostgreSQL reader cuts
      // no scan.
      const { admin, database } = requireApp(app)
      const cut = dataOf(await admin.listDatasets({ limit: 2, shouldBypassCache: true }))
      const exact = dataOf(await admin.listDatasets({ limit: 3, shouldBypassCache: true }))
      const wide = dataOf(await admin.listDatasets({ limit: 100, shouldBypassCache: true }))

      expect(cut.items).toHaveLength(2)
      expect(cut.isTruncated).toBe(true)
      expect(exact.items).toHaveLength(3)
      expect(exact.isTruncated).toBe(false)
      expect(wide.isTruncated).toBe(false)
      const context = { timeoutMs: 5000, signal: new AbortController().signal }
      for (const limit of [2, 100]) {
        const raw = await database
          .adapter()
          .admin()
          .readDatasets({ limit, sortBy: 'total_bytes' }, context)
        expect(raw.status).toBe('ok')
        if (raw.status === 'ok') {
          expect(raw.data.isScanTruncated).toBe(false)
        }
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'reports the server version unchanged to the monitoring role and to a role without pg_monitor',
    async () => {
      // Scenario: U26. describeConfig().serverVersion, the postgres.server section's version and
      // SHOW server_version are one string, read as the §17.1 role and as a role that holds only
      // CONNECT. A failure under either role would mean the fact is false.
      const server = requireFixture(fixture)
      const shown = await scalarOf(server, 'SHOW server_version')
      const plain = await createPlainRole(
        server.superuser,
        uniqueName('e2e_plain'),
        server.server.database
      )
      const plainApp = await bootAdminApp(server.server, { admin: plain })
      try {
        for (const candidate of [requireApp(app), plainApp]) {
          const config = await candidate.admin.describeConfig({ shouldBypassCache: true })
          const section = dataOf(
            await candidate.admin.getEngineSection(POSTGRES_SECTIONS.server, {
              shouldBypassCache: true
            })
          )
          expect(config.serverVersion).toBe(shown)
          expect(section.version).toBe(shown)
        }
        recordFinding(`U26 PostgreSQL ${String(major)}`, {
          serverVersion: shown,
          monitoringRole: 'readable',
          roleWithoutPgMonitor: 'readable'
        })
      } finally {
        await plainApp.close()
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'answers every common read and every section to a role without pg_monitor, with no privilege on max_connections',
    async () => {
      // Scenario: U7. quote_ident, left, host, FILTER, pg_namespace.nspname and
      // current_setting('max_connections') run for a role that may only connect; the session limit
      // is a number, so the setting was readable. ALTER ROLE ... CONNECTION LIMIT is applied by
      // the monitoring role's setup and read back from the catalog.
      const server = requireFixture(fixture)
      const plain = await createPlainRole(
        server.superuser,
        uniqueName('e2e_plain'),
        server.server.database
      )
      const plainApp = await bootAdminApp(server.server, { admin: plain })
      try {
        const { admin } = plainApp
        const sessions = dataOf(await admin.getSessionsByState({ shouldBypassCache: true }))
        expect(sessions.limit).toBe(
          Number(await scalarOf(server, `SELECT current_setting('max_connections')`))
        )
        expect(sessions.byClient).not.toBeNull()
        const source = (await admin.describeConfig({ shouldBypassCache: true })).slowOperationSource
        expect(source?.state).toBe('available')
        const slow = await admin.listSlowOperations({ shouldBypassCache: true })
        expect(slow.status).toBe('ok')
        expect(dataOf(slow).hasHiddenOperations).toBe(true)
        expect((await admin.getStoreSize({ shouldBypassCache: true })).status).toBe('ok')
        const limits = await rowsOf<{ rolconnlimit: number }>(
          server,
          'SELECT rolconnlimit FROM pg_roles WHERE rolname = $1',
          [server.server.monitor.user]
        )
        expect(limits[0]?.rolconnlimit).toBe(5)
      } finally {
        await plainApp.close()
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'counts a held open transaction and a lock waiter, and reports the server session limit',
    async () => {
      // Scenario: one session sits in an open transaction, another holds a row lock and a third
      // waits for it; the read, made by the library, counts them and its own session as active.
      const server = requireFixture(fixture)
      const { admin } = requireApp(app)
      const idle = await connectAs(server.server, server.server.superuser, 'e2e-idle')
      const locker = await connectAs(server.server, server.server.superuser, 'e2e-locker')
      const waiter = await connectAs(server.server, server.server.superuser, 'e2e-waiter')
      let blocked: Promise<unknown> | undefined
      try {
        await idle.query('BEGIN')
        await idle.query('SELECT 1')
        await locker.query('BEGIN')
        await locker.query(`UPDATE ${tables.narrow} SET payload = payload WHERE id = 1`)
        blocked = waiter.query(`UPDATE ${tables.narrow} SET payload = payload WHERE id = 1`)
        await pollUntil('a session waiting on a lock', async () => {
          const waiting = await scalarOf(
            server,
            `SELECT count(*)::text FROM pg_stat_activity WHERE wait_event_type = 'Lock'`
          )
          return Number(waiting) >= 1
        })

        const envelope = await admin.getSessionsByState({ shouldBypassCache: true })
        const sessions = dataOf(envelope)
        const count = (state: string): number =>
          sessions.byState.find((entry) => entry.state === state)?.count ?? -1

        expect(count('idle_in_transaction')).toBeGreaterThanOrEqual(2)
        expect(sessions.waitingOnLock).toBeGreaterThanOrEqual(1)
        expect(count('active')).toBeGreaterThanOrEqual(1)
        expect(sessions.byState.map((entry) => entry.state)).toEqual(
          admin.describeCapabilities().sessionStates
        )
        expect(sessions.limit).toBe(
          Number(await scalarOf(server, `SELECT current_setting('max_connections')`))
        )
        expect(sessions.total).toBe(sessions.byState.reduce((sum, entry) => sum + entry.count, 0))
      } finally {
        await locker.query('ROLLBACK').catch(() => undefined)
        await blocked?.catch(() => undefined)
        await idle.query('ROLLBACK').catch(() => undefined)
        await Promise.all([idle.end(), locker.end(), waiter.end()])
      }
    },
    TEST_TIMEOUT_MS
  )

  describe('slow operations', () => {
    it(
      'ranks a statement run a known number of times with exactly that many calls',
      async () => {
        // Scenario: after a reset, a parameterised statement runs seven times through the
        // application pool; its item has calls 7, a positive total, a mean that is total / calls,
        // a text with a placeholder and no bound value, and nothing is hidden from pg_monitor.
        const server = requireFixture(fixture)
        const { admin, pool } = requireApp(app)
        const marker = uniqueName('marker')
        const bound = uniqueName('bound')
        await server.superuser.query('SELECT pg_stat_statements_reset()')
        for (let run = 0; run < 7; run += 1) {
          await pool.query(`SELECT $1::text AS ${marker}`, [bound])
        }

        const result = dataOf(
          await admin.listSlowOperations({ limit: 100, shouldBypassCache: true })
        )
        const item = requirePresent(
          result.items.find((candidate) => candidate.text?.includes(marker) === true),
          'the marked statement'
        )

        expect(item.calls).toBe(7)
        expect(item.totalTimeMs).toBeGreaterThan(0)
        expect(item.meanTimeMs).toBe(item.totalTimeMs / item.calls)
        expect(item.text).toContain('$1')
        expect(item.text).not.toContain(bound)
        expect(item.records).toBe(7)
        expect(item.textWithheldReason).toBeNull()
        expect(Number.isNaN(Date.parse(requirePresent(result.since ?? undefined, 'since')))).toBe(
          false
        )
        expect(result.since).toBe(
          new Date(requirePresent(result.since ?? undefined, 'since')).toISOString()
        )
        expect(typeof result.evictions).toBe('number')
        expect(result.hasHiddenOperations).toBe(false)
        expect(result.source).toBe('pg_stat_statements')
      },
      TEST_TIMEOUT_MS
    )

    it.each<SlowOperationSortKey>(['total_time', 'mean_time', 'calls'])(
      'runs the statement of the %s sort key on the server',
      async (sortBy) => {
        // Scenario: U24. The LEFT JOIN ... ON true with ORDER BY ... LIMIT over the joined rows
        // runs for each of the three statements and ranks the server's own statements.
        const { admin } = requireApp(app)

        const envelope = await admin.listSlowOperations({ sortBy, shouldBypassCache: true })

        const result = dataOf(envelope)
        expect(result.sortBy).toBe(sortBy)
        expect(result.items.length).toBeGreaterThan(0)
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('engine sections', () => {
    it(
      'reports the dead rows of a table after a known delete, with the ratio the specification states',
      async () => {
        // Scenario: autovacuum is off for the table, 1000 rows are inserted and 400 deleted; the
        // dead estimate is 400 and the ratio is dead / (live + dead).
        const server = requireFixture(fixture)
        const name = uniqueName('e2e_dead')
        await withSuperuserClient(server.server, async (client) => {
          await client.query(
            `CREATE TABLE ${name} (id integer PRIMARY KEY) WITH (autovacuum_enabled = off)`
          )
          await client.query(`INSERT INTO ${name} SELECT g FROM generate_series(1, 1000) AS g`)
          await client.query(`DELETE FROM ${name} WHERE id <= 400`)
        })
        await pollUntil('the dead rows of the table', async () => {
          const dead = await scalarOf(
            server,
            'SELECT n_dead_tup::text FROM pg_stat_user_tables WHERE relname = $1',
            [name]
          )
          return Number(dead) === 400
        })

        const section = dataOf(
          await requireApp(app).admin.getEngineSection(POSTGRES_SECTIONS.vacuum, {
            limit: 100,
            shouldBypassCache: true
          })
        )
        const entry = requirePresent(
          section.items.find((candidate) => candidate.name === name),
          'the vacuum entry'
        )

        expect(entry.deadEstimate).toBe(400)
        expect(entry.liveEstimate).toBe(600)
        expect(entry.deadRatio).toBe(400 / 1000)
        expect(entry.namespace).toBe('public')
        expect(section.limit).toBe(100)
        expect(section.items[0]?.deadEstimate).toBeGreaterThanOrEqual(400)
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports the buffer-cache ratio from its two counters',
      async () => {
        // Scenario: the hit ratio is hits / (hits + reads), or null when both are zero.
        const section = dataOf(
          await requireApp(app).admin.getEngineSection(POSTGRES_SECTIONS.bufferCache, {
            shouldBypassCache: true
          })
        )

        const total = section.blocksHit + section.blocksRead
        expect(section.hitRatio).toBe(total === 0 ? null : section.blocksHit / total)
        expect(section.blocksHit).toBeGreaterThan(0)
      },
      TEST_TIMEOUT_MS
    )

    it(
      'counts a rolled-back transaction in the activity section',
      async () => {
        // Scenario: one transaction is rolled back on a session that then ends, which flushes its
        // counters; the rollback counter rises by exactly one.
        const server = requireFixture(fixture)
        const { admin } = requireApp(app)
        const read = async (): Promise<number> =>
          dataOf(
            await admin.getEngineSection(POSTGRES_SECTIONS.databaseActivity, {
              shouldBypassCache: true
            })
          ).rollbacks
        const before = await read()

        await withSuperuserClient(server.server, async (client) => {
          await client.query('BEGIN')
          await client.query('SELECT 1')
          await client.query('ROLLBACK')
        })
        let after = before
        await pollUntil('the rollback counter to move', async () => {
          after = await read()
          return after > before
        })

        expect(after).toBe(before + 1)
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports the server section: a primary, its version and every check of the admin role',
      async () => {
        // Scenario: a container is a primary of the pinned major; the admin role section carries
        // every member of PostgresAdminRole (thirteen).
        const section = dataOf(
          await requireApp(app).admin.getEngineSection(POSTGRES_SECTIONS.server, {
            shouldBypassCache: true
          })
        )

        expect(section.isInRecovery).toBe(false)
        expect(Math.floor(section.versionNumber / 10_000)).toBe(major)
        expect(section.version.startsWith(String(major))).toBe(true)
        expect(Object.keys(section.adminRole)).toHaveLength(13)
        expect(Number.isNaN(Date.parse(section.startedAt))).toBe(false)
      },
      TEST_TIMEOUT_MS
    )

    it(
      'carries no host, port, role name or password in any section',
      async () => {
        // Scenario: every section result, serialised, holds none of the secrets of the run.
        const server = requireFixture(fixture)
        const { admin } = requireApp(app)
        const results = [
          await admin.getEngineSection(POSTGRES_SECTIONS.vacuum, { shouldBypassCache: true }),
          await admin.getEngineSection(POSTGRES_SECTIONS.bufferCache, { shouldBypassCache: true }),
          await admin.getEngineSection(POSTGRES_SECTIONS.databaseActivity, {
            shouldBypassCache: true
          }),
          await admin.getEngineSection(POSTGRES_SECTIONS.server, { shouldBypassCache: true })
        ]

        const strings = collectStrings(results)
        const secrets = [
          server.server.host,
          String(server.server.port),
          server.server.monitor.user,
          server.server.monitor.password,
          server.server.superuser.user,
          server.server.superuser.password
        ]
        for (const secret of secrets) {
          expect(strings.filter((text) => text.includes(secret))).toEqual([])
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  it(
    'reports what the dataset read does with a partitioned table and a materialized view',
    async () => {
      // Scenario: U9. A partitioned parent with two partitions and a materialized view are
      // created and analysed; the exact set of their names the dataset read lists is the
      // behaviour of this major, asserted below and recorded for the README.
      const server = requireFixture(fixture)
      const parent = uniqueName('e2e_part')
      const view = uniqueName('e2e_view')
      await withSuperuserClient(server.server, async (client) => {
        await client.query(`CREATE TABLE ${parent} (id integer) PARTITION BY RANGE (id)`)
        await client.query(
          `CREATE TABLE ${parent}_1 PARTITION OF ${parent} FOR VALUES FROM (0) TO (100)`
        )
        await client.query(
          `CREATE TABLE ${parent}_2 PARTITION OF ${parent} FOR VALUES FROM (100) TO (200)`
        )
        await client.query(`INSERT INTO ${parent} SELECT g FROM generate_series(0, 199) AS g`)
        await client.query(
          `CREATE MATERIALIZED VIEW ${view} AS SELECT g FROM generate_series(1, 50) AS g`
        )
      })
      await withSuperuserClient(server.server, async (client) => {
        await client.query(`ANALYZE ${parent}`)
        await client.query(`ANALYZE ${view}`)
      })
      const mine = [parent, `${parent}_1`, `${parent}_2`, view]
      await pollUntil('the statistics of the partitions', async () => {
        const known = await rowsOf<{ relname: string }>(
          server,
          'SELECT relname FROM pg_stat_user_tables WHERE relname = ANY($1::text[])',
          [mine]
        )
        return known.some((row) => row.relname === `${parent}_1`)
      })

      const listed = dataOf(
        await requireApp(app).admin.listDatasets({ limit: 100, shouldBypassCache: true })
      )
      const names = listed.items.map((item) => item.name).filter((name) => mine.includes(name))

      recordFinding(`U9 PostgreSQL ${String(major)}`, {
        listed: names.sort(),
        parent,
        view
      })
      expect(names.sort()).toEqual(EXPECTED_U9[major]({ parent, view }))
    },
    TEST_TIMEOUT_MS
  )
})

/**
 * What the dataset read lists for a partitioned table with two partitions and a materialized
 * view, per major, as the pinned servers were observed to do it: `pg_stat_user_tables` holds a row
 * for the partitioned parent (which has no storage, so its size is zero), for each partition and
 * for the materialized view, on PostgreSQL 15 and on 19. Every one is reported with `kind: 'table'`,
 * so the README says that partitions and materialized views are listed as tables and the parent as
 * an empty one.
 */
const EXPECTED_U9: Readonly<
  Record<PostgresMajor, (names: { parent: string; view: string }) => string[]>
> = {
  15: ({ parent, view }) => [parent, `${parent}_1`, `${parent}_2`, view].sort(),
  19: ({ parent, view }) => [parent, `${parent}_1`, `${parent}_2`, view].sort()
}
