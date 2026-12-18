/**
 * Size gate: the brotli size of each subpath bundle against its budget.
 *
 * The six budgets are a constant table. Each is the measured brotli size of the subpath plus 10%
 * headroom, rounded up to the next 0.5 KiB. A budget is raised only with the reason written in the
 * pull request that raises it. The reserved subpaths `./mongodb` and `./mysql` have no bundle and
 * no entry here.
 *
 * Usage: `node scripts/check-size.mjs [distDir]`. Exits non-zero when a bundle is over budget or
 * missing.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompressSync, constants } from 'node:zlib'

const BYTES_PER_KIB = 1024

/**
 * Budget in KiB of brotli-compressed `index.mjs`, keyed by the directory under `dist/`: the
 * measured size plus headroom, rounded up to the next 0.5 KiB except postgres, whose budget is the
 * largest 0.01 KiB at or below its measured 15,924 bytes plus 30 (measured: server 12.20, admin 12.96,
 * observability 3.23, testing 12.58, shared 2.03).
 */
export const BUDGETS_KIB = Object.freeze({
  server: 13.5,
  admin: 14.5,
  observability: 4,
  postgres: 15.58,
  testing: 14,
  shared: 2.5
})

/**
 * Measures a file after brotli compression at the maximum quality.
 *
 * @param {string} file - Path of the file to measure.
 * @returns {number} The compressed size in KiB.
 */
export function measureBrotliKib(file) {
  const compressed = brotliCompressSync(readFileSync(file), {
    params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY }
  })
  return compressed.length / BYTES_PER_KIB
}

/**
 * Measures every bundle under a build directory and compares it with its budget.
 *
 * @param {string} distDir - The build output directory.
 * @param {Readonly<Record<string, number>>} [budgets] - Budget in KiB per subpath directory.
 * @returns {{ name: string, kib: number | null, budget: number, isWithin: boolean }[]} One row
 *   per budgeted subpath; a missing bundle has a `null` size and is not within budget.
 */
export function checkSizes(distDir, budgets = BUDGETS_KIB) {
  return Object.entries(budgets).map(([name, budget]) => {
    try {
      const kib = measureBrotliKib(join(distDir, name, 'index.mjs'))
      return { name, kib, budget, isWithin: kib <= budget }
    } catch (error) {
      if (typeof error === 'object' && error !== null && error.code === 'ENOENT') {
        return { name, kib: null, budget, isWithin: false }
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
  for (const { name, kib, budget, isWithin } of rows) {
    const measured = kib === null ? 'missing' : `${kib.toFixed(2)} KiB`
    console.log(
      `${isWithin ? 'ok  ' : 'FAIL'} ${name.padEnd(14)} ${measured} (budget ${budget} KiB)`
    )
  }
  return rows.every((row) => row.isWithin) ? 0 : 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv[2] ?? 'dist')
}
