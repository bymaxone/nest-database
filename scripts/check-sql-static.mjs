/**
 * Static-SQL gate: no statement text is assembled at run time.
 *
 * Every call of a method named `query` under `src/postgres/` (specs excluded) must receive, as its
 * statement text, one of three things and nothing else:
 *
 * (a) an identifier that resolves, through its import, to a `const` declared at module level in a
 *     file under `src/postgres/sql/` and initialised with a string literal or a template literal
 *     with no substitution;
 * (b) a call of the one audited completion function named by `AUDITED_COMPLETION`, whose first
 *     argument is itself of form (a) or (c);
 * (c) an element access `MAP[key]` whose `MAP` resolves to a `const` declared at module level in a
 *     file under `src/postgres/sql/`, exported, initialised with `Object.freeze` of an object
 *     literal whose every member is a plain or shorthand property whose value is a form (a)
 *     constant. The key is not inspected: a sort key selects among constants and never reaches the
 *     text.
 *
 * A template literal with a substitution, a concatenation, a parameter, a property access, a local
 * variable, a configuration object and a spread all fail. So does any reference to a `query`
 * member that is not itself called, because `client.query.bind(client)` or a destructured `query`
 * would carry text past the check, and so does a call through a computed member, a computed
 * destructuring and a `Reflect.get` whose key is `query` or not a string literal.
 *
 * Identifiers are resolved by the compiler's checker, so a local that shadows an import, an alias
 * and a re-export are followed correctly.
 *
 * Usage: `node scripts/check-sql-static.mjs [rootDir]`. Exits non-zero on a violation.
 */
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import ts from 'typescript'

import {
  isModuleLevelConst,
  lineOf,
  listSourceFiles,
  relativePosix,
  stringValueOf,
  unwrap
} from './sql-gate-support.mjs'

/**
 * The one audited completion: the function that completes a constant statement at run time, named
 * by the file that declares it (relative to `src/`, posix) and by its exported name. Empty while no
 * such function exists: form (b) then accepts nothing.
 */
export const AUDITED_COMPLETION = Object.freeze({ file: null, name: null })

/** Compiler options for the resolution of identifiers: syntax and symbols only, no library. */
const COMPILER_OPTIONS = Object.freeze({
  target: ts.ScriptTarget.ES2024,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  noLib: true,
  types: [],
  noEmit: true,
  skipLibCheck: true
})

/** The directory, relative to `src/`, whose constants are the only statement texts. */
const SQL_DIRECTORY = 'postgres/sql/'

/**
 * Builds the resolver of one program.
 *
 * @param {string} srcDir - The `src/` directory being scanned.
 * @param {{ file: string | null, name: string | null }} completion - The audited completion.
 * @param {ts.Program} program - The program over the sources of `src/postgres/`.
 * @returns {(sourceFile: ts.SourceFile) => { rule: string, line: number }[]} A function that scans
 *   one source file.
 */
