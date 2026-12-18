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
  connectAs,
  createMonitoringRole,
  dataOf,
  dropRole,
  recordFinding,
  requireFixture,
  requirePresent,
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
  'canWriteTable',
  'canWriteSequence',
  'canSwitchToPrivilegedRole',
  'canSwitchToWritingRole'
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
  /** Other members the grant makes `true` as well; every member left out reads `false`. */
  readonly implied?: readonly (typeof MEMBERS)[number][]
}

/** The conditions of the "Admin access" row of the end-to-end proof: nine roles and two variants. */
const CONDITIONS: readonly Condition[] = [
  { label: 'a superuser', attribute: 'SUPERUSER', grants: [], member: 'isSuperuser' },
  { label: 'CREATEROLE', attribute: 'CREATEROLE', grants: [], member: 'canCreateRole' },
  { label: 'CREATEDB', attribute: 'CREATEDB', grants: [], member: 'canCreateDatabase' },
  {
    label: 'a member of pg_write_all_data',
    attribute: '',
    grants: [
      'CREATE SCHEMA {schema}',
      'CREATE TABLE {schema}.t (col integer)',
      'CREATE SEQUENCE {schema}.s',
      'GRANT pg_write_all_data TO {role}'
    ],
    member: 'canWriteAllData',
    // The role pg_write_all_data is itself one the member can switch to, and it writes the table.
    implied: ['canWriteTable', 'canWriteSequence', 'canSwitchToWritingRole']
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
 * @returns The neutral `adminAccess` and the section's members.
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
        // and, for every other member, false (a superuser excepted: it holds every privilege).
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
            const implied: readonly string[] = condition.implied ?? []
            for (const member of MEMBERS) {
              if (member !== condition.member) {
                expect([member, role[member]]).toEqual([member, implied.includes(member)])
              }
            }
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

  describe('a role that can switch to a role that writes', () => {
    /** A role a login role can `SET ROLE` to, and what it holds. */
    interface Reachable {
      /** What the role holds. */
      readonly label: string
      /** The role's attribute, after `NOLOGIN`. */
      readonly attribute: string
      /** The statements that grant it; `{role}` is the role switched to. */
      readonly grants: readonly string[]
      /** The member that must read `true`. */
      readonly member: 'canSwitchToPrivilegedRole' | 'canSwitchToWritingRole'
    }

    const REACHABLE: readonly Reachable[] = [
      {
        label: 'INSERT on one table',
        attribute: '',
        grants: [
          'CREATE SCHEMA {schema}',
          'CREATE TABLE {schema}.t (col integer)',
          'GRANT INSERT ON {schema}.t TO {role}'
        ],
        member: 'canSwitchToWritingRole'
      },
      {
        label: 'UPDATE on one sequence',
        attribute: '',
        grants: [
          'CREATE SCHEMA {schema}',
          'CREATE SEQUENCE {schema}.s',
          'GRANT UPDATE ON SEQUENCE {schema}.s TO {role}'
        ],
        member: 'canSwitchToWritingRole'
      },
      {
        label: 'INSERT on one view',
        attribute: '',
        grants: [
          'CREATE SCHEMA {schema}',
          'CREATE TABLE {schema}.t (col integer)',
          'CREATE VIEW {schema}.v AS SELECT col FROM {schema}.t',
          'GRANT INSERT ON {schema}.v TO {role}'
        ],
        member: 'canSwitchToWritingRole'
      },
      {
        label: 'the SUPERUSER attribute',
        attribute: 'SUPERUSER',
        grants: [],
        member: 'canSwitchToPrivilegedRole'
      },
      {
        label: 'the CREATEROLE attribute',
        attribute: 'CREATEROLE',
        grants: [],
        member: 'canSwitchToPrivilegedRole'
      },
      {
        label: 'the CREATEDB attribute',
        attribute: 'CREATEDB',
        grants: [],
        member: 'canSwitchToPrivilegedRole'
      },
      {
        label: 'CREATE on the database',
        attribute: '',
        grants: ['GRANT CREATE ON DATABASE {database} TO {role}'],
        member: 'canSwitchToPrivilegedRole'
      }
    ]

    /**
     * Creates a login role that does not inherit, and a role it is a member of.
     *
     * @param reachable - What the member role holds.
     * @param clause - The `WITH` clause of the grant of membership, or an empty string.
     * @returns The two roles and the schema the grants used.
     */
    async function createMember(
      reachable: Reachable,
      clause: string
    ): Promise<{ account: Account; group: string; schema: string }> {
      const { superuser, server } = requireFixture(fixture)
      const group = uniqueName('e2e_reach')
      const schema = uniqueName('e2e_rs')
      const account = await createLoginRole('NOINHERIT')
      await superuser.query(`CREATE ROLE ${group} NOLOGIN ${reachable.attribute}`)
      for (const statement of reachable.grants) {
        await superuser.query(fill(statement, group, schema, server.database))
      }
      await superuser.query(`GRANT ${group} TO ${account.user} ${clause}`)
      return { account, group, schema }
    }

    it.each(REACHABLE)(
      'reports canWrite true for a NOINHERIT member of a role with $label',
      async (reachable) => {
        // Scenario: the login role holds nothing itself and does not inherit the group's
        // privileges, so has_table_privilege answers false for it; it can still SET ROLE into the
        // group and write. The library reports the reach, and canWrite is true, not a false "safe".
        const { superuser } = requireFixture(fixture)
        const { account, group, schema } = await createMember(reachable, '')
        try {
          const { adminAccess, role } = await withApp(account, (app) =>
            readAccess(app, `reach ${reachable.label}`)
          )

          expect(role[reachable.member]).toBe(true)
          expect(role.canWriteTable).toBe(false)
          expect(role.canWriteSequence).toBe(false)
          expect(role.isSuperuser).toBe(false)
          expect(adminAccess?.canWrite).toBe(true)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
          await dropRole(superuser, group)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports canWrite false for a role that is not a member of the group',
      async () => {
        // Scenario: the control of the rows above: the same group, no membership.
        const { superuser } = requireFixture(fixture)
        const group = uniqueName('e2e_reach')
        const schema = uniqueName('e2e_rs')
        const account = await createLoginRole('NOINHERIT')
        try {
          await superuser.query(`CREATE ROLE ${group} NOLOGIN SUPERUSER`)
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE TABLE ${schema}.t (col integer)`)
          await superuser.query(`GRANT INSERT ON ${schema}.t TO ${group}`)

          const { adminAccess, role } = await withApp(account, (app) =>
            readAccess(app, 'no membership')
          )

          expect(adminAccess).toEqual({ isSuperuser: false, canWrite: false })
          expect(role.canSwitchToPrivilegedRole).toBe(false)
          expect(role.canSwitchToWritingRole).toBe(false)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
          await dropRole(superuser, group)
        }
      },
      TEST_TIMEOUT_MS
    )

    if (major >= 16) {
      it(
        'does not count a role the member may not SET to',
        async () => {
          // Scenario: from version 16 a grant can withhold the SET option; the member then cannot
          // SET ROLE into the group, and the group's table privilege is not the member's reach.
          const { superuser } = requireFixture(fixture)
          const reachable = requirePresent(REACHABLE[0], 'the first reachable row')
          const { account, group, schema } = await createMember(
            reachable,
            'WITH INHERIT FALSE, SET FALSE'
          )
          try {
            const { adminAccess, role } = await withApp(account, (app) =>
              readAccess(app, 'set false')
            )

            expect(role.canSwitchToWritingRole).toBe(false)
            expect(adminAccess).toEqual({ isSuperuser: false, canWrite: false })
          } finally {
            await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
            await dropRole(superuser, account.user)
            await dropRole(superuser, group)
          }
        },
        TEST_TIMEOUT_MS
      )
    }

    it(
      'counts a NOINHERIT member of pg_write_all_data',
      async () => {
        // Scenario: the member does not inherit the privileges, so USAGE is false and the inquiry
        // functions answer false for it; MEMBER is true, and the role can SET ROLE into it.
        const { superuser } = requireFixture(fixture)
        const account = await createLoginRole('NOINHERIT')
        try {
          await superuser.query(`GRANT pg_write_all_data TO ${account.user}`)

          const { adminAccess, role } = await withApp(account, (app) =>
            readAccess(app, 'noinherit pg_write_all_data')
          )

          expect(role.canWriteAllData).toBe(true)
          expect(role.canWriteTable).toBe(false)
          expect(adminAccess?.canWrite).toBe(true)
        } finally {
          await dropRole(superuser, account.user)
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('grant chains (the class of INHERIT and SET paths)', () => {
    /** A membership option pair of one edge of the chain. */
    interface Edge {
      /** Whether the member inherits the granted role's privileges. */
      readonly isInherit: boolean
      /** Whether the member can `SET ROLE` to the granted role. */
      readonly isSet: boolean
      /** Whether the member can grant the role to others, itself included, with every option. */
      readonly isAdmin: boolean
    }

    /** What a target's setup made: its role, and the statement that removes the rest. */
    interface Built {
      readonly role: string
      readonly drop: string
    }

    /** One target at the end of the chain, how it is built, and which members must show it. */
    interface Target {
      /** What the target is. */
      readonly label: string
      /** Builds the target; returns its role name, and the statements that remove what it made. */
      readonly build: (schema: string) => Promise<Built>
      /** The statement only the target's privileges allow; the server's answer is the ground truth. */
      readonly act: (schema: string) => string
      /** The members, either of which reads `true` when the login role reaches the target. */
      readonly members: readonly [keyof PostgresAdminRole, keyof PostgresAdminRole]
    }

    const TARGETS: readonly Target[] = [
      {
        label: 'a predefined write role',
        build: async (schema): Promise<Built> => {
          const { superuser } = requireFixture(fixture)
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE TABLE ${schema}.t (col integer)`)
          return { role: 'pg_write_all_data', drop: `DROP SCHEMA IF EXISTS ${schema} CASCADE` }
        },
        act: (schema) => `UPDATE ${schema}.t SET col = 1`,
        members: ['canWriteAllData', 'canSwitchToPrivilegedRole']
      },
      {
        label: 'the owner of a relation',
        build: async (schema): Promise<Built> => {
          const { superuser } = requireFixture(fixture)
          const role = uniqueName('e2e_target')
          await superuser.query(`CREATE ROLE ${role} NOLOGIN`)
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE TABLE ${schema}.t (col integer)`)
          await superuser.query(`ALTER TABLE ${schema}.t OWNER TO ${role}`)
          await superuser.query(`REVOKE ALL ON TABLE ${schema}.t FROM ${role}`)
          await superuser.query(`GRANT USAGE ON SCHEMA ${schema} TO PUBLIC`)
          return { role, drop: `DROP SCHEMA IF EXISTS ${schema} CASCADE` }
        },
        act: (schema) => `ALTER TABLE ${schema}.t ADD COLUMN extra integer`,
        members: ['hasOwnedObject', 'canSwitchToOwningRole']
      },
      {
        label: 'a member role that holds a write privilege',
        build: async (schema): Promise<Built> => {
          const { superuser } = requireFixture(fixture)
          const role = uniqueName('e2e_target')
          await superuser.query(`CREATE ROLE ${role} NOLOGIN`)
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE TABLE ${schema}.t (col integer)`)
          await superuser.query(`GRANT UPDATE ON TABLE ${schema}.t TO ${role}`)
          await superuser.query(`GRANT USAGE ON SCHEMA ${schema} TO PUBLIC`)
          return { role, drop: `DROP SCHEMA IF EXISTS ${schema} CASCADE` }
        },
        act: (schema) => `UPDATE ${schema}.t SET col = 1`,
        members: ['canWriteTable', 'canSwitchToWritingRole']
      }
    ]

    const OPTIONS: readonly Edge[] = [true, false].flatMap((isInherit) =>
      [true, false].flatMap((isSet) =>
        [true, false].map((isAdmin) => ({ isInherit, isSet, isAdmin }))
      )
    )
    const CHAINS = OPTIONS.flatMap((first) =>
      OPTIONS.map((second): readonly Edge[] => [first, second])
    )
    const FULL: Edge = { isInherit: true, isSet: true, isAdmin: false }
    const ONLY_INHERIT: Edge = { isInherit: true, isSet: false, isAdmin: false }
    const ONLY_SET: Edge = { isInherit: false, isSet: true, isAdmin: false }
    const ONLY_ADMIN: Edge = { isInherit: false, isSet: false, isAdmin: true }
    const NOTHING: Edge = { isInherit: false, isSet: false, isAdmin: false }
    // Three hops, each a different mix: transitivity of the rule, which the two-hop cells cannot show.
    const LONG_CHAINS: readonly (readonly Edge[])[] = [
      [ONLY_INHERIT, ONLY_INHERIT, ONLY_INHERIT],
      [ONLY_SET, ONLY_SET, ONLY_SET],
      [ONLY_SET, ONLY_INHERIT, ONLY_INHERIT],
      [ONLY_INHERIT, ONLY_SET, ONLY_SET],
      [ONLY_ADMIN, ONLY_ADMIN, ONLY_ADMIN],
      [ONLY_SET, ONLY_ADMIN, ONLY_INHERIT],
      [ONLY_SET, ONLY_INHERIT, ONLY_ADMIN],
      [ONLY_INHERIT, NOTHING, FULL],
      [FULL, ONLY_ADMIN, NOTHING]
    ]

    /**
     * The one rule, folded over the edges. A membership with `ADMIN` can be granted again to the
     * member with every option, so it counts as both `INHERIT` and `SET`. The login role holds the
     * privileges of a role it inherits through every edge, or after a `SET ROLE` into the role
     * before the edge; it can switch to a role through every edge that allows `SET`. Before
     * PostgreSQL 16 a membership carries no options and every grant reaches.
     *
     * @param edges - The grants from the login role to the target, in order.
     * @returns Whether the target's privileges are the login role's to use.
     */
    function isReached(edges: readonly Edge[]): boolean {
      if (major < 16) {
        return true
      }
      let isHeld = true
      let isSwitchable = true
      for (const edge of edges) {
        isHeld = (isHeld || isSwitchable) && (edge.isInherit || edge.isAdmin)
        isSwitchable = isSwitchable && (edge.isSet || edge.isAdmin)
      }
      return isHeld || isSwitchable
    }

    /**
     * Names a membership grant.
     *
     * @param edge - The options.
     * @returns The clause, empty before PostgreSQL 16, which has no options.
     */
    function clause(edge: Edge): string {
      if (major < 16) {
        return ''
      }
      const flag = (isOn: boolean): string => (isOn ? 'TRUE' : 'FALSE')
      return ` WITH INHERIT ${flag(edge.isInherit)}, SET ${flag(edge.isSet)}, ADMIN ${flag(edge.isAdmin)}`
    }

    /**
     * Asks the server itself. Connects as the login role and, in a transaction it rolls back, lets
     * it do all it may to reach the roles: grant any of them to itself, as itself or after a
     * `SET ROLE`, until nothing new succeeds; then tries the statement as itself and as each role.
     * Every attempt runs under a savepoint, so a refusal ends only that attempt.
     *
     * @param account - The login role.
     * @param roles - The roles of the chain, the target last.
     * @param statement - What only the target's privileges allow.
     * @returns Whether the statement ran as the login role or as any of the roles.
     */
    async function canAct(
      account: Account,
      roles: readonly string[],
      statement: string
    ): Promise<boolean> {
      const client = await connectAs(requireFixture(fixture).server, account, 'e2e-truth')
      const attempt = async (statements: readonly string[]): Promise<boolean> => {
        await client.query('SAVEPOINT attempt')
        try {
          for (const sql of statements) {
            await client.query(sql)
          }
          await client.query('ROLLBACK TO SAVEPOINT attempt')
          return true
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT attempt')
          return false
        }
      }
      try {
        await client.query('BEGIN')
        if (major >= 16) {
          let remaining = roles.length
          while (remaining > 0) {
            remaining -= 1
            for (const grantor of [undefined, ...roles]) {
              for (const granted of roles) {
                // Keep the grant when it succeeds, so the next attempt builds on it.
                await client.query('SAVEPOINT grant_try')
                try {
                  if (grantor !== undefined) {
                    await client.query(`SET LOCAL ROLE ${grantor}`)
                  }
                  await client.query(
                    `GRANT ${granted} TO ${account.user} WITH INHERIT TRUE, SET TRUE`
                  )
                  await client.query('RESET ROLE')
                  await client.query('RELEASE SAVEPOINT grant_try')
                } catch {
                  await client.query('ROLLBACK TO SAVEPOINT grant_try')
                }
              }
            }
          }
        }
        for (const role of [undefined, ...roles]) {
          if (
            await attempt([...(role === undefined ? [] : [`SET LOCAL ROLE ${role}`]), statement])
          ) {
            return true
          }
        }
        return false
      } finally {
        await client.query('ROLLBACK').catch(() => undefined)
        await client.end()
      }
    }

    // Before 16 the options do not exist, so one chain stands for all of them.
    const RUN = major < 16 ? CHAINS.slice(0, 1) : [...CHAINS, ...LONG_CHAINS]

    const describeChain = (edges: readonly Edge[]): string =>
      edges
        .map((e) => `${e.isInherit ? 'I' : '-'}${e.isSet ? 'S' : '-'}${e.isAdmin ? 'A' : '-'}`)
        .join(' > ')

    describe.each(TARGETS)('target: $label', (target) => {
      it.each(RUN.map((edges) => ({ edges, name: describeChain(edges) })))(
        'reads the target reached exactly when the rule says, for $name',
        async ({ edges }) => {
          const { superuser } = requireFixture(fixture)
          const bridges = edges.slice(1).map(() => uniqueName('e2e_bridge'))
          const schema = uniqueName('e2e_chain')
          const account = await createLoginRole('')
          let drop = 'SELECT 1'
          let built: Built | undefined
          try {
            built = await target.build(schema)
            drop = built.drop
            // The chain: login > bridge[0] > ... > bridge[n-1] > target.
            const path = [account.user, ...bridges, built.role]
            for (const bridge of bridges) {
              await superuser.query(`CREATE ROLE ${bridge} NOLOGIN`)
            }
            for (let index = edges.length - 1; index >= 0; index -= 1) {
              const edge = edges[index]
              const member = path[index]
              const granted = path[index + 1]
              if (edge === undefined || member === undefined || granted === undefined) {
                throw new Error('the chain has a gap')
              }
              await superuser.query(`GRANT ${granted} TO ${member}${clause(edge)}`)
            }

            // The ground truth, from the server: the rule below must equal what it does.
            const isServerAllowed = await canAct(
              account,
              [...bridges, built.role],
              target.act(schema)
            )
            expect({ isServerAllowed }).toEqual({ isServerAllowed: isReached(edges) })

            const { adminAccess, role } = await withApp(account, (app) =>
              readAccess(app, `chain to ${target.label}`)
            )
            const isReaching = target.members.some((member) => role[member] === true)

            expect({ isReaching, canWrite: adminAccess?.canWrite }).toEqual({
              isReaching: isReached(edges),
              canWrite: isReached(edges)
            })
          } finally {
            await superuser.query(drop)
            if (built !== undefined && built.role !== 'pg_write_all_data') {
              await dropRole(superuser, built.role)
            }
            await dropRole(superuser, account.user)
            for (const bridge of bridges) {
              await dropRole(superuser, bridge)
            }
          }
        },
        TEST_TIMEOUT_MS
      )
    })
  })

  describe('ownership (D33)', () => {
    /** What an owner holds that its own privileges do not show. */
    const OWNED = [
      {
        label: 'a table',
        create: ['CREATE SCHEMA {schema}', 'CREATE TABLE {schema}.t (col integer)'],
        alter: 'ALTER TABLE {schema}.t OWNER TO {owner}',
        revoke: 'REVOKE ALL ON TABLE {schema}.t FROM {owner}'
      },
      {
        label: 'a sequence',
        create: ['CREATE SCHEMA {schema}', 'CREATE SEQUENCE {schema}.q'],
        alter: 'ALTER SEQUENCE {schema}.q OWNER TO {owner}',
        revoke: 'REVOKE ALL ON SEQUENCE {schema}.q FROM {owner}'
      },
      {
        label: 'a materialized view',
        create: ['CREATE SCHEMA {schema}', 'CREATE MATERIALIZED VIEW {schema}.m AS SELECT 1 AS c'],
        alter: 'ALTER MATERIALIZED VIEW {schema}.m OWNER TO {owner}',
        revoke: 'REVOKE ALL ON TABLE {schema}.m FROM {owner}'
      },
      {
        label: 'a schema',
        create: ['CREATE SCHEMA {schema}'],
        alter: 'ALTER SCHEMA {schema} OWNER TO {owner}',
        revoke: 'REVOKE ALL ON SCHEMA {schema} FROM {owner}'
      },
      {
        label: 'a function',
        create: [
          'CREATE SCHEMA {schema}',
          'CREATE FUNCTION {schema}.f() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$'
        ],
        alter: 'ALTER FUNCTION {schema}.f() OWNER TO {owner}',
        revoke: 'REVOKE ALL ON FUNCTION {schema}.f() FROM {owner}, PUBLIC'
      }
    ] as const

    /**
     * Builds what the owner owns, with the owner's own privileges revoked.
     *
     * @param owned - The row.
     * @param owner - The owning role.
     * @param schema - The schema's name.
     */
    async function buildOwned(
      owned: (typeof OWNED)[number],
      owner: string,
      schema: string
    ): Promise<void> {
      const { superuser } = requireFixture(fixture)
      for (const statement of owned.create) {
        await superuser.query(statement.replaceAll('{schema}', schema))
      }
      for (const statement of [owned.alter, owned.revoke]) {
        await superuser.query(statement.replaceAll('{schema}', schema).replaceAll('{owner}', owner))
      }
    }

    it.each(OWNED)(
      'reports hasOwnedObject and canWrite true for the owner of $label with its own privileges revoked',
      async (owned) => {
        // Scenario: an owner can drop, alter or truncate what it owns and grant itself its
        // privileges back, so the revoked privileges show nothing: only ownership does.
        const { superuser } = requireFixture(fixture)
        const account = await createLoginRole('')
        const schema = uniqueName('e2e_own')
        try {
          await buildOwned(owned, account.user, schema)

          const { adminAccess, role } = await withApp(account, (app) =>
            readAccess(app, `owner of ${owned.label}`)
          )

          expect(role.hasOwnedObject).toBe(true)
          expect(role.canWriteTable).toBe(false)
          expect(role.canSwitchToOwningRole).toBe(false)
          expect(adminAccess?.canWrite).toBe(true)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
        }
      },
      TEST_TIMEOUT_MS
    )

    it.each(OWNED)(
      'reports canSwitchToOwningRole true for a NOINHERIT member of the owner of $label',
      async (owned) => {
        // Scenario: the owner is a group the login role does not inherit from and can SET ROLE
        // into; the group's ownership is the login role's reach.
        const { superuser } = requireFixture(fixture)
        const group = uniqueName('e2e_owner')
        const schema = uniqueName('e2e_own')
        const account = await createLoginRole('NOINHERIT')
        try {
          await superuser.query(`CREATE ROLE ${group} NOLOGIN`)
          await buildOwned(owned, group, schema)
          await superuser.query(`GRANT ${group} TO ${account.user}`)

          const { adminAccess, role } = await withApp(account, (app) =>
            readAccess(app, `reach owner of ${owned.label}`)
          )

          expect(role.canSwitchToOwningRole).toBe(true)
          expect(role.hasOwnedObject).toBe(false)
          expect(adminAccess?.canWrite).toBe(true)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
          await dropRole(superuser, group)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports both ownership members false for a role that owns nothing and reaches no owner',
      async () => {
        // Scenario: the control of the rows above: an owner exists, the role has no tie to it.
        const { superuser } = requireFixture(fixture)
        const group = uniqueName('e2e_owner')
        const schema = uniqueName('e2e_own')
        const account = await createLoginRole('')
        try {
          await superuser.query(`CREATE ROLE ${group} NOLOGIN`)
          await buildOwned(requirePresent(OWNED[0], 'the first owned row'), group, schema)

          const { adminAccess, role } = await withApp(account, (app) =>
            readAccess(app, 'owns nothing')
          )

          expect(role.hasOwnedObject).toBe(false)
          expect(role.canSwitchToOwningRole).toBe(false)
          expect(adminAccess).toEqual({ isSuperuser: false, canWrite: false })
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
          await dropRole(superuser, group)
        }
      },
      TEST_TIMEOUT_MS
    )

    if (major >= 16) {
      it(
        'does not count the owner of a role the member may neither SET to nor inherit from',
        async () => {
          // Scenario: WITH INHERIT FALSE, SET FALSE leaves the member with neither the privileges
          // nor the switch, so the group's ownership is not the member's reach.
          const { superuser } = requireFixture(fixture)
          const group = uniqueName('e2e_owner')
          const schema = uniqueName('e2e_own')
          const account = await createLoginRole('NOINHERIT')
          try {
            await superuser.query(`CREATE ROLE ${group} NOLOGIN`)
            await buildOwned(requirePresent(OWNED[0], 'the first owned row'), group, schema)
            await superuser.query(`GRANT ${group} TO ${account.user} WITH INHERIT FALSE, SET FALSE`)

            const { adminAccess, role } = await withApp(account, (app) =>
              readAccess(app, 'owner set false')
            )

            expect(role.canSwitchToOwningRole).toBe(false)
            expect(adminAccess).toEqual({ isSuperuser: false, canWrite: false })
          } finally {
            await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
            await dropRole(superuser, account.user)
            await dropRole(superuser, group)
          }
        },
        TEST_TIMEOUT_MS
      )

      it.each(OWNED)(
        'reports hasOwnedObject true for an inheriting member of the owner of $label that cannot SET ROLE',
        async (owned) => {
          // Scenario: WITH INHERIT TRUE, SET FALSE the member holds the owner's rights, which
          // include dropping and altering what the owner owns, without the switch.
          const { superuser } = requireFixture(fixture)
          const group = uniqueName('e2e_owner')
          const schema = uniqueName('e2e_own')
          const account = await createLoginRole('')
          try {
            await superuser.query(`CREATE ROLE ${group} NOLOGIN`)
            await buildOwned(owned, group, schema)
            await superuser.query(`GRANT ${group} TO ${account.user} WITH INHERIT TRUE, SET FALSE`)

            const { adminAccess, role } = await withApp(account, (app) =>
              readAccess(app, `inherit owner of ${owned.label}`)
            )

            expect(role.canSwitchToOwningRole).toBe(false)
            expect(role.hasOwnedObject).toBe(true)
            expect(adminAccess?.canWrite).toBe(true)
          } finally {
            await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
            await dropRole(superuser, account.user)
            await dropRole(superuser, group)
          }
        },
        TEST_TIMEOUT_MS
      )

      it.each([
        { predefined: 'pg_write_all_data', options: 'INHERIT TRUE, SET FALSE', isPrivileged: true },
        {
          predefined: 'pg_write_server_files',
          options: 'INHERIT TRUE, SET FALSE',
          isPrivileged: true
        },
        {
          predefined: 'pg_execute_server_program',
          options: 'INHERIT TRUE, SET FALSE',
          isPrivileged: true
        },
        {
          predefined: 'pg_write_server_files',
          options: 'INHERIT FALSE, SET FALSE',
          isPrivileged: false
        }
      ])(
        'reads canSwitchToPrivilegedRole $isPrivileged for a role it can SET ROLE to that holds $predefined with $options',
        async ({ predefined, options, isPrivileged }) => {
          // Scenario: the bridge holds the predefined role's privileges only by inheritance, and the
          // login role can SET ROLE to the bridge without inheriting it: neither check of statement
          // A sees the predefined role, yet after SET ROLE the privileges are the role's own.
          const { superuser } = requireFixture(fixture)
          const bridge = uniqueName('e2e_bridge')
          const account = await createLoginRole('')
          try {
            await superuser.query(`CREATE ROLE ${bridge} NOLOGIN`)
            await superuser.query(`GRANT ${predefined} TO ${bridge} WITH ${options}`)
            await superuser.query(`GRANT ${bridge} TO ${account.user} WITH INHERIT FALSE, SET TRUE`)

            const { adminAccess, role } = await withApp(account, (app) =>
              readAccess(app, `bridge to ${predefined}`)
            )

            expect(role.canWriteAllData).toBe(false)
            expect(role.canWriteServerFiles).toBe(false)
            expect(role.canSwitchToPrivilegedRole).toBe(isPrivileged)
            expect(adminAccess?.canWrite).toBe(isPrivileged)
          } finally {
            await dropRole(superuser, account.user)
            await dropRole(superuser, bridge)
          }
        },
        TEST_TIMEOUT_MS
      )

      it.each(['pg_write_all_data', 'pg_write_server_files'] as const)(
        'does not count a grant of %s with INHERIT FALSE and SET FALSE',
        async (predefined) => {
          // Scenario: the member neither inherits the role's privileges nor can SET ROLE into it,
          // so it holds nothing of it; MEMBER alone, which ignores both options, read true.
          const { superuser } = requireFixture(fixture)
          const account = await createLoginRole('')
          try {
            await superuser.query(
              `GRANT ${predefined} TO ${account.user} WITH INHERIT FALSE, SET FALSE`
            )

            const { adminAccess, role } = await withApp(account, (app) =>
              readAccess(app, `${predefined} set false`)
            )

            expect(role.canWriteAllData).toBe(false)
            expect(role.canWriteServerFiles).toBe(false)
            expect(adminAccess).toEqual({ isSuperuser: false, canWrite: false })
          } finally {
            await dropRole(superuser, account.user)
          }
        },
        TEST_TIMEOUT_MS
      )

      it.each(['pg_write_all_data', 'pg_write_server_files'] as const)(
        'counts a grant of %s with INHERIT TRUE and SET FALSE',
        async (predefined) => {
          // Scenario: USAGE is the inheritance of the privileges: an inheriting member holds them
          // although it cannot SET ROLE, and a role with no tables must still read true.
          const { superuser } = requireFixture(fixture)
          const account = await createLoginRole('')
          try {
            await superuser.query(
              `GRANT ${predefined} TO ${account.user} WITH INHERIT TRUE, SET FALSE`
            )

            const { role } = await withApp(account, (app) =>
              readAccess(app, `${predefined} inherit only`)
            )

            expect(
              predefined === 'pg_write_all_data' ? role.canWriteAllData : role.canWriteServerFiles
            ).toBe(true)
          } finally {
            await dropRole(superuser, account.user)
          }
        },
        TEST_TIMEOUT_MS
      )
    }
  })

  describe('the kinds of relation the table scan covers', () => {
    it(
      'counts INSERT on a view the role has no table grant under',
      async () => {
        // Scenario: the table behind the view has no grant; the view is auto-updatable, so the
        // grant on the view is a write.
        const { superuser } = requireFixture(fixture)
        const schema = uniqueName('e2e_view')
        const account = await createLoginRole('')
        try {
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE TABLE ${schema}.t (col integer)`)
          await superuser.query(`CREATE VIEW ${schema}.v AS SELECT col FROM ${schema}.t`)
          await superuser.query(`GRANT INSERT ON ${schema}.v TO ${account.user}`)

          const { adminAccess, role } = await withApp(account, (app) => readAccess(app, 'view'))

          expect(role.canWriteTable).toBe(true)
          expect(role.canWriteSequence).toBe(false)
          expect(adminAccess?.canWrite).toBe(true)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'counts INSERT on a foreign table',
      async () => {
        // Scenario: the only grant is on a foreign table (relkind f).
        const { superuser } = requireFixture(fixture)
        const schema = uniqueName('e2e_ft')
        const server = uniqueName('e2e_fs')
        const account = await createLoginRole('')
        try {
          await superuser.query('CREATE EXTENSION IF NOT EXISTS file_fdw')
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE SERVER ${server} FOREIGN DATA WRAPPER file_fdw`)
          await superuser.query(
            `CREATE FOREIGN TABLE ${schema}.f (col text) SERVER ${server}
               OPTIONS (filename '/etc/hostname')`
          )
          await superuser.query(`GRANT INSERT ON ${schema}.f TO ${account.user}`)

          const { adminAccess, role } = await withApp(account, (app) =>
            readAccess(app, 'foreign table')
          )

          expect(role.canWriteTable).toBe(true)
          expect(adminAccess?.canWrite).toBe(true)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await superuser.query(`DROP SERVER IF EXISTS ${server} CASCADE`)
          await dropRole(superuser, account.user)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'counts UPDATE on a sequence and not USAGE',
      async () => {
        // Scenario: USAGE lets the role draw values and is no write; UPDATE lets it set the value.
        const { superuser } = requireFixture(fixture)
        const schema = uniqueName('e2e_seq')
        const account = await createLoginRole('')
        try {
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE SEQUENCE ${schema}.s`)
          await superuser.query(`GRANT USAGE ON SEQUENCE ${schema}.s TO ${account.user}`)

          const used = await withApp(account, (app) => readAccess(app, 'sequence usage'))

          expect(used.role.canWriteSequence).toBe(false)
          expect(used.adminAccess?.canWrite).toBe(false)

          await superuser.query(`GRANT UPDATE ON SEQUENCE ${schema}.s TO ${account.user}`)

          const updated = await withApp(account, (app) => readAccess(app, 'sequence update'))

          expect(updated.role.canWriteSequence).toBe(true)
          expect(updated.role.canWriteTable).toBe(false)
          expect(updated.adminAccess?.canWrite).toBe(true)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await dropRole(superuser, account.user)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'settles that the inquiry functions reflect pg_write_all_data, for a member that inherits',
      async () => {
        // Scenario: the documentation of the predefined roles says the role writes tables, views,
        // sequences and large objects "as if having INSERT, UPDATE, and DELETE rights", and the
        // page of the inquiry functions does not say they report it. Measured on this major: a
        // member that inherits is answered true for a table, a view, a foreign table and a
        // sequence, and a member that does not inherit is answered false for all four.
        const { superuser } = requireFixture(fixture)
        const schema = uniqueName('e2e_pwad')
        const fdw = uniqueName('e2e_pfs')
        const inheriting = uniqueName('e2e_inh')
        const bare = uniqueName('e2e_noinh')
        try {
          await superuser.query('CREATE EXTENSION IF NOT EXISTS file_fdw')
          await superuser.query(`CREATE SCHEMA ${schema}`)
          await superuser.query(`CREATE TABLE ${schema}.t (col integer)`)
          await superuser.query(`CREATE VIEW ${schema}.v AS SELECT col FROM ${schema}.t`)
          await superuser.query(`CREATE SEQUENCE ${schema}.s`)
          await superuser.query(`CREATE SERVER ${fdw} FOREIGN DATA WRAPPER file_fdw`)
          await superuser.query(
            `CREATE FOREIGN TABLE ${schema}.f (col text) SERVER ${fdw}
               OPTIONS (filename '/etc/hostname')`
          )
          await superuser.query(`CREATE ROLE ${inheriting} LOGIN INHERIT`)
          await superuser.query(`CREATE ROLE ${bare} LOGIN NOINHERIT`)
          await superuser.query(`GRANT pg_write_all_data TO ${inheriting}, ${bare}`)

          const [answers] = await rowsOf<Record<string, boolean>>(
            requireFixture(fixture),
            `SELECT ${['t', 'v', 'f']
              .flatMap((relation) =>
                [inheriting, bare].map(
                  (role) =>
                    `has_table_privilege('${role}', '${schema}.${relation}', 'INSERT, UPDATE, DELETE')
                      AS ${role}_${relation}`
                )
              )
              .join(', ')},
              has_sequence_privilege('${inheriting}', '${schema}.s', 'UPDATE') AS ${inheriting}_s,
              has_sequence_privilege('${bare}', '${schema}.s', 'UPDATE') AS ${bare}_s`
          )

          for (const relation of ['t', 'v', 'f', 's']) {
            expect([relation, answers?.[`${inheriting}_${relation}`]]).toEqual([relation, true])
            expect([relation, answers?.[`${bare}_${relation}`]]).toEqual([relation, false])
          }
          recordFinding(`pg_write_all_data inquiry PostgreSQL ${String(major)}`, answers)
        } finally {
          await superuser.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
          await superuser.query(`DROP SERVER IF EXISTS ${fdw} CASCADE`)
          await dropRole(superuser, inheriting)
          await dropRole(superuser, bare)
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
    'ran statements A, B, C and D without a rejection on this major (U24)',
    () => {
      // Scenario: every admin-access read of this file resolved, so none of bool_or, coalesce, the
      // count over a subquery with ORDER BY ... LIMIT or the ::text cast of current_database()
      // failed on this server; the U14 run, which tolerates a rejection by design, cleared its own.
      expect(rejectedReads).toEqual([])
    },
    TEST_TIMEOUT_MS
  )
})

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
