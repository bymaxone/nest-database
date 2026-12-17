/**
 * The statements of the slow-operation read, and the one completion of statement text at run time.
 *
 * Layer: PostgreSQL adapter, statement constants. Each text keeps the layout of the specification
 * and omits the closing semicolon. The statements that read `pg_stat_statements` carry the
 * placeholder `{schema}`, which {@link completeWithSchema} replaces with the schema the server's
 * own catalog names; a sort key never reaches a text, it selects one of the constants.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import type { SlowOperationSortKey } from '@bymax-one/nest-database/shared'

/**
 * Step 1 of §11.5: whether the extension is installed, its version and the schema that holds it.
 *
 * `quote_ident` quotes the schema name as the server itself would; {@link completeWithSchema}
 * still checks the result. No bind values. No row means the extension is not installed.
 */
export const SLOW_OPERATION_SOURCE = `SELECT e.extversion AS version,
       pg_catalog.quote_ident(n.nspname) AS quoted_schema
  FROM pg_catalog.pg_extension AS e
  JOIN pg_catalog.pg_namespace AS n ON n.oid = e.extnamespace
 WHERE e.extname = 'pg_stat_statements'`

/**
 * The probe of the view (§11.5): it tells an extension that answers from one that is installed but
 * not loaded (SQLSTATE `55000`) or not readable by the role (`42501`). The placeholder `{schema}`
 * is completed by {@link completeWithSchema}. No bind values.
 */
export const SLOW_OPERATION_SOURCE_PROBE = `SELECT 1 FROM {schema}.pg_stat_statements LIMIT 1`

/**
 * Step 2 of §11.5 ranked by total execution time, slowest first.
 *
 * One reading of the view, this database's entries only (`MATERIALIZED`), answers two questions:
 * how many entries the extension hides from the role (`h`, those with a `NULL` `queryid`) and the
 * ranking of the visible shapes (`r`). It returns at least one row and at most `limit + 1`; when
 * nothing ranks, the one row has a `NULL` `id`. `$1` is `limit + 1`, `$2` is `minCalls`, `$3` is
 * the text cap plus one. The placeholder `{schema}` is completed by {@link completeWithSchema}.
 */
export const SLOW_OPERATIONS_BY_TOTAL_TIME = `WITH s AS MATERIALIZED (
  SELECT p.queryid, p.query, p.calls, p.total_exec_time, p.rows
    FROM {schema}.pg_stat_statements AS p
   WHERE p.dbid = (SELECT d.datid
                     FROM pg_catalog.pg_stat_database AS d
                    WHERE d.datname = pg_catalog.current_database())
)
SELECT h.hidden_entries::text AS hidden_entries,
       r.queryid::text AS id,
       r.text,
       r.calls::text AS calls,
       r.total_time_ms,
       r.total_time_ms / r.calls AS mean_time_ms,
       r.records::text AS records
  FROM (SELECT pg_catalog.count(*) AS hidden_entries
          FROM s
         WHERE s.queryid IS NULL) AS h
  LEFT JOIN (SELECT s.queryid,
                    pg_catalog.left(pg_catalog.min(s.query), $3) AS text,
                    pg_catalog.sum(s.calls) AS calls,
                    pg_catalog.sum(s.total_exec_time) AS total_time_ms,
                    pg_catalog.sum(s.rows) AS records
               FROM s
              WHERE s.queryid IS NOT NULL
              GROUP BY s.queryid
             HAVING pg_catalog.sum(s.calls) >= $2) AS r ON true
 ORDER BY r.total_time_ms DESC, r.queryid
 LIMIT $1`

/**
 * Step 2 of §11.5 ranked by mean execution time, slowest first. The mean is recomputed from the
 * sums, because a mean of means would weigh every role equally. Same columns and bind values as
 * {@link SLOW_OPERATIONS_BY_TOTAL_TIME}; only the primary sort key differs.
 */
export const SLOW_OPERATIONS_BY_MEAN_TIME = `WITH s AS MATERIALIZED (
  SELECT p.queryid, p.query, p.calls, p.total_exec_time, p.rows
    FROM {schema}.pg_stat_statements AS p
   WHERE p.dbid = (SELECT d.datid
                     FROM pg_catalog.pg_stat_database AS d
                    WHERE d.datname = pg_catalog.current_database())
)
SELECT h.hidden_entries::text AS hidden_entries,
       r.queryid::text AS id,
       r.text,
       r.calls::text AS calls,
       r.total_time_ms,
       r.total_time_ms / r.calls AS mean_time_ms,
       r.records::text AS records
  FROM (SELECT pg_catalog.count(*) AS hidden_entries
          FROM s
         WHERE s.queryid IS NULL) AS h
  LEFT JOIN (SELECT s.queryid,
                    pg_catalog.left(pg_catalog.min(s.query), $3) AS text,
                    pg_catalog.sum(s.calls) AS calls,
                    pg_catalog.sum(s.total_exec_time) AS total_time_ms,
                    pg_catalog.sum(s.rows) AS records
               FROM s
              WHERE s.queryid IS NOT NULL
              GROUP BY s.queryid
             HAVING pg_catalog.sum(s.calls) >= $2) AS r ON true
 ORDER BY r.total_time_ms / r.calls DESC, r.queryid
 LIMIT $1`

