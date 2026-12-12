/**
 * Driver-free gate: the core is engine-neutral and loads without a database driver.
 *
 * Two checks. The static scan reads every import specifier under `src/` and fails when a driver
 * or an optional peer is imported outside the directory that owns it. The dynamic proof loads the
 * built `.`, `./admin`, `./observability`, `./testing` and `./shared` entries, once by `import()`
 * and once by `require()` (Node.js 26 loads the same `.mjs` file in both cases), with `pg` made
 * unresolvable, and fails when any load throws.
 *
 * Usage: `node scripts/check-core-driver-free.mjs [rootDir]`. Exits non-zero on a violation, and
 * refuses to run the dynamic proof until `dist/` exists.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import ts from 'typescript'

const HOOKS_FILE = fileURLToPath(new URL('driver-free-hooks.mjs', import.meta.url))

/** The built entries that must load without the driver; `./postgres` is the one that may not. */
export const DRIVER_FREE_ENTRIES = Object.freeze([
  'server',
  'admin',
  'observability',
  'testing',
  'shared'
])

/**
 * Import rules. A rule matches a specifier equal to one of its packages, under one of them as a
 * subpath, or (for `prefixes`) starting with a prefix. `allowedUnder` lists the directories,
 * relative to the scanned root, where the import is permitted; empty means nowhere.
 */
const RULES = Object.freeze([
  {
    id: 'driver-outside-postgres',
    packages: ['pg'],
    prefixes: ['pg-'],
    allowedUnder: ['postgres']
  },
  {
    id: 'observability-peer-outside-observability',
    packages: ['@bymax-one/nest-core', '@prometheus-io/client'],
    prefixes: [],
    allowedUnder: ['observability']
  },
  {
    id: 'rxjs-outside-outage',
    packages: ['rxjs'],
    prefixes: [],
    allowedUnder: ['server/outage']
  },
  {
    id: 'driver-not-in-first-version',
    packages: ['mongodb', 'mysql2'],
    prefixes: [],
    allowedUnder: []
  }
])

/**
 * Tells whether a specifier names a rule's package or one of its subpaths.
 *
 * @param {string} specifier - The import specifier.
 * @param {{ packages: string[], prefixes: string[] }} rule - The rule to match.
 * @returns {boolean} True when the specifier belongs to the rule.
 */
function matchesRule(specifier, rule) {
  return (
    rule.packages.some((name) => specifier === name || specifier.startsWith(`${name}/`)) ||
    rule.prefixes.some((prefix) => specifier.startsWith(prefix))
  )
}

/**
 * Tells whether a posix-style relative path lies under a directory.
 *
 * @param {string} path - The file path relative to the scanned root.
 * @param {string} directory - A directory relative to the scanned root.
 * @returns {boolean} True when the file is inside the directory.
 */
function isUnder(path, directory) {
  return path.startsWith(`${directory}/`)
}

/**
 * Lists the TypeScript files under a directory, recursively.
 *
 * @param {string} dir - The directory to walk.
 * @returns {string[]} File paths.
 */
function listTypeScriptFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return listTypeScriptFiles(path)
    }
    return entry.name.endsWith('.ts') ? [path] : []
  })
}

/**
 * Scans a source tree for imports that break the engine-neutrality rules.
 *
 * The specifiers come from the TypeScript scanner, so a string or a comment that merely mentions
 * a package name is not an import, and a subpath such as `pg/lib/x` is matched as its package.
 * Import, export-from, dynamic `import()` and `require()` calls with a string literal are read;
 * specs are scanned too.
 *
 * @param {string} rootDir - The directory whose children are the subpath directories.
 * @returns {{ file: string, rule: string, specifier: string }[]} One entry per violation, with
 *   the file path relative to `rootDir`, in posix form.
 */
export function scanImports(rootDir) {
  return listTypeScriptFiles(rootDir).flatMap((absolute) => {
    const file = relative(rootDir, absolute).split(sep).join('/')
    const { importedFiles } = ts.preProcessFile(readFileSync(absolute, 'utf8'), true, true)
    return importedFiles.flatMap(({ fileName: specifier }) =>
      RULES.filter(
        (rule) =>
          matchesRule(specifier, rule) &&
          !rule.allowedUnder.some((directory) => isUnder(file, directory))
      ).map((rule) => ({ file, rule: rule.id, specifier }))
    )
  })
}

/**
 * Loads one built entry in a child process with the driver hidden.
 *
 * @param {string} entryFile - Path of the built `index.mjs`.
 * @param {'import' | 'require'} mode - How the entry is loaded.
 * @returns {string | null} The first line of the error when the load fails, otherwise null.
 */
function loadInChild(entryFile, mode) {
  const absoluteFile = resolve(entryFile)
  const code =
    mode === 'import'
      ? 'await import(process.env.DRIVER_FREE_ENTRY_URL)'
      : 'require(process.env.DRIVER_FREE_ENTRY_FILE)'
  const args = ['--import', pathToFileURL(HOOKS_FILE).href]
  if (mode === 'import') {
    args.push('--input-type=module')
  }
  const result = spawnSync(process.execPath, [...args, '--eval', code], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DRIVER_FREE_ENTRY_URL: pathToFileURL(absoluteFile).href,
      DRIVER_FREE_ENTRY_FILE: absoluteFile
    }
  })
  if (result.status === 0) {
    return null
  }
  const lines = `${result.stderr}${result.error?.message ?? ''}`.split('\n')
  return lines.find((line) => /^\w*Error\b/.test(line)) ?? lines[0] ?? 'the load failed'
}

/**
 * Loads each driver-free built entry by `import()` and by `require()` with `pg` unresolvable.
 *
 * @param {string} distDir - The build output directory.
 * @param {readonly string[]} [entries] - The directories under `distDir` to load.
 * @returns {{ entry: string, mode: string, message: string }[]} One entry per failed load; a
 *   missing bundle fails both modes.
 */
export function proveLoadsWithoutDriver(distDir, entries = DRIVER_FREE_ENTRIES) {
  return entries.flatMap((entry) =>
    ['import', 'require'].flatMap((mode) => {
      const file = join(distDir, entry, 'index.mjs')
      const message = existsSync(file) ? loadInChild(file, mode) : 'the built entry is missing'
      return message === null ? [] : [{ entry, mode, message }]
    })
  )
}

/**
 * Runs both checks on a repository root and prints each violation.
 *
 * @param {string} rootDir - The repository root.
 * @returns {number} 0 when both pass, 1 on a violation, 2 when `dist/` has not been built.
 */
export function run(rootDir) {
  const distDir = join(rootDir, 'dist')
  if (!existsSync(distDir)) {
    console.error('dist/ is missing: run `pnpm build` before check:core-driver-free')
    return 2
  }
  const imports = scanImports(join(rootDir, 'src'))
  for (const { file, rule, specifier } of imports) {
    console.error(`src/${file}: imports '${specifier}' (${rule})`)
  }
  const loads = proveLoadsWithoutDriver(distDir)
  for (const { entry, mode, message } of loads) {
    console.error(`dist/${entry}/index.mjs: ${mode} failed without the driver: ${message}`)
  }
  return imports.length === 0 && loads.length === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv[2] ?? '.')
}
