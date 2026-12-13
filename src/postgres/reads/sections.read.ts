/**
 * The reads of the four PostgreSQL sections.
 *
 * Layer: PostgreSQL adapter. Each function runs the statement of §11.6 for its section inside one
 * read envelope on the admin pool and maps the row onto the section's type. A section repeats no
 * common read and returns no raw address, host, path, role name or operation text; a figure the
 * server did not report is `null`, never `0`.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { parseExactInteger } from '../postgres-numbers'
import { toIsoTimestamp, toIsoTimestampOrNull } from '../postgres-timestamps'
import { runInReadEnvelope } from '../read-envelope'
import {
  SECTION_BUFFER_CACHE,
  SECTION_DATABASE_ACTIVITY,
  SECTION_SERVER,
  SECTION_VACUUM
} from '../sql/sections.sql'
import { queryAdminRole } from './admin-access.read'
import { onlyRow, toOutcome } from './read-outcome'

import type {
  PostgresBufferCacheSection,
  PostgresDatabaseActivitySection,
  PostgresServerSection,
  PostgresVacuumEntry,
  PostgresVacuumSection
} from '../sections/section-types'
import type { AdminReadOutcome, DatabaseReadContext } from '@bymax-one/nest-database'
import type { Pool } from 'pg'

/** The columns of the vacuum statement. */
interface VacuumRow {
  readonly namespace: string
  readonly name: string
  readonly live_estimate: string
  readonly dead_estimate: string
  readonly last_vacuum: unknown
  readonly last_autovacuum: unknown
  readonly last_analyze: unknown
  readonly last_autoanalyze: unknown
  readonly vacuum_count: string
  readonly autovacuum_count: string
}

/** The columns of the buffer-cache statement. */
interface BufferCacheRow {
  readonly blocks_hit: string
  readonly blocks_read: string
  readonly stats_reset: unknown
}

/** The columns of the database-activity statement, under the names a cast of a column keeps. */
interface DatabaseActivityRow {
  readonly numbackends: unknown
  readonly xact_commit: string
  readonly xact_rollback: string
  readonly deadlocks: string
  readonly conflicts: string
  readonly temp_files: string
  readonly temp_bytes: string
  readonly stats_reset: unknown
}

/** The columns of the server statement. */
interface ServerRow {
  readonly version: unknown
  readonly version_number: string
  readonly is_in_recovery: unknown
  readonly started_at: unknown
}

/** What the service validated before calling the vacuum read. */
export interface VacuumSectionParams {
  /** How many tables the caller asked for; the statement returns one more. */
  readonly limit: number
}

/**
 * Computes a ratio, or `null` when there is nothing to divide.
 *
 * @param part - The numerator.
 * @param other - What is added to the numerator to make the denominator.
 * @returns `part / (part + other)`, or `null` when both are zero: a ratio of nothing is not 0 or 1.
 */
function ratioOf(part: number, other: number): number | null {
  return part + other === 0 ? null : part / (part + other)
}

/**
 * Reads the count of backends, which the driver delivers as a number and not as text.
 *
 * Any other value becomes text that no count matches, so the exact parser rejects it.
 *
 * @param value - The `numbackends` column.
 * @returns The count.
 * @throws DatabaseException `database.admin_read_failed` when it is not a non-negative integer.
 */
function parseBackends(value: unknown): number {
  return parseExactInteger(String(value))
}

/**
 * Maps one row of the vacuum statement onto an entry.
 *
 * @param row - A row of the statement.
 * @returns The entry; a table never vacuumed or analysed has `null` for that moment.
 */
function toVacuumEntry(row: VacuumRow): PostgresVacuumEntry {
  const liveEstimate = parseExactInteger(row.live_estimate)
  const deadEstimate = parseExactInteger(row.dead_estimate)
  return {
    namespace: row.namespace,
    name: row.name,
    liveEstimate,
    deadEstimate,
    deadRatio: ratioOf(deadEstimate, liveEstimate),
    lastVacuumAt: toIsoTimestampOrNull(row.last_vacuum),
    lastAutovacuumAt: toIsoTimestampOrNull(row.last_autovacuum),
    lastAnalyzeAt: toIsoTimestampOrNull(row.last_analyze),
    lastAutoanalyzeAt: toIsoTimestampOrNull(row.last_autoanalyze),
    vacuumCount: parseExactInteger(row.vacuum_count),
    autovacuumCount: parseExactInteger(row.autovacuum_count)
  }
}

/**
 * Reads the tables with the most dead rows.
 *
 * The statement is bound with `limit + 1`; the section keeps `limit` tables and says whether the
 * extra one existed, so it sets `isTruncated` and echoes `limit` itself.
 *
 * @param pool - The admin pool.
 * @param params - The validated limit.
 * @param context - The read's time limit and abort signal.
 * @returns `ok` with the section; `not_available` / `insufficient_privilege` on SQLSTATE `42501`.
 * @throws DatabaseException `database.admin_read_failed` when a figure is not exact;
 * `database.read_timeout`, `database.admin_busy` or the original error as the read envelope
 * states.
 */
