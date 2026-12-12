# Phase 0 — scaffold-and-gates

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 6 / 6 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-12
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P0
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

The repository holds the specification, the governance files (`README.md`, `CHANGELOG.md`,
`SECURITY.md`, `CONTRIBUTING.md`, `CLAUDE.md`, `AGENTS.md`, `.github/`) and no source code. This
phase turns it into an empty package: six subpath entries that export nothing yet, the
ECMAScript-modules-only build, type-checking, linting, formatting, unit and end-to-end test
tooling, Stryker, the gates that can run without library source, and CI. The owner's answer to Q18
(§25.1), recorded in the roadmap, is ECMAScript modules only; roadmap reading G15 supersedes the
dual-build text of the specification (§3.2, §19.3) and gives the manifest, the build and the Jest
invocation these tasks write.

When the phase is done, `pnpm verify` passes on a clean clone, CI runs the same gates and exposes
one aggregate check named `CI passed`, and every later phase adds code under gates that already
exist. Nothing is published.

---

## Rules-of-phase

1. Versions come from the specification (§19.2, §19.4), never from the sibling library. A version
   that cannot be resolved on the npm registry stops the task; it is never replaced by another.
2. The module format is the owner's answer to Q18 (§25.1): ECMAScript modules only. Where
   roadmap reading G15 and the specification's dual-build text (§3.2, §19.3) differ, G15 governs.
3. No `.gitkeep`: each subpath directory exists because its `index.ts` does (§3.1).
4. Every gate script ships with a test that plants a violation and sees the gate fail.
5. Coverage is 100% on four axes with no excluded source file (§18.1).

---

## Reference docs

- `docs/technical_specification.md` §3.1, §3.2 (the subpath table and the core-external paragraph;
  its exports map is superseded by G15), §18.1, §18.4, §19.1, §19.2, §19.3, §19.4, §21
- `docs/plans/nest-database-plan.md` § Global conventions, § Readings (G15, G16)
- `CLAUDE.md` § Critical Rules, § Verification
- `AGENTS.md` § 5 Testing Strategy, § 6 Build and Publish
- `bymaxone/nest-cache` — layout and gate names only
  (`package.json` scripts, `tsup.config.ts`, `jest*.config.ts`, `stryker.config.json`,
  `scripts/`, `.github/workflows/ci.yml`)
- `/bymax-workflow:standards` skill

---

## Task index

| ID  | Task                                                                             | Status  | Priority | Size | Depends on |
| --- | -------------------------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 0.1 | Verify the platform line and write `package.json`                                | ✅ Done | P0       | M    | —          |
| 0.2 | Configure TypeScript, ESLint, Prettier and commit tooling                        | ✅ Done | P0       | M    | 0.1        |
| 0.3 | Build the six subpath entries as ECMAScript modules with `attw` and size budgets | ✅ Done | P0       | M    | 0.2        |
| 0.4 | Configure unit, coverage, end-to-end and mutation test tooling                   | ✅ Done | P0       | M    | 0.3        |
| 0.5 | Write the `check:core-driver-free` gate with planted violations                  | ✅ Done | P0       | M    | 0.4        |
| 0.6 | Wire CI, the `pnpm verify` aggregate and the repository verification section     | ✅ Done | P0       | M    | 0.5        |

---

## Tasks

### Task 0.1 — Verify the platform line and write `package.json`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: —
- **Owns**: no public name (the package manifest)

#### Description

Confirm that every version of the platform line in §19 resolves on the npm registry, then write
the package manifest: identity, module type, the ECMAScript-modules-only exports map of roadmap
G15, the empty `dependencies`, the peers of §19.2, `engines` and `packageManager` of §19.4, and the
published files.

#### Acceptance criteria

- [x] `node --version` reports a 26.x or later release, and `npm view` resolves `pnpm@12.28.0`,
      `@nestjs/common@^12.6.0`, `@nestjs/core@^12.6.0`, `rxjs@^7.0.0`, `reflect-metadata@^0.2.0`,
      `pg@8.23.0`, `@bymax-one/nest-core@1.8.0` and `@prometheus-io/client@0.16.1`; the output is
      pasted in the pull request description.
- [x] `dependencies` is `{}`; `peerDependencies` and `peerDependenciesMeta` equal §19.2 exactly
      (`pg`, `@bymax-one/nest-core`, `@prometheus-io/client` optional; NestJS, `reflect-metadata`
      and `rxjs` required) (AC-01, AC-02). The `pg` floor stays `^8.23.0`; it is lowered only with
      proof that an older release has every behaviour the adapter uses (U6).
- [x] `engines.node` is `>=26.0.0` and `packageManager` is `pnpm@12.28.0` (§19.4).
- [x] `"type"` is `"module"`; `exports` has one entry per subpath equal to
      `{ "types": "./dist/<dir>/index.d.ts", "default": "./dist/<dir>/index.mjs" }` plus
      `"./package.json"`; the top-level `types`, `sideEffects: false` and `files` equal the manifest
      of roadmap G15; `main`, `module` and `typesVersions` are absent; neither `./mongodb` nor
      `./mysql` appears (AC-06).
- [x] `pnpm install` produces a committed `pnpm-lock.yaml`.

#### Files to create / modify

- ✚ `package.json`
- ✚ `pnpm-lock.yaml`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 0 (scaffold-and-gates) — Task 0.1 of 6 (FIRST of this phase)

PRECONDITIONS
- The repository holds the specification (`docs/technical_specification.md`) and governance
  files, and no `package.json`.
