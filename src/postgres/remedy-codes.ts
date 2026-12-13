/**
 * The stable remedy codes the PostgreSQL adapter reports with a slow-operation outcome.
 *
 * Layer: PostgreSQL adapter, constants. A remedy names the one step that would make the
 * slow-operation source available; the codes are append-only and carry no host, role or setting.
 */

/** The remedy code of each step that makes the slow-operation source available (§17.4). */
export const POSTGRES_REMEDY_CODES = Object.freeze({
  /** The `pg_stat_statements` extension is not installed in this database: create it. */
  CREATE_EXTENSION: 'postgres.create_extension',
  /** The extension is installed but its library is not preloaded: add it to `shared_preload_libraries` and restart. */
  PRELOAD_LIBRARY: 'postgres.preload_library',
  /** The role may not read the view: grant it `pg_monitor` (or `pg_read_all_stats`). */
  GRANT_PG_MONITOR: 'postgres.grant_pg_monitor'
} as const)
