/**
 * The statement of the ping.
 *
 * Layer: PostgreSQL adapter, statement constants. The text omits the closing semicolon, which ends
 * a statement and is not part of it.
 */

/**
 * The round trip of the ping (§7.6): one constant row, no bind values, no table and no setting.
 *
 * It runs on a client of the application pool, so the answer says whether a request that needs the
 * database can be served. Nothing is read from the result.
 */
export const PING = 'SELECT 1'
