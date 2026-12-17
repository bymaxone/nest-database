/**
 * The statement of the store-size read.
 *
 * Layer: PostgreSQL adapter, statement constants. The text keeps the layout of the specification
 * and omits the closing semicolon, which ends a statement and is not part of it.
 */

/**
 * The size of the database the connection addresses (§11.2).
 *
 * `pg_database_size` requires `CONNECT` on the database (granted by default) or the privileges of
 * `pg_read_all_stats`. The size is cast to `text` so the driver hands over every digit of a 64-bit
 * figure. PostgreSQL reports no data/index split for a whole database.
 */
export const STORE_SIZE = `SELECT pg_catalog.current_database() AS store,
       pg_catalog.pg_database_size(pg_catalog.current_database())::text AS total_bytes`
