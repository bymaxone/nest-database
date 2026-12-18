/**
 * The admin-access read.
 *
 * Layer: PostgreSQL adapter. The statements of §11.7 answer, check by check, whether the
 * role of the admin pool can do more than read. {@link queryAdminRole} runs them on a connection
 * already inside a read envelope and is reused by the `postgres.server` section, which reports
 * the same answers one by one; {@link readAdminAccess} folds them into the neutral `AdminAccess`.
 */
import { parseExactInteger } from '../postgres-numbers'
import { runInReadEnvelope } from '../read-envelope'
import {
  ADMIN_ACCESS_ROLE,
  ADMIN_ACCESS_SCHEMAS,
  ADMIN_ACCESS_SWITCHABLE,
  ADMIN_ACCESS_TABLES
} from '../sql/admin-access.sql'
import { onlyRow, toOutcome } from './read-outcome'

import type { PostgresAdminRole } from '../sections/postgres-admin-role'
import type { AdminAccess, AdminReadOutcome, DatabaseReadContext } from '@bymax-one/nest-database'
import type { Pool, PoolClient } from 'pg'

/**
 * The most schemas, and the most tables, a check examines (§11.7).
 *
 * A constant of the adapter and not an option: it bounds the cost of the scans as the catalog
 * grows. Statements B and C bind it plus one, so that `examined` above it proves the scan was cut.
 */
export const POSTGRES_PRIVILEGE_SCAN_LIMIT = 10000

/** The columns of statement A; each is `NULL` when the server did not answer that check. */
interface RoleRow {
  readonly is_superuser: unknown
  readonly can_create_role: unknown
  readonly can_create_database: unknown
  readonly can_write_all_data: unknown
  readonly can_write_server_files: unknown
  readonly can_create_in_database: unknown
}

/** The columns of statement B. */
interface SchemaRow {
  readonly examined: string
  readonly can_create: unknown
}

/** The columns of statement C. */
interface TableRow {
  readonly examined: string
  readonly can_write: unknown
  readonly can_write_sequence: unknown
}

/** The columns of statement D. */
interface SwitchableRow {
  readonly roles_examined: string
  readonly relations_examined: string
  readonly pairs_examined: string
  readonly owned_relations_examined: string
  readonly owned_schemas_examined: string
  readonly owned_functions_examined: string
  readonly can_switch_to_privileged: unknown
  readonly can_switch_to_write: unknown
  readonly has_owned_object: unknown
  readonly can_switch_to_owning: unknown
}

/**
 * Reads a boolean column, accepting nothing else.
 *
 * @param value - The column's value.
 * @returns The boolean, or `null` for `NULL` and for any value that is not a boolean.
 */
function asBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

/**
 * Folds the answer of a bounded scan into one check.
 *
 * | `examined`        | aggregate | result |
 * | ----------------- | --------- | ------ |
 * | at most the limit | `true`    | `true` |
 * | at most the limit | `false`   | `false`: every schema or table was examined |
 * | above the limit   | `true`    | `true`: one grant is enough |
 * | above the limit   | `false`   | `null`: what was not examined may hold a grant |
 *
 * @param examined - How many schemas or tables the statement examined, at most the limit plus one.
 * @param isGranted - Whether any examined one granted the privilege, or `null` when unanswered.
 * @returns The check's answer; `null` when the scan was cut and found nothing, or was unanswered.
 */
export function foldScan(examined: number, isGranted: boolean | null): boolean | null {
  if (isGranted !== false) {
    return isGranted
  }
  return examined <= POSTGRES_PRIVILEGE_SCAN_LIMIT ? false : null
}

/**
 * Runs the statements of §11.7 on a connection already inside a read envelope.
 *
 * Statement A has at most one row: a missing row or a `NULL` gives `null` for the members it
 * answers, and a predefined role the server lacks gives `null` for its check, never `false`. A
 * rejected statement rejects the read: there is no partial answer.
 *
 * @param client - A connection inside the read envelope of the admin pool.
 * @returns What the role may do, check by check.
 * @throws DatabaseException `database.admin_read_failed` when a statement returns no row where it
 * must, or an `examined` that is not an exact integer; the driver's error otherwise.
 */
