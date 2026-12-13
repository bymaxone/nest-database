/**
 * Unit tests for the ping statement.
 *
 * Layer: unit.
 * Goal: the constant equals the text of the specification (§7.6) letter for letter.
 * Mocks: none. The expected text is written out here, independent of the constant under test.
 */
import { PING } from './ping.sql'

describe('PING', () => {
  it('is a one-row constant select', () => {
    // Scenario: the ping asks the server for nothing but an answer, with no bind value.
    expect(PING).toBe('SELECT 1')
  })
})
