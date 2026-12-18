/**
 * Unit tests for the admin-access statements.
 *
 * Layer: unit.
 * Goal: each constant equals statement A, B, C or D of the specification (§11.7) letter for letter;
 * no statement selects a role name or writes anything; and the scan limit is the only value a
 * statement binds.
 * Mocks: none. The expected texts are written out here, independent of the constants under test.
 */
import {
  ADMIN_ACCESS_ROLE,
  ADMIN_ACCESS_SCHEMAS,
  ADMIN_ACCESS_SWITCHABLE,
  ADMIN_ACCESS_TABLES
} from './admin-access.sql'

/** The four statements, by name. */
const STATEMENTS: readonly (readonly [name: string, text: string])[] = [
  ['ADMIN_ACCESS_ROLE', ADMIN_ACCESS_ROLE],
  ['ADMIN_ACCESS_SCHEMAS', ADMIN_ACCESS_SCHEMAS],
  ['ADMIN_ACCESS_TABLES', ADMIN_ACCESS_TABLES],
  ['ADMIN_ACCESS_SWITCHABLE', ADMIN_ACCESS_SWITCHABLE]
]

describe('the admin-access statements', () => {
  it('reads the role attributes and its wide grants (statement A)', () => {
    // Scenario: every check answers from the role's own row; a predefined role the server lacks
    // makes its sub-select return NULL.
    expect(ADMIN_ACCESS_ROLE).toBe(
      [
        'WITH RECURSIVE occupied AS (',
        '  SELECT u.oid',
        '    FROM pg_catalog.pg_roles AS u',
        '   WHERE u.rolname = current_user',
        '   UNION',
        '  SELECT y.oid',
        '    FROM occupied AS n',
        '    JOIN pg_catalog.pg_roles AS y',
        "      ON CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000",
        "              THEN pg_catalog.pg_has_role(n.oid, y.oid, 'SET')",
        "                   OR coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(n.oid, m.member, 'USAGE'))",
        '                                  FROM pg_catalog.pg_auth_members AS m',
        '                                 WHERE m.roleid = y.oid',
        '                                   AND m.admin_option), false)',
        '              ELSE false',
        '         END',
        ')',
        'SELECT r.rolsuper AS is_superuser,',
        '       r.rolcreaterole AS can_create_role,',
        '       r.rolcreatedb AS can_create_database,',
        "       (SELECT CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000",
        "                    THEN pg_catalog.pg_has_role(current_user, w.oid, 'USAGE')",
        '                         OR w.oid IN (SELECT o.oid FROM occupied AS o)',
        "                    ELSE pg_catalog.pg_has_role(current_user, w.oid, 'MEMBER')",
        '               END',
        '          FROM pg_catalog.pg_roles AS w',
        "         WHERE w.rolname = 'pg_write_all_data') AS can_write_all_data,",
        "       (SELECT pg_catalog.bool_or(CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000",
        "                                       THEN pg_catalog.pg_has_role(current_user, f.oid, 'USAGE')",
        '                                            OR f.oid IN (SELECT o.oid FROM occupied AS o)',
        "                                       ELSE pg_catalog.pg_has_role(current_user, f.oid, 'MEMBER')",
        '                                  END)',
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

  it('scans the relations a role can write, outside the system schemas (statement C)', () => {
    // Scenario: tables, views and foreign tables count on a write privilege of the relation or of
    // any column; a sequence counts on UPDATE; the scan is bounded.
    expect(ADMIN_ACCESS_TABLES).toBe(
      [
        'SELECT pg_catalog.count(*)::text AS examined,',
        "       coalesce(pg_catalog.bool_or(CASE WHEN t.relkind = 'S' THEN false",
        "                                        ELSE pg_catalog.has_table_privilege(t.oid, 'DELETE, TRUNCATE')",
        "                                             OR pg_catalog.has_any_column_privilege(t.oid, 'INSERT, UPDATE')",
        '                                   END),',
        '                false) AS can_write,',
        "       coalesce(pg_catalog.bool_or(CASE WHEN t.relkind = 'S'",
        "                                        THEN pg_catalog.has_sequence_privilege(t.oid, 'UPDATE')",
        '                                        ELSE false',
        '                                   END),',
        '                false) AS can_write_sequence',
        '  FROM (SELECT c.oid, c.relkind',
        '          FROM pg_catalog.pg_class AS c',
        '          JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace',
        "         WHERE c.relkind IN ('r', 'p', 'v', 'f', 'S')",
        "           AND s.nspname <> 'information_schema'",
        "           AND pg_catalog.left(s.nspname, 3) <> 'pg_'",
        '         ORDER BY c.oid',
        '         LIMIT $1) AS t'
      ].join('\n')
    )
  })

  it('scans the roles it can switch to and what they may write (statement D)', () => {
    // Scenario: six bounded scans, each by `$1`; `SET` from version 16 and `MEMBER` before it.
    expect(ADMIN_ACCESS_SWITCHABLE).toBe(
      [
        'WITH RECURSIVE occupied AS (',
        '  SELECT u.oid',
        '    FROM pg_catalog.pg_roles AS u',
        '   WHERE u.rolname = current_user',
        '   UNION',
        '  SELECT y.oid',
        '    FROM occupied AS n',
        '    JOIN pg_catalog.pg_roles AS y',
        "      ON CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000",
        "              THEN pg_catalog.pg_has_role(n.oid, y.oid, 'SET')",
        "                   OR coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(n.oid, m.member, 'USAGE'))",
        '                                  FROM pg_catalog.pg_auth_members AS m',
        '                                 WHERE m.roleid = y.oid',
        '                                   AND m.admin_option), false)',
        '              ELSE false',
        '         END',
        '), reachable AS (',
        '  SELECT x.oid, x.rolsuper, x.rolcreaterole, x.rolcreatedb',
        '    FROM pg_catalog.pg_roles AS x',
        '   WHERE x.rolname <> current_user',
        "     AND CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000",
        '              THEN x.oid IN (SELECT o.oid FROM occupied AS o)',
        "              ELSE pg_catalog.pg_has_role(current_user, x.oid, 'MEMBER')",
        '         END',
        '   ORDER BY x.oid',
        '   LIMIT $1',
        '), relations AS (',
        '  SELECT c.oid, c.relkind',
        '    FROM pg_catalog.pg_class AS c',
        '    JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace',
        "   WHERE c.relkind IN ('r', 'p', 'v', 'f', 'S')",
        "     AND s.nspname <> 'information_schema'",
        "     AND pg_catalog.left(s.nspname, 3) <> 'pg_'",
        '   ORDER BY c.oid',
        '   LIMIT $1',
        '), pairs AS (',
        '  SELECT a.oid AS role_oid, b.oid AS relation_oid, b.relkind',
        '    FROM reachable AS a',
        '   CROSS JOIN relations AS b',
        '   LIMIT $1',
        '), owned_relations AS (',
        '  SELECT c.relowner AS owner_oid',
        '    FROM pg_catalog.pg_class AS c',
        '    JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace',
        "   WHERE c.relkind IN ('r', 'p', 'v', 'f', 'S', 'm')",
        "     AND s.nspname <> 'information_schema'",
        "     AND pg_catalog.left(s.nspname, 3) <> 'pg_'",
        '   ORDER BY c.oid',
        '   LIMIT $1',
        '), owned_schemas AS (',
        '  SELECT s.nspowner AS owner_oid',
        '    FROM pg_catalog.pg_namespace AS s',
        "   WHERE s.nspname <> 'information_schema'",
        "     AND pg_catalog.left(s.nspname, 3) <> 'pg_'",
        '   ORDER BY s.oid',
        '   LIMIT $1',
        '), owned_functions AS (',
        '  SELECT f.proowner AS owner_oid',
        '    FROM pg_catalog.pg_proc AS f',
        '    JOIN pg_catalog.pg_namespace AS s ON s.oid = f.pronamespace',
        "   WHERE s.nspname <> 'information_schema'",
        "     AND pg_catalog.left(s.nspname, 3) <> 'pg_'",
        '   ORDER BY f.oid',
        '   LIMIT $1',
        '), owners AS (',
        '  SELECT owner_oid FROM owned_relations',
        '   UNION ALL',
        '  SELECT owner_oid FROM owned_schemas',
        '   UNION ALL',
        '  SELECT owner_oid FROM owned_functions',
        ')',
        'SELECT (SELECT pg_catalog.count(*) FROM reachable)::text AS roles_examined,',
        '       (SELECT pg_catalog.count(*) FROM relations)::text AS relations_examined,',
        '       (SELECT pg_catalog.count(*) FROM pairs)::text AS pairs_examined,',
        '       (SELECT pg_catalog.count(*) FROM owned_relations)::text AS owned_relations_examined,',
        '       (SELECT pg_catalog.count(*) FROM owned_schemas)::text AS owned_schemas_examined,',
        '       (SELECT pg_catalog.count(*) FROM owned_functions)::text AS owned_functions_examined,',
        '       coalesce((SELECT pg_catalog.bool_or(a.rolsuper OR a.rolcreaterole OR a.rolcreatedb',
        "                    OR pg_catalog.has_database_privilege(a.oid, pg_catalog.current_database()::text, 'CREATE')",
        "                    OR coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(a.oid, w.oid, 'USAGE'))",
        '                          FROM pg_catalog.pg_roles AS w',
        "                         WHERE w.rolname IN ('pg_write_all_data', 'pg_write_server_files',",
        "                                             'pg_execute_server_program')",
        '                           AND w.oid <> a.oid), false))',
        '                   FROM reachable AS a), false) AS can_switch_to_privileged,',
        "       coalesce((SELECT pg_catalog.bool_or(CASE WHEN p.relkind = 'S'",
        "                    THEN pg_catalog.has_sequence_privilege(p.role_oid, p.relation_oid, 'UPDATE')",
        "                    ELSE pg_catalog.has_table_privilege(p.role_oid, p.relation_oid, 'DELETE, TRUNCATE')",
        "                         OR pg_catalog.has_any_column_privilege(p.role_oid, p.relation_oid, 'INSERT, UPDATE')",
        '                    END)',
        '                   FROM pairs AS p), false) AS can_switch_to_write,',
        "       coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(current_user, o.owner_oid, 'USAGE'))",
        '                   FROM owners AS o), false) AS has_owned_object,',
        "       coalesce((SELECT pg_catalog.bool_or((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(a.oid, o.owner_oid, 'USAGE'))",
        '                                          FROM reachable AS a))',
        '                   FROM (SELECT DISTINCT owner_oid FROM owners) AS o), false) AS can_switch_to_owning'
      ].join('\n')
    )
  })

  it.each(STATEMENTS)('%s selects no role name', (_name, text) => {
    // Scenario: a role name is a user name, which no output may carry; every mention of
    // `rolname` is a comparison inside a `WHERE`, never a selected column.
    const mentions = text.match(/rolname.{0,4}/g) ?? []
    for (const mention of mentions) {
      expect(mention).toMatch(/^rolname (=|<>|IN) ?/)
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

  it('binds only the scan limit of statements B, C and D, and ends none with a semicolon', () => {
    // Scenario: statement A takes no value; B, C and D take `$1` and nothing else, D six times.
    expect(ADMIN_ACCESS_ROLE).not.toContain('$')
    expect(ADMIN_ACCESS_SCHEMAS.match(/\$\d+/g)).toEqual(['$1'])
    expect(ADMIN_ACCESS_TABLES.match(/\$\d+/g)).toEqual(['$1'])
    expect(ADMIN_ACCESS_SWITCHABLE.match(/\$\d+/g)).toEqual(Array(6).fill('$1'))
    for (const [, text] of STATEMENTS) {
      expect(text).not.toContain(';')
    }
  })
})
