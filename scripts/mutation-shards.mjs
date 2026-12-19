/**
 * The shards of the cold mutation run, so that each fits the time limit of one CI job.
 *
 * A cold run of every mutant takes longer than a GitHub-hosted job may run, so the release
 * workflow runs one job per shard. `mutation-shards.json` names the files of each shard and, beside
 * each file, its estimated minutes: the file's executed mutants in the last measured cold run times
 * the cost of one mutant in that directory, and one minute for a file with no mutant. The shards
 * are packed so that their totals are as even as the largest file allows. A test proves that
 * together the shards mutate exactly the files `stryker.config.json` mutates, each in one shard
 * only, so a new file outside every shard fails the build instead of going unmutated in a release.
 *
 * Usage: `node scripts/mutation-shards.mjs <shard>` prints the value of Stryker's `--mutate`
 * option for that shard. An unknown shard exits non-zero and prints nothing.
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/**
 * Each shard and the estimated minutes of each file it mutates.
 *
 * @type {Readonly<Record<string, Readonly<Record<string, number>>>>}
 */
export const MUTATION_SHARDS = Object.freeze(
  JSON.parse(readFileSync(new URL('./mutation-shards.json', import.meta.url), 'utf8'))
)

/**
 * Returns the value of Stryker's `--mutate` option for one shard.
 *
 * @param {string} name - The shard.
 * @returns {string | undefined} The comma-separated files, or `undefined` for an unknown shard.
 */
export function shardMutate(name) {
  if (!Object.hasOwn(MUTATION_SHARDS, name)) {
    return undefined
  }
  return Object.keys(MUTATION_SHARDS[name]).join(',')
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
