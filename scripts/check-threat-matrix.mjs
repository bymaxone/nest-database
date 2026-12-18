/**
 * Threat-matrix gate: every threat of the specification has a test that fails when its mitigation
 * is taken away.
 *
 * The matrix is `test/security/threat-matrix.ts`: twenty-one entries, T1 to T21, each naming the test
 * that proves a mitigation and a removal patch (a file, an exact text that occurs once, and its
 * replacement). The matrix stays TypeScript, with no syntax Node does not strip, and this script
 * imports it directly, so there is no second copy to drift; a spec in `test/security/` checks the
 * same matrix against the specification's table and against the sources.
 *
 * For each entry the gate:
 *
 * 1. runs the named test on the repository and requires it to pass, and to be the only match;
 * 2. copies the repository into the system's temporary directory (`node_modules` is a link to the
 *    repository's, the `.git` directory and build output are left out), applies the patch there
 *    after proving its text occurs exactly once, and runs the same test with type diagnostics off,
 *    so the failure comes from behaviour and not from the compiler;
 * 3. requires that run to fail at the test, and not at loading the suite;
 * 4. removes the copy, whatever happened.
 *
 * A first `SIGINT` or `SIGTERM` stops the gate once the entry in progress is done, so that entry
 * still removes its copy, and the run fails; a second one ends the process at once.
 *
 * The working tree is never written. A test that survives the removal of its mitigation is too
 * weak, and the fix is a stronger test, never a different patch.
 *
 * Usage: `node scripts/check-threat-matrix.mjs [rootDir] [--only T1,T7]`. Exits non-zero when any
 * entry fails.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The threat ids of the specification, in order. */
export const THREAT_IDS = Object.freeze(Array.from({ length: 21 }, (_, index) => `T${index + 1}`))

/** The matrix, relative to the repository root. */
export const MATRIX_FILE = join('test', 'security', 'threat-matrix.ts')

/** The top-level entries of the repository that the temporary copy leaves out. */
const EXCLUDED_ROOT_ENTRIES = Object.freeze([
  'node_modules',
  '.git',
  '.claude',
  '.husky',
  'dist',
  'coverage',
  'reports',
  '.stryker-tmp'
])

/** The configuration the mutated run uses: the unit configuration without type diagnostics. */
const MUTATED_CONFIG_FILE = 'jest.threats.config.ts'

/** The text of {@link MUTATED_CONFIG_FILE}. */
const MUTATED_CONFIG = `import base from './jest.config.ts'

export default {
  ...base,
  transform: {
    '^.+\\\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.jest.json', diagnostics: false }]
  }
}
`

/** How long one Jest run may take, in milliseconds. */
const JEST_TIMEOUT_MS = 300_000

/**
 * Escapes a text so that `--testNamePattern` matches it literally.
 *
 * @param {string} text - A test name.
 * @returns {string} The text with every regular-expression metacharacter escaped.
 */
export function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Counts how often a text occurs in another, without overlaps.
 *
 * @param {string} source - The text to search.
 * @param {string} find - The text to look for; never empty.
 * @returns {number} The number of occurrences.
 */
export function countOccurrences(source, find) {
  let count = 0
  let from = source.indexOf(find)
  while (from !== -1) {
    count += 1
    from = source.indexOf(find, from + find.length)
  }
  return count
}

/**
 * Applies a removal patch to a source text.
 *
 * @param {string} source - The file's text.
 * @param {{ find: string, replace: string }} removal - The exact text and its replacement.
 * @returns {string} The patched text.
 * @throws {Error} When `find` is empty, does not occur exactly once, or equals `replace`.
 */
export function applyRemoval(source, { find, replace }) {
  if (find === '') {
    throw new Error('the text to find is empty')
  }
  if (find === replace) {
    throw new Error('the replacement equals the text to find')
  }
  const occurrences = countOccurrences(source, find)
  if (occurrences !== 1) {
    throw new Error(`the text to find occurs ${String(occurrences)} times, not once`)
  }
  return source.replace(find, () => replace)
}

/**
 * Checks the shape of the matrix.
 *
 * @param {unknown} entries - What the matrix module exports.
 * @returns {string[]} One sentence per problem; empty when the matrix is well formed.
 */
export function validateMatrix(entries) {
  if (!Array.isArray(entries)) {
    return ['the matrix is not an array']
  }
  const problems = []
  if (entries.length !== THREAT_IDS.length) {
    problems.push(`expected ${String(THREAT_IDS.length)} entries, found ${String(entries.length)}`)
  }
  const ids = entries.map((entry) => entry?.id)
  for (const id of new Set(ids.filter((id, index) => ids.indexOf(id) !== index))) {
    problems.push(`the id ${String(id)} is repeated`)
  }
  for (const id of THREAT_IDS.filter((expected) => !ids.includes(expected))) {
    problems.push(`${id} is missing`)
  }
  for (const entry of entries) {
    const fields = [
      ['title', entry?.title],
      ['testFile', entry?.testFile],
      ['testName', entry?.testName],
      ['removal.file', entry?.removal?.file],
      ['removal.find', entry?.removal?.find]
    ]
    for (const [name, value] of fields) {
      if (typeof value !== 'string' || value === '') {
        problems.push(`${String(entry?.id)} has no ${name}`)
      }
    }
    if (typeof entry?.removal?.replace !== 'string') {
      problems.push(`${String(entry?.id)} has no removal.replace`)
    }
  }
  return problems
}

