/**
 * Planted-violation tests for the public-surface gate.
 *
 * Layer: unit (gate script).
 * Goal: each rule fails on a source that breaks it and passes on one shaped like the real code: a
 * missing export, an extra export, an undocumented export and member, a method that takes
 * `{ where: string }`, a reserved subpath, and a packed manifest with a dependency or a peer that
 * differs from the specification.
 * Mocks: none; the sources are real trees written to a temporary directory and read by the real
 * compiler.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import {
  checkExportList,
  checkReservedSubpaths,
  checkTarballManifest,
  EXPECTED_OPTIONAL_PEERS,
  EXPECTED_PEERS,
  hasDocumentation,
  readPackedManifest,
  scanSources,
  SUBPATHS
} from '../check-public-surface.mjs'

interface Violation {
  subpath: string
  symbol: string
  rule: string
  at?: string
}

/** The trees a test made. */
const made: string[] = []

afterEach(() => {
  for (const directory of made.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

/**
 * Writes a source tree with a compiler configuration of its own.
 *
 * @param files - The sources, keyed by their path under the root.
 * @returns The root.
 */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'surface-spec-'))
  made.push(root)
  writeFileSync(
    join(root, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        target: 'ES2024',
        module: 'ESNext',
        moduleResolution: 'Bundler'
      }
    })
  )
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

/**
 * Scans a one-subpath tree.
 *
 * @param source - The text of `src/core/index.ts`.
 * @param names - The names the list holds.
 * @param allowlist - The configuration entry points.
 * @returns The violations.
 */
function scan(source: string, names: string[], allowlist: string[] = []): Violation[] {
  const root = tree({ 'src/core/index.ts': source })
  return scanSources(root, { subpaths: [{ dir: 'core', subpath: '.', names }], allowlist })
}

/**
 * Reduces violations to the lines the gate prints.
 *
 * @param violations - The violations.
 * @returns `symbol: rule` for each.
 */
function lines(violations: Violation[]): string[] {
  return violations.map(({ symbol, rule }) => `${symbol}: ${rule}`)
}

describe('the lists of the subpaths', () => {
  it('has the six subpaths, with the sizes the specification gives', () => {
    // Act / Assert
    expect(SUBPATHS.map(({ subpath, names }) => [subpath, names.length])).toStrictEqual([
      ['.', 62],
      ['./admin', 21],
      ['./observability', 11],
      ['./postgres', 16],
      ['./testing', 5],
      ['./shared', 58]
    ])
    for (const { names } of SUBPATHS) {
      expect(new Set(names).size).toBe(names.length)
    }
  })
})

describe('checkExportList', () => {
  it('reports a name that is missing and a name that is extra', () => {
    // Act
    const violations = checkExportList('./admin', ['a', 'extra'], ['a', 'missing'])

    // Assert
    expect(lines(violations)).toStrictEqual([
      'extra: exported but not in the list of the specification',
      'missing: in the list of the specification but not exported'
    ])
  })

  it('accepts the same names in any order', () => {
    // Act / Assert
    expect(checkExportList('.', ['b', 'a'], ['a', 'b'])).toStrictEqual([])
  })
})

describe('scanSources: export lists', () => {
  const clean =
    '/** The a. */\nexport const a = 1\n\n/** The B. */\nexport interface B {\n  /** The x. */\n  x: string\n}\n'

  it('passes a documented source that exports exactly its list', () => {
    // Act / Assert
    expect(scan(clean, ['a', 'B'])).toStrictEqual([])
  })

  it('reports a missing export', () => {
    // Act / Assert
    expect(lines(scan(clean, ['a', 'B', 'c']))).toStrictEqual([
      'c: in the list of the specification but not exported'
    ])
  })

  it('reports an extra export', () => {
    // Act
    const source = `${clean}\n/** The d. */\nexport const d = 2\n`

    // Assert
    expect(lines(scan(source, ['a', 'B']))).toStrictEqual([
      'd: exported but not in the list of the specification'
    ])
  })

  it('finds the export of an entry that does not exist as no export', () => {
    // Arrange
    const root = tree({})

    // Act
    const violations = scanSources(root, {
      subpaths: [{ dir: 'core', subpath: '.', names: ['a'] }],
      allowlist: []
    })

    // Assert
    expect(lines(violations)).toStrictEqual([
      'a: in the list of the specification but not exported'
    ])
  })
})

