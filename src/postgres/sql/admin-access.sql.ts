/**
 * The statements of the admin-access read.
 *
 * Layer: PostgreSQL adapter, statement constants. They answer one question, decision D33 of the
 * specification: does the role of the admin pool hold a privilege that lets it change data or
 * schema? No statement selects a role name, and none grants, revokes or sets anything. Each text
 * keeps the layout of the specification and omits the closing semicolon, which ends a statement
 * and is not part of it.
 */

/**
 * Statement A: the role's attributes and its wide grants (§11.7, D33).
 *
 * At most one row, by its shape. `pg_roles` is a publicly readable view, so it needs no privilege.
 * The predefined roles are looked up by name in `pg_roles` and passed by OID, so a server that
 * lacks every role of a check yields `NULL` for it instead of an error. From version 16 a
 * membership carries three options, `INHERIT`, `SET` and `ADMIN`, and the role is reported when
 * the privileges are inherited (`USAGE` of `pg_has_role`) or the role is one the current role
 * can become: one it can `SET ROLE` to, or one it holds `ADMIN` on, which it can grant to itself
 * with `INHERIT` and `SET`. The `occupied` set is that closure: the current role, every role it can
 * `SET ROLE` to, and every role granted `WITH ADMIN OPTION` to a member it inherits, followed from
 * each role it reaches. `MEMBER WITH ADMIN OPTION` is not used: it ignores the options. Before 16 the options do not exist and `MEMBER`, "direct or indirect membership
 * in the role without regard to what specific privileges may be conferred", reports a member that
 * does not inherit and could still `SET ROLE`.
 */
export const ADMIN_ACCESS_ROLE = `WITH RECURSIVE occupied AS (
  SELECT u.oid
    FROM pg_catalog.pg_roles AS u
   WHERE u.rolname = current_user
   UNION
  SELECT y.oid
    FROM occupied AS n
    JOIN pg_catalog.pg_roles AS y
      ON CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
              THEN pg_catalog.pg_has_role(n.oid, y.oid, 'SET')
                   OR coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(n.oid, m.member, 'USAGE'))
                                  FROM pg_catalog.pg_auth_members AS m
                                 WHERE m.roleid = y.oid
                                   AND m.admin_option), false)
              ELSE false
         END
)
SELECT r.rolsuper AS is_superuser,
       r.rolcreaterole AS can_create_role,
       r.rolcreatedb AS can_create_database,
       (SELECT CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
                    THEN pg_catalog.pg_has_role(current_user, w.oid, 'USAGE')
                         OR w.oid IN (SELECT o.oid FROM occupied AS o)
                    ELSE pg_catalog.pg_has_role(current_user, w.oid, 'MEMBER')
               END
          FROM pg_catalog.pg_roles AS w
         WHERE w.rolname = 'pg_write_all_data') AS can_write_all_data,
       (SELECT pg_catalog.bool_or(CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
                                       THEN pg_catalog.pg_has_role(current_user, f.oid, 'USAGE')
                                            OR f.oid IN (SELECT o.oid FROM occupied AS o)
                                       ELSE pg_catalog.pg_has_role(current_user, f.oid, 'MEMBER')
                                  END)
          FROM pg_catalog.pg_roles AS f
         WHERE f.rolname IN ('pg_write_server_files', 'pg_execute_server_program')) AS can_write_server_files,
       pg_catalog.has_database_privilege(pg_catalog.current_database()::text, 'CREATE') AS can_create_in_database
  FROM pg_catalog.pg_roles AS r
 WHERE r.rolname = current_user`

/**
 * Statement B: whether the role may create in a schema outside the system schemas (§11.7, D33).
 *
 * `$1` is the scan limit plus one. The scan is bounded and in OID order; `examined` tells the
 * reader whether it was cut. The system schemas are `information_schema` and those whose name
 * begins with `pg_`.
 */
