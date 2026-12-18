export const PRIVILEGES = `
  SELECT
    has_schema_privilege(current_user, n.oid, 'CREATE') AS can_create,
    pg_has_role(current_user, 'pg_write_all_data', 'MEMBER') AS is_writer,
    pg_has_role(current_user, 'pg_write_server_files', 'MEMBER') AS writes_files,
    pg_has_role(current_user, 'pg_execute_server_program', 'MEMBER') AS runs_programs,
    has_table_privilege(current_user, c.oid, 'INSERT, UPDATE') AS can_write,
    has_table_privilege(current_user, c.oid, 'DELETE, TRUNCATE') AS can_remove
  FROM pg_class AS c
  WHERE c.relkind IN ('r', 'p') AND c.relnamespace::regnamespace::text <> 'information_schema'
    AND left(c.relname, 3) <> 'pg_'
`

/** The placeholder of the schema is left in place and is not a literal. */
export const EXTENSION = 'SELECT calls FROM {schema}.pg_stat_statements LIMIT $1'