/**
 * Step 2 of §11.5 ranked by number of executions, most executed first. Same columns and bind
 * values as {@link SLOW_OPERATIONS_BY_TOTAL_TIME}; only the primary sort key differs.
 */
export const SLOW_OPERATIONS_BY_CALLS = `WITH s AS MATERIALIZED (
  SELECT p.queryid, p.query, p.calls, p.total_exec_time, p.rows
    FROM {schema}.pg_stat_statements AS p
   WHERE p.dbid = (SELECT d.datid
                     FROM pg_catalog.pg_stat_database AS d
                    WHERE d.datname = pg_catalog.current_database())
)
SELECT h.hidden_entries::text AS hidden_entries,
       r.queryid::text AS id,
       r.text,
       r.calls::text AS calls,
       r.total_time_ms,
       r.total_time_ms / r.calls AS mean_time_ms,
       r.records::text AS records
  FROM (SELECT pg_catalog.count(*) AS hidden_entries
          FROM s
         WHERE s.queryid IS NULL) AS h
  LEFT JOIN (SELECT s.queryid,
                    pg_catalog.left(pg_catalog.min(s.query), $3) AS text,
                    pg_catalog.sum(s.calls) AS calls,
                    pg_catalog.sum(s.total_exec_time) AS total_time_ms,
                    pg_catalog.sum(s.rows) AS records
               FROM s
              WHERE s.queryid IS NOT NULL
              GROUP BY s.queryid
             HAVING pg_catalog.sum(s.calls) >= $2) AS r ON true
 ORDER BY r.calls DESC, r.queryid
 LIMIT $1`

/**
 * Step 3 of §11.5: since when the extension counts, and how many shapes it dropped for lack of
 * room. Both columns exist in every supported version. No bind values. The placeholder `{schema}`
 * is completed by {@link completeWithSchema}.
 */
export const SLOW_OPERATIONS_INFO = `SELECT i.stats_reset AS since, i.dealloc::text AS evictions
  FROM {schema}.pg_stat_statements_info AS i`

/**
 * The statement of each sort key. Frozen, so a key selects among these three constants and
 * nothing can be added at run time.
 */
export const SLOW_OPERATION_STATEMENTS: Readonly<Record<SlowOperationSortKey, string>> =
  Object.freeze({
    total_time: SLOW_OPERATIONS_BY_TOTAL_TIME,
    mean_time: SLOW_OPERATIONS_BY_MEAN_TIME,
    calls: SLOW_OPERATIONS_BY_CALLS
  })

/**
 * The names `quote_ident` can return for a schema, and nothing else: a name that needs no quotes,
 * or a quoted one with no interior quote. A name `quote_ident` had to escape holds a doubled
 * quote, so it does not match and the read is refused rather than completed. A NUL is refused
 * apart, because a control character cannot sit in the pattern.
 */
const QUOTED_SCHEMA = /^("[^"]+"|[a-z_][a-z0-9_$]*)$/

/**
 * Completes a statement with the schema that holds `pg_stat_statements`.
 *
 * This is the single place where statement text is completed at run time. The value comes from
 * the server's own catalog, quoted by `quote_ident`, and no value of a caller takes part; it is
 * checked against the shape `quote_ident` produces before it touches a text.
 *
 * @param statement - A statement constant that holds the placeholder `{schema}` once.
 * @param quotedSchema - The `quoted_schema` column of {@link SLOW_OPERATION_SOURCE}.
 * @returns The statement with the placeholder replaced.
 * @throws DatabaseException `database.admin_read_failed`, with no details, when the schema does
 * not match the expected shape. The schema is a server value and never travels in an error.
 */
export function completeWithSchema(statement: string, quotedSchema: unknown): string {
  if (
    typeof quotedSchema !== 'string' ||
    !QUOTED_SCHEMA.test(quotedSchema) ||
    quotedSchema.includes('\u0000')
  ) {
    throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  }
  return statement.replace('{schema}', () => quotedSchema)
}