describe('scanSources: documentation', () => {
  it('reports an export and a member that carry no comment, with where they are written', () => {
    // Arrange
    const source = 'export const a = 1\n\n/** The B. */\nexport interface B {\n  x: string\n}\n'

    // Act
    const violations = scan(source, ['a', 'B'])

    // Assert
    expect(lines(violations)).toStrictEqual([
      'a: has no documentation comment',
      'B: B.x: member has no documentation comment'
    ])
    expect(violations.map(({ at }) => at)).toStrictEqual([
      'src/core/index.ts:1',
      'src/core/index.ts:5'
    ])
  })

  it('reports a member of a type literal, however deep, and of a union variant', () => {
    // Arrange
    const source = [
      '/** The R. */',
      'export interface R {',
      '  /** The inner. */',
      '  inner: {',
      '    deep: string',
      '  }',
      '}',
      '',
      '/** The U. */',
      "export type U = { kind: 'a' } | {\n  /** The b. */\n  kind: 'b'\n}"
    ].join('\n')

    // Act
    const violations = scan(source, ['R', 'U'])

    // Assert
    expect(lines(violations)).toStrictEqual([
      'R: type literal.deep: member has no documentation comment',
      'U: type literal.kind: member has no documentation comment'
    ])
  })

  it('reports a public method of a class, and asks nothing of a constructor, a private member or a # member', () => {
    // Arrange
    const source = [
      '/** The S. */',
      'export class S {',
      '  private hidden = 1',
      '  protected shared = 2',
      '  readonly #secret = 3',
      '  constructor() {}',
      '  run(): number {',
      '    return this.hidden + this.shared + this.#secret',
      '  }',
      '}'
    ].join('\n')

    // Act
    const violations = scan(source, ['S'])

    // Assert
    expect(lines(violations)).toStrictEqual(['S: S.run: member has no documentation comment'])
  })

  it('counts an accessor pair as documented when one of the two is', () => {
    // Arrange
    const source = [
      '/** The S. */',
      'export class S {',
      '  /** The size. */',
      '  get size(): number {',
      '    return 1',
      '  }',
      '  set size(value: number) {',
      '    void value',
      '  }',
      '}'
    ].join('\n')

    // Act / Assert
    expect(scan(source, ['S'])).toStrictEqual([])
  })

  it('asks nothing of a symbol a dependency declares', () => {
    // Arrange
    const source = "export type { Readonly as Frozen } from './lib'\n"
    const root = tree({
      'src/core/index.ts': source,
      'src/core/lib.ts': 'export type { Readonly }\n'
    })

    // Act
    const violations = scanSources(root, {
      subpaths: [{ dir: 'core', subpath: '.', names: ['Frozen'] }],
      allowlist: []
    })

    // Assert
    expect(violations).toStrictEqual([])
  })

  it('does not take an empty comment for documentation', () => {
    // Arrange
    const root = tree({ 'src/core/index.ts': '/** */\nexport const a = 1\n' })

    // Act
    const violations = scanSources(root, {
      subpaths: [{ dir: 'core', subpath: '.', names: ['a'] }],
      allowlist: []
    })

    // Assert
    expect(lines(violations)).toStrictEqual(['a: has no documentation comment'])
    expect(hasDocumentation).toBeInstanceOf(Function)
  })
})