- Network access to the npm registry.
- The owner's answer to Q18 (§25.1) is recorded in `docs/plans/nest-database-plan.md` § "Open
  questions of §25.1": ECMAScript modules only. Roadmap reading G15 supersedes the dual-build text
  of the specification (§3.2, §19.3).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §1.4 "Distribution Model", §3.2 "Subpath Exports" (the table
  only; its exports map is superseded by G15), §19.1 "`dependencies` — Empty", §19.2
  "`peerDependencies`", §19.4 "`engines` and `packageManager`", §21 "Versioning and Release"
- `docs/plans/nest-database-plan.md` § Readings, row G15 (the manifest to write)
- `CLAUDE.md` § Critical Rules 1
- `bymaxone/nest-cache/package.json` (layout only; its
  versions are older and must not be copied)

TASK
Prove the platform line of §19 is resolvable, then write `package.json` as roadmap G15 (in place
of §3.2's exports map), §19.1, §19.2 and §19.4 state it, and install to produce the lockfile.

DELIVERABLES

1. Verification (no file): run and keep the output for the pull request description:
   `node --version`, `npm view pnpm@12.28.0 version`, `npm view @nestjs/common@^12.6.0 version`,
   `npm view @nestjs/core@^12.6.0 version`, `npm view rxjs@^7.0.0 version`,
   `npm view reflect-metadata@^0.2.0 version`, `npm view pg@8.23.0 version`,
   `npm view @bymax-one/nest-core@1.8.0 version`, `npm view @prometheus-io/client@0.16.1 version`.
   If any command fails or Node.js is older than 26, STOP: report the exact failure. Never
   substitute another version — the line is the owner's decision D21.

2. `package.json`:
   - `name` `@bymax-one/nest-database`, `version` `0.0.0` (the first release, `0.1.0`, is set by
     the release phase), `description`, `license` `MIT`, `author`, `repository`
     (`bymaxone/nest-database`), `homepage`, `bugs`, `keywords` (no MongoDB or MySQL keyword:
     decision D18), `"type": "module"`.
   - `exports`, `types`, `sideEffects`, `files`: copy the JSON of roadmap G15 verbatim (six
     subpaths, each `{ "types", "default" }`, plus `./package.json`). Write no `main`, no `module`,
     no `typesVersions` and no `import` or `require` condition.
   - `"dependencies": {}`; `peerDependencies` and `peerDependenciesMeta`: copy §19.2 verbatim.
   - `engines` and `packageManager`: copy §19.4 verbatim.
   - `devDependencies`: only what this phase needs — `typescript`, `@types/node` (the 26 line),
     the NestJS 12 packages `@nestjs/common`, `@nestjs/core`, `@nestjs/testing`,
     `@nestjs/platform-express`, plus `reflect-metadata` and `rxjs` at the peer ranges. Later
     tasks add their own tools. `pg`, `@types/pg`, `@bymax-one/nest-core`,
     `@prometheus-io/client` and `testcontainers` are added by the phases that first use them.
   - `scripts`: leave an empty object; each later task adds the scripts of the tool it installs.
   - `publishConfig`: `{ "access": "public", "provenance": true }`.

3. `pnpm-lock.yaml`: produced by `pnpm install` under `pnpm@12.28.0` (use Corepack:
   `corepack enable && corepack prepare pnpm@12.28.0 --activate`).

Constraints:
- `dependencies` stays empty for the life of the package (§19.1).
- Do not add a peer that §19.2 does not list, and do not mark a NestJS peer optional.
- Do not copy the exports map, `main`, `module` or `typesVersions` of §3.2: roadmap G15 replaces
  them.
- English only; no attribution in the commit; Conventional Commits (`build: ...`).
- Do not edit `docs/technical_specification.md`.

Verification:
- `node -e "const p=require('./package.json');if(Object.keys(p.dependencies).length)process.exit(1)"` — expected: exit 0
- `node -e "const p=require('./package.json');console.log(Object.keys(p.exports))"` — expected:
  `.`, `./admin`, `./observability`, `./postgres`, `./testing`, `./shared`, `./package.json`
- `node -e "const p=require('./package.json');if(p.main||p.module||p.typesVersions||p.type!=='module')process.exit(1)"`
  — expected: exit 0
- `pnpm install --frozen-lockfile` — expected: succeeds

Completion Protocol (after the agent reports done):
1. Set task 0.1 to ✅ Done in `docs/tasks/phase-00-scaffold-and-gates.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P0 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 0.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(0.1)`, without attribution trailers.
```

---

### Task 0.2 — Configure TypeScript, ESLint, Prettier and commit tooling

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 0.1
- **Owns**: no public name (compiler, linter and formatter configuration)

#### Description

Configure the compiler with every strict flag of §18.1 and path aliases for the six package
specifiers, a flat ESLint configuration that turns the repository's import and suppression rules
into errors, Prettier from the repository `.prettierrc`, and commit hooks.

#### Acceptance criteria

- [x] `tsconfig.json` enables `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`
      and `noImplicitOverride`, emits no decorator metadata, and maps the six specifiers
      (`@bymax-one/nest-database`, `…/admin`, `…/observability`, `…/postgres`, `…/testing`,
      `…/shared`) to `src/<dir>/index.ts`.
- [x] ESLint fails on `any`, on any inline configuration comment (`noInlineConfig`), on a
      relative import of `src/server/` from another subpath, on `process.env` under `src/`, and on
      import order other than `node:` → external → internal → relative → types (AC-63).
- [x] `pnpm format:check` checks the whole repository with the root `.prettierrc`.
- [x] A commit with a non-conventional message is refused by the `commit-msg` hook.

#### Files to create / modify

- ✚ `tsconfig.json`, `tsconfig.build.json`, `tsconfig.jest.json`
- ✚ `eslint.config.mjs`
- ✚ `.prettierrc` (only if absent; the repository already carries it), `.prettierignore`
- ✚ `commitlint.config.cjs`, `.husky/pre-commit`, `.husky/commit-msg`
- ✎ `package.json` — dev dependencies and the scripts `typecheck`, `lint`, `lint:fix`,
  `format`, `format:check`, `prepare`

#### Agent prompt (EN)

```
You are a senior TypeScript tooling engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 0 (scaffold-and-gates) — Task 0.2 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Task 0.1 is ✅ Done: `package.json` and `pnpm-lock.yaml` exist; `pnpm install` succeeds.
- No `src/` directory exists yet.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.1 "Directory Tree", §3.2 "Subpath Exports" (the paragraph
  on the dual-package hazard), §18.1 "Gates" (Types, Suppressions, Comments rows)
- `CLAUDE.md` § Critical Rules 2, 3, 6 and 7
- `bymaxone/nest-cache/eslint.config.mjs` and its
  `tsconfig*.json` (layout only)

TASK
Configure TypeScript, ESLint, Prettier, commitlint and Husky so that every later file is checked
against the repository's rules from its first commit.

DELIVERABLES

1. `tsconfig.json`: `target` and `lib` for Node.js 26, `module` and `moduleResolution` suited to a
   tsup-bundled library (`Preserve`/`Bundler`), `strict`, `noUncheckedIndexedAccess`,
   `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`,
   `useUnknownInCatchVariables`, `experimentalDecorators: true`, `emitDecoratorMetadata: false`
   (the build emits no decorator metadata, which is why every provider uses an explicit
   `@Inject(TOKEN)`), `isolatedModules`, `verbatimModuleSyntax`, `paths` mapping the six package
   specifiers to `./src/<server|admin|observability|postgres|testing|shared>/index.ts`, `include`
   of `src`, `test`, `scripts`.
2. `tsconfig.build.json` (extends, `src` only, specs excluded) and `tsconfig.jest.json` (extends,
   adds Jest types).
3. `eslint.config.mjs` (flat config): `typescript-eslint` strict type-checked rules,
   `eslint-plugin-import-x` with the order `node:` → external → internal → relative → types,
   `eslint-plugin-security`, `eslint-config-prettier`. Set `linterOptions.noInlineConfig: true`
   and `reportUnusedDisableDirectives: 'error'`, so no `eslint-disable` comment can work.
   Rules as errors: `@typescript-eslint/no-explicit-any`, `@typescript-eslint/ban-ts-comment`
   (every directive banned, `ts-expect-error` included), `no-restricted-syntax` for
   `process.env` under `src/`, and `no-restricted-imports` with patterns that forbid, in files
   under `src/admin`, `src/observability`, `src/postgres` and `src/testing`, any relative path
   that reaches `src/server` (they import the core by the package specifier, §3.2). Boolean
   naming (`is`/`has`/`should`/`can`) through `@typescript-eslint/naming-convention`.
4. `.prettierrc`: if the file is absent, create it with exactly: `semi: false`,
   `singleQuote: true`, `tabWidth: 2`, `trailingComma: 'none'`, `printWidth: 100`,
   `endOfLine: 'lf'`, `bracketSpacing: true`, `arrowParens: 'always'`. If present, keep it.
   `.prettierignore`: `dist`, `coverage`, `reports`, `.stryker-tmp`, `pnpm-lock.yaml`.
5. `commitlint.config.cjs` extending `@commitlint/config-conventional`; Husky `pre-commit`
   running `lint-staged` (ESLint and Prettier on staged files) and `commit-msg` running
   commitlint.
6. `package.json` scripts: `typecheck` (`tsc --noEmit -p tsconfig.json`), `lint`
   (`eslint src scripts test`), `lint:fix`, `format` (`prettier --write .`), `format:check`
   (`prettier --check .`), `prepare` (`husky`). Add the dev dependencies these tools need, at
   their current major versions.

Constraints:
- No rule is relaxed to make an empty tree pass; an empty tree passes because it has no violation.
- Do not add a runtime dependency.
- English only, timeless comments in config files (state the constraint, never the history).
- Follow /bymax-workflow:standards.

Verification:
- `pnpm typecheck` — expected: 0 errors
- `pnpm lint` — expected: 0 problems (an empty `src` is acceptable at this point)
- `pnpm format:check` — expected: all files formatted
- `echo "bad message" | pnpm exec commitlint` — expected: non-zero exit

Completion Protocol (after the agent reports done):
1. Set task 0.2 to ✅ Done in `docs/tasks/phase-00-scaffold-and-gates.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P0 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 0.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(0.2)`, without attribution trailers.
```

---

### Task 0.3 — Build the six subpath entries as ECMAScript modules with `attw` and size budgets

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 0.2
- **Owns**: no public name (build configuration and the size gate)

#### Description

Create the six subpath entry files, build each to an ECMAScript module and its declaration file
with tsup, keep the core external in every non-core entry, prove the packed exports with `attw`,
and measure each subpath against a provisional brotli budget. The owner's answer to Q18 (§25.1),
recorded in the roadmap, is ECMAScript modules only (roadmap G15): the build emits no CommonJS
file.

#### Acceptance criteria

- [x] `src/server/index.ts`, `src/admin/index.ts`, `src/observability/index.ts`,
      `src/postgres/index.ts`, `src/testing/index.ts` and `src/shared/index.ts` exist, each with a
      file-header JSDoc and no export yet.
- [x] `pnpm build` emits `index.mjs` and `index.d.ts` under
      `dist/<server|admin|observability|postgres|testing|shared>/`, 12 files in all and no
      `.cjs` or `.d.cts` file (AC-03).
- [x] Every entry other than `.` and `./shared` treats `@bymax-one/nest-database` and every peer as
      external; no bundle contains a copy of another entry's code.
- [x] `pnpm check:exports` (`attw --pack . --profile esm-only`) passes (AC-03); the `strict`
      profile fails a package with no CommonJS entry.
- [x] `pnpm size` reports each subpath in KiB brotli against a provisional budget and fails when a
      budget is exceeded; reserved subpaths `./mongodb` and `./mysql` produce no output (AC-06).
- [x] The tsup configuration carries a comment stating that the package is ECMAScript modules
      only (owner's answer to Q18, §25.1): `format: ['esm']`, `.mjs` output, no CommonJS file.

#### Files to create / modify

- ✚ `src/server/index.ts`, `src/admin/index.ts`, `src/observability/index.ts`,
  `src/postgres/index.ts`, `src/testing/index.ts`, `src/shared/index.ts`
- ✚ `tsup.config.ts`
- ✚ `scripts/check-size.mjs`
- ✎ `package.json` — dev dependencies `tsup`, `@arethetypeswrong/cli`; scripts `clean`, `build`,
  `check:exports`, `size`

#### Agent prompt (EN)

```
You are a senior TypeScript build engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, tsup, attw.

CURRENT PHASE: 0 (scaffold-and-gates) — Task 0.3 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Tasks 0.1 and 0.2 are ✅ Done: `package.json` with the exports map of roadmap G15, the
  TypeScript, ESLint and Prettier configurations.
- The owner's answer to Q18 (§25.1) is recorded in `docs/plans/nest-database-plan.md` § "Open
  questions of §25.1": ECMAScript modules only. Roadmap reading G15 supersedes the dual-build text
  of the specification (§3.2, §19.3).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.1 "Directory Tree", §3.2 "Subpath Exports" (the table and
  the core-external paragraph; its exports map is superseded by G15), §18.1 "Gates"
  (`check:exports` and `size` rows), §25.1 "Open Questions" (Q18)
- `docs/plans/nest-database-plan.md` § Readings, row G15 (the answer and the manifest)
- `bymaxone/nest-cache/tsup.config.ts` and
  `bymaxone/nest-cache/scripts/check-size.mjs` (layout)

TASK
Create the six entry files and an ECMAScript-modules-only build that produces exactly the files
the exports map names, with the core kept external in the other entries, an `attw` check and a
size gate.

DELIVERABLES

1. `src/<dir>/index.ts` for `server`, `admin`, `observability`, `postgres`, `testing`, `shared`:
   a file-header JSDoc stating the subpath's purpose (one sentence from §3.2) and nothing else.
   An entry with no export compiles to an empty module; later phases add exports.
2. `tsup.config.ts`: one configuration object per entry so each can declare its own `external`.
   `format: ['esm']`, `dts: true`, `outExtension: () => ({ js: '.mjs' })`,
   `target: 'node26'`, `platform: 'node'`, `sourcemap: false`, `treeshake: true`, `clean` handled
   by the `clean` script. Each entry emits `index.mjs` and `index.d.ts`. Externals: every peer of §19.2 (and `node:` builtins) for all entries;
   `@bymax-one/nest-database` (and its subpaths) for `admin`, `observability`, `postgres` and
   `testing`, which import the core by package specifier (§3.2: bundling the core into them would
   give them their own copies of the classes and Symbol tokens). A short comment records that the
   package is ECMAScript modules only (owner's answer to Q18, §25.1): no CommonJS format, no
   `.cjs` output.
3. `scripts/check-size.mjs`: for each of the six subpaths, brotli-compress `dist/<dir>/index.mjs`,
   print KiB, and exit non-zero when a size exceeds its budget. Budgets are a
   constant table, provisional and generous enough for the full design (for example server 16,
   admin 16, observability 6, postgres 24, testing 16, shared 3 KiB), with a comment that task
   18.4 replaces them with measured sizes plus headroom. Export the measuring function so a test
   can call it on a fixture.
4. `package.json` scripts: `clean` (removes `dist`, `coverage`, `reports`), `build`
   (`pnpm clean && tsup`), `check:exports` (`attw --pack . --profile esm-only`, the profile the
   sibling packages run; `strict` fails an ECMAScript-modules-only package), `size`
   (`node scripts/check-size.mjs`).

Constraints:
- The build output must match the exports map exactly: per subpath `index.mjs` (the `default`
  condition) and `index.d.ts` (the `types` condition); no CommonJS file is emitted.
- No `.gitkeep`; no file outside the six entries in `src/` yet.
- English, timeless comments. Follow /bymax-workflow:standards.

Verification:
- `pnpm build && ls dist/*/index.{mjs,d.ts}` — expected: 12 files
- `pnpm check:exports` — expected: no problem reported under the `esm-only` profile
- `pnpm size` — expected: six subpaths listed, all within budget
- `pnpm lint && pnpm typecheck` — expected: 0 problems

Completion Protocol (after the agent reports done):
1. Set task 0.3 to ✅ Done in `docs/tasks/phase-00-scaffold-and-gates.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P0 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 0.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(0.3)`, without attribution trailers.
```

---

### Task 0.4 — Configure unit, coverage, end-to-end and mutation test tooling

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 0.3
- **Owns**: no public name (test configuration, the manifest test, the mutation-directive gate)

#### Description

Configure Jest for unit tests with 100% thresholds on four axes, a separate end-to-end
configuration, Stryker with `break: 100` and `ignoreStatic: false`, the mutation-directive check,
a type-test configuration, the first export-surface tests of the six entries and a test of the
package manifest.

#### Acceptance criteria

- [x] `pnpm test:cov` enforces 100% statements, branches, functions and lines over every
      `src/**/*.ts` file except specs and declaration files, with no other exclusion (AC-61).
- [x] The Jest module mapper resolves the six package specifiers to `src/`, so tests import the
      library the way consumers do.
- [x] `stryker.config.json` has `thresholds.break: 100`, `ignoreStatic: false`, incremental mode
      and the TypeScript checker (AC-62).
- [x] `pnpm check:mutants` fails on a `Stryker disable` comment without a reason and passes on one
      with a reason.
- [x] `src/<dir>/index.spec.ts` asserts that each entry loads and that its runtime export list
      equals an expected list (empty for now).
- [x] `scripts/__tests__/package-manifest.spec.ts` asserts the manifest of roadmap G15 and
      §19.1–§19.4 on `package.json` (`"type": "module"`, exports keys, each subpath entry exactly
      `{ types, default }`, no `main`, `module` or `typesVersions`, no reserved subpath, empty
      `dependencies`, peers and optional flags, engines, `packageManager`) (AC-01, AC-02, AC-06).
- [x] The scripts `test`, `test:cov` and `test:e2e` start Jest as
      `node --experimental-vm-modules --disable-warning=ExperimentalWarning node_modules/jest/bin/jest.js`,
      and `stryker.config.json` sets `testRunnerNodeArgs` to
      `["--experimental-vm-modules", "--disable-warning=ExperimentalWarning"]`, because NestJS 12
      ships ECMAScript modules only; the manifest test asserts both.

#### Files to create / modify

- ✚ `jest.config.ts`, `jest.e2e.config.ts`, `stryker.config.json`, `tsconfig.typetest.json`
- ✚ `scripts/check-mutation-directives.mjs`, `scripts/__tests__/check-mutation-directives.spec.ts`
- ✚ `scripts/__tests__/package-manifest.spec.ts`, `scripts/__tests__/check-size.spec.ts`
- ✚ `src/server/index.spec.ts`, `src/admin/index.spec.ts`, `src/observability/index.spec.ts`,
  `src/postgres/index.spec.ts`, `src/testing/index.spec.ts`, `src/shared/index.spec.ts`
- ✎ `package.json` — dev dependencies (Jest, ts-jest, Stryker and its Jest runner and TypeScript
  checker); scripts `test`, `test:cov`, `test:e2e`, `test:types`, `mutation`, `mutation:full`,
  `check:mutants`
- ✎ `.gitignore` — `coverage`, `reports`, `.stryker-tmp`, `dist` if absent

#### Agent prompt (EN)

```
You are a senior test-infrastructure engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, ts-jest, Stryker.

CURRENT PHASE: 0 (scaffold-and-gates) — Task 0.4 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Tasks 0.1–0.3 are ✅ Done: manifest, compiler and lint configuration, the six empty entries and
  the ECMAScript-modules-only build.
- The owner's answer to Q18 (§25.1) is recorded in `docs/plans/nest-database-plan.md` § "Open
  questions of §25.1": ECMAScript modules only. Roadmap reading G15 supersedes the dual-build text
  of the specification (§3.2, §19.3).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.2 "Subpath Exports" (the table; the manifest is G15's),
  §18.1 "Gates" (Coverage, Mutation rows), §18.2 "Unit Tests" (first two bullets), §18.4
  "End-to-end Proof" (last paragraph), §19.1, §19.2, §19.4
- `docs/plans/nest-database-plan.md` § Readings, row G15 (the manifest and the Jest invocation)
- `AGENTS.md` § 5 Testing Strategy
- `bymaxone/nest-cache/jest.config.ts`,
  `jest.e2e.config.ts`, `stryker.config.json`, `scripts/check-mutation-directives.mjs` (layout)

TASK
Configure every test runner the family uses with the gates of §18.1 and write the first tests:
the entry export surfaces, the package manifest and the scripts' own tests.

DELIVERABLES

1. `jest.config.ts`: `ts-jest` with `tsconfig.jest.json` (extends `tsconfig.json` with `module`
   `CommonJS`, as `bymaxone/nest-core` 1.8.0 does: the specs compile to CommonJS and
   `--experimental-vm-modules` lets them `require()` NestJS 12's ECMAScript modules; no `useESM`),
   `testEnvironment: 'node'`, roots `src`
   and `scripts/__tests__`, `testMatch` `**/*.spec.ts`, `moduleNameMapper` for the six package
   specifiers (`^@bymax-one/nest-database$` → `src/server/index.ts`, and one per subpath),
   `collectCoverageFrom: ['src/**/*.ts', '!src/**/*.spec.ts', '!src/**/*.d.ts']` (no other
   exclusion: §18.1 says "no exclusion"), `coverageThreshold.global` 100 on all four axes,
   `maxWorkers: '50%'`.
2. `jest.e2e.config.ts`: roots `test/e2e`, `testMatch` `**/*.e2e-spec.ts`, long `testTimeout`,
   the same mapper, `passWithNoTests: true` (the end-to-end suites arrive with the PostgreSQL
   phases; a comment states that the flag is removed once the first suite exists).
3. `stryker.config.json`: Jest runner, TypeScript checker, `coverageAnalysis: 'perTest'`,
   `mutate` = `src/**/*.ts` minus specs and declaration files, `thresholds` high/low/break 100,
   `ignoreStatic: false`, `incremental: true` with `reports/stryker-incremental.json`,
   `concurrency` bounded, `testRunnerNodeArgs`
   `["--experimental-vm-modules", "--disable-warning=ExperimentalWarning"]` (the Jest runner
   starts Jest in worker processes that need the flag NestJS 12's ECMAScript modules require).
4. `scripts/check-mutation-directives.mjs`: scans `src/` for `Stryker disable` comments; each must
   name the mutator and give a reason after a colon; a file-wide `Stryker disable all` is refused.
   Exports its scanning function; `scripts/__tests__/check-mutation-directives.spec.ts` plants a
   directive without a reason in an in-memory fixture and expects a failure, and one with a reason
   and expects a pass.
5. `tsconfig.typetest.json`: compiles `test/types/**/*.ts` (type-level tests added by later
   phases) against the `paths` aliases with `noEmit`.
6. `src/<dir>/index.spec.ts` for each of the six entries: Arrange the expected runtime export
   names (an empty array now), Act by importing the package specifier, Assert that
   `Object.keys(module).sort()` equals the expected list. Later phases extend these lists; they
   are the runtime half of §26 "nothing else is exported".
7. `scripts/__tests__/package-manifest.spec.ts`: reads `package.json` and asserts the exports keys
   of roadmap G15 (each subpath entry exactly `{ types, default }`, `"type": "module"`, no `main`,
   `module` or `typesVersions`), the absence of `./mongodb` and `./mysql`, `dependencies` empty,
   `peerDependencies` and `peerDependenciesMeta` equal to §19.2, `engines` and `packageManager`
   equal to §19.4, `sideEffects: false`, `files` of G15; the `test`, `test:cov` and `test:e2e`
   scripts start Jest through the `--experimental-vm-modules` invocation and `stryker.config.json`
   carries `testRunnerNodeArgs`.
8. `scripts/__tests__/check-size.spec.ts`: calls the measuring function of `check-size.mjs` on a
   small fixture and asserts the over-budget failure.
9. `package.json` scripts, where `JEST` is
   `node --experimental-vm-modules --disable-warning=ExperimentalWarning node_modules/jest/bin/jest.js` (NestJS 12
   ships ECMAScript modules only, so Jest runs on this invocation on every path): `test` (`JEST`),
   `test:cov` (`JEST --coverage`), `test:e2e` (`JEST --config jest.e2e.config.ts --runInBand`),
   `test:types` (`tsc --noEmit -p tsconfig.typetest.json`; it does not start Jest), `mutation`
   (`stryker run`), `mutation:full`
   (removes the incremental file, then `stryker run`), `check:mutants`
   (`node scripts/check-mutation-directives.mjs`).

Constraints:
- Every `it` names the scenario; Arrange–Act–Assert; one behaviour per test.
- No test opens a socket.
- English, timeless comments. Follow /bymax-workflow:standards.

Verification:
- `pnpm test:cov` — expected: all tests pass, thresholds met
- `pnpm test:e2e` — expected: passes with no suite
- `pnpm check:mutants` — expected: passes
- `pnpm exec stryker run --dryRunOnly` — expected: the dry run completes

Completion Protocol (after the agent reports done):
1. Set task 0.4 to ✅ Done in `docs/tasks/phase-00-scaffold-and-gates.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P0 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 0.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(0.4)`, without attribution trailers.
```

---

### Task 0.5 — Write the `check:core-driver-free` gate with planted violations

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 0.4
- **Owns**: no public name (the `check:core-driver-free` gate)

#### Description

Write the gate of §18.1 that keeps the core engine-neutral: a static scan of imports by
directory, and a dynamic proof that the built `.`, `./admin`, `./observability`, `./testing` and
`./shared` entries load, by `import()` and by `require()`, when `pg` cannot be resolved. On
Node.js 26 `require()` loads the same `.mjs` file `import()` does; the package has no CommonJS
file.

#### Acceptance criteria

- [x] The static scan fails when a file outside `src/postgres/` imports `pg` (or a `pg-*`
      package), when a file outside `src/observability/` imports `@bymax-one/nest-core` or
      `@prometheus-io/client`, when a file outside `src/server/outage/` imports `rxjs`, and when
      any file imports `mongodb` or `mysql2`.
- [x] The dynamic proof loads the five built `index.mjs` entries, once by `import()` and once by
      `require()`, with resolution hooks that make `pg` unresolvable, and fails if any load
      throws (AC-04).
- [x] Each rule has a test that plants a violation in a fixture tree and sees the gate fail, and a
      clean fixture that passes.
- [x] `pnpm check:core-driver-free` passes on the repository after `pnpm build`.

#### Files to create / modify

- ✚ `scripts/check-core-driver-free.mjs`
- ✚ `scripts/__tests__/check-core-driver-free.spec.ts`
- ✚ `scripts/__fixtures__/driver-free/` — clean and violating fixture trees (real files, no
  placeholder)
- ✎ `package.json` — script `check:core-driver-free`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest.

CURRENT PHASE: 0 (scaffold-and-gates) — Task 0.5 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Tasks 0.1–0.4 are ✅ Done: the six entries build as ECMAScript modules; Jest runs
  `scripts/__tests__`.
- The owner's answer to Q18 (§25.1) is recorded in `docs/plans/nest-database-plan.md` § "Open
  questions of §25.1": ECMAScript modules only. Roadmap reading G15 supersedes the dual-build text
  of the specification (§3.2, §19.3).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §1.5 "Design Principles" (principle 2), §2.1 "Core and
  Adapters" (last paragraph), §6.7 "What an Adapter May Not Do" (rule 8), §18.1 "Gates"
  (`check:core-driver-free` row), §26 "Acceptance Criteria" (Package and surface)
- `CLAUDE.md` § Critical Rules 4

TASK
Implement the `check:core-driver-free` gate as two checks — a static import scan by directory and
a dynamic load of the built core entries with `pg` made unresolvable — each proved by planted
violations.

DELIVERABLES

1. `scripts/check-core-driver-free.mjs`:
   - `scanImports(rootDir)`: walks `.ts` files under `rootDir` (specs included), parses import and
     export-from specifiers and dynamic `import()` / `require()` calls with string literals, and
     returns every violation of these rules: `pg` and `pg-*` only under `postgres/`;
     `@bymax-one/nest-core` and `@prometheus-io/client` only under `observability/`; `rxjs` only
     under `server/outage/`; `mongodb` and `mysql2` nowhere in the first version.
   - `proveLoadsWithoutDriver(distDir)`: spawns one Node.js child per entry and loading mode
     (`dist/{server,admin,observability,testing,shared}/index.mjs` loaded with `import()` and
     again with `require()`, which Node.js 26 supports for an ECMAScript module), each started
     with a resolution hook that makes `pg` fail to resolve with `MODULE_NOT_FOUND`, and collects
     failures. Use the documented module
     customization hooks of Node.js 26 (`module.registerHooks`, loaded through `--import`), which
     cover both `import` and `require`; never patch a private member of `node:module`.
   - The CLI runs both against `src/` and `dist/`, prints each violation with its file and rule,
     and exits non-zero on any. It refuses to run the dynamic proof when `dist/` is missing,
     telling the caller to run `pnpm build` first.
2. `scripts/__fixtures__/driver-free/`: a clean tree and one violating tree per rule (for example
   `bad-pg/server/x.ts` importing `pg`), plus one built-entry fixture that imports `pg` at load
   to prove the dynamic check catches it.
3. `scripts/__tests__/check-core-driver-free.spec.ts`: one test per rule on its violating fixture
   (expects the violation, its file and rule), one on the clean fixture (expects none), one for
   the dynamic proof on the `pg`-importing fixture (expects failure) and one on a fixture that
   imports nothing (expects success).
4. `package.json` script `check:core-driver-free` (`node scripts/check-core-driver-free.mjs`).

Constraints:
- Read the Node.js 26 documentation of module customization hooks before writing the loader; do
  not code the API from memory, and do not reach into a private field of `node:module`.
- The gate matches import specifiers exactly; a substring match on file content is not enough.
- English, timeless comments. Follow /bymax-workflow:standards.

Verification:
- `pnpm build && pnpm check:core-driver-free` — expected: exit 0
- `pnpm test scripts/__tests__/check-core-driver-free.spec.ts` — expected: all pass
- Temporarily add `import 'pg'` to `src/server/index.ts`, run the gate, expect failure, revert

Completion Protocol (after the agent reports done):
1. Set task 0.5 to ✅ Done in `docs/tasks/phase-00-scaffold-and-gates.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P0 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 0.5 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(0.5)`, without attribution trailers.
```

---

### Task 0.6 — Wire CI, the `pnpm verify` aggregate and the repository verification section

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 0.5
- **Owns**: no public name (CI workflows, the `verify` and `check:hygiene` scripts)

#### Description

Compose every gate into `pnpm verify`, add a hygiene gate for the rules no linter covers
(suppression directives, environment reads, `.gitkeep`, comments that narrate a phase or a task,
request scope), wire CI with one aggregate check, schedule mutation on `main` and weekly, and
replace the specification-stage verification section of `CLAUDE.md`.

#### Acceptance criteria

- [x] `pnpm verify` runs, in order: `format:check`, `lint`, `typecheck`, `check:hygiene`,
      `check:mutants`, `test:cov`, `test:types`, `build`, `check:exports`, `size`,
      `check:core-driver-free`; it passes on the repository.
- [x] `pnpm check:hygiene` fails on a planted `@ts-ignore`, `@ts-expect-error`, `eslint-disable`,
      `istanbul ignore`, `process.env` under `src/`, `.gitkeep`, `Scope.REQUEST`, and a source
      comment that names a phase or a task number (AC-63, AC-64).
- [x] `.github/workflows/ci.yml` runs `pnpm verify` on pull requests and pushes to `main` and ends
      in one job named `CI passed` that fails when any dependency failed or was cancelled.
- [x] No workflow step starts Jest except through the `pnpm test*` scripts or with the
      `--experimental-vm-modules --disable-warning=ExperimentalWarning` invocation of task 0.4,
      and none starts Stryker except through `pnpm mutation*`, which carry `testRunnerNodeArgs`.
- [x] Mutation runs on push to `main` (incremental) and on a weekly schedule (cold), never on a
      pull request, and fails below a score of 100 (§18.4) (AC-62).
- [x] `CLAUDE.md` § Verification lists the real commands, and its platform line is confirmed to say
      Node.js 26, NestJS 12 and `@prometheus-io/client` (roadmap G16).

#### Files to create / modify

- ✚ `scripts/check-source-hygiene.mjs`, `scripts/__tests__/check-source-hygiene.spec.ts`
- ✚ `.github/workflows/ci.yml`, `.github/workflows/mutation.yml`
- ✎ `package.json` — scripts `check:hygiene`, `verify`
- ✎ `CLAUDE.md` — § Verification and the platform line only

#### Agent prompt (EN)

```
You are a senior CI and release engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, GitHub
Actions.

CURRENT PHASE: 0 (scaffold-and-gates) — Task 0.6 of 6 (LAST of this phase)

PRECONDITIONS
- Tasks 0.1–0.5 are ✅ Done: every gate script exists and passes locally.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §18.1 "Gates", §18.4 "End-to-end Proof" (last paragraph),
  §19.3 "Compatibility Matrix", §21 "Versioning and Release" (Release mechanics)
- `docs/plans/nest-database-plan.md` § Readings, row G16
- `CLAUDE.md` (whole file; it is short)
- `bymaxone/nest-cache/.github/workflows/ci.yml` and
  `mutation-full.yml` (structure: reusable org pipeline, `CI passed` aggregate, actions pinned by
  commit SHA)

TASK
Make `pnpm verify` the single local gate, add the hygiene gate, run the same gates in CI with one
aggregate required check, schedule mutation, and replace the verification section of `CLAUDE.md`.

DELIVERABLES

1. `scripts/check-source-hygiene.mjs` with an exported scanner and a CLI. Rules, each reported
   with file and line: under `src/`, `scripts/` and `test/`, the strings `@ts-ignore`,
   `@ts-expect-error`, `eslint-disable`, `istanbul ignore`, `c8 ignore`; under `src/`,
   `process.env` and `Scope.REQUEST`; anywhere in the repository except `node_modules`, a file
   named `.gitkeep`; in a comment of a `src/` file, a phase or task reference (`/\b(phase|task)\s*\d/i`
   and `/\bP\d{1,2}\b/`). The scanner skips its own fixtures directory.
   `scripts/__tests__/check-source-hygiene.spec.ts`: one planted violation per rule in an
   in-memory or fixture tree, and a clean tree.
2. `package.json`: `check:hygiene` (`node scripts/check-source-hygiene.mjs`) and `verify`
   chaining, in this order: `format:check`, `lint`, `typecheck`, `check:hygiene`,
   `check:mutants`, `test:cov`, `test:types`, `build`, `check:exports`, `size`,
   `check:core-driver-free`. Later phases append their gates to this chain.
3. `.github/workflows/ci.yml`: on `pull_request` and `push` to `main`, `workflow_dispatch`;
   `permissions: contents: read`; concurrency per ref. Every step that runs tests goes through a
   package script (`pnpm verify`, `pnpm test:e2e`, `pnpm mutation*`); a step that must run Jest
   directly uses `node --experimental-vm-modules --disable-warning=ExperimentalWarning node_modules/jest/bin/jest.js`. Use the org's reusable pipeline as the
   sibling does if its inputs accept Node.js 26 and `pnpm@12.28.0`; otherwise inline jobs that
   set up Node.js 26 and pnpm through Corepack, install with `--frozen-lockfile` and run
   `pnpm verify`. Pin every third-party action by commit SHA with the version in a comment. End
   with the job `CI passed` (`if: always()`, `needs` every other job) that prints a table of each
   dependency's result and fails when any is `failure` or `cancelled`.
4. `.github/workflows/mutation.yml`: on `push` to `main` runs `pnpm mutation` (incremental, with
   the incremental file cached); on a weekly `schedule` and on `workflow_dispatch` runs
   `pnpm mutation:full`. Never on `pull_request`. Any step that lists tests or runs Jest outside
   Stryker (for example an inventory of the mutation targets) uses the invocation of task 0.4.
5. `CLAUDE.md`: replace the § Verification section with the commands of `pnpm verify`, plus
   `pnpm test:e2e` (needs Docker, active once end-to-end suites exist) and `pnpm mutation`. Confirm
   that the runtime line says Node.js 26+ and NestJS 12 and the observability peers are
   `@bymax-one/nest-core` and `@prometheus-io/client` (decision D21, §19.2), and correct any of
   them that differs. Change nothing else.

Constraints:
- No gate is weakened to pass; the hygiene rules have no allowlist other than their own fixtures.
- Comments in workflows are timeless: they state why a job exists, never when it was added.
- English only. Follow /bymax-workflow:standards.

Verification:
- `pnpm verify` — expected: every step passes
- `pnpm test scripts/__tests__/check-source-hygiene.spec.ts` — expected: all pass
- `pnpm exec prettier --check .github CLAUDE.md` — expected: formatted
- Push the branch and open the pull request: the `CI passed` check is green

Completion Protocol (after the agent reports done):
1. Set task 0.6 to ✅ Done in `docs/tasks/phase-00-scaffold-and-gates.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P0 row in `docs/plans/nest-database-plan.md` (status ✅ when all six tasks are
   done, `6/6`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 0.6 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(0.6)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 0.1 ✅ 2026-12-12 — package.json with the ESM-only exports map, empty dependencies, the §19.2 peers and the pnpm 12.28.0 lockfile
- 0.2 ✅ 2026-12-12 — TypeScript, ESLint, Prettier, commitlint and Husky configured; lint planted violations fail
- 0.3 ✅ 2026-12-12 — six empty subpath entries, ESM-only tsup build (12 files), attw esm-only check and brotli size budgets
- 0.4 ✅ 2026-12-12 — Jest unit and e2e configs, 100% coverage thresholds, Stryker break 100, mutation-directive gate, entry, manifest, size and lint planted-violation tests
- 0.5 ✅ 2026-12-12 — check:core-driver-free gate: static import scan by directory plus import and require load proof with pg made unresolvable, each proved by planted fixtures
- 0.6 ✅ 2026-12-12 — pnpm verify aggregate, source-hygiene gate with planted violations, CI with the CI passed aggregate, mutation workflow on main and weekly, CLAUDE.md verification section

<!-- entries will be added as tasks complete -->
