/**
 * Size gate: the brotli size of each subpath bundle against its budget.
 *
 * The six budgets are a constant table in bytes. Each is the exact brotli size of the subpath,
 * measured at the head that sets it, plus 30 bytes. A budget is raised only with the reason written
 * in the pull request that raises it. The reserved subpaths `./mongodb` and `./mysql` have no bundle and
 * no entry here.
 *
 * Usage: `node scripts/check-size.mjs [distDir]`. Exits non-zero when a bundle is over budget or
 * missing.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompressSync, constants } from 'node:zlib'

/**
 * Budget in bytes of brotli-compressed `index.mjs`, keyed by the directory under `dist/`: the
 * measured size plus 30 bytes (measured: server 12,495, admin 13,272, observability 3,304,
 * postgres 15,988, testing 12,887, shared 2,074).
 */
export const BUDGETS_BYTES = Object.freeze({
  server: 12_525,
  admin: 13_302,
  observability: 3_334,
  postgres: 16_018,
  testing: 12_917,
  shared: 2_104
})

/**
 * Measures a file after brotli compression at the maximum quality.
 *
 * @param {string} file - Path of the file to measure.
 * @returns {number} The compressed size in bytes.
 */
export function measureBrotliBytes(file) {
  const compressed = brotliCompressSync(readFileSync(file), {
    params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY }
  })
  return compressed.length
}

/**
 * Measures every bundle under a build directory and compares it with its budget.
 *
 * @param {string} distDir - The build output directory.
 * @param {Readonly<Record<string, number>>} [budgets] - Budget in bytes per subpath directory.
 * @returns {{ name: string, bytes: number | null, budget: number, isWithin: boolean }[]} One row
 *   per budgeted subpath; a missing bundle has a `null` size and is not within budget.
 */
export function checkSizes(distDir, budgets = BUDGETS_BYTES) {
  return Object.entries(budgets).map(([name, budget]) => {
    try {
      const bytes = measureBrotliBytes(join(distDir, name, 'index.mjs'))
      return { name, bytes, budget, isWithin: bytes <= budget }
    } catch (error) {
      if (typeof error === 'object' && error !== null && error.code === 'ENOENT') {
        return { name, bytes: null, budget, isWithin: false }
      }
      throw error
    }
  })
}

/**
 * Prints the size table and returns the process exit code.
 *
 * @param {string} distDir - The build output directory.
 * @returns {number} 0 when every bundle is within budget, 1 otherwise.
 */
export function run(distDir) {
  const rows = checkSizes(distDir)
  for (const { name, bytes, budget, isWithin } of rows) {
    const measured = bytes === null ? 'missing' : `${String(bytes)} B`
    console.log(
      `${isWithin ? 'ok  ' : 'FAIL'} ${name.padEnd(14)} ${measured} (budget ${String(budget)} B)`
    )
  }
  return rows.every((row) => row.isWithin) ? 0 : 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv[2] ?? 'dist')
}
