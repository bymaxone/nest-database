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
  /**
   * The role is a direct or indirect member of `pg_write_all_data`, whether or not it inherits the
   * privileges: a member can `SET ROLE` into it. From PostgreSQL 16 a membership granted with
   * neither `INHERIT` nor `SET` is not counted, unless it carries `ADMIN`: the member can grant the
   * role to itself with both.
   */
  canWriteAllData: boolean | null
  /**
   * The role is a direct or indirect member of `pg_write_server_files` or of
   * `pg_execute_server_program`, with the same rule as `canWriteAllData`.
   */
  canWriteServerFiles: boolean | null
  /** The role holds `CREATE` on the current database. */
  canCreateInDatabase: boolean | null
  /** The role holds `CREATE` on at least one schema that is not a system schema. */
  canCreateInSchema: boolean | null
  /**
   * The role holds `INSERT`, `UPDATE`, `DELETE` or `TRUNCATE` on at least one table, partitioned
   * table, view or foreign table outside the system schemas, for the whole relation or for one
   * column. A privilege `pg_write_all_data` confers counts.
   */
  canWriteTable: boolean | null
  /** The role holds `UPDATE` on at least one sequence outside the system schemas. */
  canWriteSequence: boolean | null
  /**
   * The role can `SET ROLE` to a role that is a superuser or can create roles or databases, or
   * that holds `CREATE` on the current database, or that inherits `pg_write_all_data`,
   * `pg_write_server_files` or `pg_execute_server_program`. The roles examined are those the role is a member
   * of, directly or not, and from version 16 only those it may `SET` to.
   */
  canSwitchToPrivilegedRole: boolean | null
  /**
   * The role can `SET ROLE` to a role that holds `INSERT`, `UPDATE`, `DELETE` or `TRUNCATE` on a
   * relation, or `UPDATE` on a sequence, outside the system schemas. The scan is bounded: the
   * roles, the relations and their pairs each stop at the scan limit.
   */
  canSwitchToWritingRole: boolean | null
  /**
   * The role, or a role it inherits from, owns a table, partitioned table, view, foreign table,
   * materialized view or sequence, a schema or a function outside the system schemas. An owner
   * can drop, alter or truncate what it owns and grant itself its privileges back, whatever its
   * own privileges say.
   */
  hasOwnedObject: boolean | null
  /**
   * The role can `SET ROLE` to a role that owns what {@link PostgresAdminRole.hasOwnedObject}
   * names, or that inherits from the owner. The roles examined are those of `canSwitchToPrivilegedRole`.
   */
  canSwitchToOwningRole: boolean | null
}