describe('scanSources: no free-form parameter', () => {
  const rule =
    'a parameter that could carry statement text, a filter, an identifier or a connection string'

  it('reports a method that takes { where: string }', () => {
    // Arrange
    const source = [
      '/** The S. */',
      'export class S {',
      '  /** Runs. */',
      '  run(params: {\n    /** The filter. */\n    where: string\n  }): void {',
      '    void params',
      '  }',
      '}'
    ].join('\n')

    // Act
    const violations = scan(source, ['S'])

    // Assert
    expect(lines(violations)).toStrictEqual([`S.run(params).where: ${rule}`])
  })

  it.each([
    'sql',
    'query',
    'statement',
    'command',
    'filter',
    'identifier',
    'schema',
    'table',
    'column',
    'connectionString',
    'url',
    'dsn'
  ])('reports a parameter named %s', (name) => {
    // Arrange
    const source = `/** Runs. */\nexport function run(${name}: string): void {\n  void ${name}\n}\n`

    // Act
    const violations = scan(source, ['run'])

    // Assert
    expect(lines(violations)).toStrictEqual([`run(${name}): ${rule}`])
  })

  it('reports a name inside an array, a union, a nested object and an optional member', () => {
    // Arrange
    const source = [
      '/** The O. */',
      'export interface O {',
      '  /** The rows. */',
      '  rows?: readonly {\n    /** The column. */\n    column: string\n  }[]',
      '  /** The either. */',
      '  either: {\n    /** The table. */\n    table: string\n  } | {\n    /** The ok. */\n    ok: boolean\n  }',
      '}',
      '',
      '/** Runs. */',
      'export function run(options: O | undefined): void {',
      '  void options',
      '}'
    ].join('\n')

    // Act
    const violations = scan(source, ['O', 'run'])

    // Assert
    expect(lines(violations)).toStrictEqual([
      `run(options).rows.column: ${rule}`,
      `run(options).either.table: ${rule}`
    ])
  })

  it.each([
    ['Readonly<P>', 'run(params).where'],
    ['Partial<P>', 'run(params).where'],
    ['Pick<P, "where">', 'run(params).where'],
    ["Record<'where', string>", 'run(params).where'],
    ['Map<string, P>', 'run(params).where'],
    ['Promise<P>', 'run(params).where']
  ])('reports a name a generic or utility type carries: %s', (type, path) => {
    // Arrange
    const source = [
      '/** The P. */',
      'export interface P {',
      '  /** The filter. */',
      '  where: string',
      '}',
      '',
      '/** Runs. */',
      `export function run(params: ${type}): void {`,
      '  void params',
      '}'
    ].join('\n')

    // Act
    const violations = scan(source, ['P', 'run'])

    // Assert
    expect(lines(violations)).toStrictEqual([`${path}: ${rule}`])
  })

  it('reports a static method and a property holding a function, on a class', () => {
    // Arrange
    const source = [
      '/** The S. */',
      'export class S {',
      '  /** Runs. */',
      '  static run(sql: string): void {',
      '    void sql',
      '  }',
      '',
      '  /** Filters. */',
      '  readonly apply = (filter: string): void => {',
      '    void filter',
      '  }',
      '',
      '  /** Hidden. */',
      '  static #hidden(sql: string): void {',
      '    void sql',
      '  }',
      '',
      '  /** Kept. */',
      '  private static kept(sql: string): void {',
      '    S.#hidden(sql)',
      '  }',
      '}'
    ].join('\n')

    // Act
    const violations = scan(source, ['S'])

    // Assert
    expect(lines(violations)).toStrictEqual([`S.apply(filter): ${rule}`, `S.run(sql): ${rule}`])
  })

  it('reports a method and a property holding a function, on an exported object', () => {
    // Arrange
    const source = [
      '/** The o. */',
      'export const o = {',
      '  /** Runs. */',
      '  run(sql: string): void {',
      '    void sql',
      '  },',
      '  /** Filters. */',
      '  apply: (filter: string): void => {',
      '    void filter',
      '  },',
      '  /** The size. */',
      '  size: 1',
      '}'
    ].join('\n')

    // Act
    const violations = scan(source, ['o'])

    // Assert
    expect(lines(violations)).toStrictEqual([`o.run(sql): ${rule}`, `o.apply(filter): ${rule}`])
  })

  it('asks nothing of the members a value inherits from a built-in', () => {
    // Arrange: a string's `link(url)` is the language's, not the package's.
    const source = "/** The name. */\nexport const NAME = 'name'\n"

    // Act / Assert
    expect(scan(source, ['NAME'])).toStrictEqual([])
  })

  it('ends on a type that refers to itself', () => {
    // Arrange
    const source = [
      '/** The N. */',
      'export interface N {',
      '  /** The next. */',
      '  next: N | null',
      '}',
      '',
      '/** Runs. */',
      'export function run(node: N): void {',
      '  void node',
      '}'
    ].join('\n')

    // Act / Assert
    expect(scan(source, ['N', 'run'])).toStrictEqual([])
  })

  it('exempts the configuration entry points of the allowlist, and only those', () => {
    // Arrange
    const source = [
      '/** Configures. */',
      'export function postgresAdapter(options: {\n  /** The string. */\n  connectionString: string\n}): void {',
      '  void options',
      '}',
      '',
      '/** Runs. */',
      'export function other(options: {\n  /** The string. */\n  connectionString: string\n}): void {',
      '  void options',
      '}'
    ].join('\n')

    // Act
    const violations = scan(source, ['postgresAdapter', 'other'], ['postgresAdapter'])

    // Assert
    expect(lines(violations)).toStrictEqual([`other(options).connectionString: ${rule}`])
  })

  it('does not look inside a type a dependency declares', () => {
    // Arrange
    const source =
      '/** Runs. */\nexport function run(signal: AbortSignal): void {\n  void signal\n}\n'

    // Act / Assert
    expect(scan(source, ['run'])).toStrictEqual([])
  })

  it('asks nothing of an export that is a type or a value with no call signature', () => {
    // Arrange
    const source =
      '/** The a. */\nexport const a = { url: 1 }\n\n/** The T. */\nexport type T = { url: string }\n'

    // Act / Assert
    expect(
      scan(source.replace('{ url: string }', '{\n  /** The url. */\n  url: string\n}'), ['a', 'T'])
    ).toStrictEqual([])
  })
})

