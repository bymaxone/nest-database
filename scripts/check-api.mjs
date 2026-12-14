/**
 * API-surface gate: the built declarations of each subpath against a committed baseline.
 *
 * For every subpath the gate runs API Extractor over `dist/<dir>/index.d.ts` and compares the
 * report it produces with `etc/api/<dir>.api.md`. A difference passes only when the topmost entry
 * of `CHANGELOG.md` carries an "Apply to a consumer" section, because a change to a public
 * declaration is a change a consumer has to be told about. The gate reads the built declarations,
 * never the sources, so it judges what a consumer receives.
 *
 * The declarations are copied into a scratch project outside the repository, with the package
 * itself installed as an ordinary dependency under `node_modules`. That makes the core and the
 * shared entry external to every other subpath's report, exactly as they are to a consumer, and
 * keeps one subpath's report from changing when another subpath's types do.
 *
 * Usage: `node scripts/check-api.mjs [--update]`. `--update` writes the reports into `etc/api/`
 * and exits zero. Exits non-zero on an unexplained difference, or when `dist/` is missing.
 */
import { Extractor, ExtractorConfig } from '@microsoft/api-extractor'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** The directories under `dist/` that hold a subpath's declarations. */
export const SUBPATHS = Object.freeze([
  'server',
  'admin',
  'observability',
  'postgres',
  'testing',
  'shared'
])

/** The heading a CHANGELOG entry carries when it tells a consumer what to do. */
export const CONSUMER_NOTE_HEADING = '### Apply to a consumer'

const PACKAGE_NAME = '@bymax-one/nest-database'
const CONFIG_FILE = 'api-extractor.json'
const BASELINE_DIRECTORY = join('etc', 'api')

/**
 * Returns the topmost entry of a changelog: the text from its first `## [` heading up to the next
 * one.
 *
 * @param {string} changelog - The text of `CHANGELOG.md`.
 * @returns {string | null} The entry, or `null` when the changelog has none.
 */
export function topmostEntry(changelog) {
  const headings = [...changelog.matchAll(/^## \[/gm)]
  const first = headings[0]
  if (first === undefined) {
    return null
  }
  const second = headings[1]
  return changelog.slice(first.index, second === undefined ? undefined : second.index)
}

/**
 * Tells whether the topmost changelog entry carries an "Apply to a consumer" section.
 *
 * @param {string} changelog - The text of `CHANGELOG.md`.
 * @returns {boolean} `true` when the entry exists and has the heading on a line of its own.
 */
export function hasConsumerNote(changelog) {
  const entry = topmostEntry(changelog)
  return entry !== null && entry.split('\n').some((line) => line.trim() === CONSUMER_NOTE_HEADING)
}

/**
 * Builds a line diff of two texts in the unified style, without context folding: every changed
 * line is shown with the line before and after it, and unchanged runs are elided.
 *
 * @param {string} name - The name printed in the header.
 * @param {string} expected - The baseline text.
 * @param {string} actual - The text produced now.
 * @returns {string} The diff, empty when the texts are equal.
 */
export function unifiedDiff(name, expected, actual) {
  if (expected === actual) {
    return ''
  }
  const before = expected.split('\n')
  const after = actual.split('\n')
  const table = longestCommonSubsequence(before, after)
  const lines = []
  let i = 0
  let j = 0
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      lines.push(`  ${before[i]}`)
      i += 1
      j += 1
    } else if (j < after.length && (i === before.length || table[i][j + 1] >= table[i + 1][j])) {
      lines.push(`+ ${after[j]}`)
      j += 1
    } else {
      lines.push(`- ${before[i]}`)
      i += 1
    }
  }
  return [`--- baseline/${name}`, `+++ built/${name}`, ...elideUnchanged(lines)].join('\n')
}

/**
 * Computes the table of common-subsequence lengths that drives the diff.
 *
 * @param {string[]} before - The baseline lines.
 * @param {string[]} after - The lines produced now.
 * @returns {number[][]} `table[i][j]` is the length for the suffixes starting at `i` and `j`.
 */
