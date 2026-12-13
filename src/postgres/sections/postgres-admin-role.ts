/**
 * The type that reports, check by check, what the role of the admin pool may do beyond reading.
 *
 * Layer: PostgreSQL adapter, section types. The admin-access read folds these answers into the
 * neutral `AdminAccess`, and the `postgres.server` section reports them one by one.
 */

/**
 * What the role of the admin pool may do beyond reading, check by check (§11.7). Every member is
 * `null` when the server did not answer that check; `null` never means "no".
 */
export interface PostgresAdminRole {
  /** `pg_roles.rolsuper`: "Role has superuser privileges". */
  isSuperuser: boolean | null
  /** `pg_roles.rolcreaterole`: "Role can create more roles". */
  canCreateRole: boolean | null
  /** `pg_roles.rolcreatedb`: "Role can create databases". */
  canCreateDatabase: boolean | null
  /** The privileges of `pg_write_all_data` are available to the role without `SET ROLE`. */
  canWriteAllData: boolean | null
  /**
   * The privileges of `pg_write_server_files` or of `pg_execute_server_program` are available to
   * the role without `SET ROLE`.
   */
  canWriteServerFiles: boolean | null
  /** The role holds `CREATE` on the current database. */
  canCreateInDatabase: boolean | null
  /** The role holds `CREATE` on at least one schema that is not a system schema. */
  canCreateInSchema: boolean | null
  /**
   * The role holds `INSERT`, `UPDATE`, `DELETE` or `TRUNCATE` on at least one ordinary or
   * partitioned table outside the system schemas, for the whole table or for one column.
   */
  canWriteTable: boolean | null
}