export const ADMIN_ACCESS_SCHEMAS = `SELECT pg_catalog.count(*)::text AS examined,
       coalesce(pg_catalog.bool_or(pg_catalog.has_schema_privilege(n.oid, 'CREATE')), false) AS can_create
  FROM (SELECT s.oid
          FROM pg_catalog.pg_namespace AS s
         WHERE s.nspname <> 'information_schema'
           AND pg_catalog.left(s.nspname, 3) <> 'pg_'
         ORDER BY s.oid
         LIMIT $1) AS n`

/**
 * Statement C: whether the role may write to a table, a view, a foreign table or a sequence
 * outside the system schemas (§11.7, D33).
 *
 * `$1` is the scan limit plus one. The scan is bounded and in OID order; `examined` tells the
 * reader whether it was cut. `relkind` `r` is an ordinary table, `p` a partitioned one, `v` a view,
 * `f` a foreign table and `S` a sequence. A table-like relation counts on a table-wide `DELETE` or
 * `TRUNCATE`, or on an `INSERT` or `UPDATE` of any column; a sequence counts on `UPDATE`, the
 * privilege `setval` and `nextval` need.
 */
export const ADMIN_ACCESS_TABLES = `SELECT pg_catalog.count(*)::text AS examined,
       coalesce(pg_catalog.bool_or(CASE WHEN t.relkind = 'S' THEN false
                                        ELSE pg_catalog.has_table_privilege(t.oid, 'DELETE, TRUNCATE')
                                             OR pg_catalog.has_any_column_privilege(t.oid, 'INSERT, UPDATE')
                                   END),
                false) AS can_write,
       coalesce(pg_catalog.bool_or(CASE WHEN t.relkind = 'S'
                                        THEN pg_catalog.has_sequence_privilege(t.oid, 'UPDATE')
                                        ELSE false
                                   END),
                false) AS can_write_sequence
  FROM (SELECT c.oid, c.relkind
          FROM pg_catalog.pg_class AS c
          JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace
         WHERE c.relkind IN ('r', 'p', 'v', 'f', 'S')
           AND s.nspname <> 'information_schema'
           AND pg_catalog.left(s.nspname, 3) <> 'pg_'
         ORDER BY c.oid
         LIMIT $1) AS t`

/**
 * Statement D: what the roles the current role can switch to may do, and what the role and they
 * own (§11.7, D33).
 *
 * `$1` is the scan limit plus one. A role that does not inherit another's privileges can still
 * `SET ROLE` into it, so the privileges of the roles it can switch to are the role's own. "Can
 * switch to" is the `occupied` set of statement A from version 16 (a role it can `SET ROLE` to, or
 * hold `ADMIN` on) and `MEMBER` before it, which has no `SET`. An owner can drop, alter or truncate what it owns, and grant itself its privileges
 * back, whatever its own privileges say, so the owner of a table (ordinary, partitioned or foreign), a view,
 * a materialized view or a sequence, of a schema or of a function outside the system schemas
 * counts, owned by the role itself or by a role it inherits from, or owned by a role that a role it can
 * switch to inherits from. A role it can switch to also
 * counts when it inherits one of the predefined roles of statement A, which the role itself
 * neither inherits nor can switch to. Each scan is bounded and in OID order: the roles, the
 * relations of statement C, the pairs of a role and a relation, and the owned relations, schemas
 * and functions, each with its own count so the reader can tell a cut from an answer.
 */
