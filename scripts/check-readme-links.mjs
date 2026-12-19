/**
 * Runs the README link check of the published-surface gate on its own: every link in the README
 * points somewhere real. It reaches the network, so it is not part of `pnpm verify`.
 *
 * Usage: `node scripts/check-readme-links.mjs`. Exits non-zero when a link is broken.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { checkLinks } from './published-surface-links.mjs'

const root = resolve(import.meta.dirname, '..')
const failures = []
await checkLinks({
  readme: readFileSync(join(root, 'README.md'), 'utf8'),
  root,
  fail: (check, detail) => failures.push(`${check}: ${detail}`)
})
for (const failure of failures) {
  console.error(failure)
}
process.exitCode = failures.length === 0 ? 0 : 1
