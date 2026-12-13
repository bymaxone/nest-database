/**
 * Every unavailable state of the specification (§14.1, §14.2) against a real server, on
 * PostgreSQL 15 and 19.
 *
 * The suite produces each state on the server with the test's superuser client, reads through the
 * library and asserts the outcome, the reason and the remedy code the specification states. It also
 * proves that wiring the admin module and calling `describeConfig()` never fail because of the
 * server's state, and settles the facts U1, U2, U8 and U25 by asserting what the server did.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'
import { POSTGRES_SECTIONS } from '@bymax-one/nest-database/postgres'

import { POSTGRES_MAJORS } from '../support/images'
import {
  SUITE_SETUP_TIMEOUT_MS,
  TEST_TIMEOUT_MS,
  bootAdminApp,
  connectAs,
  createBareRole,
  createPlainRole,
  dataOf,
  dropRole,
  recordFinding,
  rejectionOf,
  requireApp,
  requireFixture,
  requirePresent,
  rowsOf,
  scalarOf,
  startAdminServer,
  uniqueName
} from './admin-fixture'

import type { Account, AdminApp, AdminServer } from './admin-fixture'
import type { AdminReadEnvelope } from '@bymax-one/nest-database/admin'

/** The SQLSTATE the extension raises when it is created but not preloaded. */
const OBJECT_NOT_IN_PREREQUISITE_STATE = '55000'

/** The text the extension shows in place of a statement the reader may not see. */
const HIDDEN_TEXT = '<insufficient privilege>'

/**
 * Asserts an envelope is `not_available` and returns its reason and remedy.
 *
 * @param envelope - What an admin read resolved with.
 * @returns The reason and the remedy code.
 */
function unavailableOf<T>(envelope: AdminReadEnvelope<T>): {
  reason: string
  remedy: string | null
} {
  if (envelope.status !== 'not_available') {
    throw new Error(`Expected a not_available read, got ${envelope.status}`)
  }
  return { reason: envelope.reason, remedy: envelope.remedy }
}

/**
 * Asserts a rejection is the library's exception with a given code.
 *
 * @param error - What a read rejected with.
 * @param code - The expected `database.*` code.
 */
function expectDatabaseError(error: unknown, code: string): void {
  expect(error).toBeInstanceOf(DatabaseException)
  expect((error as DatabaseException).code).toBe(code)
}

