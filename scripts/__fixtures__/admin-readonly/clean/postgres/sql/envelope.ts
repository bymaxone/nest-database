/** The statements of the read envelope. */
export const BEGIN_READ_ONLY = 'BEGIN TRANSACTION READ ONLY'
export const COMMIT = 'COMMIT'
export const ROLLBACK = 'rollback'

export const SET_TIMEOUTS = `
  SELECT
    set_config('statement_timeout', $1, true),
    set_config('lock_timeout', $2, true),
    set_config('idle_in_transaction_session_timeout', $3, true)
`

export const LIMIT_TYPE = 'SELECT 5 AS limit, pg_type_is_visible(1) AS "update"'
