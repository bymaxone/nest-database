/**
 * Tests of the shards of the cold mutation run.
 *
 * Layer: unit (script and configuration).
 * Goal: the shards together mutate exactly the files `stryker.config.json` mutates, each file in one
 * shard only, no shard is much heavier than another, and the release workflow runs every shard and no other.
 * Mocks: none; the source tree, the Stryker configuration and the workflow are read from the
 * repository.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, matchesGlob, relative, sep } from 'node:path'

import { MUTATION_SHARDS, main, shardMutate } from '../mutation-shards.mjs'

const ROOT = join(__dirname, '..', '..')

/** The `mutate` patterns of the Stryker configuration. */
const CONFIG_MUTATE = (
  JSON.parse(readFileSync(join(ROOT, 'stryker.config.json'), 'utf8')) as { mutate: string[] }
).mutate

/** Every file under `src/`, as a repository-relative path with forward slashes. */
const SOURCE_FILES = readdirSync(join(ROOT, 'src'), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)).split(sep).join('/'))

/** Whether a file is mutated by a list of patterns: one positive match and no negative match. */
function isMutatedBy(file: string, patterns: readonly string[]): boolean {
  const positives = patterns.filter((pattern) => !pattern.startsWith('!'))
  const negatives = patterns.filter((pattern) => pattern.startsWith('!')).map((p) => p.slice(1))
  return (
    positives.some((pattern) => matchesGlob(file, pattern)) &&
    !negatives.some((pattern) => matchesGlob(file, pattern))
  )
}

describe('mutation shards', () => {
  it('mutate exactly the files the Stryker configuration mutates, each in one shard', () => {
    // Scenario: a new source directory is mutated by `pnpm mutation` but by no release shard.
    const configured = SOURCE_FILES.filter((file) => isMutatedBy(file, CONFIG_MUTATE)).sort()
    const owners = new Map<string, string[]>()
    for (const name of Object.keys(MUTATION_SHARDS)) {
      for (const file of (shardMutate(name) ?? '').split(',')) {
        owners.set(file, [...(owners.get(file) ?? []), name])
      }
    }

    expect(configured.length).toBeGreaterThan(0)
    expect([...owners.keys()].sort()).toEqual(configured)
    expect([...owners.entries()].filter(([, names]) => names.length !== 1)).toEqual([])
  })

  it('give every shard at least one file to mutate', () => {
    // Scenario: a shard whose patterns match nothing runs Stryker on no file and passes.
    for (const name of Object.keys(MUTATION_SHARDS)) {
      const files = (shardMutate(name) ?? '').split(',')
      expect(files.length).toBeGreaterThan(0)
      expect(files.every((file) => SOURCE_FILES.includes(file))).toBe(true)
    }
  })

  it('weigh every file in whole minutes and keep the shards within a third of each other', () => {
    // Scenario: a shard collects the slow files and the release waits on it alone.
    const totals = Object.values(MUTATION_SHARDS).map((files) =>
      Object.values(files).reduce((sum, minutes) => sum + minutes, 0)
    )
    const weights = Object.values(MUTATION_SHARDS).flatMap((files) => Object.values(files))

    expect(weights.every((minutes) => Number.isInteger(minutes) && minutes >= 1)).toBe(true)
    expect(Math.max(...totals)).toBeLessThanOrEqual(Math.min(...totals) * (4 / 3))
  })

  it('are the matrix of the release workflow, one job per shard', () => {
    // Scenario: a shard is added to the script but never run by the release.
    const workflow = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8')
    const matrix = /\n {8}shard:\s*\[([^\]]*)\]/.exec(workflow)?.[1] ?? ''
    expect(
      matrix
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name !== '')
    ).toEqual(Object.keys(MUTATION_SHARDS))
  })

  it('prints the patterns of a known shard and refuses anything else', () => {
    // Scenario: a misspelt shard name yields an empty `--mutate` and a run that mutates nothing.
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(main(['shard-01'])).toBe(0)
    expect(log).toHaveBeenCalledWith(shardMutate('shard-01'))
    expect(main(['unknown'])).toBe(1)
    expect(main(['toString'])).toBe(1)
    expect(main([])).toBe(1)
    expect(main(['shard-01', 'shard-02'])).toBe(1)
    expect(error).toHaveBeenCalledTimes(4)
    expect(shardMutate('constructor')).toBeUndefined()

    log.mockRestore()
    error.mockRestore()
  })
})
