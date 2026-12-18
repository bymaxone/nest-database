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
 * lacks every role of a check yields `NULL` for it instead of an error. `pg_has_role(…, 'MEMBER')`
 * denotes "direct or indirect membership in the role without regard to what specific privileges
 * may be conferred", so a member that does not inherit the role's privileges, and could still
 * `SET ROLE` into it, is reported.
 */
export const ADMIN_ACCESS_ROLE = `SELECT r.rolsuper AS is_superuser,
       r.rolcreaterole AS can_create_role,
       r.rolcreatedb AS can_create_database,
       (SELECT pg_catalog.pg_has_role(current_user, w.oid, 'MEMBER')
          FROM pg_catalog.pg_roles AS w
         WHERE w.rolname = 'pg_write_all_data') AS can_write_all_data,
       (SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(current_user, f.oid, 'MEMBER'))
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
 * Statement D: what the roles the current role can switch to may do (§11.7, D33).
 *
 * `$1` is the scan limit plus one. A role that does not inherit another's privileges can still
 * `SET ROLE` into it, so the privileges of the roles it can switch to are the role's own. "Can
 * switch to" is the `SET` privilege of `pg_has_role` from version 16 and `MEMBER` before it, which
 * has no `SET`. Three bounded scans: the roles and the relations (those of statement C), each in OID order,
 * and their pairs, each with its own count so the reader can tell a cut from an answer.
 */
export const ADMIN_ACCESS_SWITCHABLE = `WITH reachable AS (
  SELECT x.oid, x.rolsuper, x.rolcreaterole, x.rolcreatedb
    FROM pg_catalog.pg_roles AS x
   WHERE x.rolname <> current_user
     AND CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
              THEN pg_catalog.pg_has_role(current_user, x.oid, 'SET')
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
)
SELECT (SELECT pg_catalog.count(*) FROM reachable)::text AS roles_examined,
       (SELECT pg_catalog.count(*) FROM relations)::text AS relations_examined,
       (SELECT pg_catalog.count(*) FROM pairs)::text AS pairs_examined,
       coalesce((SELECT pg_catalog.bool_or(a.rolsuper OR a.rolcreaterole OR a.rolcreatedb
                    OR pg_catalog.has_database_privilege(a.oid, pg_catalog.current_database()::text, 'CREATE'))
                   FROM reachable AS a), false) AS can_switch_to_privileged,
       coalesce((SELECT pg_catalog.bool_or(CASE WHEN p.relkind = 'S'
                    THEN pg_catalog.has_sequence_privilege(p.role_oid, p.relation_oid, 'UPDATE')
                    ELSE pg_catalog.has_table_privilege(p.role_oid, p.relation_oid, 'DELETE, TRUNCATE')
                         OR pg_catalog.has_any_column_privilege(p.role_oid, p.relation_oid, 'INSERT, UPDATE')
                    END)
                   FROM pairs AS p), false) AS can_switch_to_write`