/**
 * Builds the arguments of one Jest run through the invocation the repository requires.
 *
 * @param {{ testFile: string, testName: string, configFile?: string, outputFile: string }} run -
 *   The suite, the exact full name of the test, an optional configuration and where to write the
 *   JSON report.
 * @returns {string[]} The arguments after `node`.
 */
export function jestArguments({ testFile, testName, configFile, outputFile }) {
  return [
    '--experimental-vm-modules',
    '--disable-warning=ExperimentalWarning',
    join('node_modules', 'jest', 'bin', 'jest.js'),
    ...(configFile === undefined ? [] : ['--config', configFile]),
    testFile,
    '--testNamePattern',
    `^${escapeRegExp(testName)}$`,
    '--json',
    `--outputFile=${outputFile}`
  ]
}

/**
 * Runs Jest on one test and reads its report.
 *
 * @param {{ cwd: string, testFile: string, testName: string, configFile?: string }} run - Where and
 *   what to run.
 * @returns {{ status: number | null, report: { numPassedTests: number, numFailedTests: number,
 *   numFailedTestSuites: number } | null }} The exit status and the report, `null` when Jest wrote
 *   none.
 */
export function runJest({ cwd, testFile, testName, configFile }) {
  const scratch = mkdtempSync(join(tmpdir(), 'threat-report-'))
  const outputFile = join(scratch, 'report.json')
  try {
    const { status } = spawnSync(
      process.execPath,
      jestArguments({ testFile, testName, configFile, outputFile }),
      { cwd, stdio: 'ignore', timeout: JEST_TIMEOUT_MS }
    )
    let report = null
    try {
      report = JSON.parse(readFileSync(outputFile, 'utf8'))
    } catch {
      report = null
    }
    return { status, report }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Copies the repository for one patch.
 *
 * @param {string} root - The repository root.
 * @param {string} destination - An existing, empty directory.
 */
export function copyRepository(root, destination) {
  cpSync(root, destination, {
    recursive: true,
    filter: (source) => {
      const [first] = relative(root, source).split(sep)
      return first === undefined || !EXCLUDED_ROOT_ENTRIES.includes(first)
    }
  })
  symlinkSync(join(root, 'node_modules'), join(destination, 'node_modules'), 'dir')
}

/**
 * What a Jest report says about a run that selected one test.
 *
 * @param {{ status: number | null, report: object | null }} result - A run.
 * @returns {'passed' | 'failed' | 'suite_error' | 'none'} `passed` when the one test passed,
 *   `failed` when it failed, `suite_error` when a suite failed to run, `none` when no test ran.
 */
export function outcomeOf({ report }) {
  if (report === null) {
    return 'suite_error'
  }
  if (report.numFailedTests > 0) {
    return 'failed'
  }
  if (report.numFailedTestSuites > 0) {
    return 'suite_error'
  }
  return report.numPassedTests === 1 ? 'passed' : 'none'
}

/**
 * Proves one entry: the test passes as it is and fails without its mitigation.
 *
 * @param {{ id: string, testFile: string, testName: string, removal: { file: string, find:
 *   string, replace: string } }} entry - The matrix entry.
 * @param {string} root - The repository root.
 * @param {{ run: typeof runJest, copy: typeof copyRepository }} [deps] - The effects, replaceable
 *   in a test.
 * @returns {{ id: string, isProven: boolean, detail: string }} The verdict and one sentence.
 */
export function proveEntry(entry, root, deps = { run: runJest, copy: copyRepository }) {
  const { id, testFile, testName, removal } = entry
  const asIs = outcomeOf(deps.run({ cwd: root, testFile, testName }))
  if (asIs !== 'passed') {
    return { id, isProven: false, detail: `the named test does not pass as it is (${asIs})` }
  }
  const scratch = mkdtempSync(join(tmpdir(), 'threat-copy-'))
  try {
    deps.copy(root, scratch)
    const target = join(scratch, removal.file)
    writeFileSync(target, applyRemoval(readFileSync(target, 'utf8'), removal))
    writeFileSync(join(scratch, MUTATED_CONFIG_FILE), MUTATED_CONFIG)
    const without = outcomeOf(
      deps.run({ cwd: scratch, testFile, testName, configFile: MUTATED_CONFIG_FILE })
    )
    if (without === 'failed') {
      return { id, isProven: true, detail: `fails without the mitigation in ${removal.file}` }
    }
    return {
      id,
      isProven: false,
      detail:
        without === 'passed'
          ? `STILL PASSES without the mitigation in ${removal.file}`
          : `the patch broke the suite instead of the test (${without})`
    }
  } catch (error) {
    return { id, isProven: false, detail: `the patch could not be applied: ${error.message}` }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Checks the ids a partial run asks for.
 *
 * @param {readonly object[]} entries - The matrix.
 * @param {readonly string[] | undefined} only - The ids asked for; `undefined` asks for all.
 * @returns {string[]} One sentence per problem: a selection that names no threat, and the ids the
 *   matrix does not hold. A partial run that proves nothing must not read as a success.
 */
export function selectionProblems(entries, only) {
  if (only === undefined) {
    return []
  }
  const ids = only.filter((id) => id !== '')
  const known = new Set(entries.map(({ id }) => id))
  const unknown = ids.filter((id) => !known.has(id))
  return [
    ...(ids.length === 0 ? ['--only names no threat'] : []),
    ...(unknown.length === 0 ? [] : [`--only names unknown threat(s): ${unknown.join(', ')}`])
  ]
}

/** Lets a pending signal handler run between two entries. */
function nextTurn() {
  return new Promise((resolveTurn) => {
    setImmediate(resolveTurn)
  })
}

/**
 * Proves every entry of a matrix, one at a time.
 *
 * @param {readonly object[]} entries - The matrix.
 * @param {string} root - The repository root.
 * @param {{ only?: readonly string[], prove?: typeof proveEntry, shouldStop?: () => boolean,
 *   yieldTurn?: () => Promise<void> }} [options] - A subset of ids, the function that proves one
 *   entry, whether a signal asked the run to stop, and the pause before each entry in which a
 *   signal handler can run.
 * @returns {Promise<{ id: string, isProven: boolean, detail: string }[]>} One verdict per entry; a
 *   malformed matrix or selection yields one verdict that names every problem, and a stop yields a
 *   failing verdict in place of the entries not proven.
 */
export async function proveMatrix(
  entries,
  root,
  { only, prove = proveEntry, shouldStop = () => false, yieldTurn = nextTurn } = {}
) {
  const problems = validateMatrix(entries)
  if (problems.length > 0) {
    return [{ id: 'matrix', isProven: false, detail: problems.join('; ') }]
  }
  const selection = selectionProblems(entries, only)
  if (selection.length > 0) {
    return [{ id: 'only', isProven: false, detail: selection.join('; ') }]
  }
  const verdicts = []
  for (const entry of entries.filter(({ id }) => only === undefined || only.includes(id))) {
    await yieldTurn()
    if (shouldStop()) {
      verdicts.push({ id: 'stop', isProven: false, detail: `interrupted before ${entry.id}` })
      break
    }
    verdicts.push(prove(entry, root))
  }
  return verdicts
}

/**
 * Loads the matrix of a repository.
 *
 * @param {string} root - The repository root.
 * @returns {Promise<readonly object[]>} The exported matrix.
 */
export async function loadMatrix(root) {
  const module = await import(pathToFileURL(join(root, MATRIX_FILE)).href)
  return module.THREAT_MATRIX
}

/**
 * Runs the gate and prints one line per threat.
 *
 * @param {string} rootDir - The repository root.
 * @param {readonly string[]} [only] - Prove only these ids.
 * @param {() => boolean} [shouldStop] - Whether a signal asked the run to stop.
 * @returns {Promise<number>} 0 when every entry is proven, 1 otherwise.
 */
export async function run(rootDir, only, shouldStop = () => false) {
  const root = resolve(rootDir)
  const verdicts = await proveMatrix(await loadMatrix(root), root, { only, shouldStop })
  for (const { id, isProven, detail } of verdicts) {
    console.log(`${id.padEnd(4)} ${isProven ? 'ok  ' : 'FAIL'} ${detail}`)
  }
  const failed = verdicts.filter(({ isProven }) => !isProven).length
  console.log(
    `check-threat-matrix: ${String(verdicts.length - failed)} of ${String(verdicts.length)} threat(s) proven`
  )
  return failed === 0 ? 0 : 1
}

/**
 * Reads the command line: the repository root, and the ids after `--only`.
 *
 * @param {readonly string[]} args - The arguments after the script's path.
 * @returns {{ rootDir: string, only: string[] | undefined }} The root, `.` when none is given, and
 *   the ids asked for, `undefined` without `--only`.
 */
export function parseArguments(args) {
  const onlyIndex = args.indexOf('--only')
  const only = onlyIndex === -1 ? undefined : (args[onlyIndex + 1] ?? '').split(',')
  const positional = args.filter(
    (arg, index) => !arg.startsWith('--') && (onlyIndex === -1 || index !== onlyIndex + 1)
  )
  return { rootDir: positional[0] ?? '.', only }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { rootDir, only } = parseArguments(process.argv.slice(2))
  let isInterrupted = false
  const interrupt = () => {
    isInterrupted = true
  }
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  run(rootDir, only, () => isInterrupted).then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      console.error(error)
      process.exitCode = 1
    }
  )
}