function longestCommonSubsequence(before, after) {
  const table = Array.from({ length: before.length + 1 }, () => new Array(after.length + 1).fill(0))
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i][j] =
        before[i] === after[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1])
    }
  }
  return table
}

/**
 * Keeps each changed line and one unchanged line on either side; the rest becomes a marker.
 *
 * @param {string[]} lines - The diff lines, each prefixed by two characters.
 * @returns {string[]} The lines to print.
 */
function elideUnchanged(lines) {
  const isChanged = lines.map((line) => !line.startsWith('  '))
  const printed = []
  let isElided = false
  lines.forEach((line, index) => {
    const isNear =
      isChanged[index] === true || isChanged[index - 1] === true || isChanged[index + 1] === true
    if (isNear) {
      printed.push(line)
      isElided = false
    } else if (!isElided) {
      printed.push('  ...')
      isElided = true
    }
  })
  return printed
}

/**
 * Compares the reports produced now with the baseline, subpath by subpath.
 *
 * @param {Readonly<Record<string, string | undefined>>} baseline - The committed text per subpath;
 *   a subpath with no baseline file is `undefined`.
 * @param {Readonly<Record<string, string>>} reports - The text produced now per subpath.
 * @returns {{ subpath: string, diff: string }[]} One entry per subpath that differs.
 */
export function compareReports(baseline, reports) {
  return Object.entries(reports)
    .map(([subpath, report]) => ({
      subpath,
      diff: unifiedDiff(`${subpath}.api.md`, baseline[subpath] ?? '', report)
    }))
    .filter((entry) => entry.diff !== '')
}

/**
 * Decides whether the gate passes.
 *
 * @param {{ subpath: string, diff: string }[]} differences - What {@link compareReports} found.
 * @param {string} changelog - The text of `CHANGELOG.md`.
 * @returns {{ isPassing: boolean, messages: string[] }} The verdict and the lines to print.
 */
export function evaluate(differences, changelog) {
  if (differences.length === 0) {
    return { isPassing: true, messages: ['check:api: the API surface matches the baseline'] }
  }
  const names = differences.map((entry) => entry.subpath).join(', ')
  if (hasConsumerNote(changelog)) {
    return {
      isPassing: true,
      messages: [
        `check:api: the API surface of ${names} differs from the baseline, and the topmost ` +
          `CHANGELOG entry carries "${CONSUMER_NOTE_HEADING}"; run \`pnpm api:update\` to refresh it`
      ]
    }
  }
  return {
    isPassing: false,
    messages: [
      `check:api: the API surface of ${names} differs from the baseline, and the topmost ` +
        `CHANGELOG entry has no "${CONSUMER_NOTE_HEADING}" section.`,
      ...differences.map((entry) => `\n[${entry.subpath}]\n${entry.diff}`)
    ]
  }
}

/**
 * Builds the scratch project API Extractor analyses: a copy of the declarations, the repository's
 * installed packages by symbolic link, and the package itself installed under `node_modules`.
 *
 * @param {string} root - The repository root.
 * @returns {string} The scratch directory; the caller removes it.
 */
function buildScratchProject(root) {
  const scratch = mkdtempSync(join(tmpdir(), 'nest-database-api-'))
  const installed = join(scratch, 'node_modules')
  const scope = join(installed, '@bymax-one')
  mkdirSync(scope, { recursive: true })
  cpSync(join(root, 'dist'), join(scratch, 'dist'), { recursive: true })
  writeFileSync(
    join(scratch, 'package.json'),
    JSON.stringify({ name: PACKAGE_NAME, private: true })
  )
  for (const entry of readdirSync(join(root, 'node_modules'))) {
    if (!entry.startsWith('.') && entry !== '@bymax-one') {
      symlinkSync(join(root, 'node_modules', entry), join(installed, entry))
    }
  }
  const family = join(root, 'node_modules', '@bymax-one')
  for (const entry of existsSync(family) ? readdirSync(family) : []) {
    symlinkSync(join(family, entry), join(scope, entry))
  }
  const self = join(scope, 'nest-database')
  mkdirSync(self)
  cpSync(join(root, 'dist'), join(self, 'dist'), { recursive: true })
  cpSync(join(root, 'package.json'), join(self, 'package.json'))
  return scratch
}

