/**
 * The admin-access checks, role by role, on PostgreSQL 15 and 19.
 *
 * One role is created for each condition of the specification (§11.7); the library, connected as
 * that role, must report its member `true` and `canWrite: true`, and every member the role was not
 * granted `false`. The monitoring role of the setup guide must read as harmless, and a catalog
 * filled past the scan limit with empty schemas must read `null`, never `false`. The suite also
 * settles U14, U15, U16 and U24 by asserting what the server answered.
 */
import { POSTGRES_SECTIONS } from '@bymax-one/nest-database/postgres'

import { withSuperuserClient } from '../support/admin-client'
import { POSTGRES_MAJORS } from '../support/images'
import { generateSecret } from '../support/postgres-container'
import {
  SUITE_SETUP_TIMEOUT_MS,
  TEST_TIMEOUT_MS,
  bootAdminApp,
  createMonitoringRole,
  dataOf,
  dropRole,
  recordFinding,
  requireFixture,
  rowsOf,
  startAdminServer,
  uniqueName
} from './admin-fixture'

import type { AdminApp, AdminServer, Account } from './admin-fixture'
import type { PostgresAdminRole } from '@bymax-one/nest-database/postgres'

/** The members of the section's `adminRole`, in the order the specification lists them. */
const MEMBERS = [
  'isSuperuser',
  'canCreateRole',
  'canCreateDatabase',
  'canWriteAllData',
  'canWriteServerFiles',
  'canCreateInDatabase',
  'canCreateInSchema',
  'canWriteTable'
] as const satisfies readonly (keyof PostgresAdminRole)[]

/** One condition of the specification and the way the superuser sets it up. */
interface Condition {
  /** What the role holds. */
  readonly label: string
  /** The role attribute, written after `LOGIN`. */
  readonly attribute: string
  /** The statements that grant it; `{role}`, `{schema}` and `{database}` are replaced. */
  readonly grants: readonly string[]
  /** The member that must read `true`. */
  readonly member: (typeof MEMBERS)[number]
  /** Members whose answer is recorded and not asserted. */
  readonly unasserted?: readonly (typeof MEMBERS)[number][]
}

/** The conditions of the "Admin access" row of the end-to-end proof: nine roles and two variants. */
const CONDITIONS: readonly Condition[] = [
  { label: 'a superuser', attribute: 'SUPERUSER', grants: [], member: 'isSuperuser' },
  { label: 'CREATEROLE', attribute: 'CREATEROLE', grants: [], member: 'canCreateRole' },
  { label: 'CREATEDB', attribute: 'CREATEDB', grants: [], member: 'canCreateDatabase' },
  {
    label: 'a member of pg_write_all_data',
    attribute: '',
    grants: ['GRANT pg_write_all_data TO {role}'],
    member: 'canWriteAllData',
    unasserted: ['canWriteTable']
  },
  {
    label: 'a member of pg_write_server_files',
    attribute: '',
    grants: ['GRANT pg_write_server_files TO {role}'],
    member: 'canWriteServerFiles'
  },
  {
    label: 'a member of pg_execute_server_program',
    attribute: '',
    grants: ['GRANT pg_execute_server_program TO {role}'],
    member: 'canWriteServerFiles'
  },
  {
    label: 'CREATE on the database',
    attribute: '',
    grants: ['GRANT CREATE ON DATABASE {database} TO {role}'],
    member: 'canCreateInDatabase'
  },
  {
    label: 'CREATE on a schema',
    attribute: '',
    grants: ['CREATE SCHEMA {schema}', 'GRANT CREATE ON SCHEMA {schema} TO {role}'],
    member: 'canCreateInSchema'
  },
  {
    label: 'INSERT on one table',
    attribute: '',
    grants: [
      'CREATE SCHEMA {schema}',
      'CREATE TABLE {schema}.t (col integer, other integer)',
      'GRANT INSERT ON {schema}.t TO {role}'
    ],
    member: 'canWriteTable'
  },
  {
    label: 'UPDATE on one column',
    attribute: '',
    grants: [
      'CREATE SCHEMA {schema}',
      'CREATE TABLE {schema}.t (col integer, other integer)',
      'GRANT UPDATE (col) ON {schema}.t TO {role}'
    ],
    member: 'canWriteTable'
  }
]

/** Every admin-access read of this file that rejected, for the U24 assertion. */
const rejectedReads: string[] = []

