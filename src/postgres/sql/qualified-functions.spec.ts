/**
 * Audit of the function calls in the statement constants.
 *
 * Layer: unit.
 * Goal: every call of a built-in function is schema-qualified, so a schema earlier on the session's
 * `search_path` cannot substitute a function of its own for one the statements call.
 * Mocks: none. The constants are imported, so the audit follows them under the mutation runner.
 */
import { RAW_STATEMENTS } from '../../../test/security/sql-constants'

/** A name, with the schema before it when there is one, followed by an opening parenthesis. */
const CALL = /(?<![\w.])([A-Za-z_][\w.]*)\s*\(/gu

/** Words of the SQL grammar that open a parenthesis and are not functions a schema can replace. */
const SYNTAX = new Set([
  'and',
  'as',
  'coalesce',
  'filter',
  'from',
  'in',
  'join',
  'materialized',
  'select'
])

/**
 * Lists the calls in a statement that `pg_catalog` does not qualify and the grammar does not own.
 *
 * A call qualified by another schema is listed as well: the schema is the one a role can create.
 *
 * @param text - The statement text.
 * @returns The calls as written, with their qualifier when they have one, in order.
 */
function unqualifiedCalls(text: string): string[] {
  return [...text.matchAll(CALL)]
    .map((match) => match[1] ?? '')
    .filter((call) =>
      call.includes('.') ? !call.startsWith('pg_catalog.') : !SYNTAX.has(call.toLowerCase())
    )
}

describe('the function calls of the statements', () => {
  it('has statements to audit', () => {
    // Assert
    expect(RAW_STATEMENTS.length).toBeGreaterThan(15)
  })

  it.each([...RAW_STATEMENTS.entries()])(
    'qualifies every built-in call of statement %i',
    (_, text) => {
      // Act
      const calls = unqualifiedCalls(text)

      // Assert
      expect(calls).toEqual([])
    }
  )

  it('catches an unqualified call', () => {
    // Arrange
    const text = 'SELECT current_database(), bool_or(x), pg_catalog.count(*), public.count(*)'

    // Act
    const calls = unqualifiedCalls(text)

    // Assert
    expect(calls).toEqual(['current_database', 'bool_or', 'public.count'])
  })
})
