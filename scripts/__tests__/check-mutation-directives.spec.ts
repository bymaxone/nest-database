/**
 * Unit tests for the mutation-directive gate.
 *
 * Layer: unit (gate script).
 * Goal: the gate fails on a planted directive without a reason, without a mutator, on `all` and on
 * an unclosed block, and passes on justified ones and on the repository tree.
 * Mocks: none; fixtures are in-memory text and a temporary directory.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { run, scanDirectives, scanTree } from '../check-mutation-directives.mjs'

describe('check-mutation-directives', () => {
  /**
   * Planted violation: no reason.
   *
   * A disable that names its mutator but not why must fail, because nobody decided to accept
   * the surviving mutant.
   */
  it('fails on a directive without a reason', () => {
    // Arrange
    const text = '// Stryker disable next-line StringLiteral\nconst a = "x"\n'

    // Act
    const violations = scanDirectives(text, 'a.ts')

    // Assert
    expect(violations).toEqual([
      { file: 'a.ts', line: 1, message: 'a Stryker disable must give a reason after a colon' }
    ])
  })

  /**
   * Control: a justified directive.
   *
   * The same directive with a mutator and a reason passes.
   */
  it('passes on a directive with a mutator and a reason', () => {
    // Arrange
    const text = '// Stryker disable next-line StringLiteral: the label is display text only\n'

    // Act
    const violations = scanDirectives(text)

    // Assert
    expect(violations).toEqual([])
  })

  /**
   * Planted violation: no mutator.
   *
   * A disable with a reason but no mutator silences nothing nameable and must fail.
   */
  it('fails on a directive that names no mutator', () => {
    // Arrange
    const text = '/* Stryker disable next-line : a reason */\n'

    // Act
    const violations = scanDirectives(text)

    // Assert
    expect(violations.map((violation) => violation.message)).toEqual([
      'a Stryker disable must name the mutators it silences'
    ])
  })

  /**
   * Planted violation: `all`.
   *
   * Silencing every mutator is a file-wide pass in disguise and must fail even with a reason.
   */
  it('fails on a directive that silences every mutator', () => {
    // Arrange
    const text = '// Stryker disable all: generated\n// Stryker restore all\n'

    // Act
    const violations = scanDirectives(text)

    // Assert
    expect(violations.map((violation) => violation.message)).toEqual([
      'a Stryker disable must not silence every mutator'
    ])
  })

  /**
   * Planted violation: an unclosed block.
   *
   * A block disable with no restore silences the rest of the file and must fail.
   */
  it('fails on a block disable that is never restored', () => {
    // Arrange
    const text = 'const a = 1\n// Stryker disable ArithmeticOperator: legacy math\nconst b = 2\n'

    // Act
    const violations = scanDirectives(text, 'b.ts')

    // Assert
    expect(violations).toEqual([
      {
        file: 'b.ts',
        line: 2,
        message: 'a block Stryker disable must be closed by a Stryker restore in the same file'
      }
    ])
  })

  /**
   * Control: a closed block.
   *
   * A block disable closed by a restore passes, and the restore may name the mutators again.
   */
  it('passes on a block disable closed by a restore', () => {
    // Arrange
    const text = [
      '// Stryker disable ArithmeticOperator: legacy math',
      'const b = 2',
      '// Stryker restore ArithmeticOperator'
    ].join('\n')

    // Act
    const violations = scanDirectives(text)

    // Assert
    expect(violations).toEqual([])
  })

  /**
   * Text that mentions the phrase outside a comment.
   *
   * A string literal that happens to contain the words is not a directive.
   */
  it('ignores the phrase outside a comment', () => {
    // Arrange
    const text = "const label = 'Stryker disable all'\n"

    // Act
    const violations = scanDirectives(text)

    // Assert
    expect(violations).toEqual([])
  })

  /**
   * Whole tree: a planted file is found and the exit code follows.
   *
   * The tree scan walks nested directories, reads only TypeScript files, and the CLI function
   * exits 1 on the planted violation and 0 on a clean tree.
   */
  it('scans a tree and returns a failing exit code for a planted violation', () => {
    // Arrange
    const root = mkdtempSync(join(tmpdir(), 'mutation-directives-'))
    mkdirSync(join(root, 'src', 'nested'), { recursive: true })
    writeFileSync(join(root, 'src', 'nested', 'x.ts'), '// Stryker disable next-line Foo\n')
    writeFileSync(join(root, 'src', 'note.md'), '// Stryker disable all\n')
    const silence = jest.spyOn(console, 'error').mockImplementation(() => undefined)

    try {
      // Act
      const violations = scanTree(join(root, 'src'))
      const failing = run(root)
      writeFileSync(join(root, 'src', 'nested', 'x.ts'), 'export const clean = 1\n')
      const passing = run(root)

      // Assert
      expect(violations).toHaveLength(1)
      expect(failing).toBe(1)
      expect(passing).toBe(0)
      expect(silence).toHaveBeenCalledWith(
        expect.stringContaining('a Stryker disable must give a reason after a colon')
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  /**
   * The repository itself.
   *
   * The committed `src/` tree carries no unjustified directive.
   */
  it('passes on the repository source tree', () => {
    // Arrange
    const srcDir = join(__dirname, '..', '..', 'src')

    // Act
    const violations = scanTree(srcDir)

    // Assert
    expect(violations).toEqual([])
  })
})
