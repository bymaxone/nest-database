/**
 * Guard of the test titles.
 *
 * Layer: unit (repository hygiene).
 * Goal: no test or suite title is built from a value imported from the library source. The
 * mutation run keys each killing test by its title, so a title that interpolates a value a mutant
 * changes names a different test under the mutant than it does on the clean tree, and the
 * shards cannot be merged.
 * Mocks: none; the specs of the repository are parsed, never run.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

import ts from 'typescript'

const ROOT = join(__dirname, '..', '..')

/** The names a test function is called by, with or without a modifier. */
const TEST_FUNCTIONS = new Set(['it', 'test', 'describe'])

/** A `printf` or `$variable` placeholder of an `each` title. */
const PLACEHOLDER = /%[sdipfjoO]|\$[A-Za-z_]/

/** Decides whether an import specifier of a file names the library source. */
type IsSourceImport = (specifier: string, fromFile: string) => boolean

/** The specifier names the library source: a package specifier, or a relative path under `src/`. */
const isSourceImport: IsSourceImport = (specifier, fromFile) => {
  if (specifier.startsWith('@bymax-one/nest-database')) {
    return true
  }
  if (!specifier.startsWith('.')) {
    return false
  }
  const target = relative(ROOT, resolve(dirname(fromFile), specifier))
    .split(sep)
    .join('/')
  return target.startsWith('src/') && !target.endsWith('.spec')
}

/** Every identifier a node mentions, itself included. */
function identifiersOf(node: ts.Node): string[] {
  const found: string[] = []
  const visit = (child: ts.Node): void => {
    const isName =
      (ts.isPropertyAssignment(child.parent) && child.parent.name === child) ||
      (ts.isPropertyAccessExpression(child.parent) && child.parent.name === child)
    if (ts.isIdentifier(child) && !isName) {
      found.push(child.text)
    }
    ts.forEachChild(child, visit)
  }
  visit(node)
  return found
}

