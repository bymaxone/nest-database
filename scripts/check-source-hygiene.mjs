/**
 * Source-hygiene gate: the rules no linter covers.
 *
 * Under `src/`, `scripts/` and `test/`: no suppression directive of the compiler, the linter or
 * the coverage tool. Under `src/`: no read of the process environment, no request-scoped provider,
 * and no comment that names a phase or a task. In a spec: no focused test (`it.only`, `fit`, ...),
 * which silently skips the rest of the suite, and no test disabled outright (`it.skip(...)`,
 * `xit`, ...). Anywhere in the repository: no `.gitkeep`.
 *
 * The patterns are written with a bracketed character so this file does not match its own rules.
 * The only skipped tree is `scripts/__fixtures__`, where the gate scripts keep the violations they
 * are tested against.
 *
 * Usage: `node scripts/check-source-hygiene.mjs [rootDir]`. Exits non-zero on a violation.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import ts from 'typescript'

/**
 * The files copied byte-identical from the shared script templates, from `template-copies.json`
 * beside this script. Their code is governed by the templates' own gates and the drift check, so
 * the repository rules about the process environment do not apply to the specs among them (only
 * those; a copied source file keeps the rule); every
 * other file under `src/` keeps the whole rule.
 */
const TEMPLATE_COPIES = new Set(
  Object.values(
    JSON.parse(
      readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'template-copies.json'), 'utf8')
    ).templates
  ).flat()
)

/** Directories that never hold repository source: tools, build output and local agent state. */
const SKIPPED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  '.claude',
  'dist',
  'coverage',
  'reports',
  '.stryker-tmp'
])

const FIXTURES_PREFIX = 'scripts/__fixtures__/'
const SOURCE_EXTENSION = /\.(?:ts|mts|cts|js|mjs|cjs)$/

const SUPPRESSIONS = [
  { rule: 'compiler-suppression', pattern: /@ts-ign[o]re/ },
  { rule: 'compiler-suppression', pattern: /@ts-expect-erro[r]/ },
  { rule: 'linter-suppression', pattern: /eslint-disabl[e]/ },
  { rule: 'coverage-suppression', pattern: /istanbul ignor[e]/ },
  { rule: 'coverage-suppression', pattern: /c8 ignor[e]/ }
]

const SOURCE_ONLY = [
  { rule: 'environment-read', pattern: /process\.en[v]/ },
  { rule: 'request-scope', pattern: /Scope\.REQUES[T]/ }
]

const PLANNING_REFERENCES = [/\b(?:phase|task)\s*\d/i, /\bP\d{1,2}\b/]

/**
 * Lists every file of a tree as a posix path relative to the root, skipping tool directories and
 * the fixtures of the gate scripts.
 *
 * @param {string} rootDir - The repository root.
 * @param {string} [dir] - The directory being walked.
 * @returns {string[]} Relative file paths.
 */
function listFiles(rootDir, dir = rootDir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const absolute = join(dir, entry.name)
    const path = relative(rootDir, absolute).split(sep).join('/')
    if (entry.isDirectory()) {
      const isSkipped =
        SKIPPED_DIRECTORIES.has(entry.name) || `${path}/`.startsWith(FIXTURES_PREFIX)
      return isSkipped ? [] : listFiles(rootDir, absolute)
    }
    return [path]
  })
}

/**
 * Extracts the comments of a TypeScript source text with the parser, so a string or a template
 * that merely contains comment-like text is not a comment.
 *
 * @param {string} text - The source text.
 * @returns {{ pos: number, end: number }[]} The comment ranges, each once.
 */
function collectComments(text) {
  const sourceFile = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, false)
  const seen = new Set()
  const ranges = []
  const add = (found) => {
    for (const range of found ?? []) {
      if (!seen.has(range.pos)) {
        seen.add(range.pos)
        ranges.push({ pos: range.pos, end: range.end })
      }
    }
  }
  const visit = (node) => {
    add(ts.getLeadingCommentRanges(text, node.getFullStart()))
    add(ts.getTrailingCommentRanges(text, node.end))
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return ranges
}

/**
 * Finds the lines of a source text whose comments name a phase or a task.
 *
 * @param {string} text - The source text.
 * @returns {number[]} The 1-based line of each comment line that carries a reference.
 */
function planningReferenceLines(text) {
  return collectComments(text).flatMap(({ pos, end }) => {
    const firstLine = text.slice(0, pos).split('\n').length
    return text
      .slice(pos, end)
      .split('\n')
      .flatMap((content, index) =>
        PLANNING_REFERENCES.some((pattern) => pattern.test(content)) ? [firstLine + index] : []
      )
  })
}

const TEST_FUNCTIONS = new Set(['it', 'test', 'describe'])
const FOCUSED_ALIASES = new Set(['fit', 'fdescribe'])
const DISABLED_ALIASES = new Set(['xit', 'xdescribe', 'xtest'])

