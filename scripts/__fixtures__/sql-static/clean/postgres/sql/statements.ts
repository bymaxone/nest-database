/** A constant statement. */
export const STORE_SIZE = 'SELECT current_database() AS store'

/** A constant statement written as a template literal with no substitution. */
export const SESSIONS = `SELECT count(*) FROM pg_catalog.pg_stat_activity`
