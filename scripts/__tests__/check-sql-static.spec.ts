/**
 * Planted-violation tests for the static-SQL gate.
 *
 * Layer: unit (gate script).
 * Goal: the scan accepts exactly the three forms of statement text and fails on every other: each
 * rule has a fixture that fails and the clean fixtures pass. The expected violations are written
 * in the fixtures themselves as `// violation: <rule>` markers on the line of the call, so a
 * fixture and its expectation cannot drift apart.
 * Mocks: none; the fixtures are real trees under `scripts/__fixtures__/sql-static/`.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AUDITED_COMPLETION, run, scanSqlStatic } from '../check-sql-static.mjs'
import { listSourceFiles, relativePosix } from '../sql-gate-support.mjs'

const FIXTURES = join(__dirname, '..', '__fixtures__', 'sql-static')

/** One violation as the scan reports it. */
interface Violation {
  file: string
  line: number
  rule: string
}

/**
 * Reads the violations a fixture declares with `// violation: <rule>[, <rule>]` markers, in the
 * order the scan reports those of one line.
 *
 * @param fixture - The fixture directory name.
 * @returns The expected violations in the order the scan reports them.
 */
function declaredViolations(fixture: string): Violation[] {
  const root = join(FIXTURES, fixture)
  return listSourceFiles(root).flatMap((absolute) =>
    readFileSync(absolute, 'utf8')
      .split('\n')
      .flatMap((text, index) => {
        const rules = /\/\/ violation: (.+)$/.exec(text)?.[1]?.split(', ') ?? []
        return rules.map((rule) => ({ file: relativePosix(root, absolute), line: index + 1, rule }))
      })
  )
}

/** The completion the completion fixture declares. */
const FIXTURE_COMPLETION = { file: 'postgres/sql/complete.ts', name: 'completeSchema' }

