/**
 * Unit tests for the session statements.
 *
 * Layer: unit.
 * Goal: each constant equals the text of the specification (§11.4) letter for letter; the by-state
 * statement keeps the rows whose backend type the server does not show and the by-client one does
 * not; and none selects the `query` column of `pg_stat_activity`, which holds literal values.
 * Mocks: none. The expected texts are written out here, independent of the constants under test.
 */
import { SESSION_LIMIT, SESSIONS_BY_CLIENT, SESSIONS_BY_STATE } from './sessions.sql'

describe('the session statements', () => {
  it('counts the client backends of this database by state', () => {
    // Scenario: the by-state statement keeps a row whose backend type is NULL, so a session the
    // role may not inspect is counted rather than dropped.
    expect(SESSIONS_BY_STATE).toBe(
      [
        'SELECT a.state AS state,',
        '       pg_catalog.count(*)::text AS sessions,',
        "       pg_catalog.count(*) FILTER (WHERE a.wait_event_type = 'Lock')::text AS waiting_on_lock",
        '  FROM pg_catalog.pg_stat_activity AS a',
        ' WHERE a.datname = pg_catalog.current_database()',
        "   AND (a.backend_type = 'client backend' OR a.backend_type IS NULL)",
        ' GROUP BY a.state'
      ].join('\n')
    )
  })

  it('reads the connection ceiling as the setting text', () => {
    // Scenario: `max_connections` is the server's ceiling for all databases and roles together.
    expect(SESSION_LIMIT).toBe(
      "SELECT pg_catalog.current_setting('max_connections') AS session_limit"
    )
  })

  it('groups the client backends by address with the plain type comparison', () => {
    // Scenario: the by-client statement keeps the plain comparison, because a row the role may not
    // inspect has no address; the count order is broken by the address.
    expect(SESSIONS_BY_CLIENT).toBe(
      [
        'SELECT pg_catalog.host(a.client_addr) AS address,',
        '       pg_catalog.count(*)::text AS sessions',
        '  FROM pg_catalog.pg_stat_activity AS a',
        ' WHERE a.datname = pg_catalog.current_database()',
        "   AND a.backend_type = 'client backend'",
        '   AND a.client_addr IS NOT NULL',
        ' GROUP BY a.client_addr',
        ' ORDER BY pg_catalog.count(*) DESC, pg_catalog.host(a.client_addr)',
        ' LIMIT $1'
      ].join('\n')
    )
  })

  it.each([
    ['SESSIONS_BY_STATE', SESSIONS_BY_STATE],
    ['SESSION_LIMIT', SESSION_LIMIT],
    ['SESSIONS_BY_CLIENT', SESSIONS_BY_CLIENT]
  ])('%s never selects the query column', (_name, text) => {
    // Scenario: the column holds the last statement of each session with its literal values, so
    // no statement may name it.
    expect(text).not.toMatch(/\bquery\b/i)
    expect(text).not.toContain('a.*')
    expect(text).not.toContain('SELECT *')
  })

  it('binds only the address limit and ends no statement with a semicolon', () => {
    // Scenario: the one value a caller supplies is `$1` of the by-client statement.
    expect(SESSIONS_BY_STATE).not.toContain('$')
    expect(SESSION_LIMIT).not.toContain('$')
    expect(SESSIONS_BY_CLIENT.match(/\$\d+/g)).toEqual(['$1'])
    for (const text of [SESSIONS_BY_STATE, SESSION_LIMIT, SESSIONS_BY_CLIENT]) {
      expect(text).not.toContain(';')
    }
  })
})
