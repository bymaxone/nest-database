/**
 * Unit tests for the admin-access read.
 *
 * Layer: unit.
 * Goal: the four statements run in order inside one envelope with the scan limit plus one; every
 * combination of the scan table folds as the specification states; a check the server did not
 * answer is `null`, never `false`; `canWrite` is `true` with one `true`, `false` only with all
 * eleven `false`, and `null` otherwise; and any rejected statement fails the whole read.
 * Mocks: the `pg` double stands in for the admin pool; the read envelope is the real one.
 */
import { DATABASE_ERROR_CODES } from '@bymax-one/nest-database'

import {
  inEnvelope,
  inFailedEnvelope,
  readContext,
  readHarness,
  rejectionOf,
  sentStatements,
  stateError
} from '../../../test/support/pg-read-helpers'
import {
  ADMIN_ACCESS_ROLE,
  ADMIN_ACCESS_SCHEMAS,
  ADMIN_ACCESS_SWITCHABLE,
  ADMIN_ACCESS_TABLES
} from '../sql/admin-access.sql'
import {
  foldScan,
  POSTGRES_PRIVILEGE_SCAN_LIMIT,
  queryAdminRole,
  readAdminAccess,
  toAdminAccess
} from './admin-access.read'

import type { PoolDouble, StatementOutcome } from '../../../test/doubles/pg.double'
import type { PostgresAdminRole } from '../sections/postgres-admin-role'
import type { DatabaseException } from '@bymax-one/nest-database'
import type { PoolClient } from 'pg'

/** The scan limit plus one, which statements B, C and D bind. */
const BOUND = [10001]

/** Statement A's row with every check answering `false`: the profile of the monitoring role. */
const ROLE_ROW = {
  is_superuser: false,
  can_create_role: false,
  can_create_database: false,
  can_write_all_data: false,
  can_write_server_files: false,
  can_create_in_database: false
}

/** Statement D's row for a role that can switch to no other role. */
const SWITCHABLE_ROW = {
  roles_examined: '0',
  relations_examined: '40',
  pairs_examined: '0',
  owned_relations_examined: '0',
  owned_schemas_examined: '0',
  owned_functions_examined: '0',
  can_switch_to_privileged: false,
  can_switch_to_write: false,
  has_owned_object: false,
  can_switch_to_owning: false
}

/** Statement C's row with nothing granted. */
const TABLES_ROW = { examined: '40', can_write: false, can_write_sequence: false }

/** What each of the four statements answers; a left-out one answers "nothing granted". */
interface Answers {
  readonly role?: StatementOutcome
  readonly schemas?: StatementOutcome
  readonly tables?: StatementOutcome
  readonly switchable?: StatementOutcome
}

/**
 * Scripts the four statements.
 *
 * @param double - The pool double.
 * @param answers - What each statement answers; by default the monitoring role's profile.
 */
function script(double: PoolDouble, answers: Answers = {}): void {
  double.scriptStatement(ADMIN_ACCESS_ROLE, answers.role ?? { rows: [ROLE_ROW] })
  double.scriptStatement(
    ADMIN_ACCESS_SCHEMAS,
    answers.schemas ?? { rows: [{ examined: '3', can_create: false }] }
  )
  double.scriptStatement(ADMIN_ACCESS_TABLES, answers.tables ?? { rows: [TABLES_ROW] })
  double.scriptStatement(ADMIN_ACCESS_SWITCHABLE, answers.switchable ?? { rows: [SWITCHABLE_ROW] })
}

/**
 * Every member of `PostgresAdminRole` with one value.
 *
 * @param isSet - The value of every member.
 * @returns The role.
 */
function roleOf(isSet: boolean | null): PostgresAdminRole {
  return {
    isSuperuser: isSet,
    canCreateRole: isSet,
    canCreateDatabase: isSet,
    canWriteAllData: isSet,
    canWriteServerFiles: isSet,
    canCreateInDatabase: isSet,
    canCreateInSchema: isSet,
    canWriteTable: isSet,
    canWriteSequence: isSet,
    canSwitchToPrivilegedRole: isSet,
    canSwitchToWritingRole: isSet,
    hasOwnedObject: isSet,
    canSwitchToOwningRole: isSet
  }
}

/** Credential-shaped values that no output of the read may ever contain. */
const SENTINELS = [
  'postgres://sentinel-user:sentinel-password@sentinel-host.example:6543/sentinel-db',
  'sentinel-user',
  'sentinel-password',
  'sentinel-host.example'
] as const