describe('check-sql-static', () => {
  /**
   * The audited completion is the one function of the slow-operation statements.
   *
   * It is named by its file and its exported name, and frozen so nothing adds a second one.
   */
  it('names the audited completion of the slow-operation statements', () => {
    // Arrange / Act / Assert
    expect(AUDITED_COMPLETION).toEqual({
      file: 'postgres/sql/slow-operations.sql.ts',
      name: 'completeWithSchema'
    })
    expect(Object.isFrozen(AUDITED_COMPLETION)).toBe(true)
  })

  describe('accepted statement texts', () => {
    /**
     * Control: every accepted form.
     *
     * A constant imported directly, through a barrel, under an alias, in parentheses, with a type
     * assertion and through optional chaining, and an element access on a frozen map of constants
     * with a key that is a parameter or any other expression: none is a violation. A spec that
     * builds text freely is not scanned.
     */
    it('reports nothing on the clean tree', () => {
      // Arrange / Act
      const violations = scanSqlStatic(join(FIXTURES, 'clean'))

      // Assert
      expect(violations).toEqual([])
    })

    /** A tree with no `postgres/` directory has nothing to scan. */
    it('reports nothing when there is no postgres directory', () => {
      // Arrange / Act
      const violations = scanSqlStatic(join(FIXTURES, 'no-postgres'))

      // Assert
      expect(violations).toEqual([])
    })

    /** A directory that does not exist has nothing to scan either. */
    it('reports nothing for a missing source directory', () => {
      // Arrange / Act
      const violations = scanSqlStatic(join(FIXTURES, 'does-not-exist'))

      // Assert
      expect(violations).toEqual([])
    })
  })

  describe('planted violations', () => {
    /**
     * Statement text that is not a constant.
     *
     * A template literal with a substitution, a concatenation, a parameter, a property access, a
     * local variable, a configuration object, a spread, an inline literal, no argument, a call and
     * a nullish choice each fail with their own rule, and the one accepted call among them passes.
     */
    it('fails every statement text that is not a constant', () => {
      // Arrange
      const expected = declaredViolations('bad-text')

      // Act
      const violations = scanSqlStatic(join(FIXTURES, 'bad-text'))

      // Assert
      expect(expected).toHaveLength(12)
      expect(violations).toEqual(expected)
    })

    /**
     * A constant that does not qualify.
     *
     * `let`, `var`, a number, a template with a substitution, a concatenation, a function, a
     * constant declared outside `sql/` (imported or local) are all refused.
     */
    it('fails every constant that does not qualify', () => {
      // Arrange
      const expected = declaredViolations('bad-constants')

      // Act
      const violations = scanSqlStatic(join(FIXTURES, 'bad-constants'))

      // Assert
      expect(expected).toHaveLength(8)
      expect(violations).toEqual(expected)
    })

    /**
     * A map that does not qualify.
     *
     * A map that is not frozen, a list, a map frozen twice, one holding a template with a
     * substitution, a call, a spread, a computed key, a method, a variable, an inline literal, a
     * `let`, a constant declared outside `sql/` or a shorthand variable, a map declared outside
     * `sql/`, a map that is not exported, a map read into a local variable first and an element
     * access on something that is not an identifier each fail.
     */
    it('fails every map that does not qualify', () => {
      // Arrange
      const expected = declaredViolations('bad-maps')

      // Act
      const violations = scanSqlStatic(join(FIXTURES, 'bad-maps'))

      // Assert
      expect(expected).toHaveLength(19)
      expect(violations).toEqual(expected)
    })

    /**
     * A `query` member that is not called.
     *
     * A bound method, a destructured `query`, a renamed destructuring and an element read all
     * carry text past the check and fail, and so does every later use of a variable named `query`.
     */
    it('fails a query member that is not called', () => {
      // Arrange
      const expected = declaredViolations('bad-query-reference')

      // Act
      const violations = scanSqlStatic(join(FIXTURES, 'bad-query-reference'))

      // Assert
      expect(expected).toHaveLength(5)
      expect(violations).toEqual(expected)
    })

    /**
     * Statement text in a file whose extension is not `.ts`.
     *
     * A `.mts`, a `.cts` and a `.tsx` file under `postgres/` are sources like any other, so text
     * assembled in them fails; a declaration file and a spec of those extensions are not scanned.
     */
    it('scans every source extension under postgres', () => {
      // Arrange
      const expected = declaredViolations('bad-extensions')

      // Act
      const violations = scanSqlStatic(join(FIXTURES, 'bad-extensions'))

      // Assert
      expect(expected).toHaveLength(3)
      expect(violations).toEqual(expected)
    })

    /**
     * A `query` member outside `postgres/`.
     *
     * Only the adapter's directory may send a statement, so a call, an element call, a bare
     * read, a destructuring (renamed or by a computed key), a computed key of a type that may be
     * `query` read from an object that has the member, and a `Reflect.get` of it, in any other
     * directory and of any source extension, fail; the word in a comment or a string, a member of
     * another name, and a computed read from an object with no such member, do not. A constant statement inside
     * `postgres/` stays accepted.
     */
    it('fails a query member outside postgres', () => {
      // Arrange
      const expected = declaredViolations('bad-outside-postgres')

      // Act
      const violations = scanSqlStatic(join(FIXTURES, 'bad-outside-postgres'))

      // Assert
      expect(expected).toHaveLength(9)
      expect(violations).toEqual(expected)
    })

    /**
     * The three rules that close every way of reaching a `query` member other than a checked call.
     *
     * The name `query` outside a call or a type, a computed key whose type may be `query`
     * (bindings, assignment patterns, calls and reads alike, and a read nested in the statement
     * text), a type assertion that could mint a key type or hide the member, every use of
     * `Reflect`, of the global object under any of its names, of a `constructor` member or of the
     * global `Object` but `Object.name`, and the reflective `Object` reads on a value that may have
     * a `query` member fail, one case per line; a local `Reflect` is not the global one. Keys typed
     * as numbers or other names, a map read that is itself the statement text, `as const`, an
     * assertion of a safe value to a type parameter constrained to `object`, the global
     * `Reflect.get(x, 'code')`, `Object.freeze` and `Object.entries` of a value with no `query`
     * member pass.
     */
    it('fails every way of reaching the member that is not a checked call', () => {
      // Arrange
      const expected = declaredViolations('bad-computed')

      // Act
      const violations = scanSqlStatic(join(FIXTURES, 'bad-computed'))

      // Assert
      expect(expected).toHaveLength(61)
      expect(violations).toEqual(expected)
    })
  })

  describe('the audited completion', () => {
    /**
     * Form (b) with a completion named.
     *
     * A call of the completion (also under an alias) whose first argument is a constant or an
     * element of a frozen map passes; one whose first argument is a parameter, a template, missing,
     * or a call of another function fails; a local function that shares the name is not it.
     */
    it('accepts the named completion over a constant and fails the rest', () => {
      // Arrange
      const expected = declaredViolations('completion')

      // Act
      const violations = scanSqlStatic(join(FIXTURES, 'completion'), {
        completion: FIXTURE_COMPLETION
      })

      // Assert
      expect(expected).toHaveLength(5)
      expect(violations).toEqual(expected)
    })

    /** A function that is not the audited one is just another call: it fails. */
    it('accepts no completion other than the audited one', () => {
      // Arrange / Act
      const violations = scanSqlStatic(join(FIXTURES, 'completion'))

      // Assert
      expect(violations.map(({ rule }) => rule)).toEqual(Array<string>(7).fill('not-constant'))
    })

    /** A completion of the right name declared in another file is not the audited one. */
    it('requires the completion to be declared in the named file', () => {
      // Arrange / Act
      const violations = scanSqlStatic(join(FIXTURES, 'completion'), {
        completion: { file: 'postgres/sql/statements.ts', name: 'completeSchema' }
      })

      // Assert
      expect(violations).toHaveLength(7)
    })

    /** A completion of another name is not the audited one. */
    it('requires the completion to carry the named name', () => {
      // Arrange / Act
      const violations = scanSqlStatic(join(FIXTURES, 'completion'), {
        completion: { file: 'postgres/sql/complete.ts', name: 'another' }
      })

      // Assert
      expect(violations).toHaveLength(7)
    })
  })

  describe('the command', () => {
    /**
     * Builds a repository root whose `src/` is a fixture.
     *
     * @param fixture - The fixture directory name.
     * @returns The temporary root.
     */
    function rootWith(fixture: string): string {
      const root = mkdtempSync(join(tmpdir(), 'sql-static-'))
      cpSync(join(FIXTURES, fixture), join(root, 'src'), { recursive: true })
      return root
    }

    /** The command exits 0 on a clean tree and prints nothing. */
    it('exits 0 on a clean tree', () => {
      // Arrange
      const root = rootWith('clean')
      const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)

      // Act
      const code = run(root)
      rmSync(root, { recursive: true })

      // Assert
      expect(code).toBe(0)
      expect(error).not.toHaveBeenCalled()
    })

    /** The command exits 1 on a planted violation and prints file, line and rule. */
    it('exits 1 and prints each violation', () => {
      // Arrange
      const root = rootWith('bad-text')
      const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
      const expected = declaredViolations('bad-text')

      // Act
      const code = run(root)
      rmSync(root, { recursive: true })

      // Assert
      expect(code).toBe(1)
      expect(error.mock.calls.map((call: unknown[]) => call[0])).toEqual(
        expected.map(({ file, line, rule }) => `src/${file}:${String(line)}: ${rule}`)
      )
    })
  })
})
