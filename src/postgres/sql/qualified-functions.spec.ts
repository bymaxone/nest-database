/**
 * Audit of the function calls in the statement constants.
 *
 * Layer: unit.
 * Goal: every call of a built-in function is schema-qualified, so a schema earlier on the session's
 * `search_path` cannot substitute a function of its own for one the statements call.
 * Mocks: none. The constants are imported, so the audit follows them under the mutation runner.
 */
import { RAW_STATEMENTS } from '../../../test/security/sql-constants'

/** A name followed by an opening parenthesis that is not preceded by a qualifier or a word. */
const CALL = /(?<![\w.])([A-Za-z_]\w*)\s*\(/gu

/** Words of the SQL grammar that open a parenthesis and are not functions a schema can replace. */
const SYNTAX = new Set(['and', 'coalesce', 'filter', 'from', 'in', 'join', 'materialized'])

/**
 * Lists the calls in a statement that no schema qualifies and the grammar does not own.
 *
 * @param text - The statement text.
 * @returns The names of the unqualified calls, in order.
 */
function unqualifiedCalls(text: string): string[] {
  return [...text.matchAll(CALL)]
    .map((match) => match[1] ?? '')
    .filter((name) => !SYNTAX.has(name.toLowerCase()))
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
    const text = 'SELECT current_database(), bool_or(x), pg_catalog.count(*)'

    // Act
    const calls = unqualifiedCalls(text)

    // Assert
    expect(calls).toEqual(['current_database', 'bool_or'])
  })
})