/**
 * Statement A's row with every alias and every extra column a server could send carrying a
 * sentinel instead of a boolean.
 */
const SENTINEL_ROLE_ROW = {
  is_superuser: SENTINELS[1],
  can_create_role: SENTINELS[2],
  can_create_database: SENTINELS[3],
  can_write_all_data: SENTINELS[0],
  can_write_server_files: SENTINELS[1],
  can_create_in_database: SENTINELS[2],
  rolname: SENTINELS[1],
  rolpassword: SENTINELS[2],
  usename: SENTINELS[1],
  client_addr: SENTINELS[3],
  conninfo: SENTINELS[0]
}

/**
 * Asserts that a serialized output contains none of the sentinels.
 *
 * @param output - What the read returned or rejected with.
 */
function expectNoSentinel(output: unknown): void {
  // Wrapping keeps an `undefined` output serializable, so the check never runs on `undefined`.
  const serialized = JSON.stringify({ output })
  for (const sentinel of SENTINELS) {
    expect(serialized).not.toContain(sentinel)
  }
}

/** The members of `PostgresAdminRole`, to vary one at a time. */
const MEMBERS = Object.keys(roleOf(false)) as (keyof PostgresAdminRole)[]

describe('POSTGRES_PRIVILEGE_SCAN_LIMIT', () => {
  it('is 10000', () => {
    // Scenario: the cap of §11.7 on the schemas and the tables a check examines.
    expect(POSTGRES_PRIVILEGE_SCAN_LIMIT).toBe(10000)
  })
})

describe('foldScan', () => {
  it.each<[string, number, boolean | null, boolean | null]>([
    ['examined at the limit, granted', 10000, true, true],
    ['examined below the limit, granted', 3, true, true],
    ['examined above the limit, granted: one grant is enough', 10001, true, true],
    ['examined below the limit, not granted', 3, false, false],
    ['examined exactly the limit, not granted: every one was examined', 10000, false, false],
    ['nothing examined, not granted', 0, false, false],
    ['examined above the limit, not granted: what was cut may hold a grant', 10001, false, null],
    ['examined below the limit, unanswered', 3, null, null],
    ['examined above the limit, unanswered', 10001, null, null]
  ])('folds %s', (_label, examined, isGranted, isExpected) => {
    // Scenario: each row of the scan table of §11.7, with the boundary on both sides of the limit.
    expect(foldScan(examined, isGranted)).toBe(isExpected)
  })
})

describe('toAdminAccess', () => {
  it('reports canWrite false only when all eleven checks are false', () => {
    // Scenario: the profile of the monitoring role (§17.1).
    expect(toAdminAccess(roleOf(false))).toEqual({ isSuperuser: false, canWrite: false })
  })

  it('reports canWrite null when every check is unanswered', () => {
    // Scenario: nothing answered, so no "no" may be given.
    expect(toAdminAccess(roleOf(null))).toEqual({ isSuperuser: null, canWrite: null })
  })

  it.each(MEMBERS)('reports canWrite true when only %s is true', (member) => {
    // Scenario: one `true` among `false`s, whichever member carries it, is a write privilege.
    const role = { ...roleOf(false), [member]: true }

    expect(toAdminAccess(role).canWrite).toBe(true)
  })

  it.each(MEMBERS)('reports canWrite true when %s is true among unanswered checks', (member) => {
    // Scenario: one `true` among `null`s still decides: the role can write.
    const role = { ...roleOf(null), [member]: true }

    expect(toAdminAccess(role).canWrite).toBe(true)
  })

  it.each(MEMBERS)('reports canWrite null when only %s is unanswered', (member) => {
    // Scenario: ten `false` and one `null`: one unanswered check withholds the "no".
    const role = { ...roleOf(false), [member]: null }

    expect(toAdminAccess(role).canWrite).toBeNull()
  })

  it.each([true, false, null])('passes isSuperuser %p through', (isSuperuser) => {
    // Scenario: the superuser flag is the role's own, unchanged.
    expect(toAdminAccess({ ...roleOf(false), isSuperuser }).isSuperuser).toBe(isSuperuser)
  })
})