export async function queryAdminRole(client: PoolClient): Promise<PostgresAdminRole> {
  const [role] = (await client.query<RoleRow>(ADMIN_ACCESS_ROLE)).rows
  const bind = [POSTGRES_PRIVILEGE_SCAN_LIMIT + 1]
  const schemas = onlyRow((await client.query<SchemaRow>(ADMIN_ACCESS_SCHEMAS, bind)).rows)
  const tables = onlyRow((await client.query<TableRow>(ADMIN_ACCESS_TABLES, bind)).rows)
  const switchable = onlyRow(
    (await client.query<SwitchableRow>(ADMIN_ACCESS_SWITCHABLE, bind)).rows
  )
  const tablesExamined = parseExactInteger(tables.examined)
  const rolesExamined = parseExactInteger(switchable.roles_examined)
  const writeExamined = Math.max(
    rolesExamined,
    parseExactInteger(switchable.relations_examined),
    parseExactInteger(switchable.pairs_examined)
  )
  const ownedExamined = Math.max(
    parseExactInteger(switchable.owned_relations_examined),
    parseExactInteger(switchable.owned_schemas_examined),
    parseExactInteger(switchable.owned_functions_examined)
  )
  return {
    isSuperuser: asBoolean(role?.is_superuser),
    canCreateRole: asBoolean(role?.can_create_role),
    canCreateDatabase: asBoolean(role?.can_create_database),
    canWriteAllData: asBoolean(role?.can_write_all_data),
    canWriteServerFiles: asBoolean(role?.can_write_server_files),
    canCreateInDatabase: asBoolean(role?.can_create_in_database),
    canCreateInSchema: foldScan(parseExactInteger(schemas.examined), asBoolean(schemas.can_create)),
    canWriteTable: foldScan(tablesExamined, asBoolean(tables.can_write)),
    canWriteSequence: foldScan(tablesExamined, asBoolean(tables.can_write_sequence)),
    canSwitchToPrivilegedRole: foldScan(
      rolesExamined,
      asBoolean(switchable.can_switch_to_privileged)
    ),
    canSwitchToWritingRole: foldScan(writeExamined, asBoolean(switchable.can_switch_to_write)),
    hasOwnedObject: foldScan(ownedExamined, asBoolean(switchable.has_owned_object)),
    canSwitchToOwningRole: foldScan(
      Math.max(rolesExamined, ownedExamined),
      asBoolean(switchable.can_switch_to_owning)
    )
  }
}

/**
 * Folds the checks into the neutral `AdminAccess`.
 *
 * `canWrite` is `true` when any check is `true`, `false` only when every check answered `false`,
 * and `null` otherwise: one unanswered check is enough to withhold a "no".
 *
 * @param role - The checks.
 * @returns The superuser flag and the write verdict.
 */
export function toAdminAccess(role: PostgresAdminRole): AdminAccess {
  const checks = [
    role.isSuperuser,
    role.canCreateRole,
    role.canCreateDatabase,
    role.canWriteAllData,
    role.canWriteServerFiles,
    role.canCreateInDatabase,
    role.canCreateInSchema,
    role.canWriteTable,
    role.canWriteSequence,
    role.canSwitchToPrivilegedRole,
    role.canSwitchToWritingRole,
    role.hasOwnedObject,
    role.canSwitchToOwningRole
  ]
  if (checks.includes(true)) {
    return { isSuperuser: role.isSuperuser, canWrite: true }
  }
  return { isSuperuser: role.isSuperuser, canWrite: checks.includes(null) ? null : false }
}

/**
 * Reads what the role of the admin pool may do beyond reading.
 *
 * @param pool - The admin pool.
 * @param context - The read's time limit and abort signal.
 * @returns `ok` with the access; `not_available` / `insufficient_privilege` on SQLSTATE `42501`,
 * with no remedy: the remedy codes name slow-operation steps only.
 * @throws DatabaseException `database.read_timeout` for a time limit; `database.admin_read_failed`
 * for a figure that is not exact; the original error for any other failure, so no partial answer
 * is ever returned.
 */
export function readAdminAccess(
  pool: Pool,
  context: DatabaseReadContext
): Promise<AdminReadOutcome<AdminAccess>> {
  return toOutcome(() =>
    runInReadEnvelope(pool, context, async (client) => toAdminAccess(await queryAdminRole(client)))
  )
}
