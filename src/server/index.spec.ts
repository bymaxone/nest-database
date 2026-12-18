/**
 * Export-surface tests for the `@bymax-one/nest-database` entry.
 *
 * Layer: unit.
 * Goal: the entry loads and its runtime export list equals the expected list, so a name cannot
 * be exported by accident; every exported name, value or type, is documented on its declaration.
 * Mocks: none; the documentation check reads the sources with the TypeScript compiler API.
 */
import path from 'node:path'

import * as ts from 'typescript'

import * as entry from '@bymax-one/nest-database'
import * as shared from '@bymax-one/nest-database/shared'

/** The exports of an entry file and those among them whose declaration has no JSDoc. */
interface Documentation {
  /** Every exported name, value or type. */
  readonly exported: readonly string[]
  /** The exported names whose declaration carries no documentation comment. */
  readonly undocumented: readonly string[]
}

/**
 * Finds the repository root. The mutation runner copies the sources into a sandbox under
 * `.stryker-tmp` and instruments them, which moves the leading comments of each file's first
 * statement onto the instrumentation header; the documentation is read from the original sources.
 *
 * @returns The absolute path of the repository root.
 */
function repositoryRoot(): string {
  const marker = `${path.sep}.stryker-tmp${path.sep}`
  const here = path.resolve(__dirname, '../..')
  const index = here.indexOf(marker)
  return index === -1 ? here : here.slice(0, index)
}

/**
 * Reads an entry file with the TypeScript compiler API and checks the declaration behind each of
 * its exports for a documentation comment. A re-export is followed to the declaration it names.
 *
 * @param entryFile - The entry file, relative to the repository root.
 * @returns What the entry exports and which of those names are undocumented.
 */
function documentationOf(entryFile: string): Documentation {
  const root = repositoryRoot()
  const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), (file) =>
    ts.sys.readFile(file)
  )
  const parsed = ts.parseJsonConfigFileContent(config.config as object, ts.sys, root)
  const program = ts.createProgram([path.join(root, entryFile)], parsed.options)
  const checker = program.getTypeChecker()
  const source = program.getSourceFile(path.join(root, entryFile))
  const moduleSymbol = source === undefined ? undefined : checker.getSymbolAtLocation(source)
  const symbols = moduleSymbol === undefined ? [] : checker.getExportsOfModule(moduleSymbol)
  const isDocumented = (symbol: ts.Symbol): boolean => {
    const target =
      (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol)
    return ts.displayPartsToString(target.getDocumentationComment(checker)).trim() !== ''
  }
  return {
    exported: symbols.map((symbol) => symbol.getName()),
    undocumented: symbols
      .filter((symbol) => !isDocumented(symbol))
      .map((symbol) => symbol.getName())
  }
}

/** The runtime export names the entry publishes: every value of the core block of the public API. */
const EXPECTED_EXPORTS: readonly string[] = [
  'BYMAX_DATABASE_EVENTS',
  'BYMAX_DATABASE_OPTIONS',
  'BymaxDatabaseModule',
  'DATABASE_ACQUIRE_OUTCOMES',
  'DATABASE_ADAPTER_CONTRACT_VERSION',
  'DATABASE_ADMIN_READ_NAMES',
  'DATABASE_ADMIN_READ_OUTCOMES',
  'DATABASE_CANCEL_NOT_SENT_REASONS',
  'DATABASE_ENGINES',
  'DATABASE_ERROR_CODES',
  'DATABASE_ERROR_MESSAGES',
  'DATABASE_EVENT_NAMES',
  'DATABASE_OUTAGE_REASONS',
  'DATABASE_POOL_EVENT_NAMES',
  'DEFAULT_DATABASE_CONNECTION',
  'DatabaseException',
  'DatabaseOutageInterceptor',
  'DatabaseService',
  'MAX_DATABASE_CONNECTIONS',
  'validatePoolOptions'
]

describe('@bymax-one/nest-database entry', () => {
  /**
   * Export surface.
   *
   * The entry publishes exactly the listed runtime names: anything else is an unreviewed public
   * addition.
   */
  it('exports exactly the expected runtime names', () => {
    // Arrange
    const expected = [...EXPECTED_EXPORTS].sort()

    // Act
    const actual = Object.keys(entry).sort()

    // Assert
    expect(actual).toEqual(expected)
  })

  /**
   * Resolved exports.
   *
   * Every exported name resolves to a value, so no re-export points at a missing binding.
   */
  it('resolves every exported name to a value', () => {
    // Arrange
    const values = Object.values(entry)

    // Act
    const kinds = values.map((value) => typeof value)

    // Assert
    expect(values).toHaveLength(EXPECTED_EXPORTS.length)
    expect(kinds).not.toContain('undefined')
  })

  /**
   * Shared constants.
   *
   * The constants the core re-exports from `./shared` deep-equal the ones the shared entry
   * publishes; they are plain frozen data, never compared by identity.
   */
  it('re-exports shared constants equal to the shared entry', () => {
    // Arrange / Act / Assert
    expect(entry.DATABASE_ENGINES).toEqual(shared.DATABASE_ENGINES)
    expect(entry.DATABASE_OUTAGE_REASONS).toEqual(shared.DATABASE_OUTAGE_REASONS)
    expect(entry.DATABASE_ERROR_CODES).toEqual(shared.DATABASE_ERROR_CODES)
  })

  /**
   * Documentation.
   *
   * Every exported symbol, value or type, resolves to a declaration that carries a JSDoc comment,
   * so no public name reaches a consumer undocumented. The check runs on the sources.
   */
  it('documents the declaration of every exported symbol', () => {
    // Arrange / Act
    const { exported, undocumented } = documentationOf('src/server/index.ts')

    // Assert
    expect(exported.length).toBeGreaterThan(EXPECTED_EXPORTS.length)
    expect(undocumented).toStrictEqual([])
  }, 60_000)

  /**
   * Control.
   *
   * The same check names an export that has no JSDoc, so an empty answer above means the
   * declarations are documented and not that nothing was read.
   */
  it('names an exported value and an exported type that have no JSDoc', () => {
    // Arrange / Act
    const { exported, undocumented } = documentationOf('test/support/undocumented-entry.ts')

    // Assert
    expect(exported).toStrictEqual(['DOCUMENTED', 'UNDOCUMENTED', 'UndocumentedType'])
    expect(undocumented).toStrictEqual(['UNDOCUMENTED', 'UndocumentedType'])
  }, 60_000)
})