/**
 * Reads what the library reports for the role of an application's admin pool.
 *
 * @param app - The application.
 * @param label - What the role is, for the U24 record.
 * @returns The neutral `adminAccess` and the section's eight members.
 */
async function readAccess(
  app: AdminApp,
  label: string
): Promise<{
  readonly adminAccess: { isSuperuser: boolean | null; canWrite: boolean | null } | null
  readonly role: PostgresAdminRole
}> {
  try {
    const config = await app.admin.describeConfig({ shouldBypassCache: true })
    const section = dataOf(
      await app.admin.getEngineSection(POSTGRES_SECTIONS.server, { shouldBypassCache: true })
    )
    return { adminAccess: config.adminAccess, role: section.adminRole }
  } catch (error) {
    rejectedReads.push(`${label}: ${String(error)}`)
    throw error
  }
}

/**
 * Fills the placeholders of a grant statement.
 *
 * @param statement - A statement with `{role}` and `{schema}`.
 * @param role - The role's name.
 * @param schema - The schema's name.
 * @param database - The database's name.
 * @returns The statement.
 */
function fill(statement: string, role: string, schema: string, database: string): string {
  return statement
    .replaceAll('{role}', role)
    .replaceAll('{schema}', schema)
    .replaceAll('{database}', database)
}