export const ADMIN_ACCESS_SWITCHABLE = `WITH RECURSIVE occupied AS (
  SELECT u.oid
    FROM pg_catalog.pg_roles AS u
   WHERE u.rolname = current_user
   UNION
  SELECT y.oid
    FROM occupied AS n
    JOIN pg_catalog.pg_roles AS y
      ON CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
              THEN pg_catalog.pg_has_role(n.oid, y.oid, 'SET')
                   OR coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(n.oid, m.member, 'USAGE'))
                                  FROM pg_catalog.pg_auth_members AS m
                                 WHERE m.roleid = y.oid
                                   AND m.admin_option), false)
              ELSE false
         END
), reachable AS (
  SELECT x.oid, x.rolsuper, x.rolcreaterole, x.rolcreatedb
    FROM pg_catalog.pg_roles AS x
   WHERE x.rolname <> current_user
     AND CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
              THEN x.oid IN (SELECT o.oid FROM occupied AS o)
              ELSE pg_catalog.pg_has_role(current_user, x.oid, 'MEMBER')
         END
   ORDER BY x.oid
   LIMIT $1
), relations AS (
  SELECT c.oid, c.relkind
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p', 'v', 'f', 'S')
     AND s.nspname <> 'information_schema'
     AND pg_catalog.left(s.nspname, 3) <> 'pg_'
   ORDER BY c.oid
   LIMIT $1
), pairs AS (
  SELECT a.oid AS role_oid, b.oid AS relation_oid, b.relkind
    FROM reachable AS a
   CROSS JOIN relations AS b
   LIMIT $1
), owned_relations AS (
  SELECT c.relowner AS owner_oid
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p', 'v', 'f', 'S', 'm')
     AND s.nspname <> 'information_schema'
     AND pg_catalog.left(s.nspname, 3) <> 'pg_'
   ORDER BY c.oid
   LIMIT $1
), owned_schemas AS (
  SELECT s.nspowner AS owner_oid
    FROM pg_catalog.pg_namespace AS s
   WHERE s.nspname <> 'information_schema'
     AND pg_catalog.left(s.nspname, 3) <> 'pg_'
   ORDER BY s.oid
   LIMIT $1
), owned_functions AS (
  SELECT f.proowner AS owner_oid
    FROM pg_catalog.pg_proc AS f
    JOIN pg_catalog.pg_namespace AS s ON s.oid = f.pronamespace
   WHERE s.nspname <> 'information_schema'
     AND pg_catalog.left(s.nspname, 3) <> 'pg_'
   ORDER BY f.oid
   LIMIT $1
), owners AS (
  SELECT owner_oid FROM owned_relations
   UNION ALL
  SELECT owner_oid FROM owned_schemas
   UNION ALL
  SELECT owner_oid FROM owned_functions
)
SELECT (SELECT pg_catalog.count(*) FROM reachable)::text AS roles_examined,
       (SELECT pg_catalog.count(*) FROM relations)::text AS relations_examined,
       (SELECT pg_catalog.count(*) FROM pairs)::text AS pairs_examined,
       (SELECT pg_catalog.count(*) FROM owned_relations)::text AS owned_relations_examined,
       (SELECT pg_catalog.count(*) FROM owned_schemas)::text AS owned_schemas_examined,
       (SELECT pg_catalog.count(*) FROM owned_functions)::text AS owned_functions_examined,
       coalesce((SELECT pg_catalog.bool_or(a.rolsuper OR a.rolcreaterole OR a.rolcreatedb
                    OR pg_catalog.has_database_privilege(a.oid, pg_catalog.current_database()::text, 'CREATE')
                    OR coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(a.oid, w.oid, 'USAGE'))
                          FROM pg_catalog.pg_roles AS w
                         WHERE w.rolname IN ('pg_write_all_data', 'pg_write_server_files',
                                             'pg_execute_server_program')
                           AND w.oid <> a.oid), false))
                   FROM reachable AS a), false) AS can_switch_to_privileged,
       coalesce((SELECT pg_catalog.bool_or(CASE WHEN p.relkind = 'S'
                    THEN pg_catalog.has_sequence_privilege(p.role_oid, p.relation_oid, 'UPDATE')
                    ELSE pg_catalog.has_table_privilege(p.role_oid, p.relation_oid, 'DELETE, TRUNCATE')
                         OR pg_catalog.has_any_column_privilege(p.role_oid, p.relation_oid, 'INSERT, UPDATE')
                    END)
                   FROM pairs AS p), false) AS can_switch_to_write,
       coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(current_user, o.owner_oid, 'USAGE'))
                   FROM owners AS o), false) AS has_owned_object,
       coalesce((SELECT pg_catalog.bool_or((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(a.oid, o.owner_oid, 'USAGE'))
                                          FROM reachable AS a))
                   FROM (SELECT DISTINCT owner_oid FROM owners) AS o), false) AS can_switch_to_owning`
