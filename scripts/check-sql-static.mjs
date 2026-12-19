/**
 * Static-SQL gate: no statement text is assembled at run time.
 *
 * Outside `src/postgres/` no member named `query` may be called or read at all: only the adapter's
 * directory sends a statement, so a call elsewhere is a violation of the rule `query-outside-postgres`
 * whatever it receives.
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
 * would carry text past the check: `reachRule` states the three rules that close every other way
 * of reaching the member. Under `src/postgres/` the name `query` is therefore reserved for calls
 * and types; an event or a variable of that name takes another.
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
 * by the file that declares it (relative to `src/`, posix) and by its exported name. It completes
 * the `{schema}` placeholder of the `pg_stat_statements` statements with the schema the server's
 * catalog names, and is the only place where statement text is completed at run time.
 */
export const AUDITED_COMPLETION = Object.freeze({
  file: 'postgres/sql/slow-operations.sql.ts',
  name: 'completeWithSchema'
})

/**
 * Compiler options for the resolution of identifiers and of the types of computed keys. The
 * standard library is loaded so that a key's type, and the globals `Reflect` and `Object`, resolve.
 */
const COMPILER_OPTIONS = Object.freeze({
  target: ts.ScriptTarget.ES2024,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ['lib.es2024.d.ts'],
  types: [],
  noEmit: true,
  skipLibCheck: true
})

/** The names of the global object, through which `Object` and `Reflect` are reached. */
const GLOBAL_OBJECT_NAMES = Object.freeze(['globalThis', 'global', 'self', 'window'])

