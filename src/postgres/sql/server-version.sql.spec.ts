/**
 * Unit tests for the server-version statement.
 *
 * Layer: unit.
 * Goal: the constant equals the text of the specification (§11.8) letter for letter and reads the
 * setting, never the `version()` function.
 * Mocks: none. The expected text is written out here, independent of the constant under test.
 */
import { SERVER_VERSION } from './server-version.sql'

describe('SERVER_VERSION', () => {
  it('reads the server_version setting', () => {
    // Scenario: one row with the setting's text, no bind value and no LIMIT.
    expect(SERVER_VERSION).toBe(
      "SELECT pg_catalog.current_setting('server_version') AS server_version"
    )
  })

  it('does not call version()', () => {
    // Scenario: `version()` describes the build; the setting is what the specification reads.
    expect(SERVER_VERSION).not.toContain('version()')
  })
})
