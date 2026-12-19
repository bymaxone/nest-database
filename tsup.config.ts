/**
 * Build configuration: one bundle per subpath.
 *
 * The package is ECMAScript modules only (the owner's answer to Q18 of the specification,
 * section 25.1): the format is `esm`, the JavaScript extension is `.mjs` and no CommonJS file is
 * emitted. On Node.js 26 a CommonJS consumer loads the same `.mjs` file with `require()`.
 *
 * Each entry has its own configuration so that it declares its own externals: every entry other
 * than `.` and `./shared` imports the core by package specifier, because bundling the core into
 * them would give each bundle its own copy of the classes and the injection tokens.
 */
import { defineConfig } from 'tsup'
import type { Options } from 'tsup'

const CORE_SPECIFIER = '@bymax-one/nest-database'

/** Every peer of the package and every `node:` builtin stays outside every bundle. */
const PEER_EXTERNALS: (string | RegExp)[] = [
  /^node:/,
  /^@nestjs\//,
  '@bymax-one/nest-core',
  '@prometheus-io/client',
  'pg',
  'reflect-metadata',
  'rxjs'
]

/** The core, its subpaths and the peers: what a non-core entry must not bundle. */
const NON_CORE_EXTERNALS: (string | RegExp)[] = [
  ...PEER_EXTERNALS,
  CORE_SPECIFIER,
  new RegExp(`^${CORE_SPECIFIER}/`)
]

/**
 * Builds the configuration of one subpath.
 *
 * @param directory - Directory under `src/` and under `dist/` that holds the subpath.
 * @param external - Specifiers the bundle must leave to the consumer's resolution.
 * @returns The tsup options of the subpath, without its `entry`, which each caller writes as a literal.
 */
function entryOptions(directory: string, external: (string | RegExp)[]): Options {
  return {
    outDir: `dist/${directory}`,
    format: ['esm'],
    dts: true,
    tsconfig: 'tsconfig.build.json',
    outExtension: () => ({ js: '.mjs' }),
    external,
    target: 'node26',
    platform: 'node',
    sourcemap: false,
    treeshake: true,
    minify: false,
    splitting: false,
    // Injects `__filename` into an ECMAScript module bundle that names it: the PostgreSQL adapter
    // resolves its driver's manifest from its own location.
    shims: true,
    // `pnpm clean` empties `dist` before the build; tsup must not clear sibling entries.
    clean: false
  }
}

/** The options of the `admin` entry, which the bundle test builds into a temporary directory. */
export const ADMIN_ENTRY_OPTIONS: Options = {
  ...entryOptions('admin', NON_CORE_EXTERNALS),
  entry: { index: 'src/admin/index.ts' }
}

export default defineConfig([
  { ...entryOptions('server', PEER_EXTERNALS), entry: { index: 'src/server/index.ts' } },
  { ...entryOptions('shared', PEER_EXTERNALS), entry: { index: 'src/shared/index.ts' } },
  ADMIN_ENTRY_OPTIONS,
  {
    ...entryOptions('observability', NON_CORE_EXTERNALS),
    entry: { index: 'src/observability/index.ts' }
  },
  { ...entryOptions('postgres', NON_CORE_EXTERNALS), entry: { index: 'src/postgres/index.ts' } },
  { ...entryOptions('testing', NON_CORE_EXTERNALS), entry: { index: 'src/testing/index.ts' } }
])
