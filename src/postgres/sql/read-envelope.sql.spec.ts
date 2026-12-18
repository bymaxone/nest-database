/**
 * Unit tests for the statements of the read envelope.
 *
 * Layer: unit.
 * Goal: each constant equals the text of the specification (§11.1) letter for letter, without the
 * closing semicolon, so a reworded statement cannot pass unnoticed.
 * Mocks: none. The expected texts are written out here, independent of the constants under test.
 */
import {
  READ_ENVELOPE_BEGIN,
  READ_ENVELOPE_COMMIT,
  READ_ENVELOPE_ROLLBACK,
  READ_ENVELOPE_SET_LIMITS
} from './read-envelope.sql'

describe('the read envelope statements', () => {
  it('opens a read-only transaction', () => {
    // Scenario: the transaction refuses every write, whatever the read does.
    expect(READ_ENVELOPE_BEGIN).toBe('BEGIN TRANSACTION READ ONLY')
  })

  it('sets the limits and the search path through set_config, local to the transaction', () => {
    // Scenario: `true` as the third argument keeps each setting inside the transaction, so
    // nothing is set at session level; the path is the catalog alone.
    expect(READ_ENVELOPE_SET_LIMITS).toBe(
      [
        "SELECT pg_catalog.set_config('statement_timeout', $1, true),",
        "       pg_catalog.set_config('lock_timeout', $2, true),",
        "       pg_catalog.set_config('idle_in_transaction_session_timeout', $3, true),",
        "       pg_catalog.set_config('search_path', 'pg_catalog', true)"
      ].join('\n')
    )
  })

  it('commits and rolls back with the bare keywords', () => {
    // Scenario: the two endings of the transaction carry nothing else.
    expect(READ_ENVELOPE_COMMIT).toBe('COMMIT')
    expect(READ_ENVELOPE_ROLLBACK).toBe('ROLLBACK')
  })

  it('ends no statement with a semicolon', () => {
    // Scenario: a terminator is not part of a statement, and a second one would make the text a
    // multi-statement string.
    for (const text of [
      READ_ENVELOPE_BEGIN,
      READ_ENVELOPE_SET_LIMITS,
      READ_ENVELOPE_COMMIT,
      READ_ENVELOPE_ROLLBACK
    ]) {
      expect(text).not.toContain(';')
    }
  })
})