function createScanner(srcDir, completion, program) {
  const checker = program.getTypeChecker()
  const isUnderSql = (declaration) =>
    relativePosix(srcDir, resolve(declaration.getSourceFile().fileName)).startsWith(SQL_DIRECTORY)

  /**
   * Resolves an identifier to the declaration it ends up at, following imports and re-exports.
   *
   * @param {ts.Identifier} identifier - The reference.
   * @param {ts.Symbol | undefined} [known] - A symbol already found for it.
   * @returns {ts.Declaration | undefined} The declaration, or `undefined` when it has none.
   */
  function declarationOf(identifier, known) {
    let symbol = known ?? checker.getSymbolAtLocation(identifier)
    if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) {
      symbol = checker.getAliasedSymbol(symbol)
    }
    return symbol?.valueDeclaration ?? symbol?.declarations?.[0]
  }

  /**
   * Checks a reference to a form (a) constant.
   *
   * @param {ts.Identifier} identifier - The reference.
   * @param {ts.Symbol | undefined} [known] - A symbol already found for it.
   * @returns {string | null} The rule it breaks, or `null` when it is a constant of `sql/`.
   */
  function constantRule(identifier, known) {
    const declaration = declarationOf(identifier, known)
    if (
      declaration === undefined ||
      !ts.isVariableDeclaration(declaration) ||
      !isModuleLevelConst(declaration)
    ) {
      return 'not-module-constant'
    }
    if (!isUnderSql(declaration)) {
      return 'constant-outside-sql'
    }
    return stringValueOf(declaration.initializer) === null ? 'constant-not-string' : null
  }

  /**
   * Checks one member of a frozen map: it must be a plain or shorthand property naming a constant.
   *
   * @param {ts.ObjectLiteralElementLike} member - The member of the object literal.
   * @returns {string | null} The rule it breaks, or `null`.
   */
  function memberRule(member) {
    if (ts.isShorthandPropertyAssignment(member)) {
      const symbol = checker.getShorthandAssignmentValueSymbol(member)
      return constantRule(member.name, symbol) === null ? null : 'map-value-not-constant'
    }
    const isPlain =
      ts.isPropertyAssignment(member) &&
      !ts.isComputedPropertyName(member.name) &&
      ts.isIdentifier(unwrap(member.initializer))
    return isPlain && constantRule(unwrap(member.initializer)) === null
      ? null
      : 'map-value-not-constant'
  }

  /**
   * Checks a reference to a map of statements.
   *
   * @param {ts.Identifier} identifier - The reference.
   * @returns {string | null} The rule it breaks, or `null` when it is a frozen map of constants.
   */
  function mapRule(identifier) {
    const declaration = declarationOf(identifier)
    if (
      declaration === undefined ||
      !ts.isVariableDeclaration(declaration) ||
      !isModuleLevelConst(declaration)
    ) {
      return 'not-module-constant'
    }
    if (!isUnderSql(declaration)) {
      return 'map-outside-sql'
    }
    const moduleSymbol = checker.getSymbolAtLocation(declaration.getSourceFile())
    const exported = moduleSymbol === undefined ? [] : checker.getExportsOfModule(moduleSymbol)
    const symbol = checker.getSymbolAtLocation(declaration.name)
    const isExported = exported.some((candidate) =>
      (candidate.flags & ts.SymbolFlags.Alias) !== 0
        ? checker.getAliasedSymbol(candidate) === symbol
        : candidate === symbol
    )
    if (symbol === undefined || !isExported) {
      return 'map-not-exported'
    }
    const initializer = declaration.initializer && unwrap(declaration.initializer)
    const isFreeze =
      initializer !== undefined &&
      ts.isCallExpression(initializer) &&
      initializer.expression.getText() === 'Object.freeze' &&
      initializer.arguments.length === 1
    const literal = isFreeze ? unwrap(initializer.arguments[0]) : undefined
    if (literal === undefined || !ts.isObjectLiteralExpression(literal)) {
      return 'map-not-frozen'
    }
    return literal.properties.map(memberRule).find((rule) => rule !== null) ?? null
  }

  /**
   * Tells whether a call is a call of the audited completion.
   *
   * @param {ts.CallExpression} call - The call.
   * @returns {boolean} True when its callee resolves, through any alias, to the function the
   *   completion names in the file it names.
   */
  function isAuditedCall(call) {
    if (completion.file === null || !ts.isIdentifier(call.expression)) {
      return false
    }
    const declaration = declarationOf(call.expression)
    return (
      declaration !== undefined &&
      relativePosix(srcDir, resolve(declaration.getSourceFile().fileName)) === completion.file &&
      declaration.name?.getText() === completion.name
    )
  }

  /**
   * Checks an expression that is a statement text of form (a) or (c).
   *
   * @param {ts.Expression} expression - The expression.
   * @returns {string | null} The rule it breaks, or `null`.
   */
  function constantOrMapRule(expression) {
    const node = unwrap(expression)
    if (ts.isIdentifier(node)) {
      return constantRule(node)
    }
    if (ts.isElementAccessExpression(node)) {
      const target = unwrap(node.expression)
      return ts.isIdentifier(target) ? mapRule(target) : 'not-constant'
    }
    return 'not-constant'
  }

  /**
   * Checks the first argument of a `query` call.
   *
   * @param {ts.Expression | undefined} argument - The statement text argument.
   * @returns {string | null} The rule it breaks, or `null` when it is accepted.
   */
  function textRule(argument) {
    if (argument === undefined) {
      return 'not-constant'
    }
    const node = unwrap(argument)
    if (ts.isSpreadElement(node)) {
      return 'spread-argument'
    }
    if (ts.isTemplateExpression(node)) {
      return 'template-substitution'
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return 'concatenation'
    }
    if (ts.isObjectLiteralExpression(node)) {
      return 'config-object'
    }
    if (ts.isPropertyAccessExpression(node)) {
      return 'property-access'
    }
    if (ts.isCallExpression(node) && isAuditedCall(node)) {
      return node.arguments[0] === undefined ? 'not-constant' : constantOrMapRule(node.arguments[0])
    }
    return constantOrMapRule(node)
  }

  /**
   * Tells whether a node is the callee of a call.
   *
   * @param {ts.Node} node - The node.
   * @returns {boolean} True when its parent is a call whose callee it is.
   */
  function isCallee(node) {
    return ts.isCallExpression(node.parent) && node.parent.expression === node
  }

  /**
   * Tells whether a node reads a member named `query`, by dot or by a literal key.
   *
   * @param {ts.Node} node - The node.
   * @returns {boolean} True for `x.query` and `x['query']`.
   */
  function isQueryMember(node) {
    if (ts.isPropertyAccessExpression(node)) {
      return node.name.text === 'query'
    }
    return (
      ts.isElementAccessExpression(node) &&
      (ts.isStringLiteral(node.argumentExpression) ||
        ts.isNoSubstitutionTemplateLiteral(node.argumentExpression)) &&
      node.argumentExpression.text === 'query'
    )
  }

  /**
   * Tells whether a node names a member by an expression other than a string literal: a call
   * through `x[key]`, a read of `x[key]` where `x` may have a `query` member, or a destructured
   * `[key]: value`.
   *
   * @param {ts.Node} node - The node.
   * @returns {boolean} True for `x[key](...)`, for `x[key]` on a value whose type has a `query`
   *   member, and for `{ [key]: value }` in a binding pattern.
   */
  function isComputedMember(node) {
    if (ts.isBindingElement(node)) {
      return node.propertyName !== undefined && ts.isComputedPropertyName(node.propertyName)
    }
    if (
      !ts.isElementAccessExpression(node) ||
      ts.isStringLiteral(node.argumentExpression) ||
      ts.isNoSubstitutionTemplateLiteral(node.argumentExpression)
    ) {
      return false
    }
    if (isStatementText(node)) {
      // The statement text of a query call is checked by its own rules, as form (c).
      return false
    }
    return isCallee(node) || mayHoldQuery(checker.getTypeAtLocation(node.expression))
  }

  /**
   * Tells whether a node lies within the statement text of a `query` call.
   *
   * @param {ts.Node} node - The node.
   * @returns {boolean} True when it is, or is inside, the first argument of a call of a `query`
   *   member.
   */
  function isStatementText(node) {
    for (let current = node; current.parent !== undefined; current = current.parent) {
      const call = current.parent
      if (
        ts.isCallExpression(call) &&
        call.arguments[0] === current &&
        isQueryMember(call.expression)
      ) {
        return true
      }
    }
    return false
  }

  /**
   * Tells whether a value of a type carries a `query` member.
   *
   * @param {ts.Type} type - The type of the value read by a computed key.
   * @returns {boolean} True when the type has a `query` property.
   */
  function mayHoldQuery(type) {
    return type.getProperty('query') !== undefined
  }

  /**
   * Tells whether a node is `Reflect.get(target, key)` with a key that is `query` or not a string
   * literal.
   *
   * @param {ts.Node} node - The node.
   * @returns {boolean} True for a read through `Reflect` that may return the `query` member.
   */
  function isReflectRead(node) {
    if (
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression) ||
      node.expression.expression.getText() !== 'Reflect' ||
      node.expression.name.text !== 'get'
    ) {
      return false
    }
    const key = node.arguments[1]
    return (
      key === undefined ||
      !(ts.isStringLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key)) ||
      key.text === 'query'
    )
  }

  return (sourceFile) => {
    const violations = []
    const report = (node, rule) => violations.push({ rule, line: lineOf(sourceFile, node) })
    const visit = (node) => {
      if (isQueryMember(node)) {
        if (isCallee(node)) {
          const rule = textRule(node.parent.arguments[0])
          if (rule !== null) {
            report(node.parent, rule)
          }
        } else {
          report(node, 'query-reference')
        }
      } else if (
        ts.isBindingElement(node) &&
        (node.propertyName ?? node.name).getText() === 'query'
      ) {
        report(node, 'query-reference')
      } else if (isComputedMember(node) || isReflectRead(node)) {
        // A member whose name is computed may be `query` without saying so.
        report(node, 'computed-member')
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
    return violations
  }
}

/**
 * Scans the PostgreSQL sources for a statement text that is not a constant.
 *
 * @param {string} srcDir - The `src/` directory; its `postgres/` child is scanned.
 * @param {{ completion?: { file: string | null, name: string | null } }} [options] - The audited
 *   completion, which tests replace.
 * @returns {{ file: string, line: number, rule: string }[]} One entry per violation, with the file
 *   path relative to `srcDir`, in posix form.
 */
export function scanSqlStatic(srcDir, options = {}) {
  const completion = options.completion ?? AUDITED_COMPLETION
  const root = resolve(srcDir)
  const files = listSourceFiles(join(root, 'postgres'))
  const program = ts.createProgram(files, { ...COMPILER_OPTIONS })
  const scan = createScanner(root, completion, program)
  return files.flatMap((file) => {
    const sourceFile = program.getSourceFile(file)
    return sourceFile === undefined
      ? []
      : scan(sourceFile).map(({ rule, line }) => ({
          file: relativePosix(root, file),
          line,
          rule
        }))
  })
}

/**
 * Runs the gate on a repository root and prints each violation.
 *
 * @param {string} rootDir - The repository root.
 * @returns {number} 0 when every statement text is a constant, 1 otherwise.
 */
export function run(rootDir) {
  const violations = scanSqlStatic(join(rootDir, 'src'))
  for (const { file, line, rule } of violations) {
    console.error(`src/${file}:${String(line)}: ${rule}`)
  }
  return violations.length === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv[2] ?? '.')
}
