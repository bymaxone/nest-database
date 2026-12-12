/**
 * Import-free proof for `src/shared/`.
 *
 * Layer: unit.
 * Goal: no source file of `./shared` imports anything outside `src/shared/` (no NestJS, no
 * `node:` module, no package) and none references a Node.js global, so a browser dashboard can
 * depend on the entry. The scan reads the syntax tree, so a word inside a comment or a string is
 * never taken for code.
 * Mocks: none. The test reads the sources with `node:fs`, which is outside the shipped code.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

import * as ts from 'typescript'

/** The directory this proof covers. */
const SHARED_ROOT = __dirname

/** The identifiers no file of `./shared` may reference. */
const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  'process',
  'Buffer',
  'require',
  '__dirname',
  'globalThis'
])

/** Lists the shipped `.ts` files under a directory: no spec, no declaration file. */
function listSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return listSources(path)
    const isShipped =
      entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.spec.ts') &&
      !entry.name.endsWith('.d.ts')
    return isShipped ? [path] : []
  })
}

/** The module specifier a node names, or `null` when the node is not an import or an export-from. */
function specifierOf(node: ts.Node): string | null {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    const specifier = node.moduleSpecifier
    return specifier !== undefined && ts.isStringLiteral(specifier) ? specifier.text : null
  }
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    const expression = node.moduleReference.expression
    return ts.isStringLiteral(expression) ? expression.text : ''
  }
  if (ts.isImportTypeNode(node)) {
    const argument = node.argument
    return ts.isLiteralTypeNode(argument) && ts.isStringLiteral(argument.literal)
      ? argument.literal.text
      : ''
  }
  const isCall = ts.isCallExpression(node)
  const isModuleCall =
    isCall &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
  if (!isModuleCall) return null
  const [argument] = node.arguments
  return argument !== undefined && ts.isStringLiteralLike(argument) ? argument.text : ''
}

/**
 * Scans one source text and returns a description of every rule it breaks: a specifier that is
 * not relative or that resolves outside `src/shared/`, and a forbidden identifier.
 *
 * @param filePath - Where the text lives, used to resolve relative specifiers.
 * @param text - The source text.
 */
function findViolations(filePath: string, text: string): string[] {
  const violations: string[] = []
  const root = SHARED_ROOT + sep
  const visit = (node: ts.Node): void => {
    const specifier = specifierOf(node)
    if (specifier !== null) {
      const isRelative = specifier.startsWith('./') || specifier.startsWith('../')
      const isInside = isRelative && resolve(dirname(filePath), specifier).startsWith(root)
      if (!isInside) violations.push(`import of '${specifier}'`)
    }
    if (ts.isIdentifier(node) && FORBIDDEN_IDENTIFIERS.has(node.text)) {
      violations.push(`reference to ${node.text}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(filePath, text, ts.ScriptTarget.ES2024, true))
  return violations
}

/** Where an in-memory fixture pretends to live. */
const FIXTURE_PATH = join(SHARED_ROOT, 'constants', 'fixture.ts')

describe('src/shared imports nothing', () => {
  /**
   * The real sources.
   *
   * Every shipped file of `src/shared/` imports only files inside it and references no Node.js
   * global. The list is checked non-empty so the proof cannot pass without reading a file.
   */
  it('has no import outside src/shared and no Node.js global in any source file', () => {
    // Arrange
    const files = listSources(SHARED_ROOT)

    // Act
    const violations = files.flatMap((file) =>
      findViolations(file, readFileSync(file, 'utf8')).map((violation) => `${file}: ${violation}`)
    )

    // Assert
    expect(files.length).toBeGreaterThanOrEqual(15)
    expect(violations).toEqual([])
  })

  /**
   * Matcher: node built-in.
   *
   * An import of a `node:` module is a violation.
   */
  it('flags an import of a node: module', () => {
    // Arrange
    const text = "import 'node:fs'"

    // Act
    const violations = findViolations(FIXTURE_PATH, text)

    // Assert
    expect(violations).toEqual(["import of 'node:fs'"])
  })

  /**
   * Matcher: package.
   *
   * An import of a package such as NestJS is a violation, type-only or not.
   */
  it('flags an import of a package', () => {
    // Arrange
    const text =
      "import { Injectable } from '@nestjs/common'\nimport type { Pool } from 'some-driver'"

    // Act
    const violations = findViolations(FIXTURE_PATH, text)

    // Assert
    expect(violations).toEqual(["import of '@nestjs/common'", "import of 'some-driver'"])
  })

  /**
   * Matcher: node global.
   *
   * A reference to `process` is a violation.
   */
  it('flags a reference to process', () => {
    // Arrange
    // The text is joined so that this file does not trip the hygiene gate it is checked by.
    const text = ['export const value = pro', 'cess.env.X'].join('')

    // Act
    const violations = findViolations(FIXTURE_PATH, text)

    // Assert
    expect(violations).toEqual(['reference to process'])
  })

  /**
   * Matcher: every other global.
   *
   * `Buffer`, `require`, `__dirname` and `globalThis` are each a violation.
   */
  it('flags Buffer, __dirname and globalThis', () => {
    // Arrange
    const text = 'export const a = Buffer\nexport const b = __dirname\nexport const c = globalThis'

    // Act
    const violations = findViolations(FIXTURE_PATH, text)

    // Assert
    expect(violations).toEqual([
      'reference to Buffer',
      'reference to __dirname',
      'reference to globalThis'
    ])
  })

  /**
   * Matcher: escaping a directory.
   *
   * A relative specifier that leaves `src/shared/` is a violation; one that stays inside is not.
   */
  it('flags a relative import that leaves src/shared and accepts one that stays', () => {
    // Arrange
    const outside = "import type { X } from '../../server/x'"
    const inside = "import type { Y } from '../types/names'\nexport type { Z } from './z'"

    // Act
    const outsideViolations = findViolations(FIXTURE_PATH, outside)
    const insideViolations = findViolations(FIXTURE_PATH, inside)

    // Assert
    expect(outsideViolations).toEqual(["import of '../../server/x'"])
    expect(insideViolations).toEqual([])
  })

  /**
   * Matcher: every way to load a module.
   *
   * A re-export, a dynamic import, a `require` call, an import-equals and an `import()` type are
   * each a violation, and a non-literal argument is one too.
   */
  it('flags a re-export, a dynamic import, a require call and an import type', () => {
    // Arrange
    const text = [
      "export * from 'some-driver'",
      "export const a = import('node:os')",
      "export const b = require('x')",
      "import c = require('y')",
      "export type D = import('z').T",
      'export const e = import(name)'
    ].join('\n')

    // Act
    const violations = findViolations(FIXTURE_PATH, text).filter((violation) =>
      violation.startsWith('import of')
    )

    // Assert
    expect(violations).toEqual([
      "import of 'some-driver'",
      "import of 'node:os'",
      "import of 'x'",
      "import of 'y'",
      "import of 'z'",
      "import of ''"
    ])
  })

  /**
   * Matcher: prose is not code.
   *
   * A forbidden word inside a comment or a string literal is not a reference.
   */
  it('ignores a forbidden word in a comment or a string', () => {
    // Arrange
    const text = "// a server process\nexport const label = 'process'\n/** Buffer */"

    // Act
    const violations = findViolations(FIXTURE_PATH, text)

    // Assert
    expect(violations).toEqual([])
  })
})