describe.each(POSTGRES_MAJORS)('PostgreSQL %i unavailable states', (major) => {
  describe('on a stock server (extension absent, then created without the preload)', () => {
    let fixture: AdminServer | undefined
    let app: AdminApp | undefined

    beforeAll(async () => {
      fixture = await startAdminServer(major, { isPreloaded: false })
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
      'reports source_not_installed with its remedy and leaves every other read untouched',
      async () => {
        // Scenario: the extension was never created. The application booted, the slow-operation read
        // says how to fix it, the other reads resolve, and describeConfig names the state.
        const { admin } = requireApp(app)

        const slow = await admin.listSlowOperations({ shouldBypassCache: true })
        const config = await admin.describeConfig({ shouldBypassCache: true })

        expect(unavailableOf(slow)).toEqual({
          reason: 'source_not_installed',
          remedy: 'postgres.create_extension'
        })
        expect((await admin.getStoreSize()).status).toBe('ok')
        expect((await admin.listDatasets()).status).toBe('ok')
        expect((await admin.getSessionsByState()).status).toBe('ok')
        expect(config.slowOperationSource?.state).toBe('source_not_installed')
        expect(config.slowOperationSource?.remedy).toBe('postgres.create_extension')
        expect(config.isReachable).toBe(true)
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports source_not_loaded when the extension is created without the preload (U2)',
      async () => {
        // Scenario: U2. CREATE EXTENSION works without the preload; reading the view raises SQLSTATE
        // 55000, which the library maps to source_not_loaded with the preload remedy.
        const server = requireFixture(fixture)
        await server.superuser.query('CREATE EXTENSION pg_stat_statements')
        const { admin } = requireApp(app)

        const slow = await admin.listSlowOperations({ shouldBypassCache: true })
        const config = await admin.describeConfig({ shouldBypassCache: true })
        const failure = (await server.superuser
          .query('SELECT 1 FROM pg_stat_statements LIMIT 1')
          .then(
            () => undefined,
            (error: unknown) => error
          )) as { code?: string; message?: string } | undefined

        expect(unavailableOf(slow)).toEqual({
          reason: 'source_not_loaded',
          remedy: 'postgres.preload_library'
        })
        expect(config.slowOperationSource?.state).toBe('source_not_loaded')
        expect(failure?.code).toBe(OBJECT_NOT_IN_PREREQUISITE_STATE)
        recordFinding(`U2 PostgreSQL ${String(major)}`, {
          sqlState: failure?.code,
          message: failure?.message
        })
      },
      TEST_TIMEOUT_MS
    )

    it(
      'wires and resolves describeConfig with the database stopped, and does not store that answer',
      async () => {
        // Scenario: AC-27, AC-29, AC-30. With the server stopped the application still boots (lazy
        // connection) and the admin module registers; describeConfig resolves with every live member
        // empty, is not stored, and a later call after the restart reads the server live.
        const server = requireFixture(fixture)
        await server.server.stopServer()
        let downApp: AdminApp | undefined
        try {
          downApp = await bootAdminApp(server.server, { isLazy: true })

          const down = await downApp.admin.describeConfig()
          expect(down.isReachable).toBe(false)
          expect(down.slowOperationSource).toBeNull()
          expect(down.serverVersion).toBeNull()
          expect(down.adminAccess).toBeNull()
          expect(down.isCached).toBe(false)

          await server.server.startServer()
          const up = await downApp.admin.describeConfig()
          expect(up.isCached).toBe(false)
          expect(up.isReachable).toBe(true)
          expect(up.serverVersion).not.toBeNull()
          expect(up.slowOperationSource?.state).toBe('source_not_loaded')
        } finally {
          await downApp?.close()
          await server.server.startServer()
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('on a preloaded server', () => {
    let fixture: AdminServer | undefined
    /** A role that may only connect: it holds no `pg_monitor`. */
    let plain: Account | undefined
    /** The application role whose statements the plain admin role may not see. */
    let other: Account | undefined
    let plainApp: AdminApp | undefined
    let monitorApp: AdminApp | undefined

    /** The server, narrowed. */
    function server(): AdminServer {
      return requireFixture(fixture)
    }

    /** Runs a statement as a role on a client of its own. */
    async function runAs(account: Account, text: string, times = 1): Promise<void> {
      const client = await connectAs(server().server, account, 'e2e-runner')
      try {
        for (let run = 0; run < times; run += 1) {
          await client.query(text, text.includes('$1') ? ['value'] : [])
        }
      } finally {
        await client.end()
      }
    }

    beforeAll(async () => {
      fixture = await startAdminServer(major)
      const { superuser, server: running } = fixture
      plain = await createPlainRole(superuser, uniqueName('e2e_adm'), running.database)
      other = await createPlainRole(superuser, uniqueName('e2e_other'), running.database)
      plainApp = await bootAdminApp(running, { admin: plain })
      monitorApp = await bootAdminApp(running)
    }, SUITE_SETUP_TIMEOUT_MS)

    afterAll(async () => {
      try {
        await plainApp?.close()
        await monitorApp?.close()
      } finally {
        await fixture?.close()
      }
    }, SUITE_SETUP_TIMEOUT_MS)

    it(
      'records query identifiers on the default container (U8)',
      async () => {
        // Scenario: U8. compute_query_id is read on the server; after a statement ran, rows with a
        // query identifier exist.
        const setting = await scalarOf(server(), 'SHOW compute_query_id')
        await server().superuser.query('SELECT 42')
        const identified = await scalarOf(
          server(),
          'SELECT count(*)::text FROM pg_stat_statements WHERE queryid IS NOT NULL'
        )

        expect(Number(identified)).toBeGreaterThan(0)
        recordFinding(`U8 PostgreSQL ${String(major)}`, { computeQueryId: setting, identified })
      },
      TEST_TIMEOUT_MS
    )

    describe('for a role without pg_read_all_stats (§14.1, AC-43)', () => {
      const marker = uniqueName('hidden_marker')

      beforeAll(async () => {
        await server().superuser.query('SELECT pg_stat_statements_reset()')
        await runAs(requirePresent(other, 'the other role'), `SELECT $1::text AS ${marker}`, 5)
      }, SUITE_SETUP_TIMEOUT_MS)

      it(
        'resolves insufficient_privilege when only other roles statements rank',
        async () => {
          // Scenario: another role ran the marked statement five times; none of the admin role's own
          // statements reaches minCalls 100, so nothing visible ranks while hidden entries exist.
          const { admin } = requireApp(plainApp)

          const slow = await admin.listSlowOperations({ minCalls: 100, shouldBypassCache: true })

          expect(unavailableOf(slow)).toEqual({
            reason: 'insufficient_privilege',
            remedy: 'postgres.grant_pg_monitor'
          })
        },
        TEST_TIMEOUT_MS
      )

      it(
        'resolves ok with its own statements and hasHiddenOperations true when some rank',
        async () => {
          // Scenario: with minCalls 1 the admin role's own statements (the library's reads among
          // them) rank, the other role's marked statement is not listed, and the result says
          // statements were hidden.
          const { admin } = requireApp(plainApp)

          const result = dataOf(
            await admin.listSlowOperations({ limit: 100, shouldBypassCache: true })
          )

          expect(result.hasHiddenOperations).toBe(true)
          expect(result.items.length).toBeGreaterThan(0)
          expect(result.items.some((item) => item.text?.includes(marker) === true)).toBe(false)
        },
        TEST_TIMEOUT_MS
      )

      it(
        'shows another role entry with a NULL queryid and the marker text to the plain role (U1)',
        async () => {
          // Scenario: U1. The plain role selects another role's entry directly from the view and sees
          // the counters, a NULL queryid and the text the extension substitutes.
          const account = requirePresent(plain, 'the plain role')
          const owner = requirePresent(other, 'the other role')
          const client = await connectAs(server().server, account, 'e2e-view-reader')
          try {
            const result = await client.query<{
              queryid: string | null
              query: string
              calls: string
            }>(
              `SELECT queryid::text, query, calls::text
                 FROM pg_stat_statements
                WHERE userid = (SELECT oid FROM pg_roles WHERE rolname = $1)`,
              [owner.user]
            )

            expect(result.rows.length).toBeGreaterThan(0)
            for (const row of result.rows) {
              expect(row.queryid).toBeNull()
              expect(row.query).toBe(HIDDEN_TEXT)
              expect(Number(row.calls)).toBeGreaterThan(0)
            }
            recordFinding(`U1 PostgreSQL ${String(major)}`, {
              otherRoleRows: result.rows.length,
              queryid: null,
              query: HIDDEN_TEXT
            })
          } finally {
            await client.end()
          }
        },
        TEST_TIMEOUT_MS
      )

      it(
        'ranks the other roles statement and hides nothing once pg_monitor is granted',
        async () => {
          // Scenario: granting pg_monitor to the admin role clears the hidden entries and lists the
          // marked statement with its five calls.
          const account = requirePresent(plain, 'the plain role')
          const { admin } = requireApp(plainApp)
          await server().superuser.query(`GRANT pg_monitor TO ${account.user}`)
          try {
            const result = dataOf(
              await admin.listSlowOperations({ limit: 100, shouldBypassCache: true })
            )

            const item = requirePresent(
              result.items.find((candidate) => candidate.text?.includes(marker) === true),
              'the marked statement'
            )
            expect(item.calls).toBe(5)
            expect(result.hasHiddenOperations).toBe(false)
          } finally {
            await server().superuser.query(`REVOKE pg_monitor FROM ${account.user}`)
          }
        },
        TEST_TIMEOUT_MS
      )

      it(
        'reports hasHiddenOperations false when no other role statement is recorded, and true once one is',
        async () => {
          // Scenario: the admin role resets the statistics itself, so every recorded entry is its
          // own; the proof query counts no NULL queryid. A reset by the superuser afterwards is a
          // hidden entry for the admin role and the read accounts for it.
          const account = requirePresent(plain, 'the plain role')
          const { admin } = requireApp(plainApp)
          const resets = await rowsOf<{ signature: string }>(
            server(),
            `SELECT oid::regprocedure::text AS signature
               FROM pg_proc WHERE proname = 'pg_stat_statements_reset'`
          )
          for (const { signature } of resets) {
            await server().superuser.query(
              `GRANT EXECUTE ON FUNCTION ${signature} TO ${account.user}`
            )
          }
          const own = await connectAs(server().server, account, 'e2e-resetter')
          let hiddenInView: string
          try {
            await own.query('SELECT pg_stat_statements_reset()')
            const proof = await own.query<{ hidden: string }>(
              'SELECT count(*)::text AS hidden FROM pg_stat_statements WHERE queryid IS NULL'
            )
            hiddenInView = requirePresent(proof.rows[0], 'the proof row').hidden
          } finally {
            await own.end()
          }
          const clean = dataOf(await admin.listSlowOperations({ shouldBypassCache: true }))

          await server().superuser.query('SELECT pg_stat_statements_reset()')
          const accounted = await admin.listSlowOperations({ shouldBypassCache: true })
          const onlyHidden = await admin.listSlowOperations({
            minCalls: 1000,
            shouldBypassCache: true
          })

          expect(hiddenInView).toBe('0')
          expect(clean.hasHiddenOperations).toBe(false)
          expect(accounted.status).toBe('ok')
          expect(dataOf(accounted).hasHiddenOperations).toBe(true)
          expect(unavailableOf(onlyHidden)).toEqual({
            reason: 'insufficient_privilege',
            remedy: 'postgres.grant_pg_monitor'
          })
        },
        TEST_TIMEOUT_MS
      )
    })

    it(
      'resolves ok with no item and nothing hidden below minCalls, for the monitoring role',
      async () => {
        // Scenario: a statement ran three times on a freshly reset view; asking for four or more
        // executions leaves nothing to rank, and nothing is hidden from pg_monitor.
        const marker = uniqueName('few_calls')
        await server().superuser.query('SELECT pg_stat_statements_reset()')
        await requireApp(monitorApp).pool.query(`SELECT 1 AS ${marker}`)
        await requireApp(monitorApp).pool.query(`SELECT 1 AS ${marker}`)
        await requireApp(monitorApp).pool.query(`SELECT 1 AS ${marker}`)

        const result = dataOf(
          await requireApp(monitorApp).admin.listSlowOperations({
            minCalls: 4,
            shouldBypassCache: true
          })
        )

        expect(result.items).toEqual([])
        expect(result.hasHiddenOperations).toBe(false)
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports insufficient_privilege when the view is not readable (SQLSTATE 42501)',
      async () => {
        // Scenario: SELECT on the view and on its info view is revoked from PUBLIC; the role without
        // pg_monitor gets insufficient_privilege from the read and from describeConfig.
        const { admin } = requireApp(plainApp)
        await server().superuser.query('REVOKE SELECT ON pg_stat_statements FROM PUBLIC')
        await server().superuser.query('REVOKE SELECT ON pg_stat_statements_info FROM PUBLIC')
        try {
          const slow = await admin.listSlowOperations({ shouldBypassCache: true })
          const config = await admin.describeConfig({ shouldBypassCache: true })

          expect(unavailableOf(slow)).toEqual({
            reason: 'insufficient_privilege',
            remedy: 'postgres.grant_pg_monitor'
          })
          expect(config.slowOperationSource?.state).toBe('insufficient_privilege')
        } finally {
          await server().superuser.query('GRANT SELECT ON pg_stat_statements TO PUBLIC')
          await server().superuser.query('GRANT SELECT ON pg_stat_statements_info TO PUBLIC')
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports available for a loaded, readable source',
      async () => {
        // Scenario: the loaded state, as the baseline of describeConfig.
        const config = await requireApp(monitorApp).admin.describeConfig({
          shouldBypassCache: true
        })

        expect(config.slowOperationSource?.state).toBe('available')
        expect(config.slowOperationSource?.remedy).toBeNull()
        expect(config.slowOperationSource?.source).toBe('pg_stat_statements')
      },
      TEST_TIMEOUT_MS
    )

    describe('sessions of a role without pg_read_all_stats (§14.2, AC-42, U25)', () => {
      it(
        'counts another role session under unknown and in total, and in no byClient group',
        async () => {
          // Scenario: a second role holds an open session from the test process. Read as a role
          // without pg_monitor, that session is counted under unknown and in total and in no client
          // group; with pg_monitor the same session is counted under its own state.
          const account = requirePresent(plain, 'the plain role')
          const owner = requirePresent(other, 'the other role')
          const { admin } = requireApp(plainApp)
          const held = await connectAs(server().server, owner, 'e2e-held')
          try {
            const unknownOf = (counts: readonly { state: string; count: number }[]): number =>
              counts.find((entry) => entry.state === 'unknown')?.count ?? -1
            const idleOf = (counts: readonly { state: string; count: number }[]): number =>
              counts.find((entry) => entry.state === 'idle')?.count ?? -1
            const withHeld = dataOf(await admin.getSessionsByState({ shouldBypassCache: true }))
            const second = await connectAs(server().server, owner, 'e2e-held-second')
            const withTwo = dataOf(await admin.getSessionsByState({ shouldBypassCache: true }))
            await second.end()

            expect(unknownOf(withTwo.byState)).toBe(unknownOf(withHeld.byState) + 1)
            expect(withTwo.total).toBe(withHeld.total + 1)
            expect(withTwo.waitingOnLock).toBe(withHeld.waitingOnLock)
            const ownSessions = await scalarOf(
              server(),
              `SELECT count(*)::text FROM pg_stat_activity
                WHERE usename = '${account.user}' AND client_addr IS NOT NULL`
            )
            const grouped = (withTwo.byClient?.groups ?? []).reduce(
              (sum, group) => sum + group.count,
              0
            )
            expect(grouped).toBeLessThanOrEqual(Number(ownSessions))
            expect(grouped).toBe(
              (withHeld.byClient?.groups ?? []).reduce((sum, group) => sum + group.count, 0)
            )

            await server().superuser.query(`GRANT pg_monitor TO ${account.user}`)
            try {
              const seen = dataOf(await admin.getSessionsByState({ shouldBypassCache: true }))
              expect(idleOf(seen.byState)).toBeGreaterThanOrEqual(1)
              expect(unknownOf(seen.byState)).toBeLessThan(unknownOf(withHeld.byState))
            } finally {
              await server().superuser.query(`REVOKE pg_monitor FROM ${account.user}`)
            }

            const reader = await connectAs(server().server, account, 'e2e-activity-reader')
            try {
              const activity = await reader.query<Record<string, string | null>>(
                `SELECT datname, state, wait_event_type, client_addr::text AS client_addr, backend_type
                   FROM pg_stat_activity WHERE usename = $1`,
                [owner.user]
              )
              const row = requirePresent(activity.rows[0], 'the other role session')
              expect(row.datname).toBe(server().server.database)
              expect(row.state).toBeNull()
              expect(row.wait_event_type).toBeNull()
              expect(row.client_addr).toBeNull()
              expect(row.backend_type).toBeNull()
              recordFinding(`U25 PostgreSQL ${String(major)}`, row)
            } finally {
              await reader.end()
            }
          } finally {
            await held.end()
          }
        },
        TEST_TIMEOUT_MS
      )
    })

    it(
      'rejects with admin_read_failed, never unavailable, for a role that cannot connect',
      async () => {
        // Scenario: CONNECT is revoked from PUBLIC and the admin role was never granted it. Every
        // server read rejects as an admin read failure (decision D13: a permission failure is not an
        // outage); describeConfig still resolves.
        const bare = await createBareRole(server().superuser, uniqueName('e2e_bare'))
        const name = server().server.database
        await server().superuser.query(`REVOKE CONNECT ON DATABASE ${name} FROM PUBLIC`)
        const bareApp = await bootAdminApp(server().server, { admin: bare })
        try {
          const { admin } = bareApp
          const rejections = [
            await rejectionOf(admin.getStoreSize({ shouldBypassCache: true })),
            await rejectionOf(admin.listDatasets({ shouldBypassCache: true })),
            await rejectionOf(admin.getSessionsByState({ shouldBypassCache: true })),
            await rejectionOf(admin.listSlowOperations({ shouldBypassCache: true })),
            await rejectionOf(
              admin.getEngineSection(POSTGRES_SECTIONS.server, { shouldBypassCache: true })
            )
          ]

          for (const rejection of rejections) {
            expectDatabaseError(rejection, DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
            expect((rejection as DatabaseException).code).not.toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
          }
          const config = await admin.describeConfig({ shouldBypassCache: true })
          expect(config.isReachable).toBe(false)
          expect(config.serverVersion).toBeNull()
        } finally {
          await bareApp.close()
          await server().superuser.query(`GRANT CONNECT ON DATABASE ${name} TO PUBLIC`)
          await dropRole(server().superuser, bare.user)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'lists a table the role holds no privilege on, as the server shows it (G58)',
      async () => {
        // Scenario: a table in a schema the admin role was granted nothing on. The dataset read
        // reports what pg_stat_user_tables and the size functions answer for that role, and
        // isTruncated depends only on limit.
        const schema = uniqueName('e2e_closed')
        const table = uniqueName('closed_table')
        await server().superuser.query(`CREATE SCHEMA ${schema}`)
        await server().superuser.query(`CREATE TABLE ${schema}.${table} (id integer)`)
        const { admin, database } = requireApp(plainApp)
        try {
          const listed = dataOf(await admin.listDatasets({ limit: 100, shouldBypassCache: true }))
          const cut = dataOf(await admin.listDatasets({ limit: 1, shouldBypassCache: true }))
          const raw = await database
            .adapter()
            .admin()
            .readDatasets(
              { limit: 100, sortBy: 'total_bytes' },
              { timeoutMs: 5000, signal: new AbortController().signal }
            )

          const entry = listed.items.find((item) => item.name === table)
          recordFinding(`G58 PostgreSQL ${String(major)}`, {
            isListed: entry !== undefined,
            namespace: entry?.namespace ?? null,
            totalBytes: entry?.totalBytes ?? null
          })
          expect(entry?.namespace).toBe(schema)
          expect(listed.isTruncated).toBe(false)
          expect(cut.isTruncated).toBe(listed.items.length > 1)
          expect(raw.status === 'ok' && raw.data.isScanTruncated).toBe(false)
        } finally {
          await server().superuser.query(`DROP SCHEMA ${schema} CASCADE`)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports insufficient_privilege on a common read when SELECT on pg_stat_activity is revoked (42501)',
      async () => {
        // Scenario: the sessions read selects from pg_stat_activity; with SELECT revoked from PUBLIC
        // the role without pg_monitor gets 42501, which the read reports as insufficient_privilege.
        const { admin } = requireApp(plainApp)
        await server().superuser.query('REVOKE SELECT ON pg_catalog.pg_stat_activity FROM PUBLIC')
        try {
          const sessions = await admin.getSessionsByState({ shouldBypassCache: true })

          expect(sessions.status).toBe('not_available')
          expect(unavailableOf(sessions).reason).toBe('insufficient_privilege')
        } finally {
          await server().superuser.query('GRANT SELECT ON pg_catalog.pg_stat_activity TO PUBLIC')
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('with pg_stat_statements.track = none', () => {
    let fixture: AdminServer | undefined
    let app: AdminApp | undefined

    beforeAll(async () => {
      fixture = await startAdminServer(major, { settings: { 'pg_stat_statements.track': 'none' } })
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
      'resolves ok with no item and nothing hidden',
      async () => {
        // Scenario: the view is readable and empty, and the library does not guess why.
        const { admin, pool } = requireApp(app)
        await pool.query('SELECT 1 AS tracked_nowhere')

        const result = dataOf(await admin.listSlowOperations({ shouldBypassCache: true }))

        expect(result.items).toEqual([])
        expect(result.hasHiddenOperations).toBe(false)
      },
      TEST_TIMEOUT_MS
    )
  })
})