/** The names that carry a value of the library source: imports, then what is built from them. */
function taintedNames(
  file: ts.SourceFile,
  fileName: string,
  isSource: IsSourceImport
): Set<string> {
  const tainted = new Set<string>()
  const declared: [string, ts.Expression][] = []
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      isSource(node.moduleSpecifier.text, fileName) &&
      node.importClause !== undefined &&
      node.importClause.phaseModifier !== ts.SyntaxKind.TypeKeyword
    ) {
      for (const name of identifiersOf(node.importClause)) {
        tainted.add(name)
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      declared.push([node.name.text, node.initializer])
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  let isChanged = true
  while (isChanged) {
    isChanged = false
    for (const [name, initializer] of declared) {
      if (!tainted.has(name) && identifiersOf(initializer).some((used) => tainted.has(used))) {
        tainted.add(name)
        isChanged = true
      }
    }
  }
  return tainted
}

/** The name of a test function called as `it`, `it.skip`, `describe.only`, and so on. */
function testFunctionName(callee: ts.Expression): string | undefined {
  const root = ts.isPropertyAccessExpression(callee) ? callee.expression : callee
  return ts.isIdentifier(root) && TEST_FUNCTIONS.has(root.text) ? root.text : undefined
}

/** Whether a callee is `it.each`, whose first argument is the data and not a title. */
function isEachCallee(callee: ts.Expression): boolean {
  return ts.isPropertyAccessExpression(callee) && callee.name.text === 'each'
}

/** Whether a title is a plain string with nothing interpolated and no placeholder. */
function isFixedText(title: ts.Expression): boolean {
  return ts.isStringLiteral(title) || ts.isNoSubstitutionTemplateLiteral(title)
}

/** The initializers of the variables a file declares, by name. */
function initializersOf(file: ts.SourceFile): Map<string, ts.Expression> {
  const initializers = new Map<string, ts.Expression>()
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      initializers.set(node.name.text, node.initializer)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return initializers
}

/**
 * The parts of an `each` data list that reach a title: each element of a list of values, or the
 * first `width` entries of each row of a list of rows. A list that is not written out is taken whole.
 */
function titleParts(
  data: ts.Expression,
  width: number,
  initializers: ReadonlyMap<string, ts.Expression>
): ts.Node[] {
  const resolved = ts.isIdentifier(data) ? (initializers.get(data.text) ?? data) : data
  const list = ts.isAsExpression(resolved) ? resolved.expression : resolved
  if (!ts.isArrayLiteralExpression(list)) {
    return [data]
  }
  return list.elements.flatMap((element) =>
    ts.isArrayLiteralExpression(element) ? element.elements.slice(0, width) : [element]
  )
}

/** The titles of one source text that are built from a value of the library source. */
function interpolatedTitles(
  sourceText: string,
  fileName: string,
  isSource: IsSourceImport = isSourceImport
): string[] {
  const file = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true)
  const tainted = taintedNames(file, fileName, isSource)
  const initializers = initializersOf(file)
  const found: string[] = []
  const isTainted = (node: ts.Node): boolean =>
    identifiersOf(node).some((name) => tainted.has(name))
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const title = node.arguments[0]
      const isEach =
        ts.isCallExpression(node.expression) &&
        ts.isPropertyAccessExpression(node.expression.expression) &&
        node.expression.expression.name.text === 'each'
      if (title !== undefined && isEach) {
        const data = node.expression.arguments[0]
        const width = Math.max(
          1,
          title.getText(file).match(new RegExp(PLACEHOLDER, 'g'))?.length ?? 0
        )
        const isFed =
          data !== undefined &&
          PLACEHOLDER.test(title.getText(file)) &&
          titleParts(data, width, initializers).some(isTainted)
        if (isTainted(title) || isFed) {
          found.push(title.getText(file))
        }
      } else if (
        title !== undefined &&
        testFunctionName(node.expression) !== undefined &&
        !isEachCallee(node.expression) &&
        !isFixedText(title) &&
        isTainted(title)
      ) {
        found.push(title.getText(file))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

/** Every spec of the repository, as an absolute path. */
function specFiles(): string[] {
  return ['src', 'scripts/__tests__', 'test'].flatMap((root) =>
    readdirSync(join(ROOT, root), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.spec.ts'))
      .map((entry) => join(entry.parentPath, entry.name))
  )
}

/** A spec that imports a list from the library source, as the conformance kit's spec does. */
const FIXTURE_HEAD = `import { CASES } from './cases'\nconst IDS = CASES.map((c) => c.id)\n`

/** Treats every relative import of a fixture as the library source. */
const SOURCE_ONLY: IsSourceImport = (specifier) => specifier.startsWith('.')

describe('test titles', () => {
  it('refuse a title that interpolates a value derived from the library source', () => {
    // Scenario: `it.each(IDS)('classifies %s once')` with `IDS` built from an import, as in the shard-8 failure.
    const source = `${FIXTURE_HEAD}describe('the two lists', () => {\n  it.each(IDS)('classifies %s once', () => {})\n})\n`

    // Act
    const found = interpolatedTitles(source, 'fixture.spec.ts', SOURCE_ONLY)

    // Assert
    expect(found).toEqual(["'classifies %s once'"])
  })

  it('refuse a template literal and a describe title built from an import', () => {
    // Arrange
    const source = `import { NAME } from './names'\ndescribe(\`suite \${NAME}\`, () => {\n  it(\`runs \${NAME}\`, () => {})\n})\n`

    // Act
    const found = interpolatedTitles(source, 'fixture.spec.ts', SOURCE_ONLY)

    // Assert
    expect(found).toEqual(['`suite ${NAME}`', '`runs ${NAME}`'])
  })

  it('accept a fixed title, a title fed from a local list, and a type-only import', () => {
    // Arrange
    const source = [
      "import type { Shape } from './shape'",
      "import { CASES } from './cases'",
      "const LOCAL = ['a', 'b']",
      "it('stays fixed', () => { expect(CASES).toBeDefined() })",
      "it.each(LOCAL)('runs %s', () => {})",
      'it(`runs ${LOCAL[0]}`, () => {})',
      "it.each(CASES)('is fixed', () => {})",
      ''
    ].join('\n')

    // Act
    const found = interpolatedTitles(source, 'fixture.spec.ts', SOURCE_ONLY)

    // Assert
    expect(found).toEqual([])
  })

  it('treats a package specifier and a path under src as the library source', () => {
    // Arrange
    const specs = join(ROOT, 'src', 'x', 'a.spec.ts')

    // Assert
    expect(isSourceImport('@bymax-one/nest-database/testing', specs)).toBe(true)
    expect(isSourceImport('../y/b', specs)).toBe(true)
    expect(isSourceImport('./a.spec', specs)).toBe(false)
    expect(isSourceImport('node:path', specs)).toBe(false)
    expect(isSourceImport('../../test/support/pool', specs)).toBe(false)
  })

  it('finds no title of this repository built from the library source', () => {
    // Scenario: a spec of the repository interpolates a constant of `src/` into a title.
    const offenders = specFiles().flatMap((file) =>
      interpolatedTitles(readFileSync(file, 'utf8'), file).map(
        (title) => `${relative(ROOT, file)}: ${title}`
      )
    )

    // Assert
    expect(offenders).toEqual([])
  })
})
