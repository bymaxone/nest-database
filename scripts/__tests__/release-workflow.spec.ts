/**
 * Tests of the release workflow's invariants.
 *
 * Layer: unit (workflow file).
 * Goal: the release publishes through OIDC trusted publishing and holds no long-lived token, pins
 * every action by commit SHA, runs the guard on a tag push only, and runs the same four gates as
 * `pnpm release:dry-run`, the cold mutation run split into shards that all must pass. A publish from the working tree runs the gates
 * `prepublishOnly` names; the workflow publishes a packed tarball, which runs no lifecycle script.
 * Mocks: none; the files are read from the repository.
 */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = join(__dirname, '..', '..')
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8')
const MANIFEST = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
}

/** The `run:` command lines of the workflow, without indentation. */
const COMMANDS = WORKFLOW.split('\n')
  .map((line) => line.trim())
  .filter((line) => line.startsWith('run: pnpm '))
  .map((line) => line.slice('run: '.length))

/** The lines of the workflow that are not comments. */
const CODE_LINES = WORKFLOW.split('\n').filter((line) => !line.trim().startsWith('#'))

/** The text of a job, from its key to the next job. */
function jobText(name: string): string {
  const start = WORKFLOW.indexOf(`\n  ${name}:\n`)
  const rest = WORKFLOW.slice(start + 1)
  const next = rest.slice(1).search(/\n {2}[a-z]+:\n/)
  return next === -1 ? rest : rest.slice(0, next + 1)
}

