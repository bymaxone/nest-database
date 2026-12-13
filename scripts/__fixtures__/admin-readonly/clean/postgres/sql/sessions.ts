export const WAITING = `
  WITH waiting AS (
    SELECT pid FROM pg_catalog.pg_stat_activity WHERE wait_event_type = 'Lock'
  )
  SELECT count(*) FROM waiting
`

export const BACKENDS = `SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend'`

export const MAX = `SELECT setting::int FROM pg_settings WHERE name = 'max_connections'`

/** Two allowed literals side by side. */
export const ESCAPED = `SELECT 'r' AS kind, 'p' AS other`
