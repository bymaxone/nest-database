/**
 * The statement of the server-version read.
 *
 * Layer: PostgreSQL adapter, statement constants. The text keeps the layout of the specification
 * and omits the closing semicolon, which ends a statement and is not part of it.
 */

/**
 * The version of the server, as the server reports it (§11.8). No bind values.
 *
 * `server_version` is a preset, read-only setting; the statement returns one row by its shape, so
 * it carries no `LIMIT`. `version()` is not used: its documentation sends the reader to this
 * setting.
 */
export const SERVER_VERSION = `SELECT pg_catalog.current_setting('server_version') AS server_version`
