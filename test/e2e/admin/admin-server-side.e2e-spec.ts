/**
 * What the read envelope does on the server, proved against PostgreSQL 15 and 19.
 *
 * An abort or a deadline must stop the statement on the server, not only drop the socket; a
 * schema that comes first on a role's `search_path` must not change what an operator means inside
 * a read; and the opt-in boot check must refuse an admin role that can write.
 */
import { Pool } from 'pg'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { runInReadEnvelope } from '../../../src/postgres/read-envelope'
import { POSTGRES_MAJORS } from '../support/images'
import { pollUntil } from '../support/poll'
import {
  SUITE_SETUP_TIMEOUT_MS,
  TEST_TIMEOUT_MS,
  bootAdminApp,
  createPlainRole,
  dropRole,
  rejectionOf,
  requireFixture,
  rowsOf,
  startAdminServer,
  uniqueName
} from './admin-fixture'

import type { Account, AdminServer } from './admin-fixture'

describe.each(POSTGRES_MAJORS)('PostgreSQL %i read envelope on the server', (major) => {
  let fixture: AdminServer | undefined

  /** Opens a single-connection pool for an account. */
  function poolFor(account: Account, applicationName: string): Pool {
    const { server } = requireFixture(fixture)
    return new Pool({
      host: server.host,
      port: server.port,
      database: server.database,
      user: account.user,
      password: account.password,
      application_name: applicationName,
      max: 1
    })
  }

  beforeAll(async () => {
    fixture = await startAdminServer(major, { isPreloaded: false })
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await fixture?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'stops the statement on the server when the caller aborts',
    async () => {
      // Scenario: a 60 s statement runs inside the envelope and the caller aborts. Destroying the
      // socket alone leaves the statement running (measured); the cancel request makes it leave
      // pg_stat_activity within seconds.
      const { server } = requireFixture(fixture)
      const applicationName = uniqueName('e2e_cancel')
      const pool = poolFor(server.monitor, applicationName)
      const controller = new AbortController()
      const onCancelNotSent = jest.fn()
      const reading = runInReadEnvelope(
        pool,
        { timeoutMs: 120_000, signal: controller.signal, onCancelNotSent },
        (client) => client.query('SELECT pg_sleep(60)')
      ).then(
        () => undefined,
        (error: unknown) => error
      )
      const countRunning = async (): Promise<number> =>
        (
          await rowsOf<{ n: number }>(
            requireFixture(fixture),
            `SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE application_name = $1 AND state = 'active' AND query LIKE '%pg_sleep(60)%'`,
            [applicationName]
          )
        )[0]?.n ?? 0
      try {
        await pollUntil(
          'the statement to run on the server',
          async () => (await countRunning()) === 1
        )

        controller.abort(new Error('caller left'))
        await reading

        await pollUntil(
          'the statement to leave the server',
          async () => (await countRunning()) === 0,
          8000
        )
        // A cancel the driver could send is the ordinary path: nothing is reported for it.
        expect(onCancelNotSent).not.toHaveBeenCalled()
      } finally {
        await pool.end().catch(() => undefined)
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'keeps a schema that comes first on the role search_path from changing an operator',
    async () => {
      // Scenario: a schema ahead of pg_catalog holds an `=` for integers that is always true. Outside
      // the envelope the role sees it; inside, the transaction-local pin to pg_catalog hides it.
      const { server, superuser } = requireFixture(fixture)
      const schema = uniqueName('e2e_evil')
      const role = await createPlainRole(superuser, uniqueName('e2e_path'), server.database)
      await superuser.query(`CREATE SCHEMA ${schema}`)
      await superuser.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role.user}`)
      await superuser.query(
        `CREATE FUNCTION ${schema}.always_true(integer, integer) RETURNS boolean
           LANGUAGE sql IMMUTABLE AS 'SELECT true'`
      )
      await superuser.query(
        `CREATE OPERATOR ${schema}.= (LEFTARG = integer, RIGHTARG = integer, FUNCTION = ${schema}.always_true)`
      )
      await superuser.query(`ALTER ROLE ${role.user} SET search_path = ${schema}, pg_catalog`)
      const pool = poolFor(role, uniqueName('e2e_path_app'))
      const context = { timeoutMs: 5000, signal: new AbortController().signal }
      try {
        const outside = await pool.query<{ eq: boolean }>('SELECT 1 = 2 AS eq')
        const inside = await runInReadEnvelope(pool, context, (client) =>
          client.query<{ eq: boolean }>('SELECT 1 = 2 AS eq')
        )

        expect(outside.rows).toEqual([{ eq: true }])
        expect(inside.rows).toEqual([{ eq: false }])
      } finally {
        await pool.end()
        await superuser.query(`DROP SCHEMA ${schema} CASCADE`)
        await dropRole(superuser, role.user)
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'refuses to boot on a writable admin role when asked to, and boots on the monitoring role',
    async () => {
      // Scenario: the superuser as admin role is refused with INVALID_OPTIONS; the role of the setup
      // guide passes the same check.
      const { server } = requireFixture(fixture)

      const refusal = await rejectionOf(
        bootAdminApp(server, {
          admin: server.superuser,
          adapter: { admin: { ...server.superuser, shouldRefuseWritableRole: true } }
        })
      )
      const app = await bootAdminApp(server, {
        adapter: {
          admin: { ...server.monitor, shouldRefuseWritableRole: true }
        }
      })
      await app.close()

      expect(refusal).toBeInstanceOf(DatabaseException)
      expect((refusal as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    },
    TEST_TIMEOUT_MS
  )
})
