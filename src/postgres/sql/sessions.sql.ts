/**
 * The statements of the session read.
 *
 * Layer: PostgreSQL adapter, statement constants. None selects the `query` column of
 * `pg_stat_activity`: it holds the last statement of each session with its literal values. Each
 * text keeps the layout of the specification and omits the closing semicolon, which ends a
 * statement and is not part of it.
 */

/**
 * The client backends of this database counted by state (§11.4).
 *
 * A row the role may not inspect has its `state`, `wait_event_type` and `backend_type` set to
 * `NULL` by the server, so the condition on the type keeps a `NULL` type instead of comparing it:
 * such a row (another role's session, or a server process of this database the role cannot tell
 * from one) counts under `unknown` and in `total`, and not in `waiting_on_lock`. A row whose
 * `state` is `NULL` forms its own group.
 */
export const SESSIONS_BY_STATE = `SELECT a.state AS state,
       pg_catalog.count(*)::text AS sessions,
       pg_catalog.count(*) FILTER (WHERE a.wait_event_type = 'Lock')::text AS waiting_on_lock
  FROM pg_catalog.pg_stat_activity AS a
 WHERE a.datname = pg_catalog.current_database()
   AND (a.backend_type = 'client backend' OR a.backend_type IS NULL)
 GROUP BY a.state`

/**
 * The server's ceiling for all databases and roles together (§11.4).
 *
 * `max_connections` is returned as the text of the setting.
 */
export const SESSION_LIMIT = `SELECT pg_catalog.current_setting('max_connections') AS session_limit`

/**
 * The client addresses of this database with their session counts, most sessions first (§11.4).
 *
 * `$1` is `clientAddressLimit + 1`. It keeps the plain comparison with `'client backend'`: a row
 * the role may not inspect has no address, so `client_addr IS NOT NULL` would exclude it anyway.
 * The tie on the count is broken by the address so two reads of an unchanged server agree. The
 * addresses are raw; masking is the service's.
 */
export const SESSIONS_BY_CLIENT = `SELECT pg_catalog.host(a.client_addr) AS address,
       pg_catalog.count(*)::text AS sessions
  FROM pg_catalog.pg_stat_activity AS a
 WHERE a.datname = pg_catalog.current_database()
   AND a.backend_type = 'client backend'
   AND a.client_addr IS NOT NULL
 GROUP BY a.client_addr
 ORDER BY pg_catalog.count(*) DESC, pg_catalog.host(a.client_addr)
 LIMIT $1`