describe('checkReservedSubpaths', () => {
  it('reports a reserved subpath that is exported', () => {
    // Act
    const violations = checkReservedSubpaths({
      exports: { '.': {}, './mongodb': {}, './mysql': {} }
    })

    // Assert
    expect(violations.map(({ symbol }) => symbol)).toStrictEqual(['./mongodb', './mysql'])
  })

  it('passes a manifest that exports neither, or no exports at all', () => {
    // Act / Assert
    expect(checkReservedSubpaths({ exports: { '.': {}, './admin': {} } })).toStrictEqual([])
    expect(checkReservedSubpaths({})).toStrictEqual([])
  })
})

describe('checkTarballManifest', () => {
  /** A manifest that matches the specification. */
  const good = {
    dependencies: {},
    peerDependencies: { ...EXPECTED_PEERS },
    peerDependenciesMeta: Object.fromEntries(
      EXPECTED_OPTIONAL_PEERS.map((name) => [name, { optional: true }])
    )
  }

  /**
   * Copies the good manifest without one member.
   *
   * @param key - The member to leave out.
   * @returns The manifest.
   */
  function without(key: keyof typeof good): Partial<typeof good> {
    const copy: Partial<typeof good> = { ...good }
    Reflect.deleteProperty(copy, key)
    return copy
  }

  it('passes the manifest of the specification', () => {
    // Act / Assert
    expect(checkTarballManifest(good)).toStrictEqual([])
    expect(checkTarballManifest(without('dependencies'))).toStrictEqual([])
  })

  it('refuses a nest-core floor that admits a release with GHSA-f5r7-rg7p-wrrc', () => {
    // Act
    const violations = checkTarballManifest({
      ...good,
      peerDependencies: { ...EXPECTED_PEERS, '@bymax-one/nest-core': '^1.8.0' }
    })

    // Assert
    expect(lines(violations)).toStrictEqual([
      'peerDependencies.@bymax-one/nest-core: is ^1.8.0, expected ^1.8.3'
    ])
  })

  it('reports a dependency', () => {
    // Act
    const violations = checkTarballManifest({ ...good, dependencies: { leftpad: '1.0.0' } })

    // Assert
    expect(lines(violations)).toStrictEqual(['dependencies: is not empty: leftpad'])
  })

  it('reports a peer that differs in range, is missing or is not in the specification', () => {
    // Arrange
    const withoutPg = Object.fromEntries(
      Object.entries(good.peerDependencies).filter(([name]) => name !== 'pg')
    )
    const manifest = {
      ...good,
      peerDependencies: { ...withoutPg, rxjs: '^8.0.0', lodash: '^4.0.0' }
    }

    // Act
    const violations = checkTarballManifest(manifest)

    // Assert
    expect(lines(violations)).toStrictEqual([
      'peerDependencies.pg: is undefined, expected ^8.23.0',
      'peerDependencies.rxjs: is ^8.0.0, expected ^7.0.0',
      'peerDependencies.lodash: is not a peer of the specification'
    ])
  })

  it('reports an optional flag that is missing and one that is extra', () => {
    // Arrange
    const manifest = {
      ...good,
      peerDependenciesMeta: {
        '@prometheus-io/client': { optional: true },
        pg: { optional: true },
        rxjs: { optional: true }
      }
    }

    // Act
    const violations = checkTarballManifest(manifest)

    // Assert
    expect(lines(violations)).toStrictEqual([
      'peerDependenciesMeta.@bymax-one/nest-core: is not marked optional',
      'peerDependenciesMeta.rxjs: is marked optional but the specification requires it'
    ])
    expect(checkTarballManifest(without('peerDependenciesMeta'))).toHaveLength(3)
  })
})

describe('readPackedManifest', () => {
  it('reads the manifest from the tarball that pnpm pack makes', () => {
    // Arrange
    const root = tree({
      'package.json': JSON.stringify({
        name: 'surface-fixture',
        version: '1.0.0',
        dependencies: {},
        files: ['index.js']
      }),
      'index.js': 'module.exports = 1\n'
    })

    // Act
    const manifest = readPackedManifest(root)

    // Assert
    expect(manifest).toMatchObject({ name: 'surface-fixture', dependencies: {} })
  })

  it('fails when there is nothing to pack', () => {
    // Arrange
    const root = tree({})

    // Act / Assert
    expect(() => readPackedManifest(root)).toThrow(/pnpm pack failed/)
  })
})