/** The `Object` functions that hand member values over without naming the member. */
const REFLECTIVE_OBJECT_READS = Object.freeze([
  'values',
  'entries',
  'getOwnPropertyDescriptor',
  'getOwnPropertyDescriptors'
])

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
   * Tells whether a node is a string literal, or a template literal with no substitution.
   *
   * @param {ts.Node | undefined} node - The node.
   * @returns {boolean} True for `'text'` and `` `text` ``.
   */
  function isPlainString(node) {
    return (
      node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    )
  }

  /**
   * Tells whether an identifier names a global the runtime provides, declared only in declaration
   * files, and not a local that shadows it.
   *
   * @param {ts.Identifier} node - The identifier.
   * @returns {boolean} True when every declaration of its symbol lies in a declaration file.
   */
  function isAmbientGlobal(node) {
    const declarations = checker.getSymbolAtLocation(node)?.declarations ?? []
    return (
      declarations.length > 0 &&
      declarations.every((declaration) => declaration.getSourceFile().isDeclarationFile)
    )
  }

  /**
   * Tells whether a use of `Reflect` is the one form allowed: the global `Reflect.get(x, 'name')`
   * with a string-literal name other than `query`.
   *
   * @param {ts.Identifier} node - An identifier spelled `Reflect`.
   * @returns {boolean} True for the allowed form.
   */
  function isAllowedReflect(node) {
    const access = node.parent
    const call = access.parent
    return (
      ts.isPropertyAccessExpression(access) &&
      access.name.text === 'get' &&
      ts.isCallExpression(call) &&
      call.expression === access &&
      isPlainString(call.arguments[1]) &&
      call.arguments[1].text !== 'query' &&
      isAmbientGlobal(node)
    )
  }

  /**
   * Tells whether a use of the global `Object` is allowed: as `Object.name`, where a name that
   * hands member values over without naming them (`values`, `entries`, the property descriptors)
   * is called at once on a value that cannot have a `query` member.
   *
   * @param {ts.Identifier} node - An identifier spelled `Object` that names the global.
   * @returns {boolean} True for the allowed forms.
   */
  function isAllowedObject(node) {
    const access = node.parent
    if (!ts.isPropertyAccessExpression(access) || access.expression !== node) {
      return false
    }
    if (!REFLECTIVE_OBJECT_READS.includes(access.name.text)) {
      return true
    }
    const call = access.parent
    const argument =
      ts.isCallExpression(call) && call.expression === access ? call.arguments[0] : undefined
    return argument !== undefined && !mayHoldQuery(checker.getTypeAtLocation(argument))
  }

  /**
   * Tells whether a type assertion is one that can neither mint the type of a key nor hide a
   * `query` member: `as const`, or an assertion to a type parameter constrained to `object` alone,
   * of a value that cannot have a `query` member.
   *
   * @param {ts.AsExpression | ts.TypeAssertion} node - The assertion.
   * @returns {boolean} True for the allowed forms.
   */
  function isAllowedAssertion(node) {
    if (ts.isConstTypeReference(node.type)) {
      return true
    }
    const target = checker.getTypeFromTypeNode(node.type)
    const constraint = target.isTypeParameter()
      ? checker.getBaseConstraintOfType(target)
      : undefined
    return (
      constraint !== undefined &&
      constraint.flags === ts.TypeFlags.NonPrimitive &&
      !mayHoldQuery(checker.getTypeAtLocation(node.expression))
    )
  }

  /**
   * Tells whether an identifier names a declaration of the scanned sources, and not a global.
   *
   * @param {ts.Identifier} node - The identifier.
   * @returns {boolean} True when its symbol has a declaration outside the declaration files.
   */
  function isLocal(node) {
    const declarations = checker.getSymbolAtLocation(node)?.declarations ?? []
    return declarations.some((declaration) => !declaration.getSourceFile().isDeclarationFile)
  }

  /**
   * Tells whether a node reads a `constructor` member, by dot or by a literal key, which reaches
   * `Object` through any value.
   *
   * @param {ts.Node} node - The node.
   * @returns {boolean} True for `x.constructor` and `x['constructor']`.
   */
  function isConstructorRead(node) {
    if (ts.isPropertyAccessExpression(node)) {
      return node.name.text === 'constructor'
    }
    return (
      ts.isElementAccessExpression(node) &&
      isPlainString(node.argumentExpression) &&
      node.argumentExpression.text === 'constructor'
    )
  }

  /**
   * Tells whether a value of a type may carry a `query` member.
   *
   * @param {ts.Type} type - The type.
   * @returns {boolean} True for a type with a `query` property, for a union one of whose members
   *   has one, for `any` and `unknown`, and for a type parameter whose constraint may carry one.
   */
  function mayHoldQuery(type) {
    if ((type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) {
      return true
    }
    if (type.isUnion()) {
      return type.types.some(mayHoldQuery)
    }
    const constraint = type.isTypeParameter() ? checker.getBaseConstraintOfType(type) : type
    return constraint === undefined || constraint.getProperty('query') !== undefined
  }

  /**
   * Tells whether a node is itself the statement text of a `query` call, which the text rules
   * judge: a map read there selects among constants, whatever its key.
   *
   * @param {ts.Node} node - The node.
   * @returns {boolean} True for the first argument of a call of a `query` member.
   */
  function isStatementText(node) {
    const call = node.parent
    return ts.isCallExpression(call) && call.arguments[0] === node && isQueryMember(call.expression)
  }

  /**
   * Tells whether the type of a computed key can never be `query`: a number, or string literals
   * that are all other names.
   *
   * @param {ts.Type} type - The type of the key.
   * @returns {boolean} True when no value of the type names the `query` member.
   */
  function isSafeKey(type) {
    if (type.isUnion()) {
      return type.types.every(isSafeKey)
    }
    if (type.isStringLiteral()) {
      return type.value !== 'query'
    }
    return (type.flags & ts.TypeFlags.NumberLike) !== 0
  }

  /**
   * Tells whether the name `query` sits where it may: as the member of a call, or in a type.
   *
   * @param {ts.Node} node - An identifier or a string spelled `query`.
   * @returns {boolean} True for `x.query(...)`, `x['query'](...)`, a member of an interface or a
   *   type literal, and anything inside a type.
   */
  function isAllowedQueryName(node) {
    const parent = node.parent
    if (isQueryMember(parent) && (parent.name === node || parent.argumentExpression === node)) {
      return isCallee(parent)
    }
    if (ts.isPropertySignature(parent) || ts.isMethodSignature(parent)) {
      return true
    }
    for (let current = parent; current !== undefined; current = current.parent) {
      if (ts.isTypeNode(current)) {
        return true
      }
    }
    return false
  }

  /**
   * Names the rule a node breaks by reaching a `query` member other than by a checked call.
   *
   * Three rules close every way of reaching the member: (1) the name `query`, as an identifier or
   * a string, appears only as the member of a call or in a type, so an uncalled member, a binding,
   * an object key, a destructuring and a string key handed elsewhere all fail; (2) a computed key
   * has a type that can never be `query`, a number or other string literals, whatever the object,
   * unless the access is itself the statement text that the text rules judge, and since a type
   * assertion could mint that type, none is allowed but `as const`, one to a type parameter
   * constrained to `object` alone of a value that cannot hold the member, and one that is itself
   * the statement text; (3) `Reflect` is used only as the global `Reflect.get(x, 'name')` for
   * another name, the global `Object` only as `Object.name`, with `values`, `entries` and the
   * property descriptors called at once on no value that may have a `query` member, and neither
   * the global object (`globalThis`, `global`, `self`, `window`) nor a `constructor` member is
   * read.
   *
   * The rules hold for code written in good faith under the project's lint, which refuses `any`
   * and its unsafe flows. A declaration that states a narrower type than its value has, such as
   * an overload, an ambient `declare`, a type predicate or a generic whose type hides the member,
   * is beyond a static check, and review covers it.
   *
   * @param {ts.Node} node - The node.
   * @returns {string | null} The rule, or `null` when the node reaches no `query` member.
   */
  function reachRule(node) {
    if ((ts.isIdentifier(node) || isPlainString(node)) && node.text === 'query') {
      return isAllowedQueryName(node) ? null : 'query-reference'
    }
    const key = ts.isElementAccessExpression(node)
      ? node.argumentExpression
      : ts.isComputedPropertyName(node)
        ? node.expression
        : undefined
    if (key !== undefined && !isPlainString(key)) {
      const isSafe = isSafeKey(checker.getTypeAtLocation(key)) || isStatementText(node)
      return isSafe ? null : 'computed-member'
    }
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      return isAllowedAssertion(node) || isStatementText(node) ? null : 'type-assertion'
    }
    if (ts.isIdentifier(node) && node.text === 'Reflect') {
      return isAllowedReflect(node) ? null : 'reflect'
    }
    if (ts.isIdentifier(node) && node.text === 'Object' && isAmbientGlobal(node)) {
      return isAllowedObject(node) ? null : 'reflect'
    }
    if (isConstructorRead(node)) {
      return 'reflect'
    }
    const isGlobalObject =
      ts.isIdentifier(node) && GLOBAL_OBJECT_NAMES.includes(node.text) && !isLocal(node)
    return isGlobalObject ? 'reflect' : null
  }

  /**
   * Names the rule a node breaks, outside `postgres/`, by reaching a `query` member at all.
   *
   * Only the adapter's directory may send a statement, so here every way of reaching the member
   * fails, not only a call: (1) a `query` member read by dot or by a literal key, or taken out by a
   * destructuring, whatever it is renamed to; (2) a computed key whose type may be `query`, read from an
   * object whose type may have a `query` member; (3) a
   * reflective read through `Reflect` or the global `Object` other than the forms the adapter's
   * directory is allowed. The rules of the adapter's directory about a type assertion or the bare
   * name do not apply: a variable named `query` that is not a member sends nothing.
   *
   * @param {ts.Node} node - The node.
   * @returns {string | null} The rule, or `null` when the node reaches no `query` member.
   */
  function outsideRule(node) {
    if (isQueryMember(node)) {
      return 'query-outside-postgres'
    }
    if (
      ts.isBindingElement(node) &&
      ts.isObjectBindingPattern(node.parent) &&
      !node.dotDotDotToken
    ) {
      const key = node.propertyName ?? node.name
      const isQueryKey = (ts.isIdentifier(key) || isPlainString(key)) && key.text === 'query'
      return isQueryKey ? 'query-outside-postgres' : null
    }
    const owner = computedOwner(node)
    if (owner !== undefined) {
      return hasQueryMember(checker.getTypeAtLocation(owner)) ? 'computed-member' : null
    }
    const rule = reachRule(node)
    return rule === 'reflect' ? rule : null
  }

  /**
   * Finds the object a computed key of an unsafe type reads from.
   *
   * @param {ts.Node} node - The node.
   * @returns {ts.Node | undefined} The object of `x[key]`, or the pattern of a destructured
   *   `{ [key]: value } = x`; `undefined` for any other node and for a key that is a string or a
   *   type that can never be `query`.
   */
  function computedOwner(node) {
    if (ts.isElementAccessExpression(node)) {
      return isPlainString(node.argumentExpression) ||
        isSafeKey(checker.getTypeAtLocation(node.argumentExpression))
        ? undefined
        : node.expression
    }
    if (ts.isComputedPropertyName(node) && ts.isBindingElement(node.parent)) {
      return isSafeKey(checker.getTypeAtLocation(node.expression)) ? undefined : node.parent.parent
    }
    return undefined
  }

  /**
   * Tells whether a value of a type may hold a `query` member: the type declares one, or it is a
   * union, an intersection, or an `any` that does.
   *
   * @param {ts.Type} type - The type of the object read from.
   * @returns {boolean} True when `type` declares a `query` property or cannot be told apart.
   */
  function hasQueryMember(type) {
    if (type.isUnionOrIntersection()) {
      return type.types.some(hasQueryMember)
    }
    return (
      (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 ||
      checker.getPropertyOfType(type, 'query') !== undefined
    )
  }

  return (sourceFile, isInPostgres) => {
    const violations = []
    const report = (node, rule) => violations.push({ rule, line: lineOf(sourceFile, node) })
    const visit = (node) => {
      if (!isInPostgres) {
        const rule = outsideRule(node)
        if (rule !== null) {
          report(node, rule)
        }
      } else if (isQueryMember(node) && isCallee(node)) {
        const rule = textRule(node.parent.arguments[0])
        if (rule !== null) {
          report(node.parent, rule)
        }
      } else {
        const rule = reachRule(node)
        if (rule !== null) {
          report(node, rule)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
    return violations
  }
}

/**
 * Scans the sources for a statement text that is not a constant, and for any `query` member
 * outside `src/postgres/`.
 *
 * @param {string} srcDir - The `src/` directory; every source under it is scanned.
 * @param {{ completion?: { file: string | null, name: string | null } }} [options] - The audited
 *   completion, which tests replace.
 * @returns {{ file: string, line: number, rule: string }[]} One entry per violation, with the file
 *   path relative to `srcDir`, in posix form.
 */
export function scanSqlStatic(srcDir, options = {}) {
  const completion = options.completion ?? AUDITED_COMPLETION
  const root = resolve(srcDir)
  const files = listSourceFiles(root)
  const program = ts.createProgram(files, { ...COMPILER_OPTIONS })
  const scan = createScanner(root, completion, program)
  return files.flatMap((file) => {
    const sourceFile = program.getSourceFile(file)
    const isInPostgres = relativePosix(root, file).startsWith('postgres/')
    return sourceFile === undefined
      ? []
      : scan(sourceFile, isInPostgres).map(({ rule, line }) => ({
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