describe('release.yml', () => {
  it('pins every action by commit SHA with its version in a comment', () => {
    // Scenario: a `uses:` line names a tag or a branch instead of a 40-character SHA.
    const uses = WORKFLOW.split('\n').filter((line) => line.trim().startsWith('uses:'))
    expect(uses.length).toBeGreaterThan(0)
    for (const line of uses) {
      expect(line).toMatch(/@[0-9a-f]{40} # v\d+\.\d+\.\d+$/)
    }
  })

  it('holds no npm token and no registry credential', () => {
    // Scenario: publication must go through OIDC, so no secret reaches the workflow.
    expect(WORKFLOW).not.toMatch(/^[^#\n]*(NPM_TOKEN|NODE_AUTH_TOKEN|secrets\.)/m)
    expect(WORKFLOW).not.toMatch(/^[^#\n]*registry-url/m)
  })

  it('widens permissions to the OIDC token in the publish job only', () => {
    // Scenario: `id-token: write` appears outside the job that publishes.
    const grants = CODE_LINES.filter((line) => line.includes('id-token: write'))
    expect(grants).toHaveLength(1)
    expect(jobText('publish')).toContain('id-token: write')
    expect(jobText('gates')).not.toContain('id-token')
    expect(jobText('mutation')).not.toContain('id-token')
    expect(jobText('guard')).not.toContain('id-token')
  })

  it('runs on a version tag and on a manual dispatch', () => {
    // Scenario: the triggers are a tag push and a dispatch with no input.
    expect(WORKFLOW).toMatch(
      /on:\n {2}workflow_dispatch:\n {2}push:\n {4}tags:\n {6}- 'v\*\.\*\.\*'/
    )
    expect(WORKFLOW).not.toContain('inputs:')
  })

  it('runs the guard on a tag push only and lets a skipped guard through the gates', () => {
    // Scenario: a dispatch runs from a branch, before the tag exists.
    expect(jobText('guard')).toContain("if: github.event_name == 'push'")
    expect(jobText('gates')).toContain(
      "needs.guard.result == 'success' || needs.guard.result == 'skipped'"
    )
    expect(jobText('gates')).toContain('!cancelled()')
    expect(jobText('mutation')).toContain(
      "needs.guard.result == 'success' || needs.guard.result == 'skipped'"
    )
    expect(jobText('mutation')).toContain('!cancelled()')
  })

  it('publishes only after the gates and every mutation shard have passed', () => {
    // Scenario: a failed or skipped shard lets the publish job run.
    const publish = jobText('publish')
    expect(publish).toContain('needs: [gates, mutation]')
    expect(publish).toContain(
      "if: ${{ !cancelled() && needs.gates.result == 'success' && needs.mutation.result == 'success' }}"
    )
  })

  it('guards the commit, the version and the unreleased entry', () => {
    // Scenario: the guard refuses a tag off main, a version mismatch and an unreleased entry.
    const guard = jobText('guard')
    expect(guard).toContain('git merge-base --is-ancestor "$GITHUB_SHA" origin/main')
    expect(guard).toContain('${GITHUB_REF_NAME#v}')
    expect(guard).toContain('## [$version] - Unreleased')
  })

  it('publishes with provenance on a tag push and only dry-runs on a dispatch', () => {
    // Scenario: a dispatched run must never publish.
    const publish = jobText('publish')
    expect(publish).toMatch(
      /if: github\.event_name == 'push'\n[^]*npm publish "[^"]+" --provenance --access public/
    )
    expect(publish).toMatch(
      /if: github\.event_name != 'push'\n[^]*npm publish "[^"]+" --dry-run --access public/
    )
  })

  it('runs the gates of `pnpm release:dry-run`, in the same order, the mutation run in shards', () => {
    // Scenario: the local dry run and the workflow's gates drift apart, or a shard runs a
    // narrower mutation than `pnpm mutation:full`.
    const gates = ['verify', 'test:e2e', 'mutation:full', 'check:threats'].map(
      (name) => `pnpm ${name}`
    )
    const unsharded = gates.filter((command) => command !== 'pnpm mutation:full')
    expect(COMMANDS.filter((command) => gates.includes(command))).toEqual(unsharded)
    expect(jobText('gates')).not.toContain('mutation')
    expect(jobText('mutation')).toContain('mutate=$(node scripts/mutation-shards.mjs "$SHARD")')
    expect(jobText('mutation')).toContain('pnpm mutation:full --mutate "$mutate"')
    expect(jobText('mutation')).toContain('set -euo pipefail')
    expect(MANIFEST.scripts['release:dry-run']).toBe(
      `${gates.join(' && ')} && npm publish --dry-run --ignore-scripts`
    )
  })

  it('runs the package gates on a copy of the packed tarball, in the release and in CI', () => {
    // Scenario: the release smoke-tests a tarball other than the one it publishes, or CI and the
    // release run different package gates, so a stale gate fails only at release time.
    const CI = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')
    const gates = jobText('gates')
    expect(MANIFEST.scripts['check:package']).toBe(
      'test -n "$PACKAGE_TARBALL" && attw "$PACKAGE_TARBALL" --profile esm-only && node scripts/smoke/run-smoke.mjs'
    )
    expect(gates).toContain('export PACKAGE_TARBALL="$RUNNER_TEMP/gate/$TARBALL"')
    expect(gates).toContain('cp "$RUNNER_TEMP/package/$TARBALL" "$RUNNER_TEMP/gate/$TARBALL"')
    expect(gates.indexOf('pnpm check:package')).toBeGreaterThan(gates.indexOf('id: pack'))
    expect(gates.indexOf('pnpm check:package')).toBeLessThan(gates.indexOf('Upload the package'))
    expect(CI).toContain('npm pack --ignore-scripts --pack-destination "$out"')
    expect(CI).toContain('export PACKAGE_TARBALL="$RUNNER_TEMP/gate/$TARBALL"')
    expect(CI.split('pnpm check:package')).toHaveLength(2)
  })

  it('runs `pnpm verify` and `pnpm check:threats` before a publish from the working tree', () => {
    // Scenario: `pnpm release` from a checkout publishes a package no gate has checked.
    expect(MANIFEST.scripts.prepublishOnly).toBe('pnpm verify && pnpm check:threats')
    expect(MANIFEST.scripts.release).toBe('npm publish --provenance --access public')
  })

  it('publishes a packed tarball, so the publish job never runs `prepublishOnly`', () => {
    // Scenario: the publish job, which installs nothing, publishes the working tree and npm starts
    // `prepublishOnly`, which needs the dependencies `gates` installed.
    const publishes = CODE_LINES.map((line) => line.trim()).filter((line) =>
      line.startsWith('npm publish')
    )
    expect(publishes).toHaveLength(2)
    for (const line of publishes) {
      expect(line).toMatch(/^npm publish "\$RUNNER_TEMP\/package\/\$TARBALL" /)
    }
  })
})

/** The text of one step of a job, from its `- name:` line to the next step. */
function stepText(job: string, id: string): string {
  const steps = job.split(/\n(?= {6}- name: )/)
  const step = steps.find((text) => text.includes(`        id: ${id}\n`))
  if (step === undefined) {
    throw new Error(`no step with id ${id}`)
  }
  return step
}

/** The `run: |` script of a step, without its indentation. */
function runScript(step: string): string {
  const start = step.indexOf('        run: |\n')
  return step
    .slice(start + '        run: |\n'.length)
    .split('\n')
    .map((line) => line.slice(10))
    .join('\n')
}

describe('release.yml publish job', () => {
  const publish = jobText('publish')

  it('blocks egress in the publish job and keeps the other jobs on audit', () => {
    // Scenario: the job that holds the OIDC token can reach any host.
    expect(publish).toContain('egress-policy: block')
    expect(publish).not.toContain('egress-policy: audit')
    for (const endpoint of [
      'api.github.com:443',
      'registry.npmjs.org:443',
      'fulcio.sigstore.dev:443',
      'rekor.sigstore.dev:443',
      '*.githubapp.com:443',
      '*.actions.githubusercontent.com:443',
      '*.blob.core.windows.net:443'
    ]) {
      expect(publish).toContain(`            ${endpoint}\n`)
    }
    for (const job of ['guard', 'gates', 'mutation']) {
      expect(jobText(job)).toContain('egress-policy: audit')
      expect(jobText(job)).not.toContain('egress-policy: block')
    }
  })

  it('refuses a version that does not move forward, before the first publish, on every run', () => {
    // Scenario: the step is skipped, may fail without stopping the job, or runs after the publish.
    const step = stepText(publish, 'forward-only')
    expect(step).not.toMatch(/^ {8}if:/m)
    expect(step).not.toContain('continue-on-error')
    expect(publish.indexOf('id: forward-only')).toBeLessThan(publish.indexOf('npm publish'))
  })

  it('creates the release note after the publish, on a tag push only', () => {
    // Scenario: a dispatched run creates a release, or the note is made before the publish.
    const step = publish.slice(publish.indexOf('- name: Create the GitHub release'))
    expect(step).toContain("if: github.event_name == 'push'")
    expect(step).toContain('gh release create "$TAG" --verify-tag')
    // The job has no checkout, so gh has no git remote to name the repository from.
    expect(step).toContain('GH_REPO: ${{ github.repository }}')
    expect(publish.indexOf('--provenance')).toBeLessThan(publish.indexOf('gh release create'))
  })

  it('sets the shard timeout from the slowest measured shard', () => {
    // Scenario: the ceiling drifts from the measurement it cites.
    expect(jobText('mutation')).toContain('timeout-minutes: 93')
    expect(jobText('mutation')).toContain('run 50473381643')
  })
})

describe('the forward-only step', () => {
  const script = runScript(stepText(jobText('publish'), 'forward-only'))
  let work = ''

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'forward-only-'))
    mkdirSync(join(work, 'bin'))
    mkdirSync(join(work, 'tmp', 'package'), { recursive: true })
    writeFileSync(join(work, 'forward-only.sh'), script)
    // `npm view` answers the version on the registry; `gh api` lists the tags of the repository.
    writeFileSync(join(work, 'bin', 'npm'), '#!/bin/sh\nprintf "%s\\n" "$STUB_NPM"\n')
    writeFileSync(
      join(work, 'bin', 'gh'),
      '#!/bin/sh\nfor tag in $STUB_TAGS; do printf "refs/tags/%s\\n" "$tag"; done\n'
    )
    chmodSync(join(work, 'bin', 'npm'), 0o755)
    chmodSync(join(work, 'bin', 'gh'), 0o755)
  })

  afterEach(() => {
    rmSync(work, { recursive: true, force: true })
  })

  /** Runs the step for a package of `version`, with `npm` at `onNpm` and `tags` on the repository. */
  function run(version: string, onNpm: string, tags: string): { status: number; output: string } {
    const pkg = join(work, 'pkg', 'package')
    mkdirSync(pkg, { recursive: true })
    writeFileSync(
      join(pkg, 'package.json'),
      JSON.stringify({ name: '@bymax-one/nest-database', version })
    )
    spawnSync('tar', [
      '-czf',
      join(work, 'tmp', 'package', 'a.tgz'),
      '-C',
      join(work, 'pkg'),
      'package'
    ])
    const result = spawnSync('bash', [join(work, 'forward-only.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${join(work, 'bin')}:${process.env.PATH ?? ''}`,
        RUNNER_TEMP: join(work, 'tmp'),
        TARBALL: 'a.tgz',
        GITHUB_REPOSITORY: 'bymaxone/nest-database',
        STUB_NPM: onNpm,
        STUB_TAGS: tags
      }
    })
    return { status: result.status ?? -1, output: `${result.stdout}${result.stderr}` }
  }

  it.each([
    ['a lower version', '1.0.9', '1.1.0', 'v1.0.0 v1.1.0', 'is not above 1.1.0'],
    ['an equal version', '1.1.0', '1.1.0', 'v1.0.0 v1.1.0', 'is not above 1.1.0'],
    [
      'a version below an existing tag',
      '1.1.1',
      '1.1.0',
      'v1.1.0 v1.2.0',
      'ahead of version 1.1.1'
    ],
    ['a version that is not major.minor.patch', '1.2.0-rc.1', '1.1.0', 'v1.1.0', 'not a plain']
  ])('refuses %s', (_label, version, onNpm, tags, message) => {
    // Scenario: the version is not above npm's, an existing tag is ahead, or the form is unknown.
    const result = run(version, onNpm, tags)
    expect(result.status).toBe(1)
    expect(result.output).toContain(message)
  })

  it.each([
    ['the next patch', '1.1.1', '1.1.0', 'v1.0.0 v1.1.0'],
    ['a version whose own tag exists', '1.2.0', '1.1.0', 'v1.1.0 v1.2.0 v2-preview'],
    ['a tag of a higher minor that is ten above', '1.10.0', '1.9.0', 'v1.9.0 v1.10.0']
  ])('accepts %s', (_label, version, onNpm, tags) => {
    // Scenario: a version above npm's and no tag above it passes, the compare is numeric.
    expect(run(version, onNpm, tags).status).toBe(0)
  })
})