/**
 * Reads a property chain such as `it.skip.each`: its identifiers from the root, and whether the
 * chain is invoked, as a callee or as the tag of a template (`it.each\`table\``).
 *
 * @param {import('typescript').Node} top - The outermost node of the chain.
 * @returns {{ names: string[], isInvoked: boolean } | undefined} Undefined when the chain does not
 *   start at an identifier, as in `(await x).only`.
 */
function readChain(top) {
  const names = []
  let current = top
  while (ts.isPropertyAccessExpression(current)) {
    names.unshift(current.name.text)
    current = current.expression
  }
  if (!ts.isIdentifier(current)) return undefined
  names.unshift(current.text)
  const { parent } = top
  const isInvoked =
    (ts.isCallExpression(parent) && parent.expression === top) ||
    (ts.isTaggedTemplateExpression(parent) && parent.tag === top)
  return { names, isInvoked }
}

/**
 * Finds the focused and the disabled tests of a spec with the parser, so a string that spells
 * `it.only` is not one. Each property chain is judged once, from its outermost node:
 * - `it.only`, `test.only.each`, `describe.only` focus, invoked or not;
 * - `fit` and `fdescribe`, with or without `.each`, focus when invoked;
 * - `it.skip`, `describe.skip.each`, `xit`, `xdescribe`, `xtest`, with or without `.each`, disable
 *   when invoked, so `condition ? it : it.skip`, which only names the function, is allowed;
 * - a local value that merely carries one of these names, `const fit = {}; fit.label`, is not
 *   invoked and is allowed.
 *
 * @param {string} text - The source text of a spec.
 * @returns {{ line: number, rule: string }[]} One entry per focused or disabled test.
 */
function disabledTestLines(text) {
  const sourceFile = ts.createSourceFile('spec.ts', text, ts.ScriptTarget.Latest, true)
  const found = []
  const visit = (node) => {
    const isChainStart =
      (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node)
    const chain = isChainStart ? readChain(node) : undefined
    if (chain !== undefined) {
      const [root = '', ...members] = chain.names
      const isTestRoot = TEST_FUNCTIONS.has(root)
      const rule =
        (isTestRoot && members.includes('only')) || (chain.isInvoked && FOCUSED_ALIASES.has(root))
          ? 'focused-test'
          : (chain.isInvoked && isTestRoot && members.includes('skip')) ||
              (chain.isInvoked && DISABLED_ALIASES.has(root))
            ? 'disabled-test'
            : undefined
      if (rule !== undefined) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1
        found.push({ line, rule })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return found
}

/**
 * Checks one source file against the rules that apply to its location.
 *
 * @param {string} path - The file path relative to the root, in posix form.
 * @param {string} text - The file content.
 * @returns {{ file: string, line: number, rule: string }[]} The violations of the file.
 */
function checkFile(path, text) {
  const isSource = path.startsWith('src/')
  const isTemplateCopy = TEMPLATE_COPIES.has(path) && path.endsWith('.spec.ts')
  const sourceRules = SOURCE_ONLY.filter(
    ({ rule }) => !(isTemplateCopy && rule === 'environment-read')
  )
  const rules = isSource ? [...SUPPRESSIONS, ...sourceRules] : SUPPRESSIONS
  const lines = text.split('\n')
  const matches = rules.flatMap(({ rule, pattern }) =>
    lines.flatMap((content, index) =>
      pattern.test(content) ? [{ file: path, line: index + 1, rule }] : []
    )
  )
  const narration =
    isSource && path.endsWith('.ts')
      ? planningReferenceLines(text).map((line) => ({
          file: path,
          line,
          rule: 'planning-reference'
        }))
      : []
  const isSpec = /\.(?:spec|e2e-spec)\.[cm]?ts$/.test(path)
  const tests = isSpec
    ? disabledTestLines(text).map(({ line, rule }) => ({ file: path, line, rule }))
    : []
  return [...matches, ...narration, ...tests]
}

/**
 * Scans a repository tree.
 *
 * @param {string} rootDir - The repository root.
 * @returns {{ file: string, line: number, rule: string }[]} Every violation, in file order.
 */
export function scanHygiene(rootDir) {
  return listFiles(rootDir).flatMap((path) => {
    const placeholder =
      path === '.gitkeep' || path.endsWith('/.gitkeep')
        ? [{ file: path, line: 1, rule: 'placeholder-file' }]
        : []
    const isChecked = SOURCE_EXTENSION.test(path) && /^(?:src|scripts|test)\//.test(path)
    return isChecked
      ? [...placeholder, ...checkFile(path, readFileSync(join(rootDir, path), 'utf8'))]
      : placeholder
  })
}

/**
 * Runs the gate on a repository root and prints each violation.
 *
 * @param {string} rootDir - The repository root.
 * @returns {number} 0 when the tree is clean, 1 otherwise.
 */
export function run(rootDir) {
  const violations = scanHygiene(rootDir)
  for (const { file, line, rule } of violations) {
    console.error(`${file}:${line}: ${rule}`)
  }
  return violations.length === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv[2] ?? '.')
}
