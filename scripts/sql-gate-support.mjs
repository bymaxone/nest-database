/**
 * Shared helpers of the two statement gates, `check-sql-static.mjs` and `check-admin-readonly.mjs`.
 *
 * Both gates read the TypeScript sources under `src/postgres/` through the compiler's syntax tree,
 * so a string or a comment that merely looks like code is never mistaken for code. This module
 * holds what they share: the file walk, the unwrapping of type-only syntax around an expression,
 * and the reading of a module-level string constant.
 */
import { readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import ts from 'typescript'

/** A file of any TypeScript source extension: `.ts`, `.tsx`, `.mts` or `.cts`. */
const SOURCE_FILE = /\.[cm]?tsx?$/

/** A spec or a declaration file of any of those extensions, which holds no statement. */
const NOT_A_SOURCE = /\.(?:spec|d)\.[cm]?tsx?$/

/**
 * Lists the TypeScript sources under a directory, recursively, in a stable order, whatever their
 * extension: `.ts`, `.tsx`, `.mts` and `.cts`.
 *
 * Specs and declaration files are not sources of statements and are left out. A missing directory
 * yields no files.
 *
 * @param {string} dir - The directory to walk.
 * @returns {string[]} Absolute file paths, sorted.
 */
export function listSourceFiles(dir) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        return listSourceFiles(path)
      }
      return SOURCE_FILE.test(entry.name) && !NOT_A_SOURCE.test(entry.name) ? [path] : []
    })
    .sort()
}

/**
 * Converts an absolute path to a posix path relative to a root.
 *
 * @param {string} rootDir - The root directory.
 * @param {string} file - An absolute file path.
 * @returns {string} The relative path with forward slashes.
 */
export function relativePosix(rootDir, file) {
  return relative(rootDir, file).split(sep).join('/')
}

/**
 * Strips the syntax that changes no value: parentheses, type assertions, `satisfies` and the
 * non-null operator.
 *
 * @param {ts.Expression} expression - The expression to unwrap.
 * @returns {ts.Expression} The expression inside.
 */
export function unwrap(expression) {
  let current = expression
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression
  }
  return current
}

/**
 * Reads the text of a string constant's initializer.
 *
 * @param {ts.Expression | undefined} initializer - The initializer of a declaration.
 * @returns {string | null} The text of a string literal or of a template literal with no
 *   substitution, or `null` for any other expression.
 */
export function stringValueOf(initializer) {
  if (initializer === undefined) {
    return null
  }
  const value = unwrap(initializer)
  return ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value) ? value.text : null
}

/**
 * Tells whether a variable declaration is a `const` at the top level of its module.
 *
 * @param {ts.VariableDeclaration} declaration - The declaration to test.
 * @returns {boolean} True for `const` in a variable statement that is a child of the source file.
 */
export function isModuleLevelConst(declaration) {
  const list = declaration.parent
  return (
    ts.isVariableDeclarationList(list) &&
    (list.flags & ts.NodeFlags.Const) !== 0 &&
    ts.isVariableStatement(list.parent) &&
    ts.isSourceFile(list.parent.parent)
  )
}

/**
 * Gives the 1-based line of a node.
 *
 * @param {ts.SourceFile} sourceFile - The file that holds the node.
 * @param {ts.Node} node - The node.
 * @returns {number} The line number.
 */
export function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}
