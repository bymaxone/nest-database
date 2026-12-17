/**
 * Unit tests for the section statements.
 *
 * Layer: unit.
 * Goal: each constant equals the text of the specification (§11.6) letter for letter; the vacuum
 * statement binds only its limit; none selects an address, a path, a role or a statement text.
 * Mocks: none. The expected texts are written out here, independent of the constants under test.
 */
import {
  SECTION_BUFFER_CACHE,
  SECTION_DATABASE_ACTIVITY,
  SECTION_SERVER,
  SECTION_VACUUM
} from './sections.sql'

describe('the section statements', () => {
  it('lists the tables with the most dead rows and binds the limit', () => {
    // Scenario: `postgres.vacuum` orders by dead rows with tie-breaking keys; `$1` is limit + 1.
    expect(SECTION_VACUUM).toBe(
      [
        'SELECT s.schemaname AS namespace,',
        '       s.relname AS name,',
        '       s.n_live_tup::text AS live_estimate,',
        '       s.n_dead_tup::text AS dead_estimate,',
        '       s.last_vacuum,',
        '       s.last_autovacuum,',
        '       s.last_analyze,',
        '       s.last_autoanalyze,',
        '       s.vacuum_count::text AS vacuum_count,',
        '       s.autovacuum_count::text AS autovacuum_count',
        '  FROM pg_catalog.pg_stat_user_tables AS s',
        ' ORDER BY s.n_dead_tup DESC, s.schemaname, s.relname',
        ' LIMIT $1'
      ].join('\n')
    )
  })

  it('reads the buffer-cache counters of this database', () => {
    // Scenario: `postgres.buffer_cache` reads two counters and the reset time of one row.
    expect(SECTION_BUFFER_CACHE).toBe(
      [
        'SELECT d.blks_hit::text AS blocks_hit,',
        '       d.blks_read::text AS blocks_read,',
        '       d.stats_reset',
        '  FROM pg_catalog.pg_stat_database AS d',
        ' WHERE d.datname = pg_catalog.current_database()'
      ].join('\n')
    )
  })

  it('reads the cumulative counters of this database', () => {
    // Scenario: `postgres.database_activity` reads the backends, six counters and the reset time.
    expect(SECTION_DATABASE_ACTIVITY).toBe(
      [
        'SELECT d.numbackends,',
        '       d.xact_commit::text, d.xact_rollback::text,',
        '       d.deadlocks::text, d.conflicts::text,',
        '       d.temp_files::text, d.temp_bytes::text,',
        '       d.stats_reset',
        '  FROM pg_catalog.pg_stat_database AS d',
        ' WHERE d.datname = pg_catalog.current_database()'
      ].join('\n')
    )
  })

  it('reads what kind of server answered', () => {
    // Scenario: `postgres.server` reads the two version settings, the recovery flag and the start.
    expect(SECTION_SERVER).toBe(
      [
        "SELECT pg_catalog.current_setting('server_version') AS version,",
        "       pg_catalog.current_setting('server_version_num') AS version_number,",
        '       pg_catalog.pg_is_in_recovery() AS is_in_recovery,',
        '       pg_catalog.pg_postmaster_start_time() AS started_at'
      ].join('\n')
    )
  })

  it.each([
    ['SECTION_VACUUM', SECTION_VACUUM],
    ['SECTION_BUFFER_CACHE', SECTION_BUFFER_CACHE],
    ['SECTION_DATABASE_ACTIVITY', SECTION_DATABASE_ACTIVITY],
    ['SECTION_SERVER', SECTION_SERVER]
  ])('selects no address, path, role or statement text in %s', (_name, text) => {
    // Scenario: a section carries no host, address, data directory, role name or operation text.
    for (const forbidden of [
      'client_addr',
      'inet_',
      'data_directory',
      'config_file',
      'rolname',
      'current_user',
      'session_user',
      'pg_stat_activity',
      'pg_stat_statements',
      'query'
    ]) {
      expect(text).not.toContain(forbidden)
    }
  })
})
