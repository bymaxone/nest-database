/**
 * Planted-violation tests for `eslint.config.mjs`.
 *
 * Layer: integration (repository lint gate).
 * Goal: each rule the repository turns into an error fails on a planted violation, and a clean
 * file passes, so the lint gate cannot silently stop checking.
 * Mocks: none; the real configuration lints a throwaway project in a temporary directory whose
 * `node_modules` is linked to the repository's.
 */
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

const ROOT = join(__dirname, '..', '..')

/** A throwaway project whose files each break one rule, except `clean.ts`. */
const PLANTED_PROJECT = join(ROOT, 'scripts', '__fixtures__', 'eslint')

/** The rule each planted file must violate. */
const EXPECTED_RULES: Record<string, string> = {
  'src/server/any.ts': '@typescript-eslint/no-explicit-any',
  'src/server/inline-disable.ts': 'no-console',
  'src/server/ts-ignore.ts': '@typescript-eslint/ban-ts-comment',
  'src/server/ts-expect-error.ts': '@typescript-eslint/ban-ts-comment',
  'src/server/process-env.ts': 'no-restricted-syntax',
  'src/server/import-order.ts': 'import-x/order',
  'src/server/boolean-name.ts': '@typescript-eslint/naming-convention',
  'src/admin/relative-core.ts': 'no-restricted-imports'
}

interface LintMessage {
  ruleId: string | null
  message: string
  severity: number
}

interface LintResult {
  filePath: string
  messages: LintMessage[]
}

/** Lints a throwaway project that holds the planted files and returns the results by path. */
function lintPlantedProject(directory: string): Map<string, LintMessage[]> {
  copyFileSync(join(ROOT, 'eslint.config.mjs'), join(directory, 'eslint.config.mjs'))
  copyFileSync(join(ROOT, 'tsconfig.json'), join(directory, 'tsconfig.json'))
  writeFileSync(join(directory, 'package.json'), '{ "type": "module" }\n')
  symlinkSync(join(ROOT, 'node_modules'), join(directory, 'node_modules'))
  cpSync(join(PLANTED_PROJECT, 'src'), join(directory, 'src'), { recursive: true })
  const run = spawnSync(
    process.execPath,
    [join(ROOT, 'node_modules', 'eslint', 'bin', 'eslint.js'), 'src', '--format', 'json'],
    { cwd: directory, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  )
  const results = JSON.parse(run.stdout) as LintResult[]
  return new Map(
    results.map((result) => [relative(realpathSync(directory), result.filePath), result.messages])
  )
}

describe('eslint.config.mjs', () => {
  let directory = ''
  let results = new Map<string, LintMessage[]>()

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'eslint-planted-'))
    results = lintPlantedProject(directory)
  }, 120_000)

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  /**
   * Control: a clean file.
   *
   * A file that follows every rule produces no message, so a failure elsewhere is the rule's and
   * not the configuration's.
   */
  it('reports nothing on a clean file', () => {
    // Arrange / Act
    const messages = results.get('src/server/clean.ts')

    // Assert
    expect(messages).toEqual([])
  })

  /**
   * Planted violations.
   *
   * Each planted file breaks one repository rule and must be reported by exactly that rule: no
   * `any`, no inline configuration, no suppression directive, no `process.env`, one import order,
   * predicate names for booleans and no relative import of the core.
   */
  it.each(Object.entries(EXPECTED_RULES))('fails %s on %s', (file, rule) => {
    // Arrange / Act
    const messages = results.get(file) ?? []

    // Assert
    expect(messages.map((message) => message.ruleId)).toContain(rule)
    expect(messages.some((message) => message.severity > 0)).toBe(true)
  })

  /**
   * Inline configuration.
   *
   * With `noInlineConfig` an inline disable comment is reported, as a warning that `--max-warnings 0`
   * turns into a failure; the disabled rule still fires.
   */
  it('reports an inline disable comment and still enforces the rule it names', () => {
    // Arrange / Act
    const messages = results.get('src/server/inline-disable.ts') ?? []

    // Assert
    expect(messages.some((message) => message.message.includes('noInlineConfig'))).toBe(true)
    expect(messages.some((message) => message.ruleId === 'no-console')).toBe(true)
  })
})
