/**
 * Planted-violation tests for the driver-free gate.
 *
 * Layer: unit (gate script).
 * Goal: the static scan fails on a planted import of every rule and passes on a clean tree, the
 * dynamic proof fails on a built entry that imports `pg` and passes on one that imports nothing,
 * and the command refuses to run before `dist/` exists.
 * Mocks: none; the fixtures are real trees under `scripts/__fixtures__/driver-free/`.
 */
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  DRIVER_FREE_ENTRIES,
  proveLoadsWithoutDriver,
  run,
  scanImports
} from '../check-core-driver-free.mjs'

const FIXTURES = join(__dirname, '..', '__fixtures__', 'driver-free')

describe('check-core-driver-free static scan', () => {
  /**
   * Control: a clean tree.
   *
   * `pg` and `pg-*` under `postgres/`, the observability peers under `observability/`, `rxjs`
   * under `server/outage/`, and a comment or a string that only mentions a package, are not
   * violations: the scan reads specifiers, not text.
   */
  it('reports nothing on a clean tree', () => {
    // Arrange / Act
    const violations = scanImports(join(FIXTURES, 'clean'))

    // Assert
    expect(violations).toEqual([])
  })

  /**
   * Planted violations, one per rule.
   *
   * Each fixture imports a package where its rule forbids it; the scan must name the file, the
   * rule and the specifier. The cases cover `pg` as a static import, as a `pg-*` re-export, as a
   * dynamic `import()` and as a `require()` of a subpath, the two observability peers, `rxjs`
   * outside the outage directory, and the two engines the first version never imports.
   */
  it.each([
    ['bad-pg', 'server/x.ts', 'driver-outside-postgres', 'pg'],
    ['bad-pg-prefixed', 'admin/x.ts', 'driver-outside-postgres', 'pg-pool'],
    ['bad-pg-dynamic', 'testing/x.ts', 'driver-outside-postgres', 'pg'],
    ['bad-pg-require', 'shared/x.ts', 'driver-outside-postgres', 'pg/lib/client'],
    [
      'bad-nest-core',
      'server/x.ts',
      'observability-peer-outside-observability',
      '@bymax-one/nest-core'
    ],
    [
      'bad-prometheus',
      'admin/x.ts',
      'observability-peer-outside-observability',
      '@prometheus-io/client'
    ],
    ['bad-rxjs', 'server/x.ts', 'rxjs-outside-outage', 'rxjs/operators'],
    ['bad-mongodb', 'postgres/x.ts', 'driver-not-in-first-version', 'mongodb'],
    ['bad-mysql2', 'server/outage/x.ts', 'driver-not-in-first-version', 'mysql2/promise']
  ])('fails the %s fixture in %s with rule %s', (fixture, file, rule, specifier) => {
    // Arrange / Act
    const violations = scanImports(join(FIXTURES, fixture))

    // Assert
    expect(violations).toEqual([{ file, rule, specifier }])
  })
})

describe('check-core-driver-free dynamic proof', () => {
  /**
   * Control: entries that import nothing.
   *
   * Every driver-free entry loads by `import()` and by `require()` with `pg` unresolvable.
   */
  it('passes when no entry imports the driver', () => {
    // Arrange / Act
    const failures = proveLoadsWithoutDriver(join(FIXTURES, 'clean-dist'))

    // Assert
    expect(failures).toEqual([])
  })

  /**
   * Planted violation: a built entry imports `pg` at load.
   *
   * With the resolution hook, the load fails exactly as it would without the driver installed;
   * both loading modes must report it, and only for the offending entry.
   */
  it('fails, by import and by require, on an entry that imports pg at load', () => {
    // Arrange / Act
    const failures = proveLoadsWithoutDriver(join(FIXTURES, 'loads-pg-dist'))

    // Assert
    expect(failures.map(({ entry, mode }) => `${entry}:${mode}`).sort()).toEqual([
      'server:import',
      'server:require'
    ])
    expect(failures.every(({ message }) => message.includes("Cannot find module 'pg'"))).toBe(true)
  })

  /**
   * A missing built entry.
   *
   * An entry that was not built cannot be proved to load, so it fails in both modes rather than
   * passing silently.
   */
  it('fails both modes on an entry that was not built', () => {
    // Arrange / Act
    const failures = proveLoadsWithoutDriver(join(FIXTURES, 'clean-dist'), ['absent'])

    // Assert
    expect(failures).toEqual([
      { entry: 'absent', mode: 'import', message: 'the built entry is missing' },
      { entry: 'absent', mode: 'require', message: 'the built entry is missing' }
    ])
  })

  /**
   * The entry list.
   *
   * The proof covers the five driver-free entries and never `./postgres`, which imports the
   * driver by design.
   */
  it('covers the five driver-free entries and not postgres', () => {
    // Arrange / Act / Assert
    expect([...DRIVER_FREE_ENTRIES]).toEqual([
      'server',
      'admin',
      'observability',
      'testing',
      'shared'
    ])
  })
})

describe('check-core-driver-free command', () => {
  let root = ''

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'driver-free-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    jest.restoreAllMocks()
  })

  /**
   * Missing build.
   *
   * Without `dist/` the dynamic proof cannot run; the command says so and exits 2 instead of
   * passing on the static scan alone.
   */
  it('refuses to run before dist exists', () => {
    // Arrange
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)

    // Act
    const code = run(root)

    // Assert
    expect(code).toBe(2)
    expect(error).toHaveBeenCalledWith(expect.stringContaining('pnpm build'))
  })

  /**
   * A clean repository.
   *
   * A clean source tree and driver-free built entries exit 0 and print nothing.
   */
  it('exits 0 on a clean source tree and clean built entries', () => {
    // Arrange
    cpSync(join(FIXTURES, 'clean'), join(root, 'src'), { recursive: true })
    cpSync(join(FIXTURES, 'clean-dist'), join(root, 'dist'), { recursive: true })
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)

    // Act
    const code = run(root)

    // Assert
    expect(code).toBe(0)
    expect(error).not.toHaveBeenCalled()
  })

  /**
   * Planted violations through the command.
   *
   * A planted import in `src/` and a planted load in `dist/` each exit 1 and are printed with
   * their file and rule.
   */
  it('exits 1 and prints each static and dynamic violation', () => {
    // Arrange
    cpSync(join(FIXTURES, 'bad-pg'), join(root, 'src'), { recursive: true })
    cpSync(join(FIXTURES, 'loads-pg-dist'), join(root, 'dist'), { recursive: true })
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)

    // Act
    const code = run(root)

    // Assert
    expect(code).toBe(1)
    expect(error).toHaveBeenCalledWith("src/server/x.ts: imports 'pg' (driver-outside-postgres)")
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('dist/server/index.mjs: import failed without the driver')
    )
  })
})
