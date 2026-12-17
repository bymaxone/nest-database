/**
 * The statements of the dataset read, one per sort key.
 *
 * Layer: PostgreSQL adapter, statement constants. A sort key never reaches a statement text: it
 * selects one of the constants below. Each text keeps the layout of the specification and omits
 * the closing semicolon, which ends a statement and is not part of it.
 */
import type { DatasetSortKey } from '@bymax-one/nest-database/shared'

/**
 * The user tables ranked by their total size, largest first (§11.3).
 *
 * `$1` is `limit + 1`. Every figure is cast to `text` so the driver hands over every digit of a
 * 64-bit value. The size functions return `NULL` for an OID that no longer exists, and the `WHERE`
 * drops such a table instead of reporting it with a size of nothing. `n_live_tup` is the server's
 * estimate of the live rows. The secondary sort keys make two reads of an unchanged database
 * return the same order.
 */
export const DATASETS_BY_TOTAL_BYTES = `SELECT s.schemaname AS namespace,
       s.relname AS name,
       pg_catalog.pg_total_relation_size(s.relid)::text AS total_bytes,
       pg_catalog.pg_table_size(s.relid)::text AS data_bytes,
       pg_catalog.pg_indexes_size(s.relid)::text AS index_bytes,
       s.n_live_tup::text AS record_estimate
  FROM pg_catalog.pg_stat_user_tables AS s
 WHERE pg_catalog.pg_total_relation_size(s.relid) IS NOT NULL
 ORDER BY pg_catalog.pg_total_relation_size(s.relid) DESC, s.schemaname, s.relname
 LIMIT $1`

/**
 * The user tables ranked by the server's estimate of their live rows, largest first (§11.3).
 *
 * `$1` is `limit + 1`. Same columns, filter and tie-breaking keys as
 * {@link DATASETS_BY_TOTAL_BYTES}; only the primary sort key differs.
 */
export const DATASETS_BY_RECORD_ESTIMATE = `SELECT s.schemaname AS namespace,
       s.relname AS name,
       pg_catalog.pg_total_relation_size(s.relid)::text AS total_bytes,
       pg_catalog.pg_table_size(s.relid)::text AS data_bytes,
       pg_catalog.pg_indexes_size(s.relid)::text AS index_bytes,
       s.n_live_tup::text AS record_estimate
  FROM pg_catalog.pg_stat_user_tables AS s
 WHERE pg_catalog.pg_total_relation_size(s.relid) IS NOT NULL
 ORDER BY s.n_live_tup DESC, s.schemaname, s.relname
 LIMIT $1`

/**
 * The statement of each sort key. Frozen, so a key selects among these two constants and nothing
 * can be added at run time.
 */
export const DATASET_STATEMENTS: Readonly<Record<DatasetSortKey, string>> = Object.freeze({
  total_bytes: DATASETS_BY_TOTAL_BYTES,
  record_estimate: DATASETS_BY_RECORD_ESTIMATE
})