describe('queryAdminRole', () => {
  it('sends the four statements in order, B, C and D bound to the scan limit plus one', async () => {
    // Scenario: A takes no value; B, C and D take 10001.
    const { double } = readHarness()
    script(double)

    await queryAdminRole(double.createClient() as unknown as PoolClient)

    expect(sentStatements(double)).toEqual([
      [ADMIN_ACCESS_ROLE, undefined],
      [ADMIN_ACCESS_SCHEMAS, BOUND],
      [ADMIN_ACCESS_TABLES, BOUND],
      [ADMIN_ACCESS_SWITCHABLE, BOUND]
    ])
  })

  it('maps each answer to its own member', async () => {
    // Scenario: six aliases of statement A and the two scans each land in their own member; the
    // values are all different so a swapped pair is caught.
    const { double } = readHarness()
    script(double, {
      role: {
        rows: [
          {
            is_superuser: true,
            can_create_role: false,
            can_create_database: true,
            can_write_all_data: false,
            can_write_server_files: true,
            can_create_in_database: false
          }
        ]
      },
      schemas: { rows: [{ examined: '2', can_create: true }] },
      tables: { rows: [{ examined: '9', can_write: false, can_write_sequence: true }] },
      switchable: {
        rows: [
          {
            roles_examined: '2',
            relations_examined: '9',
            pairs_examined: '18',
            owned_relations_examined: '9',
            owned_schemas_examined: '2',
            owned_functions_examined: '4',
            can_switch_to_privileged: false,
            can_switch_to_write: true,
            has_owned_object: false,
            can_switch_to_owning: true
          }
        ]
      }
    })

    const role = await queryAdminRole(double.createClient() as unknown as PoolClient)

    expect(role).toEqual({
      isSuperuser: true,
      canCreateRole: false,
      canCreateDatabase: true,
      canWriteAllData: false,
      canWriteServerFiles: true,
      canCreateInDatabase: false,
      canCreateInSchema: true,
      canWriteTable: false,
      canWriteSequence: true,
      canSwitchToPrivilegedRole: false,
      canSwitchToWritingRole: true,
      hasOwnedObject: false,
      canSwitchToOwningRole: true
    })
  })

  it('reads the aliases of statement A, never a catalog column name', async () => {
    // Scenario: a row that carries the catalog's names answers nothing: those are not the
    // statement's output columns.
    const { double } = readHarness()
    script(double, {
      role: { rows: [{ rolsuper: true, rolcreaterole: true, rolcreatedb: true }] }
    })

    const role = await queryAdminRole(double.createClient() as unknown as PoolClient)

    expect(role).toMatchObject({
      isSuperuser: null,
      canCreateRole: null,
      canCreateDatabase: null
    })
  })

  it('gives null for every member of statement A when it returns no row', async () => {
    // Scenario: no row for the current user; the scans still answer.
    const { double } = readHarness()
    script(double, { role: { rows: [] } })

    const role = await queryAdminRole(double.createClient() as unknown as PoolClient)

    expect(role).toEqual({
      isSuperuser: null,
      canCreateRole: null,
      canCreateDatabase: null,
      canWriteAllData: null,
      canWriteServerFiles: null,
      canCreateInDatabase: null,
      canCreateInSchema: false,
      canWriteTable: false,
      canWriteSequence: false,
      canSwitchToPrivilegedRole: false,
      canSwitchToWritingRole: false,
      hasOwnedObject: false,
      canSwitchToOwningRole: false
    })
  })

  it('gives null, not false, for a check whose predefined roles the server lacks', async () => {
    // Scenario: the sub-selects return NULL when `pg_write_all_data` or the two server-file roles
    // do not exist; the check is unanswered (U16).
    const { double } = readHarness()
    script(double, {
      role: {
        rows: [{ ...ROLE_ROW, can_write_all_data: null, can_write_server_files: null }]
      }
    })

    const role = await queryAdminRole(double.createClient() as unknown as PoolClient)

    expect(role.canWriteAllData).toBeNull()
    expect(role.canWriteServerFiles).toBeNull()
    expect(role.isSuperuser).toBe(false)
  })

  it('gives null for a value that is not a boolean', async () => {
    // Scenario: the driver returns booleans; anything else is not an answer.
    const { double } = readHarness()
    script(double, {
      role: { rows: [{ ...ROLE_ROW, is_superuser: 't', can_create_role: 1 }] },
      schemas: { rows: [{ examined: '3', can_create: 'f' }] },
      tables: { rows: [{ examined: '3', can_write: 0, can_write_sequence: 'f' }] },
      switchable: {
        rows: [
          {
            ...SWITCHABLE_ROW,
            can_switch_to_privileged: 1,
            can_switch_to_write: 't',
            has_owned_object: 0,
            can_switch_to_owning: 'f'
          }
        ]
      }
    })

    const role = await queryAdminRole(double.createClient() as unknown as PoolClient)

    expect(role).toMatchObject({
      isSuperuser: null,
      canCreateRole: null,
      canCreateInSchema: null,
      canWriteTable: null,
      canWriteSequence: null,
      canSwitchToPrivilegedRole: null,
      canSwitchToWritingRole: null,
      hasOwnedObject: null,
      canSwitchToOwningRole: null
    })
  })

  it.each([
    [
      'schemas',
      { schemas: { rows: [{ examined: '10001', can_create: false }] } },
      'canCreateInSchema'
    ],
    ['tables', { tables: { rows: [{ ...TABLES_ROW, examined: '10001' }] } }, 'canWriteTable'],
    [
      'tables, for sequences',
      { tables: { rows: [{ ...TABLES_ROW, examined: '10001' }] } },
      'canWriteSequence'
    ],
    [
      'the roles it can switch to, for privileged ones',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, roles_examined: '10001' }] } },
      'canSwitchToPrivilegedRole'
    ],
    [
      'the roles it can switch to, for writing ones',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, roles_examined: '10001' }] } },
      'canSwitchToWritingRole'
    ],
    [
      'the relations a switchable role may write',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, relations_examined: '10001' }] } },
      'canSwitchToWritingRole'
    ],
    [
      'the pairs of switchable roles and relations',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, pairs_examined: '10001' }] } },
      'canSwitchToWritingRole'
    ],
    [
      'the owned relations',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, owned_relations_examined: '10001' }] } },
      'hasOwnedObject'
    ],
    [
      'the owned schemas',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, owned_schemas_examined: '10001' }] } },
      'hasOwnedObject'
    ],
    [
      'the owned functions',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, owned_functions_examined: '10001' }] } },
      'hasOwnedObject'
    ],
    [
      'the owned relations, for the roles it can switch to',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, owned_relations_examined: '10001' }] } },
      'canSwitchToOwningRole'
    ],
    [
      'the owned schemas, for the roles it can switch to',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, owned_schemas_examined: '10001' }] } },
      'canSwitchToOwningRole'
    ],
    [
      'the owned functions, for the roles it can switch to',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, owned_functions_examined: '10001' }] } },
      'canSwitchToOwningRole'
    ],
    [
      'the roles it can switch to, for the owning ones',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, roles_examined: '10001' }] } },
      'canSwitchToOwningRole'
    ]
  ] as const)(
    'gives null for a cut scan of %s that found nothing',
    async (_label, answers, member) => {
      // Scenario: `examined` above the limit with nothing granted: what was not examined may hold a
      // grant, so the check is unanswered.
      const { double } = readHarness()
      script(double, answers)

      const role = await queryAdminRole(double.createClient() as unknown as PoolClient)

      expect(role[member]).toBeNull()
    }
  )

  it.each([
    [
      'schemas',
      { schemas: { rows: [{ examined: '10001', can_create: true }] } },
      'canCreateInSchema'
    ],
    [
      'tables',
      { tables: { rows: [{ ...TABLES_ROW, examined: '10001', can_write: true }] } },
      'canWriteTable'
    ],
    [
      'tables, for sequences',
      { tables: { rows: [{ ...TABLES_ROW, examined: '10001', can_write_sequence: true }] } },
      'canWriteSequence'
    ],
    [
      'the roles it can switch to, for writing ones',
      {
        switchable: {
          rows: [{ ...SWITCHABLE_ROW, pairs_examined: '10001', can_switch_to_write: true }]
        }
      },
      'canSwitchToWritingRole'
    ]
  ] as const)(
    'keeps true for a cut scan of %s that found a grant',
    async (_label, answers, member) => {
      // Scenario: one grant is enough, however much was cut.
      const { double } = readHarness()
      script(double, answers)

      const role = await queryAdminRole(double.createClient() as unknown as PoolClient)

      expect(role[member]).toBe(true)
    }
  )

  it.each([
    ['statement A', { role: { error: new Error('a failed') } }],
    ['statement B', { schemas: { error: new Error('b failed') } }],
    ['statement C', { tables: { error: new Error('c failed') } }],
    ['statement D', { switchable: { error: new Error('d failed') } }]
  ])('rejects when %s fails, with no partial answer', async (_label, answers) => {
    // Scenario: a rejected statement fails the whole read.
    const { double } = readHarness()
    script(double, answers)

    const failure = await rejectionOf(
      queryAdminRole(double.createClient() as unknown as PoolClient)
    )

    expect((failure as Error).message).toMatch(/failed$/)
  })

  it.each([
    ['statement B', { schemas: { rows: [] } }],
    ['statement C', { tables: { rows: [] } }],
    ['statement D', { switchable: { rows: [] } }],
    ['statement D', { switchable: { rows: [{ ...SWITCHABLE_ROW, relations_examined: null }] } }],
    [
      'statement D',
      { switchable: { rows: [{ ...SWITCHABLE_ROW, pairs_examined: '9007199254740992' }] } }
    ],
    ['statement B', { schemas: { rows: [{ examined: '9007199254740992', can_create: true }] } }],
    ['statement C', { tables: { rows: [{ examined: '9007199254740992', can_write: true }] } }],
    ['statement B', { schemas: { rows: [{ examined: null, can_create: true }] } }]
  ])('rejects with admin_read_failed when %s has no exact count', async (_label, answers) => {
    // Scenario: an aggregate always returns one row with an exact count; anything else is a
    // failure, not an answer.
    const { double } = readHarness()
    script(double, answers)

    const failure = await rejectionOf(
      queryAdminRole(double.createClient() as unknown as PoolClient)
    )

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })
})

