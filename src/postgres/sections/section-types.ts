/**
 * The result types of the four PostgreSQL sections.
 *
 * Layer: PostgreSQL adapter, section types. Every section is plain JSON-serialisable data and none
 * carries a host name, an address, a data directory, a configuration path, a role name or a
 * setting's value beyond the two version settings. A figure the server did not report is `null`,
 * never `0`.
 */
import type { PostgresAdminRole } from './postgres-admin-role'

/** One table of the `postgres.vacuum` section: its dead rows and its maintenance history. */
export interface PostgresVacuumEntry {
  /** The table's schema, as `pg_stat_user_tables.schemaname`. */
  namespace: string
  /** The table's name, as `pg_stat_user_tables.relname`. */
  name: string
  /** `n_live_tup`: the server's estimate of live rows. */
  liveEstimate: number
  /** `n_dead_tup`: the server's estimate of dead rows. */
  deadEstimate: number
  /** `deadEstimate / (liveEstimate + deadEstimate)`, or `null` when both are zero. */
  deadRatio: number | null
  /** Last manual vacuum (not counting `VACUUM FULL`), ISO 8601, or `null` if never. */
  lastVacuumAt: string | null
  /** Last vacuum by the autovacuum daemon, ISO 8601, or `null` if never. */
  lastAutovacuumAt: string | null
  /** `last_analyze`: the last manual analyze of the table, ISO 8601, or `null` if never. */
  lastAnalyzeAt: string | null
  /** `last_autoanalyze`: the last analyze by the autovacuum daemon, ISO 8601, or `null` if never. */
  lastAutoanalyzeAt: string | null
  /** `vacuum_count`: how many times the table was manually vacuumed (not counting `VACUUM FULL`). */
  vacuumCount: number
  /** `autovacuum_count`: how many times the autovacuum daemon vacuumed the table. */
  autovacuumCount: number
}

/** The `postgres.vacuum` section: the tables with the most dead rows. */
export interface PostgresVacuumSection {
  /** The tables, the most dead rows first; at most `limit`. */
  items: readonly PostgresVacuumEntry[]
  /** The bound the list honours: the `limit` of the read. */
  limit: number
  /** True when the database holds more tables than `items` lists. */
  isTruncated: boolean
}

/** The `postgres.buffer_cache` section: the shared-buffer hit ratio of this database. */
export interface PostgresBufferCacheSection {
  /** `blks_hit`: block requests answered from PostgreSQL's buffer cache. */
  blocksHit: number
  /** `blks_read`: blocks read from outside it (disk or the operating system's cache). */
  blocksRead: number
  /**
   * `blocksHit / (blocksHit + blocksRead)`, or `null` when both are zero. Never `0` or `1` by
   * default.
   *
   * It counts PostgreSQL's buffer cache only, not the operating system's file system cache, and it
   * is a lifetime average since `stats_reset`, not a current rate.
   */
  hitRatio: number | null
  /** Since when the two counters accumulate (`stats_reset`), ISO 8601, or `null`. */
  since: string | null
}

/** The `postgres.database_activity` section: the cumulative counters of this database. */
export interface PostgresDatabaseActivitySection {
  /** Backends connected to this database right now. The one figure here that is current state. */
  sessions: number
  /** `xact_commit`: transactions of this database that have been committed. */
  commits: number
  /** `xact_rollback`: transactions of this database that have been rolled back. */
  rollbacks: number
  /** `deadlocks`: deadlocks detected in this database. */
  deadlocks: number
  /** `conflicts`: queries cancelled by a conflict with recovery (a standby only). */
  recoveryConflicts: number
  /** `temp_files`: temporary files created by queries of this database. */
  temporaryFiles: number
  /** `temp_bytes`: the total size of those temporary files, in bytes. */
  temporaryBytes: number
  /** Since when the counters accumulate (`stats_reset`), ISO 8601, or `null`. */
  since: string | null
}

/** The `postgres.server` section: what kind of server answered. */
export interface PostgresServerSection {
  /** `server_version`, e.g. '18.1'. */
  version: string
  /** `server_version_num`, e.g. 180001. */
  versionNumber: number
  /** True on a standby (a read replica); false on a primary. */
  isInRecovery: boolean
  /** When the server process started, ISO 8601. */
  startedAt: string
  /** What the role of the admin pool may do beyond reading. */
  adminRole: PostgresAdminRole
}
