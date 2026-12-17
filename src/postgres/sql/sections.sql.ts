/**
 * The statements of the four engine-specific sections.
 *
 * Layer: PostgreSQL adapter, statement constants. Each text keeps the layout of the specification
 * (§11.6) and omits the closing semicolon, which ends a statement and is not part of it. Every
 * 64-bit figure is cast to `text` so the driver hands over every digit.
 */

/**
 * The tables with the most dead rows, and their maintenance history (`postgres.vacuum`).
 *
 * `$1` is `limit + 1`. The counters are the server's estimates and are read from the statistics
 * collector, never counted from the data. The secondary sort keys make two reads of an unchanged
 * database return the same order.
 */
export const SECTION_VACUUM = `SELECT s.schemaname AS namespace,
       s.relname AS name,
       s.n_live_tup::text AS live_estimate,
       s.n_dead_tup::text AS dead_estimate,
       s.last_vacuum,
       s.last_autovacuum,
       s.last_analyze,
       s.last_autoanalyze,
       s.vacuum_count::text AS vacuum_count,
       s.autovacuum_count::text AS autovacuum_count
  FROM pg_catalog.pg_stat_user_tables AS s
 ORDER BY s.n_dead_tup DESC, s.schemaname, s.relname
 LIMIT $1`

/**
 * The buffer-cache counters of this database (`postgres.buffer_cache`). No bind values.
 *
 * `blks_hit` counts hits in PostgreSQL's own buffer cache only, and both counters accumulate since
 * `stats_reset`.
 */
export const SECTION_BUFFER_CACHE = `SELECT d.blks_hit::text AS blocks_hit,
       d.blks_read::text AS blocks_read,
       d.stats_reset
  FROM pg_catalog.pg_stat_database AS d
 WHERE d.datname = pg_catalog.current_database()`

/**
 * The cumulative counters of this database (`postgres.database_activity`). No bind values.
 *
 * A cast of a column keeps the column's name, so the row carries `xact_commit`, `xact_rollback`,
 * `deadlocks`, `conflicts`, `temp_files` and `temp_bytes` beside `numbackends` and `stats_reset`.
 */
export const SECTION_DATABASE_ACTIVITY = `SELECT d.numbackends,
       d.xact_commit::text, d.xact_rollback::text,
       d.deadlocks::text, d.conflicts::text,
       d.temp_files::text, d.temp_bytes::text,
       d.stats_reset
  FROM pg_catalog.pg_stat_database AS d
 WHERE d.datname = pg_catalog.current_database()`

/**
 * What kind of server answered (`postgres.server`). No bind values.
 *
 * `version` is the setting `readServerVersion` reads, by the same expression; the section then
 * runs the three statements of the admin-access read in the same envelope.
 */
export const SECTION_SERVER = `SELECT pg_catalog.current_setting('server_version') AS version,
       pg_catalog.current_setting('server_version_num') AS version_number,
       pg_catalog.pg_is_in_recovery() AS is_in_recovery,
       pg_catalog.pg_postmaster_start_time() AS started_at`
