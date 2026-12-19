/**
 * Manifest tests for `package.json`.
 *
 * Layer: unit (repository contract).
 * Goal: the manifest keeps the shape the specification and the owner's ECMAScript-modules-only
 * answer fix: module type, one `{ types, default }` entry per subpath, no CommonJS fields, an empty
 * `dependencies`, the peers and their optional flags, the platform line and the Jest invocation.
 * Mocks: none; the file is read from the repository root.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(__dirname, '..', '..')

/** The Jest invocation every test script uses; NestJS 12 ships ECMAScript modules only. */
const JEST_INVOCATION =
  'node --experimental-vm-modules --disable-warning=ExperimentalWarning node_modules/jest/bin/jest.js'

const SUBPATH_DIRECTORIES = {
  '.': 'server',
  './admin': 'admin',
  './observability': 'observability',
  './postgres': 'postgres',
  './testing': 'testing',
  './shared': 'shared'
} as const

interface Manifest {
  type?: string
  main?: unknown
  module?: unknown
  typesVersions?: unknown
  types?: string
  sideEffects?: boolean
  files?: string[]
  exports?: Record<string, unknown>
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, { optional?: boolean }>
  engines?: Record<string, string>
  packageManager?: string
  scripts?: Record<string, string>
}

/** Reads and parses a JSON file of the repository root. */
function readJson(name: string): unknown {
  return JSON.parse(readFileSync(join(ROOT, name), 'utf8'))
}

describe('package.json', () => {
  const manifest = readJson('package.json') as Manifest

  /**
   * Module format.
   *
   * The package is ECMAScript modules only (the owner's answer to Q18): the module type is set and
   * no CommonJS-era field exists.
   */
  it('is an ECMAScript-modules-only package with no main, module or typesVersions', () => {
    // Arrange / Act
    const hasLegacyField = 'main' in manifest || 'module' in manifest || 'typesVersions' in manifest

    // Assert
    expect(manifest.type).toBe('module')
    expect(hasLegacyField).toBe(false)
  })

  /**
   * Exports map.
   *
   * Exactly the six subpaths and `./package.json`; each subpath is `{ types, default }` and
   * nothing else, so there is no `import` or `require` condition.
   */
  it('maps each subpath to exactly a types and a default condition', () => {
    // Arrange
    const exportsMap = manifest.exports ?? {}

    // Act
    const keys = Object.keys(exportsMap)

    // Assert
    expect(keys).toEqual([...Object.keys(SUBPATH_DIRECTORIES), './package.json'])
    for (const [subpath, directory] of Object.entries(SUBPATH_DIRECTORIES)) {
      expect(exportsMap[subpath]).toStrictEqual({
        types: `./dist/${directory}/index.d.ts`,
        default: `./dist/${directory}/index.mjs`
      })
    }
    expect(exportsMap['./package.json']).toBe('./package.json')
  })

  /**
   * Reserved subpaths.
   *
   * `./mongodb` and `./mysql` are reserved and must not be exported in the first version.
   */
  it('exports neither reserved subpath', () => {
    // Arrange / Act
    const keys = Object.keys(manifest.exports ?? {})

    // Assert
    expect(keys).not.toContain('./mongodb')
    expect(keys).not.toContain('./mysql')
  })

  /**
   * Top-level fields.
   *
   * Types point at the core entry, the package has no side effects and only the build and the
   * four documents are published.
   */
  it('points types at the core entry, declares no side effects and lists the published files', () => {
    // Arrange / Act / Assert
    expect(manifest.types).toBe('./dist/server/index.d.ts')
    expect(manifest.sideEffects).toBe(false)
    expect(manifest.files).toEqual(['dist', 'LICENSE', 'README.md', 'CHANGELOG.md'])
  })

  /**
   * Zero runtime dependencies.
   *
   * Everything is a peer or a `node:` builtin, for the life of the package.
   */
  it('has an empty dependencies object', () => {
    // Arrange / Act / Assert
    expect(manifest.dependencies).toStrictEqual({})
  })

  /**
   * Peers.
   *
   * The ranges of the platform line, with the three optional peers marked optional and the
   * NestJS, reflect-metadata and rxjs peers required.
   */
  it('declares the peers of the platform line with the drivers and observability peers optional', () => {
    // Arrange / Act / Assert
    expect(manifest.peerDependencies).toStrictEqual({
      '@bymax-one/nest-core': '^1.8.3',
      '@nestjs/common': '^12.6.0',
      '@nestjs/core': '^12.6.0',
      '@prometheus-io/client': '^0.16.1',
      pg: '^8.23.0',
      'reflect-metadata': '^0.2.0',
      rxjs: '^7.0.0'
    })
    expect(manifest.peerDependenciesMeta).toStrictEqual({
      '@bymax-one/nest-core': { optional: true },
      '@prometheus-io/client': { optional: true },
      pg: { optional: true }
    })
  })

  /**
   * Platform line.
   *
   * The Node.js floor and the package manager are the ones the specification fixes.
   */
  it('requires Node.js 26 and pins pnpm 12.28.0', () => {
    // Arrange / Act / Assert
    expect(manifest.engines).toStrictEqual({ node: '>=26.0.0' })
    expect(manifest.packageManager).toBe('pnpm@12.28.0')
  })

  /**
   * Jest invocation.
   *
   * Every script that starts Jest uses the experimental-vm-modules invocation, because NestJS 12
   * ships ECMAScript modules only.
   */
  it('starts Jest through the experimental-vm-modules invocation in every test script', () => {
    // Arrange
    const scripts = manifest.scripts ?? {}

    // Act / Assert
    expect(scripts.test).toBe(JEST_INVOCATION)
    expect(scripts['test:cov']).toBe(`${JEST_INVOCATION} --coverage`)
    expect(scripts['test:e2e']).toBe(`${JEST_INVOCATION} --config jest.e2e.config.ts --runInBand`)
  })

  /**
   * Stryker runner.
   *
   * The Jest runner Stryker starts needs the same Node.js flags.
   */
  it('gives the Stryker test runner the experimental-vm-modules flags', () => {
    // Arrange
    const stryker = readJson('stryker.config.json') as { testRunnerNodeArgs?: string[] }

    // Act / Assert
    expect(stryker.testRunnerNodeArgs).toEqual([
      '--experimental-vm-modules',
      '--disable-warning=ExperimentalWarning'
    ])
  })
})
