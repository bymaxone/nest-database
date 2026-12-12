/**
 * Mutation-directive gate: every `Stryker disable` comment under `src/` must name the mutators it
 * silences and give a reason after a colon, and none may silence every mutator.
 *
 * A disable that cannot say why it exists is a mutant that nobody has decided to accept. A
 * block-form `disable` must also be closed by a `Stryker restore` in the same file; otherwise it
 * silences the rest of the file.
 *
 * Usage: `node scripts/check-mutation-directives.mjs [rootDir]`. Exits non-zero on a violation.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const DIRECTIVE = /Stryker\s+(disable|restore)\b(.*)$/
const MUTATOR_NAME = /^[A-Za-z]+$/
const NEXT_LINE = /^\s+next-line\b/

/**
 * Checks the Stryker directives in one source text.
 *
 * @param {string} text - The source text.
 * @param {string} [file] - The name reported with each violation.
 * @returns {{ file: string, line: number, message: string }[]} The violations, in line order.
 */
export function scanDirectives(text, file = '<memory>') {
  const violations = []
  let openBlockLine = null
  text.split('\n').forEach((content, index) => {
    const found = DIRECTIVE.exec(content)
    if (found === null || !/\/[/*]/.test(content.slice(0, found.index))) {
      return
    }
    const line = index + 1
    const [, kind, rest = ''] = found
    if (kind === 'restore') {
      openBlockLine = null
      return
    }
    const isNextLine = NEXT_LINE.test(rest)
    const body = rest.replace(NEXT_LINE, '').replace(/\*\/\s*$/, '')
    const colon = body.indexOf(':')
    const mutators = (colon === -1 ? body : body.slice(0, colon)).trim()
    const reason = colon === -1 ? '' : body.slice(colon + 1).trim()
    if (!mutators.split(',').every((name) => MUTATOR_NAME.test(name.trim()))) {
      violations.push({
        file,
        line,
        message: 'a Stryker disable must name the mutators it silences'
      })
    } else if (mutators.toLowerCase() === 'all') {
      violations.push({ file, line, message: 'a Stryker disable must not silence every mutator' })
    }
    if (reason === '') {
      violations.push({ file, line, message: 'a Stryker disable must give a reason after a colon' })
    }
    if (!isNextLine) {
      openBlockLine = line
    }
  })
  if (openBlockLine !== null) {
    violations.push({
      file,
      line: openBlockLine,
      message: 'a block Stryker disable must be closed by a Stryker restore in the same file'
    })
  }
  return violations
}

/**
 * Lists the TypeScript files under a directory, recursively.
 *
 * @param {string} dir - The directory to walk.
 * @returns {string[]} File paths, in directory order.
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
 * Checks every TypeScript file under a directory.
 *
 * @param {string} srcDir - The source directory.
 * @returns {{ file: string, line: number, message: string }[]} The violations of every file.
 */
export function scanTree(srcDir) {
  return listTypeScriptFiles(srcDir).flatMap((file) =>
    scanDirectives(readFileSync(file, 'utf8'), file)
  )
}

/**
 * Runs the gate on a repository root and prints each violation.
 *
 * @param {string} rootDir - The repository root.
 * @returns {number} 0 when every directive is justified, 1 otherwise.
 */
export function run(rootDir) {
  const violations = scanTree(join(rootDir, 'src'))
  for (const { file, line, message } of violations) {
    console.error(`${file}:${line}: ${message}`)
  }
  return violations.length === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv[2] ?? '.')
}