describe.each(POSTGRES_MAJORS)('PostgreSQL %i admin access', (major) => {
  let fixture: AdminServer | undefined

  /**
   * Creates a role that may connect and read statistics, with the given attribute.
   *
   * @param attribute - A role attribute such as `CREATEDB`, or an empty string.
   * @returns The role's credentials.
   */
  async function createLoginRole(attribute: string): Promise<Account> {
    const { superuser, server } = requireFixture(fixture)
    const name = uniqueName('e2e_acc')
    const password = generateSecret()
    await superuser.query(`CREATE ROLE ${name} LOGIN ${attribute} PASSWORD '${password}'`)
    await superuser.query(`GRANT CONNECT ON DATABASE ${server.database} TO ${name}`)
    await superuser.query(`GRANT pg_monitor TO ${name}`)
    return { user: name, password }
  }

  /** Runs a body with an application whose admin pool uses `account`, and closes it afterwards. */
  async function withApp<T>(account: Account, body: (app: AdminApp) => Promise<T>): Promise<T> {
    const app = await bootAdminApp(requireFixture(fixture).server, { admin: account })
    try {
      return await body(app)
    } finally {
      await app.close()
    }
  }

  beforeAll(async () => {
    fixture = await startAdminServer(major, { isPreloaded: false })
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await fixture?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  describe.each(CONDITIONS)('a role that is $label', (condition) => {
    it(
      'reports its member true, canWrite true and every member it was not granted false',
      async () => {
        // Scenario: the superuser creates a fresh role with CONNECT, pg_monitor and exactly the
        // grant of the row; the library, connected as it, reports the member, the neutral verdict
        // and, for every other member, false (a superuser and a pg_write_all_data member excepted:
        // the first holds every privilege, the second has an implicit table access that the
        // documentation does not say the inquiry functions report).
        const { superuser, server } = requireFixture(fixture)
        const schema = uniqueName('e2e_s')
        const account = await createLoginRole(condition.attribute)
        try {
          for (const statement of condition.grants) {
            await superuser.query(fill(statement, account.user, schema, server.database))
          }

          const { adminAccess, role } = await withApp(account, (app) =>
            readAccess(app, condition.label)
          )

          expect(role[condition.member]).toBe(true)
          expect(adminAccess?.canWrite).toBe(true)
          expect(adminAccess?.isSuperuser).toBe(condition.member === 'isSuperuser')
          if (condition.member !== 'isSuperuser') {
            const unasserted: readonly string[] = condition.unasserted ?? []
            for (const member of MEMBERS) {
              if (member !== condition.member && !unasserted.includes(member)) {
                expect([member, role[member]]).toEqual([member, false])
              }
            }
          }
          if (unassertedOf(condition).includes('canWriteTable')) {
            recordFinding(`${condition.label} canWriteTable PostgreSQL ${String(major)}`, {
              canWriteTable: role.canWriteTable
            })
          }
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  it(
    'reports pg_monitor alone as setting no member',
    async () => {
      // Scenario: a role holding only CONNECT and pg_monitor, which the library needs to read, is
      // harmless: no member is true and canWrite is false.
      const { superuser } = requireFixture(fixture)
      const account = await createLoginRole('')
      try {
        const { adminAccess, role } = await withApp(account, (app) => readAccess(app, 'pg_monitor'))

        expect(adminAccess).toEqual({ isSuperuser: false, canWrite: false })
        for (const member of MEMBERS) {
          expect([member, role[member]]).toEqual([member, false])
        }
      } finally {
        await dropRole(superuser, account.user)
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'reports the monitoring role of the setup guide as harmless',
    async () => {
      // Scenario: the five statements of the guide create the role; every member reads false,
      // isSuperuser is false and canWrite is false.
      const { superuser, server } = requireFixture(fixture)
      const account = await createMonitoringRole(
        superuser,
        uniqueName('e2e_guide'),
        server.database
      )
      try {
        const { adminAccess, role } = await withApp(account, (app) => readAccess(app, 'guide'))

        expect(adminAccess).toEqual({ isSuperuser: false, canWrite: false })
        for (const member of MEMBERS) {
          expect([member, role[member]]).toEqual([member, false])
        }
        // U16: the server-file roles exist, so the check was answered and is never null.
        expect(role.canWriteServerFiles).not.toBeNull()
      } finally {
        await dropRole(superuser, account.user)
      }
    },
    TEST_TIMEOUT_MS
  )

  describe('privileges answered through other routes (U15)', () => {
    it(
      'counts CREATE on a schema granted to PUBLIC',
      async () => {
        // Scenario: the role is granted nothing directly; PUBLIC may create in the schema.
        const { superuser } = requireFixture(fixture)
        const schema = uniqueName('e2e_pub')
        const account = await createLoginRole('')
        try {
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`GRANT CREATE ON SCHEMA ${schema} TO PUBLIC`)

          const { role } = await withApp(account, (app) => readAccess(app, 'public schema'))

          expect(role.canCreateInSchema).toBe(true)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'counts INSERT on a table held through membership of another role',
      async () => {
        // Scenario: a group role holds INSERT on a table and the login role is a member of it.
        const { superuser } = requireFixture(fixture)
        const schema = uniqueName('e2e_grp')
        const group = uniqueName('e2e_group')
        const account = await createLoginRole('')
        try {
          await superuser.query(`CREATE ROLE ${group} NOLOGIN`)
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE TABLE ${schema}.t (col integer)`)
          await superuser.query(`GRANT INSERT ON ${schema}.t TO ${group}`)
          await superuser.query(`GRANT ${group} TO ${account.user}`)

          const { role } = await withApp(account, (app) => readAccess(app, 'membership'))

          expect(role.canWriteTable).toBe(true)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
          await dropRole(superuser, group)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'counts a table the role owns',
      async () => {
        // Scenario: the role holds no grant; it owns a table, whose owner holds every privilege.
        const { superuser } = requireFixture(fixture)
        const schema = uniqueName('e2e_own')
        const account = await createLoginRole('')
        try {
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE TABLE ${schema}.t (col integer)`)
          await superuser.query(`ALTER TABLE ${schema}.t OWNER TO ${account.user}`)

          const { role } = await withApp(account, (app) => readAccess(app, 'owner'))

          expect(role.canWriteTable).toBe(true)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'answers true to every privilege inquiry for a superuser',
      async () => {
        // Scenario: a superuser holds no grant on the schema or the table, and the inquiry
        // functions the statements call still answer true for it.
        const { superuser } = requireFixture(fixture)
        const schema = uniqueName('e2e_su')
        const account = await createLoginRole('SUPERUSER')
        try {
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE TABLE ${schema}.t (col integer)`)

          const { role } = await withApp(account, (app) => readAccess(app, 'superuser'))

          expect(role.canCreateInDatabase).toBe(true)
          expect(role.canCreateInSchema).toBe(true)
          expect(role.canWriteTable).toBe(true)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  it(
    'finds both server-file roles on the server (U16)',
    async () => {
      // Scenario: pg_write_server_files and pg_execute_server_program exist on this major, so the
      // check built on them is never null on a supported version.
      const roles = await rowsOf<{ rolname: string }>(
        requireFixture(fixture),
        `SELECT rolname FROM pg_roles
          WHERE rolname IN ('pg_write_server_files', 'pg_execute_server_program')
          ORDER BY rolname`
      )

      expect(roles.map((row) => row.rolname)).toEqual([
        'pg_execute_server_program',
        'pg_write_server_files'
      ])
    },
    TEST_TIMEOUT_MS
  )

  it(
    'never answers a wrong false while tables are created and dropped under the reads (U14)',
    async () => {
      // Scenario: the role stably holds CREATE on the database, so canWrite is true whatever the
      // table scan finds; a second client creates, grants on and drops a table in a loop while the
      // library reads 50 times. Each read either returns the correct access or leaves it null.
      const { superuser, server } = requireFixture(fixture)
      const account = await createLoginRole('')
      await superuser.query(`GRANT CREATE ON DATABASE ${server.database} TO ${account.user}`)
      let isChurning = true
      let churned = 0
      const churn = withSuperuserClient(server, async (client) => {
        while (isChurning) {
          const table = `e2e_churn_${String(churned)}`
          await client.query(`CREATE TABLE ${table} (id integer)`)
          await client.query(`GRANT INSERT ON ${table} TO ${account.user}`)
          await client.query(`DROP TABLE ${table}`)
          churned += 1
        }
      })
      try {
        const outcomes = await withApp(account, async (app) => {
          const seen: { adminAccess: unknown; canWriteTable: boolean | null }[] = []
          const failures: unknown[] = []
          for (let read = 0; read < 50; read += 1) {
            const access = await readAccess(app, 'churn').then(
              (result) => result,
              (error: unknown) => {
                failures.push(error)
                return undefined
              }
            )
            if (access !== undefined) {
              seen.push({
                adminAccess: access.adminAccess,
                canWriteTable: access.role.canWriteTable
              })
            }
          }
          return { seen, failures }
        })

        for (const outcome of outcomes.seen) {
          expect([null, { isSuperuser: false, canWrite: true }]).toContainEqual(outcome.adminAccess)
        }
        recordFinding(`U14 PostgreSQL ${String(major)}`, {
          reads: 50,
          resolved: outcomes.seen.length,
          failed: outcomes.failures.length,
          tablesChurned: churned
        })
        rejectedReads.length = 0
      } finally {
        isChurning = false
        await churn
        await dropRole(superuser, account.user)
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'ran statements A, B and C without a rejection on this major (U24)',
    () => {
      // Scenario: every admin-access read of this file resolved, so none of bool_or, coalesce, the
      // count over a subquery with ORDER BY ... LIMIT or the ::text cast of current_database()
      // failed on this server; the U14 run, which tolerates a rejection by design, cleared its own.
      expect(rejectedReads).toEqual([])
    },
    TEST_TIMEOUT_MS
  )
})

/**
 * Reads the members a condition records without asserting.
 *
 * @param condition - A row of the table.
 * @returns The members, or an empty list.
 */
function unassertedOf(condition: Condition): readonly string[] {
  return condition.unasserted ?? []
}

describe.each(POSTGRES_MAJORS)('PostgreSQL %i admin access with a cut scan', (major) => {
  let fixture: AdminServer | undefined

  beforeAll(async () => {
    fixture = await startAdminServer(major, { isPreloaded: false })
    const { superuser } = fixture
    // 10001 schemas, in batches: each batch is one transaction, which keeps the number of locks a
    // transaction holds far below the lock table's size.
    for (let batch = 0; batch < 11; batch += 1) {
      await superuser.query(
        `DO $$ BEGIN
           FOR i IN 1..1000 LOOP
             EXECUTE format('CREATE SCHEMA %I', 'cut_' || (${String(batch)} * 1000 + i));
           END LOOP;
         END $$`
      )
    }
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await fixture?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'reports null, never false, when the schema scan was cut and found nothing',
    async () => {
      // Scenario: more than 10000 empty schemas the role holds nothing on; the table scan is not
      // cut, so canWriteTable is a plain false, and the schema scan is cut, so it is null, and the
      // neutral verdict is null because one check could not answer "no".
      const { server } = requireFixture(fixture)
      const app = await bootAdminApp(server)
      try {
        const { adminAccess, role } = await readAccess(app, 'cut scan')

        expect(role.canCreateInSchema).toBeNull()
        expect(role.canWriteTable).toBe(false)
        expect(adminAccess).toEqual({ isSuperuser: false, canWrite: null })
        recordFinding(`cut scan PostgreSQL ${String(major)}`, role)
      } finally {
        await app.close()
      }
    },
    TEST_TIMEOUT_MS
  )
})
