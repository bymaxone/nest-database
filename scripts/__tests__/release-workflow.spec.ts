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
import { readFileSync } from 'node:fs'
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
