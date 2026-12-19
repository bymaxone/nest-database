/**
 * Planted-violation tests for the source-hygiene gate.
 *
 * Layer: unit (gate script).
 * Goal: each rule fails on a planted violation in a throwaway tree, a clean tree passes, the
 * rules apply only where they are scoped, and the repository itself is clean.
 * Mocks: none; trees are built in a temporary directory. The directive strings are assembled from
 * parts so this spec does not contain what the gate forbids.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { run, scanHygiene } from '../check-source-hygiene.mjs'

/** Joins the parts of a forbidden construct that this spec must not spell out in one piece. */
function assemble(...parts: string[]): string {
  return parts.join('')
}

const TS_IGNORE = assemble('// @ts-', 'ignore')
const TS_EXPECT_ERROR = assemble('// @ts-', 'expect', '-error')
const LINTER_DISABLE = assemble('/* eslint-', 'disable no-console */')
const COVERAGE_ISTANBUL = assemble('/* istanbul ', 'ignore next */')
const COVERAGE_C8 = assemble('/* c8 ', 'ignore next */')
const ENVIRONMENT_READ = assemble('export const home = process.', 'env.HOME')
const REQUEST_SCOPE = assemble('export const scope = Scope.', 'REQUEST')

describe('check-source-hygiene', () => {
  let root = ''

  /** Writes a file into the throwaway tree, creating its directory. */
  function plant(path: string, content = 'export {}\n'): void {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'source-hygiene-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    jest.restoreAllMocks()
  })

  /**
   * Control: a clean tree.
   *
   * Ordinary source, a script and a test with none of the forbidden constructs report nothing.
   */
  it('reports nothing on a clean tree', () => {
    // Arrange
    plant('src/server/index.ts', '/** Core entry. */\nexport const core = 1\n')
    plant('scripts/gate.mjs', 'export const gate = 1\n')
    plant('test/types/a.ts', 'export type A = 1\n')

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([])
  })

  /**
   * Planted violations: a focused or a disabled test.
   *
   * A focused test makes the runner skip every other test of the run without a failure, so a
   * suite goes green on a fraction of itself; an unconditionally disabled test is a check that
   * no longer runs. Both are refused in a spec, in whichever spelling.
   */
  it.each([
    ['it.only', "it.only('a', () => undefined)", 'focused-test'],
    ['describe.only', "describe.only('a', () => undefined)", 'focused-test'],
    ['test.only.each', "test.only.each([1])('a', () => undefined)", 'focused-test'],
    ['fit', "fit('a', () => undefined)", 'focused-test'],
    ['fdescribe', "fdescribe('a', () => undefined)", 'focused-test'],
    ['it.skip', "it.skip('a', () => undefined)", 'disabled-test'],
    ['describe.skip.each', "describe.skip.each([1])('a', () => undefined)", 'disabled-test'],
    ['xit', "xit('a', () => undefined)", 'disabled-test'],
    ['xdescribe', "xdescribe('a', () => undefined)", 'disabled-test'],
    ['xtest', "xtest('a', () => undefined)", 'disabled-test'],
    ['fit.each', "fit.each([1])('a', () => undefined)", 'focused-test'],
    ['fdescribe.each', "fdescribe.each([1])('a', () => undefined)", 'focused-test'],
    ['xit.each', "xit.each([1])('a', () => undefined)", 'disabled-test'],
    ['xdescribe.each', "xdescribe.each([1])('a', () => undefined)", 'disabled-test'],
    ['xtest.each', "xtest.each([1])('a', () => undefined)", 'disabled-test'],
    ['it.each tag after only', "it.only.each`a`('a', () => undefined)", 'focused-test'],
    ['fit.each tag', "fit.each`a`('a', () => undefined)", 'focused-test'],
    ['it.skip.each tag', "it.skip.each`a`('a', () => undefined)", 'disabled-test'],
    ['xdescribe.each tag', "xdescribe.each`a`('a', () => undefined)", 'disabled-test'],
    ['it.skip.each call', "it.skip.each([1])('a', () => undefined)", 'disabled-test']
  ])('fails on %s in a spec', (_name, statement, rule) => {
    // Arrange
    plant('src/a.spec.ts', `describe('x', () => {\n  ${statement}\n})\n`)
    plant('test/e2e/b.e2e-spec.ts', `${statement}\n`)

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toContainEqual({ file: 'src/a.spec.ts', line: 2, rule })
    expect(violations).toContainEqual({ file: 'test/e2e/b.e2e-spec.ts', line: 1, rule })
  })

  /**
   * Controls: what is not a focused or a disabled test.
   *
   * A conditional skip is a value, a string or a comment may spell the call, and a file that is
   * not a spec is not read for it.
   */
  it('allows a conditional skip, a mention in a string or a comment, and a file that is no spec', () => {
    // Arrange
    plant(
      'src/a.spec.ts',
      "const run = major === 15 ? it : it.skip\n// it.only is refused\nconst text = 'xit(a)'\nrun('a', () => undefined)\n"
    )
    plant(
      'src/b.spec.ts',
      "const fit = { label: 'a' }\nconst xit = fit.label\nexport const text = `${xit}${fit.label.length}`\n"
    )
    plant('src/helper.ts', 'export const only = (it as { only: unknown }).only\n')

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([])
  })

  /**
   * Planted violations: suppression directives.
   *
   * Every compiler, linter and coverage directive is refused, with the file, the line and the
   * rule, in `src/`, in `scripts/` and in `test/` alike.
   */
  it.each([
    ['src/a.ts', TS_IGNORE, 'compiler-suppression'],
    ['scripts/a.mjs', TS_EXPECT_ERROR, 'compiler-suppression'],
    ['test/a.ts', LINTER_DISABLE, 'linter-suppression'],
    ['src/b.ts', COVERAGE_ISTANBUL, 'coverage-suppression'],
    ['scripts/b.mjs', COVERAGE_C8, 'coverage-suppression']
  ])('fails on a suppression directive in %s', (path, directive, rule) => {
    // Arrange
    plant(path, `export const before = 1\n${directive}\nexport const after = 2\n`)

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([{ file: path, line: 2, rule }])
  })

  /**
   * Planted violations: library-only rules.
   *
   * A read of the process environment and a request-scoped provider are refused under `src/`,
   * because the library takes its values from the options and its providers are singletons.
   */
  it.each([
    ['environment-read', ENVIRONMENT_READ],
    ['request-scope', REQUEST_SCOPE]
  ])('fails on %s under src', (rule, line) => {
    // Arrange
    plant('src/server/x.ts', `${line}\n`)

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([{ file: 'src/server/x.ts', line: 1, rule }])
  })

  /**
   * Only the template-owned copies may read the environment.
   *
   * A spec copied from a shared template (listed in `template-copies.json`) hands a child process
   * its own environment and passes; a spec the repository owns that reads it still fails, and a
   * request-scoped provider fails in the copy too.
   */
  it('lets a template copy read the environment and keeps the rule for repository specs', () => {
    // Arrange
    plant('src/check-file-length.spec.ts', `${ENVIRONMENT_READ}\n${REQUEST_SCOPE}\n`)
    plant('src/server/x.spec.ts', `${ENVIRONMENT_READ}\n`)
    plant('src/stryker-scope.types.ts', `${ENVIRONMENT_READ}\n`)
    plant('src/server/check-file-length.spec.ts', `${ENVIRONMENT_READ}\n`)
    plant('src/stryker-scope.spec.ts', `${TS_IGNORE}\n${ENVIRONMENT_READ}\n`)

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([
      { file: 'src/check-file-length.spec.ts', line: 2, rule: 'request-scope' },
      { file: 'src/server/check-file-length.spec.ts', line: 1, rule: 'environment-read' },
      { file: 'src/server/x.spec.ts', line: 1, rule: 'environment-read' },
      { file: 'src/stryker-scope.spec.ts', line: 1, rule: 'compiler-suppression' },
      { file: 'src/stryker-scope.types.ts', line: 1, rule: 'environment-read' }
    ])
  })

  /**
   * Scope of the library-only rules.
   *
   * Scripts and tests may read the environment: only the shipped source may not.
   */
  it('allows an environment read outside src', () => {
    // Arrange
    plant('scripts/env.mjs', `${ENVIRONMENT_READ}\n`)
    plant('test/env.ts', `${ENVIRONMENT_READ}\n`)

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([])
  })

  /**
   * Planted violation: a placeholder file.
   *
   * An empty-directory placeholder is refused wherever it is, at the root or nested; each
   * directory exists because a file in it does.
   */
  it('fails on a placeholder file at the root and nested', () => {
    // Arrange
    plant('.gitkeep', '')
    plant('src/shared/.gitkeep', '')

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([
      { file: '.gitkeep', line: 1, rule: 'placeholder-file' },
      { file: 'src/shared/.gitkeep', line: 1, rule: 'placeholder-file' }
    ])
  })

  /**
   * Planted violations: planning references in comments.
   *
   * A comment that names a phase, a task or a `P<number>` label narrates the plan instead of
   * stating a constraint that still holds; line, block and JSDoc comments are all read.
   */
  it.each([
    ['// Added in phase 3', 1],
    ['/* Task 12 owns this */', 1],
    ['/**\n * Stable.\n * See P5 for the rest.\n */', 3],
    ['const a = 1 // Phase 0', 1]
  ])('fails on the planning reference in %j', (comment, line) => {
    // Arrange
    plant('src/server/x.ts', `${comment}\nexport const x = 1\n`)

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([{ file: 'src/server/x.ts', line, rule: 'planning-reference' }])
  })

  /**
   * Only comments count.
   *
   * A string, a template and an identifier that contain the words are code, not narration; a
   * comment that merely contains `P` inside a word or a number is not a label either.
   */
  it('ignores the words outside comments and inside longer words', () => {
    // Arrange
    plant(
      'src/server/x.ts',
      [
        "export const label = 'phase 3'",
        'export const template = `task ${1} // task 2`',
        '// The PostgreSQL adapter uses 8 connections, P is not a label here.',
        'export const P1 = 1'
      ].join('\n')
    )

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([])
  })

  /**
   * Planning references outside src.
   *
   * Planning documents and the gate scripts may name phases; only shipped source may not.
   */
  it('allows a planning reference in a script', () => {
    // Arrange
    plant('scripts/a.mjs', '// phase 3 note\n')

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([])
  })

  /**
   * Skipped trees.
   *
   * The fixtures of the gate scripts, installed packages, build output and local agent state hold
   * violations by design or are not repository source; none is scanned.
   */
  it('skips the fixtures, node_modules, dist and local tooling', () => {
    // Arrange
    plant('scripts/__fixtures__/planted/a.ts', `${TS_IGNORE}\n`)
    plant('scripts/__fixtures__/planted/.gitkeep', '')
    plant('node_modules/pkg/index.js', `${LINTER_DISABLE}\n`)
    plant('dist/server/index.mjs', `${LINTER_DISABLE}\n`)
    plant('.claude/worktrees/x/src/a.ts', `${TS_IGNORE}\n`)

    // Act
    const violations = scanHygiene(root)

    // Assert
    expect(violations).toEqual([])
  })

  /**
   * The command.
   *
   * It exits 1 and prints each violation with its file, line and rule, and exits 0 on a clean
   * tree.
   */
  it('exits 1 and prints the violation, then exits 0 once it is removed', () => {
    // Arrange
    plant('src/server/x.ts', `${REQUEST_SCOPE}\n`)
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)

    // Act
    const failing = run(root)
    plant('src/server/x.ts', 'export const x = 1\n')
    const passing = run(root)

    // Assert
    expect(failing).toBe(1)
    expect(error).toHaveBeenCalledWith('src/server/x.ts:1: request-scope')
    expect(passing).toBe(0)
  })

  /**
   * The repository itself.
   *
   * The committed tree is clean under every rule.
   */
  it('passes on the repository', () => {
    // Arrange
    const repository = join(__dirname, '..', '..')

    // Act
    const violations = scanHygiene(repository)

    // Assert
    expect(violations).toEqual([])
  })
})