describe('the admin-role output carries no secret', () => {
  it('keeps every sentinel out of every member of queryAdminRole', async () => {
    // Scenario: the server sends a sentinel in every alias of statement A and in extra columns
    // such as the role name and a connection string; each member is a boolean or null, so the
    // serialized role holds none of them.
    const { double } = readHarness()
    script(double, {
      role: { rows: [SENTINEL_ROLE_ROW] },
      schemas: { rows: [{ examined: '1', can_create: SENTINELS[1], nspname: SENTINELS[0] }] },
      tables: {
        rows: [
          {
            examined: '1',
            can_write: SENTINELS[2],
            can_write_sequence: SENTINELS[0],
            relname: SENTINELS[3]
          }
        ]
      },
      switchable: {
        rows: [
          {
            roles_examined: '1',
            relations_examined: '1',
            pairs_examined: '1',
            owned_relations_examined: '1',
            owned_schemas_examined: '1',
            owned_functions_examined: '1',
            can_switch_to_privileged: SENTINELS[1],
            can_switch_to_write: SENTINELS[2],
            has_owned_object: SENTINELS[0],
            can_switch_to_owning: SENTINELS[3],
            rolname: SENTINELS[3]
          }
        ]
      }
    })

    const role = await queryAdminRole(double.createClient() as unknown as PoolClient)

    expect(role).toEqual(roleOf(null))
    expectNoSentinel(role)
  })

  it('keeps every sentinel out of the outcome of readAdminAccess', async () => {
    // Scenario: the folded AdminAccess of the same answers holds none of the sentinels either.
    const { double, pool } = readHarness()
    script(double, {
      role: { rows: [SENTINEL_ROLE_ROW] },
      schemas: { rows: [{ examined: '1', can_create: SENTINELS[1] }] },
      tables: { rows: [{ examined: '1', can_write: SENTINELS[2] }] }
    })

    const outcome = await readAdminAccess(pool, readContext())

    expect(outcome).toEqual({ status: 'ok', data: { isSuperuser: null, canWrite: null } })
    expectNoSentinel(outcome)
  })

  it('keeps a sentinel scan count out of the error it raises', async () => {
    // Scenario: an `examined` that is not an exact integer fails the read with
    // database.admin_read_failed, whose message and details hold none of the sentinels.
    const { double, pool } = readHarness()
    script(double, { schemas: { rows: [{ examined: SENTINELS[0], can_create: false }] } })

    const rejection = await readAdminAccess(pool, readContext()).then(
      () => null,
      (error: unknown) => error
    )

    expect((rejection as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect((rejection as DatabaseException).message).not.toContain('sentinel')
    expectNoSentinel(rejection)
    expectNoSentinel((rejection as DatabaseException).details)
  })
})

describe('readAdminAccess', () => {
  it('runs the four statements inside one envelope on one connection', async () => {
    // Scenario: BEGIN, the limits, A, B, C, D, COMMIT, with one connection taken and returned.
    const { double, pool } = readHarness()
    script(double)

    await readAdminAccess(pool, readContext())

    expect(sentStatements(double)).toEqual(
      inEnvelope([
        [ADMIN_ACCESS_ROLE, undefined],
        [ADMIN_ACCESS_SCHEMAS, BOUND],
        [ADMIN_ACCESS_TABLES, BOUND],
        [ADMIN_ACCESS_SWITCHABLE, BOUND]
      ])
    )
    expect(double.connectCalls).toBe(1)
    expect(double.board.releases).toEqual([{ isDestroyed: false }])
  })

  it('reports the monitoring role as not writing', async () => {
    // Scenario: the profile of §17.1, every check false.
    const { double, pool } = readHarness()
    script(double)

    const outcome = await readAdminAccess(pool, readContext())

    expect(outcome).toEqual({ status: 'ok', data: { isSuperuser: false, canWrite: false } })
  })

  it('reports a superuser as writing', async () => {
    // Scenario: a superuser bypasses every permission check.
    const { double, pool } = readHarness()
    script(double, { role: { rows: [{ ...ROLE_ROW, is_superuser: true }] } })

    const outcome = await readAdminAccess(pool, readContext())

    expect(outcome).toEqual({ status: 'ok', data: { isSuperuser: true, canWrite: true } })
  })

  it('reports canWrite null when one check is unanswered and none is true', async () => {
    // Scenario: a cut scan that found nothing withholds the "no".
    const { double, pool } = readHarness()
    script(double, { tables: { rows: [{ ...TABLES_ROW, examined: '10001' }] } })

    const outcome = await readAdminAccess(pool, readContext())

    expect(outcome).toEqual({ status: 'ok', data: { isSuperuser: false, canWrite: null } })
  })

  it('reports a role that can switch to a writing role as writing', async () => {
    // Scenario: a member that does not inherit still reaches the privileges by SET ROLE.
    const { double, pool } = readHarness()
    script(double, {
      switchable: { rows: [{ ...SWITCHABLE_ROW, roles_examined: '1', can_switch_to_write: true }] }
    })

    const outcome = await readAdminAccess(pool, readContext())

    expect(outcome).toEqual({ status: 'ok', data: { isSuperuser: false, canWrite: true } })
  })

  it('reports isSuperuser null when statement A returned no row', async () => {
    // Scenario: nothing answered for the role's attributes.
    const { double, pool } = readHarness()
    script(double, { role: { rows: [] } })

    const outcome = await readAdminAccess(pool, readContext())

    expect(outcome).toEqual({ status: 'ok', data: { isSuperuser: null, canWrite: null } })
  })

  it('rejects the read and rolls back when a statement fails', async () => {
    // Scenario: a failure of statement C is not folded into a partial answer.
    const { double, pool } = readHarness()
    const failure = new Error('c failed')
    script(double, { tables: { error: failure } })

    const rejection = await rejectionOf(readAdminAccess(pool, readContext()))

    expect(rejection).toBe(failure)
    expect(sentStatements(double)).toEqual(
      inFailedEnvelope([
        [ADMIN_ACCESS_ROLE, undefined],
        [ADMIN_ACCESS_SCHEMAS, BOUND],
        [ADMIN_ACCESS_TABLES, BOUND]
      ])
    )
  })

  it.each([
    ['role', { role: { error: stateError('42501') } }],
    ['schemas', { schemas: { error: stateError('42501') } }],
    ['tables', { tables: { error: stateError('42501') } }],
    ['switchable', { switchable: { error: stateError('42501') } }]
  ])('resolves not_available for SQLSTATE 42501 on the %s statement', async (_label, answers) => {
    // Scenario: the role may not run the inquiry; the outcome carries no remedy.
    const { double, pool } = readHarness()
    script(double, answers)

    const outcome = await readAdminAccess(pool, readContext())

    expect(outcome).toEqual({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: null
    })
  })

  it('turns SQLSTATE 57014 into database.read_timeout through the envelope', async () => {
    // Scenario: the envelope's statement time limit expired.
    const { double, pool } = readHarness()
    script(double, { schemas: { error: stateError('57014') } })

    const rejection = await rejectionOf(readAdminAccess(pool, readContext()))

    expect((rejection as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
  })

  it('rethrows an outage error by identity', async () => {
    // Scenario: a lost connection reaches the service unchanged so it can classify it.
    const { double, pool } = readHarness()
    const outage = stateError('08006')
    script(double, { role: { error: outage } })

    const rejection = await rejectionOf(readAdminAccess(pool, readContext()))

    expect(rejection).toBe(outage)
  })
})
