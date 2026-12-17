/**
 * Unit tests for the store-size statement.
 *
 * Layer: unit.
 * Goal: the constant equals the text of the specification (§11.2) letter for letter, so a
 * reworded statement cannot pass unnoticed.
 * Mocks: none. The expected text is written out here, independent of the constant under test.
 */
import { STORE_SIZE } from './store-size.sql'

describe('the store-size statement', () => {
  it('reads the database name and its size as text', () => {
    // Scenario: the size is cast to text so a 64-bit figure keeps every digit.
    expect(STORE_SIZE).toBe(
      [
        'SELECT pg_catalog.current_database() AS store,',
        '       pg_catalog.pg_database_size(pg_catalog.current_database())::text AS total_bytes'
      ].join('\n')
    )
  })

  it('takes no value and ends with no semicolon', () => {
    // Scenario: nothing a caller supplies reaches the text, and a terminator is not part of it.
    expect(STORE_SIZE).not.toContain('$')
    expect(STORE_SIZE).not.toContain(';')
  })
})
