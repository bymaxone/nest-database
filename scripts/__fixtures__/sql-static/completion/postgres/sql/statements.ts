export const SLOW = 'SELECT 1 FROM {schema}.pg_stat_statements'

export const SLOW_BY_KEY = Object.freeze({ calls: SLOW })
