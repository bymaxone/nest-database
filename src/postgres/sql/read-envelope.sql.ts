/**
 * The statements of the read envelope.
 *
 * Layer: PostgreSQL adapter, statement constants. Every admin read runs between these four
 * statements, on one connection of the admin pool. Each is a constant: no caller value is ever
 * part of a text, and the three limits of the second statement are bind parameters. The texts
 * keep the layout of the specification and omit the closing semicolon, which ends a statement and
 * is not part of it.
 */

/**
 * Opens the transaction of an admin read, read-only (§11.1).
 *
 * The server refuses any write inside it, so a defect elsewhere cannot change data.
 */
export const READ_ENVELOPE_BEGIN = 'BEGIN TRANSACTION READ ONLY'

/**
 * Sets the three limits of an admin read, and pins the schema search, for the current
 * transaction only (§11.1).
 *
 * `$1` is `statement_timeout`, `$2` is `lock_timeout` and `$3` is
 * `idle_in_transaction_session_timeout`, each as text in milliseconds. The fourth column sets
 * `search_path` to `pg_catalog`, so the operators, casts and functions of the reads that follow
 * resolve from the catalog and never from a schema the role or the database put earlier on its
 * path; the reads name every other schema they need. `set_config(…, …, true)` applies "only …
 * during the current transaction", so nothing is set at session level and the envelope is correct
 * behind a transaction-mode pooler.
 */
export const READ_ENVELOPE_SET_LIMITS = `SELECT pg_catalog.set_config('statement_timeout', $1, true),
       pg_catalog.set_config('lock_timeout', $2, true),
       pg_catalog.set_config('idle_in_transaction_session_timeout', $3, true),
       pg_catalog.set_config('search_path', 'pg_catalog', true)`

/** Ends the transaction of a successful admin read (§11.1). */
export const READ_ENVELOPE_COMMIT = 'COMMIT'

/** Ends the transaction of a failed admin read before the connection is returned (§11.1). */
export const READ_ENVELOPE_ROLLBACK = 'ROLLBACK'