export function readVacuumSection(
  pool: Pool,
  params: VacuumSectionParams,
  context: DatabaseReadContext
): Promise<AdminReadOutcome<PostgresVacuumSection>> {
  return toOutcome(() =>
    runInReadEnvelope(pool, context, async (client): Promise<PostgresVacuumSection> => {
      const { rows } = await client.query<VacuumRow>(SECTION_VACUUM, [params.limit + 1])
      return {
        items: rows.slice(0, params.limit).map(toVacuumEntry),
        limit: params.limit,
        isTruncated: rows.length > params.limit
      }
    })
  )
}

/**
 * Reads the buffer-cache hit ratio of the database the admin pool addresses.
 *
 * @param pool - The admin pool.
 * @param context - The read's time limit and abort signal.
 * @returns `ok` with the section; `not_available` / `insufficient_privilege` on SQLSTATE `42501`.
 * @throws DatabaseException `database.admin_read_failed` when the statement returns no row or a
 * figure is not exact; `database.read_timeout`, `database.admin_busy` or the original error as the
 * read envelope states.
 */
export function readBufferCacheSection(
  pool: Pool,
  context: DatabaseReadContext
): Promise<AdminReadOutcome<PostgresBufferCacheSection>> {
  return toOutcome(() =>
    runInReadEnvelope(pool, context, async (client): Promise<PostgresBufferCacheSection> => {
      const row = onlyRow((await client.query<BufferCacheRow>(SECTION_BUFFER_CACHE)).rows)
      const blocksHit = parseExactInteger(row.blocks_hit)
      const blocksRead = parseExactInteger(row.blocks_read)
      return {
        blocksHit,
        blocksRead,
        hitRatio: ratioOf(blocksHit, blocksRead),
        since: toIsoTimestampOrNull(row.stats_reset)
      }
    })
  )
}

/**
 * Reads the cumulative counters of the database the admin pool addresses.
 *
 * @param pool - The admin pool.
 * @param context - The read's time limit and abort signal.
 * @returns `ok` with the section; `not_available` / `insufficient_privilege` on SQLSTATE `42501`.
 * @throws DatabaseException `database.admin_read_failed` when the statement returns no row or a
 * figure is not exact; `database.read_timeout`, `database.admin_busy` or the original error as the
 * read envelope states.
 */
export function readDatabaseActivitySection(
  pool: Pool,
  context: DatabaseReadContext
): Promise<AdminReadOutcome<PostgresDatabaseActivitySection>> {
  return toOutcome(() =>
    runInReadEnvelope(pool, context, async (client): Promise<PostgresDatabaseActivitySection> => {
      const row = onlyRow((await client.query<DatabaseActivityRow>(SECTION_DATABASE_ACTIVITY)).rows)
      return {
        sessions: parseBackends(row.numbackends),
        commits: parseExactInteger(row.xact_commit),
        rollbacks: parseExactInteger(row.xact_rollback),
        deadlocks: parseExactInteger(row.deadlocks),
        recoveryConflicts: parseExactInteger(row.conflicts),
        temporaryFiles: parseExactInteger(row.temp_files),
        temporaryBytes: parseExactInteger(row.temp_bytes),
        since: toIsoTimestampOrNull(row.stats_reset)
      }
    })
  )
}

/**
 * Reads what kind of server answered, and what the admin role may do beyond reading.
 *
 * Runs the server statement and then the three statements of the admin-access read in the same
 * envelope, by the same function the admin-access read uses.
 *
 * @param pool - The admin pool.
 * @param context - The read's time limit and abort signal.
 * @returns `ok` with the section; `not_available` / `insufficient_privilege` on SQLSTATE `42501`.
 * @throws DatabaseException `database.admin_read_failed` when a statement returns no row or a value
 * of the wrong type; `database.read_timeout`, `database.admin_busy` or the original error as the
 * read envelope states.
 */
export function readServerSection(
  pool: Pool,
  context: DatabaseReadContext
): Promise<AdminReadOutcome<PostgresServerSection>> {
  return toOutcome(() =>
    runInReadEnvelope(pool, context, async (client): Promise<PostgresServerSection> => {
      const row = onlyRow((await client.query<ServerRow>(SECTION_SERVER)).rows)
      if (typeof row.version !== 'string' || typeof row.is_in_recovery !== 'boolean') {
        throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
      }
      return {
        version: row.version,
        versionNumber: parseExactInteger(row.version_number),
        isInRecovery: row.is_in_recovery,
        startedAt: toIsoTimestamp(row.started_at),
        adminRole: await queryAdminRole(client)
      }
    })
  )
}
