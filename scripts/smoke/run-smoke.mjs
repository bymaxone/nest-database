/**
 * Dogfood smoke test: the packed tarball, installed the way a consumer installs it.
 *
 * The package is packed, then installed together with its peers into two scratch projects under
 * the system temporary directory: one with `pg` and one without it. In each, an ECMAScript-module
 * consumer `import`s the six subpaths and a CommonJS consumer `require()`s the same `index.mjs`
 * files (Node.js 26 loads an ECMAScript module through `require()`; the package ships no CommonJS
 * file). Both boot a Nest application with the core and the admin module, and, without `pg`, prove
 * that a missing driver is reported as `database.driver_missing`.
 *
 * The consumers use only the public package specifiers, never `src/` or `dist/` paths. Both
 * projects are removed afterwards, whatever the outcome.
 *
 * Usage: `node scripts/smoke/run-smoke.mjs`. Exits non-zero on any failure, printing its output.
 * When `PACKAGE_TARBALL` names a file, that file is installed instead of a fresh `pnpm pack`, so the
 * test sees the artifact that ships; the file is never removed.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SMOKE_DIRECTORY = fileURLToPath(new URL('.', import.meta.url))
const CONSUMERS = Object.freeze(['esm-consumer.mjs', 'cjs-consumer.cjs'])
const NO_DRIVER_ARGUMENT = 'SMOKE_EXPECT_NO_DRIVER=1'

/** The required peers, at the floor of the supported range. */
export const REQUIRED_PEERS = Object.freeze({
  '@nestjs/common': '12.6.0',
  '@nestjs/core': '12.6.0',
  'reflect-metadata': '0.2.0',
  rxjs: '7.8.2'
})

/** The optional peers, at the floor of the supported range; `pg` is the driver. */
export const OPTIONAL_PEERS = Object.freeze({
  '@bymax-one/nest-core': '1.8.3',
  '@prometheus-io/client': '0.16.1'
})

/** The driver peer, at the floor of the supported range. */
export const DRIVER_PEER = Object.freeze({ pg: '8.23.0' })

/**
 * Runs a command and returns its output, or throws an error that carries the output.
 *
 * @param {string} command - The executable.
 * @param {readonly string[]} args - Its arguments.
 * @param {string} cwd - The working directory.
 * @returns {string} The standard output.
 */
export function run(command, args, cwd) {
  try {
    return execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' })
  } catch (error) {
    const output = [error.stdout, error.stderr].filter(Boolean).join('\n')
    throw new Error(`${command} ${args.join(' ')} failed:\n${output}`, { cause: error })
  }
}

/**
 * Builds the manifest of a scratch project.
 *
 * @param {string} name - The project name.
 * @param {string} tarball - The absolute path of the packed tarball.
 * @param {boolean} hasDriver - Whether `pg` is a dependency.
 * @returns {object} The `package.json` content.
 */
export function scratchManifest(name, tarball, hasDriver) {
  return {
    name,
    private: true,
    type: 'module',
    dependencies: {
      '@bymax-one/nest-database': `file:${tarball}`,
      ...REQUIRED_PEERS,
      ...OPTIONAL_PEERS,
      ...(hasDriver ? DRIVER_PEER : {})
    }
  }
}

/**
 * Creates a scratch project, installs the tarball and its peers, and runs both consumers.
 *
 * @param {string} parent - The directory the project is created in.
 * @param {string} tarball - The absolute path of the packed tarball.
 * @param {boolean} hasDriver - Whether `pg` is installed.
 * @returns {string[]} The consumers' output lines.
 */
export function runScratchProject(parent, tarball, hasDriver) {
  const name = hasDriver ? 'smoke-full' : 'smoke-no-driver'
  const directory = join(parent, name)
  mkdirSync(directory)
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify(scratchManifest(name, tarball, hasDriver), null, 2)
  )
  run('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline'], directory)
  const lines = []
  for (const consumer of CONSUMERS) {
    copyFileSync(join(SMOKE_DIRECTORY, consumer), join(directory, consumer))
    const args = hasDriver ? [consumer] : [consumer, NO_DRIVER_ARGUMENT]
    lines.push(`[${name}] ${run('node', args, directory).trim()}`)
  }
  return lines
}

/**
 * Packs the package into a directory.
 *
 * @param {string} root - The repository root.
 * @param {string} destination - The directory that receives the tarball.
 * @returns {string} The absolute path of the tarball.
 */
export function packTarball(root, destination) {
  run('pnpm', ['pack', '--pack-destination', destination], root)
  const tarballs = readdirSync(destination).filter((file) => file.endsWith('.tgz'))
  if (tarballs.length !== 1) {
    throw new Error(`expected one tarball in ${destination}, found ${String(tarballs.length)}`)
  }
  return join(destination, basename(tarballs[0]))
}

/**
 * Runs the whole smoke test and removes its scratch directory.
 *
 * @param {string} root - The repository root.
 * @returns {string[]} The consumers' output lines.
 */
export function runSmoke(root) {
  const scratch = mkdtempSync(join(tmpdir(), 'nest-database-smoke-'))
  try {
    const given = process.env.PACKAGE_TARBALL
    const tarball =
      given === undefined || given === '' ? packTarball(root, scratch) : resolve(given)
    return [true, false].flatMap((hasDriver) => runScratchProject(scratch, tarball, hasDriver))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Command-line entry.
 *
 * @returns {number} The process exit code.
 */
export function main() {
  try {
    for (const line of runSmoke(resolve(SMOKE_DIRECTORY, '..', '..'))) {
      console.log(line)
    }
    return 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 1
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