describe('the release note step', () => {
  const script = runScript(stepText(jobText('publish'), 'release-note'))
  const changelog = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')
  let work = ''

  /** The lines of one version's entry in the changelog, without its heading. */
  function entryOf(version: string): string {
    const lines = changelog.split('\n')
    const start = lines.findIndex((line) => line.startsWith(`## [${version}] `))
    const end = lines.findIndex((line, index) => index > start && line.startsWith('## ['))
    return `${lines.slice(start + 1, end).join('\n')}\n`
  }

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'release-note-'))
    mkdirSync(join(work, 'bin'))
    mkdirSync(join(work, 'out'))
    mkdirSync(join(work, 'tmp', 'package'), { recursive: true })
    writeFileSync(join(work, 'release-note.sh'), script)
    // `gh` records its arguments and the note it was given.
    writeFileSync(
      join(work, 'bin', 'gh'),
      [
        '#!/bin/sh',
        'printf "%s\\n" "$@" > "$STUB_OUT/args"',
        'while [ $# -gt 0 ]; do',
        '  if [ "$1" = --notes-file ]; then cat "$2" > "$STUB_OUT/notes"; fi',
        '  shift',
        'done',
        ''
      ].join('\n')
    )
    chmodSync(join(work, 'bin', 'gh'), 0o755)
    // The package carries the repository's own changelog, so its older entries sit below the one
    // read. Those older entries are repeated past the capacity of a pipe, so that whichever `tar`
    // runs is still writing when a reader that stops at the next heading has gone.
    const older = changelog.slice(changelog.indexOf('\n## [', changelog.indexOf('## [') + 1))
    const pkg = join(work, 'pkg', 'package')
    mkdirSync(pkg, { recursive: true })
    writeFileSync(join(pkg, 'CHANGELOG.md'), `${changelog}${older.repeat(200)}`)
    spawnSync('tar', [
      '-czf',
      join(work, 'tmp', 'package', 'a.tgz'),
      '-C',
      join(work, 'pkg'),
      'package'
    ])
  })

  afterEach(() => {
    rmSync(work, { recursive: true, force: true })
  })

  /** Runs the step the way the runner does, for the tag `tag`. */
  function run(tag: string): { status: number; output: string } {
    const result = spawnSync('bash', ['-euo', 'pipefail', join(work, 'release-note.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${join(work, 'bin')}:${process.env.PATH ?? ''}`,
        RUNNER_TEMP: join(work, 'tmp'),
        TARBALL: 'a.tgz',
        TAG: tag,
        STUB_OUT: join(work, 'out')
      }
    })
    return { status: result.status ?? -1, output: `${result.stdout}${result.stderr}` }
  }

  it('creates the release from the version entry of a changelog that has older entries below it', () => {
    // Scenario: a reader that stops at the next heading breaks the pipe of the `tar` that feeds it,
    // and `pipefail` fails the step before `gh release create` runs.
    const result = run('v1.2.0')
    expect(result.output).toBe('')
    expect(result.status).toBe(0)
    expect(readFileSync(join(work, 'out', 'notes'), 'utf8')).toBe(entryOf('1.2.0'))
    expect(readFileSync(join(work, 'out', 'args'), 'utf8').split('\n')).toEqual(
      expect.arrayContaining(['release', 'create', 'v1.2.0', '--verify-tag'])
    )
  })

  it('creates no release for a version the changelog has no entry for', () => {
    // Scenario: a tag whose entry is missing must not publish an empty note.
    expect(run('v9.9.9').status).not.toBe(0)
    expect(existsSync(join(work, 'out', 'args'))).toBe(false)
  })
})

describe('the workflows', () => {
  /** A pipe into a reader that can stop before its writer has finished. */
  const EARLY_READER =
    /\|\s*(head\b|grep\b[^|]*\s(-\w*m|--max-count)|awk\b[^|]*\bexit\b|sed\b[^|]*\bq\b)/

  it('never pipes into a reader that stops early, where `pipefail` turns the broken pipe into a failure', () => {
    // Scenario: `| head -n 1`, `| grep -m 1` or an `awk` that calls `exit` ends before a writer that
    // has more to say, the writer gets SIGPIPE and `set -o pipefail` reports it as the pipeline's status.
    const dir = join(ROOT, '.github', 'workflows')
    const files = readdirSync(dir).filter((name) => name.endsWith('.yml'))
    expect(files.length).toBeGreaterThan(0)
    for (const name of files) {
      const hits = readFileSync(join(dir, name), 'utf8')
        .split('\n')
        .filter((line) => !line.trim().startsWith('#') && EARLY_READER.test(line))
      expect({ name, hits }).toEqual({ name, hits: [] })
    }
  })
})
