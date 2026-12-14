/**
 * Tests of the API-surface gate.
 *
 * Layer: unit (gate script).
 * Goal: a difference between the built declarations and the baseline fails the gate unless the
 * topmost CHANGELOG entry carries an "Apply to a consumer" section; no difference passes; a
 * CHANGELOG with no entry fails a difference; the update writes the baseline.
 * Mocks: the extraction is replaced by a function that returns fixture reports, so no build and no
 * API Extractor run is needed; the diff and the changelog rules are exercised for real.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  CONSUMER_NOTE_HEADING,
  SUBPATHS,
  compareReports,
  evaluate,
  hasConsumerNote,
  readBaseline,
  runCheck,
  topmostEntry,
  unifiedDiff
} from '../check-api.mjs'

const WITH_NOTE = [
  '# Changelog',
  '',
  '## [0.2.0] - 2027-01-01',
  '',
  '### Added',
  '',
  '- A thing.',
  '',
  '### Apply to a consumer',
  '',
  '1. Do the thing.',
  '',
  '## [0.1.0] - 2026-12-01',
  '',
  '### Added',
  ''
].join('\n')

const WITHOUT_NOTE = WITH_NOTE.replace('### Apply to a consumer', '### Notes')

const NOTE_ONLY_IN_OLDER_ENTRY = [
  '# Changelog',
  '',
  '## [0.2.0] - 2027-01-01',
  '',
  '### Added',
  '',
  '## [0.1.0] - 2026-12-01',
  '',
  '### Apply to a consumer',
  ''
].join('\n')

/** The baseline report of every subpath. */
function baselineReports(): Record<string, string> {
  return Object.fromEntries(SUBPATHS.map((name) => [name, `// ${name}\nexport const A: 1;\n`]))
}

/** The reports of a build in which `admin` gained an export. */
function changedReports(): Record<string, string> {
  return { ...baselineReports(), admin: '// admin\nexport const A: 1;\nexport const B: 2;\n' }
}

/** Creates a repository root with a `dist/`, a baseline and a changelog. */
function makeRoot(changelog: string, baseline: Record<string, string> = baselineReports()): string {
  const root = mkdtempSync(join(tmpdir(), 'check-api-spec-'))
  mkdirSync(join(root, 'dist'))
  mkdirSync(join(root, 'etc', 'api'), { recursive: true })
  writeFileSync(join(root, 'CHANGELOG.md'), changelog)
  for (const [name, text] of Object.entries(baseline)) {
    writeFileSync(join(root, 'etc', 'api', `${name}.api.md`), text)
  }
  return root
}

describe('topmostEntry and hasConsumerNote', () => {
  it('reads the note of the topmost entry only', () => {
    // Scenario: the note is in the first entry; the second has none of its own.
    expect(topmostEntry(WITH_NOTE)).toContain('### Added')
    expect(topmostEntry(WITH_NOTE)).not.toContain('2026-12-01')
    expect(hasConsumerNote(WITH_NOTE)).toBe(true)
  })

  it('does not count a note that belongs to an older entry', () => {
    // Scenario: only the older entry carries the heading.
    expect(hasConsumerNote(NOTE_ONLY_IN_OLDER_ENTRY)).toBe(false)
  })

  it('reads a changelog that has a single entry', () => {
    // Scenario: no second heading, so the entry runs to the end of the text.
    expect(topmostEntry('## [0.1.0] - Unreleased\n\n### Apply to a consumer\n')).toContain(
      CONSUMER_NOTE_HEADING
    )
  })

  it('finds no entry in a changelog without one', () => {
    // Scenario: a changelog with a title and no `## [` heading.
    expect(topmostEntry('# Changelog\n\nNothing yet.\n')).toBeNull()
    expect(hasConsumerNote('# Changelog\n')).toBe(false)
  })

  it('requires the heading on a line of its own', () => {
    // Scenario: the phrase appears in prose, not as a heading.
    expect(hasConsumerNote('## [0.1.0]\n\nSee the ### Apply to a consumer section.\n')).toBe(false)
  })
})

describe('unifiedDiff', () => {
  it('is empty for equal texts', () => {
    // Scenario: nothing changed.
    expect(unifiedDiff('a.api.md', 'x\ny\n', 'x\ny\n')).toBe('')
  })

  it('shows an added line with its neighbours and elides the rest', () => {
    // Scenario: one line is inserted in the middle of a long text.
    const before = Array.from({ length: 12 }, (_, index) => `line ${String(index)}`).join('\n')
    const after = before.replace('line 6', 'line 6\nnew line')
    const diff = unifiedDiff('a.api.md', before, after)
    expect(diff).toContain('--- baseline/a.api.md')
    expect(diff).toContain('+ new line')
    expect(diff).toContain('  line 6')
    expect(diff).toContain('  ...')
    expect(diff).not.toContain('line 0')
  })

  it('shows a removed line and a replaced line', () => {
    // Scenario: a line is deleted and another is rewritten.
    const diff = unifiedDiff('a.api.md', 'a\nb\nc\nd', 'a\nc\nD')
    expect(diff).toContain('- b')
    expect(diff).toContain('- d')
    expect(diff).toContain('+ D')
  })

  it('treats a missing baseline as an empty text', () => {
    // Scenario: every line is new.
    expect(unifiedDiff('a.api.md', '', 'x')).toContain('+ x')
  })
})