/**
 * Runs API Extractor over one subpath of the scratch project.
 *
 * @param {string} root - The repository root, which holds `api-extractor.json`.
 * @param {string} scratch - The scratch project.
 * @param {string} subpath - The directory under `dist/`.
 * @returns {string} The report text.
 */
function extractReport(root, scratch, subpath) {
  const configPath = resolve(root, CONFIG_FILE)
  const configObject = ExtractorConfig.loadFile(configPath)
  const reportFolder = join(scratch, 'reports')
  mkdirSync(reportFolder, { recursive: true })
  const config = ExtractorConfig.prepare({
    configObject: {
      ...configObject,
      projectFolder: scratch,
      mainEntryPointFilePath: join(scratch, 'dist', subpath, 'index.d.ts'),
      apiReport: {
        ...configObject.apiReport,
        reportFileName: `${subpath}.api.md`,
        reportFolder,
        reportTempFolder: join(scratch, 'temp')
      }
    },
    configObjectFullPath: configPath,
    packageJsonFullPath: join(scratch, 'package.json')
  })
  const problems = []
  const result = Extractor.invoke(config, {
    localBuild: true,
    messageCallback: (message) => {
      if (message.logLevel === 'error') {
        problems.push(message.text)
      }
      message.handled = true
    }
  })
  if (!result.succeeded) {
    throw new Error(`API Extractor failed on ${subpath}:\n${problems.join('\n')}`)
  }
  return readFileSync(join(reportFolder, `${subpath}.api.md`), 'utf8')
}

/**
 * Produces the API report of every subpath from the built declarations.
 *
 * @param {string} root - The repository root.
 * @returns {Record<string, string>} The report text per subpath.
 */
export function extractReports(root) {
  const scratch = buildScratchProject(root)
  try {
    return Object.fromEntries(
      SUBPATHS.map((subpath) => [subpath, extractReport(root, scratch, subpath)])
    )
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Reads the committed baseline.
 *
 * @param {string} root - The repository root.
 * @returns {Record<string, string | undefined>} The text per subpath, `undefined` when absent.
 */
export function readBaseline(root) {
  return Object.fromEntries(
    SUBPATHS.map((subpath) => {
      const file = join(root, BASELINE_DIRECTORY, `${subpath}.api.md`)
      return [subpath, existsSync(file) ? readFileSync(file, 'utf8') : undefined]
    })
  )
}

/**
 * Runs the gate, or refreshes the baseline.
 *
 * @param {{ root: string, isUpdate: boolean, extract?: (root: string) => Record<string, string> }}
 *   options - The repository root, whether to rewrite the baseline, and the extraction to use.
 * @returns {{ isPassing: boolean, messages: string[] }} The verdict and the lines to print.
 */
export function runCheck({ root, isUpdate, extract = extractReports }) {
  if (!existsSync(join(root, 'dist'))) {
    return { isPassing: false, messages: ['check:api: dist/ is missing; run `pnpm build` first'] }
  }
  const reports = extract(root)
  if (isUpdate) {
    mkdirSync(join(root, BASELINE_DIRECTORY), { recursive: true })
    for (const [subpath, report] of Object.entries(reports)) {
      writeFileSync(join(root, BASELINE_DIRECTORY, `${subpath}.api.md`), report)
    }
    return { isPassing: true, messages: [`check:api: wrote ${SUBPATHS.length} reports`] }
  }
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
  return evaluate(compareReports(readBaseline(root), reports), changelog)
}

/**
 * Command-line entry: runs the gate against the repository this file lives in.
 *
 * @param {readonly string[]} argv - The arguments after the script name.
 * @returns {number} The process exit code.
 */
export function main(argv) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  const verdict = runCheck({ root, isUpdate: argv.includes('--update') })
  for (const message of verdict.messages) {
    console.log(message)
  }
  return verdict.isPassing ? 0 : 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}
