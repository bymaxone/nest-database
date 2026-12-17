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
 * lacks every role of a check yields `NULL` for it instead of an error. `pg_has_role(…, 'USAGE')`
 * denotes whether the privileges of the role are immediately available without `SET ROLE`.
 */
export const ADMIN_ACCESS_ROLE = `SELECT r.rolsuper AS is_superuser,
       r.rolcreaterole AS can_create_role,
       r.rolcreatedb AS can_create_database,
       (SELECT pg_catalog.pg_has_role(current_user, w.oid, 'USAGE')
          FROM pg_catalog.pg_roles AS w
         WHERE w.rolname = 'pg_write_all_data') AS can_write_all_data,
       (SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(current_user, f.oid, 'USAGE'))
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
 * Statement C: whether the role may write to an ordinary or partitioned table outside the system
 * schemas, table-wide or on a column (§11.7, D33).
 *
 * `$1` is the scan limit plus one. The scan is bounded and in OID order; `examined` tells the
 * reader whether it was cut. `relkind` `r` is an ordinary table and `p` a partitioned one.
 */
export const ADMIN_ACCESS_TABLES = `SELECT pg_catalog.count(*)::text AS examined,
       coalesce(pg_catalog.bool_or(pg_catalog.has_table_privilege(t.oid, 'DELETE, TRUNCATE')
                        OR pg_catalog.has_any_column_privilege(t.oid, 'INSERT, UPDATE')),
                false) AS can_write
  FROM (SELECT c.oid
          FROM pg_catalog.pg_class AS c
          JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace
         WHERE c.relkind IN ('r', 'p')
           AND s.nspname <> 'information_schema'
           AND pg_catalog.left(s.nspname, 3) <> 'pg_'
         ORDER BY c.oid
         LIMIT $1) AS t`
