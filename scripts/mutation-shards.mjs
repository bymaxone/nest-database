/**
 * The shards of the cold mutation run, so that each fits the time limit of one CI job.
 *
 * A cold run of every mutant takes longer than a GitHub-hosted job may run, so the release
 * workflow runs one job per shard. Each shard is the `mutate` set of `stryker.config.json`
 * restricted to some directories, and the shards are disjoint by construction: each pattern names
 * a directory no other pattern reaches. A test proves that together they mutate exactly the files
 * the configuration mutates, so a new file outside every shard fails the build instead of going
 * unmutated in a release.
 *
 * Usage: `node scripts/mutation-shards.mjs <shard>` prints the value of Stryker's `--mutate`
 * option for that shard. An unknown shard exits non-zero and prints nothing.
 */
import { pathToFileURL } from 'node:url'

/** The files of a shard that are never mutated, as in `stryker.config.json`. */
export const MUTATION_EXCLUSIONS = Object.freeze([
  '!src/**/*.spec.ts',
  '!src/**/*.d.ts',
  '!src/stryker-scope.data.ts',
  '!src/stryker-scope.types.ts'
])

/** Each shard and the files it mutates. */
export const MUTATION_SHARDS = Object.freeze({
  server: Object.freeze(['src/server/**/*.ts']),
  admin: Object.freeze(['src/admin/**/*.ts']),
  postgres: Object.freeze(['src/postgres/**/*.ts']),
  'testing-cases': Object.freeze(['src/testing/cases/**/*.ts']),
  support: Object.freeze([
    'src/*.ts',
    'src/testing/*.ts',
    'src/observability/**/*.ts',
    'src/shared/**/*.ts'
  ])
})

/**
 * Returns the value of Stryker's `--mutate` option for one shard.
 *
 * @param {string} name - The shard.
 * @returns {string | undefined} The comma-separated patterns, or `undefined` for an unknown shard.
 */
export function shardMutate(name) {
  if (!Object.hasOwn(MUTATION_SHARDS, name)) {
    return undefined
  }
  return [...MUTATION_SHARDS[name], ...MUTATION_EXCLUSIONS].join(',')
}

/**
 * Command-line entry.
 *
 * @param {readonly string[]} args - The arguments after the script path.
 * @returns {number} The process exit code.
 */
export function main(args) {
  const mutate = args.length === 1 ? shardMutate(args[0]) : undefined
  if (mutate === undefined) {
    console.error(`mutation-shards: name one of ${Object.keys(MUTATION_SHARDS).join(', ')}`)
    return 1
  }
  console.log(mutate)
  return 0
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}
