/**
 * Unit tests for the admin-access statements.
 *
 * Layer: unit.
 * Goal: each constant equals statement A, B or C of the specification (§11.7) letter for letter;
 * no statement selects a role name or writes anything; and the scan limit is the only value a
 * statement binds.
 * Mocks: none. The expected texts are written out here, independent of the constants under test.
 */
import { ADMIN_ACCESS_ROLE, ADMIN_ACCESS_SCHEMAS, ADMIN_ACCESS_TABLES } from './admin-access.sql'

/** The three statements, by name. */
const STATEMENTS: readonly (readonly [name: string, text: string])[] = [
  ['ADMIN_ACCESS_ROLE', ADMIN_ACCESS_ROLE],
  ['ADMIN_ACCESS_SCHEMAS', ADMIN_ACCESS_SCHEMAS],
  ['ADMIN_ACCESS_TABLES', ADMIN_ACCESS_TABLES]
]

describe('the admin-access statements', () => {
  it('reads the role attributes and its wide grants (statement A)', () => {
    // Scenario: every check answers from the role's own row; a predefined role the server lacks
    // makes its sub-select return NULL.
    expect(ADMIN_ACCESS_ROLE).toBe(
      [
        'SELECT r.rolsuper AS is_superuser,',
        '       r.rolcreaterole AS can_create_role,',
        '       r.rolcreatedb AS can_create_database,',
        "       (SELECT pg_catalog.pg_has_role(current_user, w.oid, 'USAGE')",
        '          FROM pg_catalog.pg_roles AS w',
        "         WHERE w.rolname = 'pg_write_all_data') AS can_write_all_data,",
        "       (SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(current_user, f.oid, 'USAGE'))",
        '          FROM pg_catalog.pg_roles AS f',
        "         WHERE f.rolname IN ('pg_write_server_files', 'pg_execute_server_program')) AS can_write_server_files,",
        "       pg_catalog.has_database_privilege(pg_catalog.current_database()::text, 'CREATE') AS can_create_in_database",
        '  FROM pg_catalog.pg_roles AS r',
        ' WHERE r.rolname = current_user'
      ].join('\n')
    )
  })

  it('scans the schemas outside the system ones, in OID order (statement B)', () => {
    // Scenario: the scan is bounded by `$1` and `examined` tells whether it was cut.
    expect(ADMIN_ACCESS_SCHEMAS).toBe(
      [
        'SELECT pg_catalog.count(*)::text AS examined,',
        "       coalesce(pg_catalog.bool_or(pg_catalog.has_schema_privilege(n.oid, 'CREATE')), false) AS can_create",
        '  FROM (SELECT s.oid',
        '          FROM pg_catalog.pg_namespace AS s',
        "         WHERE s.nspname <> 'information_schema'",
        "           AND pg_catalog.left(s.nspname, 3) <> 'pg_'",
        '         ORDER BY s.oid',
        '         LIMIT $1) AS n'
      ].join('\n')
    )
  })

  it('scans the ordinary and partitioned tables outside the system schemas (statement C)', () => {
    // Scenario: a write privilege on the table or on any column counts, and the scan is bounded.
    expect(ADMIN_ACCESS_TABLES).toBe(
      [
        'SELECT pg_catalog.count(*)::text AS examined,',
        "       coalesce(pg_catalog.bool_or(pg_catalog.has_table_privilege(t.oid, 'DELETE, TRUNCATE')",
        "                        OR pg_catalog.has_any_column_privilege(t.oid, 'INSERT, UPDATE')),",
        '                false) AS can_write',
        '  FROM (SELECT c.oid',
        '          FROM pg_catalog.pg_class AS c',
        '          JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace',
        "         WHERE c.relkind IN ('r', 'p')",
        "           AND s.nspname <> 'information_schema'",
        "           AND pg_catalog.left(s.nspname, 3) <> 'pg_'",
        '         ORDER BY c.oid',
        '         LIMIT $1) AS t'
      ].join('\n')
    )
  })

  it.each(STATEMENTS)('%s selects no role name', (_name, text) => {
    // Scenario: a role name is a user name, which no output may carry; every mention of
    // `rolname` is a comparison inside a `WHERE`, never a selected column.
    const mentions = text.match(/rolname.{0,4}/g) ?? []
    for (const mention of mentions) {
      expect(mention).toMatch(/^rolname (=|IN) ?/)
    }
    expect(text).not.toMatch(/\bAS\s+(rolname|role_name|user_name|username)\b/i)
    expect(text).not.toMatch(/\b(session_user|usename)\b/i)
    expect(text).not.toMatch(/current_user\s+AS\b/i)
  })

  it.each(STATEMENTS)('%s writes, grants and sets nothing', (_name, text) => {
    // Scenario: the statements only inquire; no keyword of a write or a change of setting appears.
    expect(text).not.toMatch(/\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|GRANT|REVOKE)\b/i)
    expect(text).not.toMatch(/\b(set_config|SET\s+ROLE|ALTER|CREATE\s+(ROLE|TABLE|SCHEMA))\b/i)
  })

  it('binds only the scan limit of statements B and C, and ends none with a semicolon', () => {
    // Scenario: statement A takes no value; B and C take `$1` and nothing else.
    expect(ADMIN_ACCESS_ROLE).not.toContain('$')
    expect(ADMIN_ACCESS_SCHEMAS.match(/\$\d+/g)).toEqual(['$1'])
    expect(ADMIN_ACCESS_TABLES.match(/\$\d+/g)).toEqual(['$1'])
    for (const [, text] of STATEMENTS) {
      expect(text).not.toContain(';')
    }
  })
})