describe('compareReports and evaluate', () => {
  it('reports no difference for identical reports', () => {
    // Scenario: the build matches the baseline.
    expect(compareReports(baselineReports(), baselineReports())).toEqual([])
    expect(evaluate([], WITHOUT_NOTE).isPassing).toBe(true)
  })

  it('names the subpath that differs', () => {
    // Scenario: only `admin` changed.
    const differences = compareReports(baselineReports(), changedReports())
    expect(differences.map((entry) => entry.subpath)).toEqual(['admin'])
  })

  it('treats a subpath with no baseline file as a difference', () => {
    // Scenario: a new subpath has no committed report.
    const baseline: Record<string, string | undefined> = { ...baselineReports(), shared: undefined }
    expect(compareReports(baseline, baselineReports()).map((entry) => entry.subpath)).toEqual([
      'shared'
    ])
  })

  it('fails a difference without the note and prints the subpath and the diff', () => {
    // Scenario: the declaration changed and the topmost entry has no note.
    const verdict = evaluate(compareReports(baselineReports(), changedReports()), WITHOUT_NOTE)
    expect(verdict.isPassing).toBe(false)
    const text = verdict.messages.join('\n')
    expect(text).toContain('admin')
    expect(text).toContain('+ export const B: 2;')
  })

  it('passes a difference when the topmost entry carries the note', () => {
    // Scenario: the declaration changed and the consumer is told.
    const verdict = evaluate(compareReports(baselineReports(), changedReports()), WITH_NOTE)
    expect(verdict.isPassing).toBe(true)
    expect(verdict.messages.join('\n')).toContain('pnpm api:update')
  })

  it('fails a difference when the changelog has no entry', () => {
    // Scenario: nothing to carry a note.
    const verdict = evaluate(compareReports(baselineReports(), changedReports()), '# Changelog\n')
    expect(verdict.isPassing).toBe(false)
  })
})

describe('runCheck', () => {
  let roots: string[] = []

  afterEach(() => {
    for (const root of roots) {
      rmSync(root, { recursive: true, force: true })
    }
    roots = []
  })

  it('passes when the build matches the baseline', () => {
    // Scenario: no planted change.
    const root = makeRoot(WITHOUT_NOTE)
    roots.push(root)
    expect(runCheck({ root, isUpdate: false, extract: baselineReports }).isPassing).toBe(true)
  })

  it('fails a planted declaration change without the changelog note', () => {
    // Scenario: a declaration changed and the topmost entry has no "Apply to a consumer".
    const root = makeRoot(WITHOUT_NOTE)
    roots.push(root)
    expect(runCheck({ root, isUpdate: false, extract: changedReports }).isPassing).toBe(false)
  })

  it('passes a planted declaration change with the changelog note', () => {
    // Scenario: the same change, with the note.
    const root = makeRoot(WITH_NOTE)
    roots.push(root)
    expect(runCheck({ root, isUpdate: false, extract: changedReports }).isPassing).toBe(true)
  })

  it('asks for a build when dist is missing', () => {
    // Scenario: the gate is run before the build.
    const root = mkdtempSync(join(tmpdir(), 'check-api-spec-'))
    roots.push(root)
    const verdict = runCheck({ root, isUpdate: false, extract: baselineReports })
    expect(verdict.isPassing).toBe(false)
    expect(verdict.messages.join('\n')).toContain('pnpm build')
  })

  it('writes the baseline on update and reads it back', () => {
    // Scenario: `--update` rewrites every report from the build.
    const root = makeRoot(WITHOUT_NOTE)
    roots.push(root)
    const verdict = runCheck({ root, isUpdate: true, extract: changedReports })
    expect(verdict.isPassing).toBe(true)
    expect(readFileSync(join(root, 'etc', 'api', 'admin.api.md'), 'utf8')).toContain('B: 2')
    expect(readBaseline(root).admin).toContain('B: 2')
    expect(runCheck({ root, isUpdate: false, extract: changedReports }).isPassing).toBe(true)
  })

  it('creates the baseline directory when it does not exist', () => {
    // Scenario: the first update in a checkout without `etc/api`.
    const root = mkdtempSync(join(tmpdir(), 'check-api-spec-'))
    roots.push(root)
    mkdirSync(join(root, 'dist'))
    writeFileSync(join(root, 'CHANGELOG.md'), WITH_NOTE)
    expect(runCheck({ root, isUpdate: true, extract: baselineReports }).isPassing).toBe(true)
    expect(readBaseline(root).server).toContain('server')
  })
})
