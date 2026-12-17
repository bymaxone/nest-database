/**
 * Unit tests for the dataset statements.
 *
 * Layer: unit.
 * Goal: each constant equals the text of the specification (§11.3) letter for letter, the two
 * differ only in the primary sort key, and the map holds exactly the two constants, frozen.
 * Mocks: none. The expected texts are written out here, independent of the constants under test.
 */
import {
  DATASET_STATEMENTS,
  DATASETS_BY_RECORD_ESTIMATE,
  DATASETS_BY_TOTAL_BYTES
} from './datasets.sql'

/**
 * Builds the expected text of a statement.
 *
 * @param orderBy - The `ORDER BY` line, which is where the two statements differ.
 * @returns The full text.
 */
function expectedText(orderBy: string): string {
  return [
    'SELECT s.schemaname AS namespace,',
    '       s.relname AS name,',
    '       pg_catalog.pg_total_relation_size(s.relid)::text AS total_bytes,',
    '       pg_catalog.pg_table_size(s.relid)::text AS data_bytes,',
    '       pg_catalog.pg_indexes_size(s.relid)::text AS index_bytes,',
    '       s.n_live_tup::text AS record_estimate',
    '  FROM pg_catalog.pg_stat_user_tables AS s',
    ' WHERE pg_catalog.pg_total_relation_size(s.relid) IS NOT NULL',
    orderBy,
    ' LIMIT $1'
  ].join('\n')
}

describe('the dataset statements', () => {
  it('ranks by total size, then by schema and name', () => {
    // Scenario: the largest tables first, and two reads of an unchanged database agree.
    expect(DATASETS_BY_TOTAL_BYTES).toBe(
      expectedText(
        ' ORDER BY pg_catalog.pg_total_relation_size(s.relid) DESC, s.schemaname, s.relname'
      )
    )
  })

  it('ranks by the live-row estimate, then by schema and name', () => {
    // Scenario: the tables with the most estimated rows first, with the same tie-breaking keys.
    expect(DATASETS_BY_RECORD_ESTIMATE).toBe(
      expectedText(' ORDER BY s.n_live_tup DESC, s.schemaname, s.relname')
    )
  })

  it.each([
    ['total bytes', DATASETS_BY_TOTAL_BYTES],
    ['record estimate', DATASETS_BY_RECORD_ESTIMATE]
  ])('binds only the limit and ends with no semicolon (%s)', (_label, text) => {
    // Scenario: the one value a caller supplies is `$1`; nothing else is a parameter.
    expect(text.match(/\$\d+/g)).toEqual(['$1'])
    expect(text).not.toContain(';')
  })

  it('maps each sort key to its own statement and to nothing else', () => {
    // Scenario: the key selects among the constants, and the set of keys is closed.
    expect(DATASET_STATEMENTS).toEqual({
      total_bytes: DATASETS_BY_TOTAL_BYTES,
      record_estimate: DATASETS_BY_RECORD_ESTIMATE
    })
    expect(Object.keys(DATASET_STATEMENTS)).toEqual(['total_bytes', 'record_estimate'])
  })

  it('freezes the map', () => {
    // Scenario: nothing can add or replace a statement at run time.
    expect(Object.isFrozen(DATASET_STATEMENTS)).toBe(true)
  })
})
