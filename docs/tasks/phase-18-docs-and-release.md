# Phase 18 — docs-and-release

> **Status**: 🟡 Partial &nbsp;·&nbsp; **Progress**: 5 / 5 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-14
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P18
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

The library is built, proved end to end on PostgreSQL 15 and 19 and through PgBouncer, and its
security model is held by the secrets test, the threat matrix and the public-surface gate. The
pull requests of phases 15 and 16 recorded the facts the end-to-end suites established (U9,
PgBouncer's handling of startup parameters, the withheld-text share), and their assertions encode
them.

This phase writes what ships with the package (the README and the CHANGELOG) and the repository
documents around it, freezes the API surface with a gate and its baseline, proves the packed
tarball by `import` and by `require()` with a dogfood smoke test, sets the final size budgets, adds the
release workflow and audits every item of §26 against evidence. It ends with the repository ready
for the owner to tag `0.1.0`; the tag and the publication are the owner's acts.

---

## Rules-of-phase

1. The README and the CHANGELOG ship in the package: write them as a release would, because a
   correction to either is a patch release (§21).
2. No tag and no publish from the chain; the release workflow is proved by a dry run only.
3. Every statement of fact in the README is taken from the specification or from a test that
   asserts it; nothing is written from memory.
4. Documents are English and timeless, with no mention of a phase or a task.

---

## Reference docs

- `docs/technical_specification.md` §1, §3.2, §3.3, §4.3, §7.2, §8.5, §9.2, §10.2, §10.8, §12.2,
  §13, §14.8, §17, §18.1, §18.4, §19, §20, §21, §23.2, §24, §25.1, §26
- `docs/plans/nest-database-plan.md` § Readings (G1–G60; G55 and G56 apply in this phase),
  § Acceptance traceability (§26),
  § Facts not confirmed in official documentation
- `README.md`, `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md` as they
  stand
- `bymaxone/nest-cache` — README layout and release workflow
  structure only
- `/bymax-workflow:standards` skill

---

## Task index

| ID   | Task                                                                    | Status  | Priority | Size | Depends on |
| ---- | ----------------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 18.1 | Write the README                                                        | ✅ Done | P0       | L    | 17.4       |
| 18.2 | Update `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md` and `AGENTS.md` | ✅ Done | P0       | M    | 18.1       |
| 18.3 | Build the API-surface gate and commit its baseline                      | ✅ Done | P0       | M    | 18.2       |
| 18.4 | Write the dogfood smoke test and set the final size budgets             | ✅ Done | P0       | M    | 18.3       |
| 18.5 | Add the release workflow and audit §26                                  | ✅ Done | P0       | M    | 18.4       |

---

## Tasks

### Task 18.1 — Write the README

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 17.4
- **Owns**: no public name (the README and its completeness test)

#### Description

Write the README that ships with the package: everything the last-but-two item of §26 lists, the
setup guide, the remedy texts, the known limitations, and the facts the end-to-end suites settled.
A test fails when an option, an error code, a metric, a remedy code or a withheld reason is missing
from it.

#### Acceptance criteria

- [x] The README documents: the status, every subpath, every option with its default, the bounds,
      the error codes, the metrics, the security model, the setup guide, the platform line, the
      automatic outage translation and what it does not reach, the warm floor of `pool.min` next to
      the option, the cache and its two markers, the withholding reasons, a controller example
      behind a guard, "What This Library Does NOT Do" (it does not authenticate, does not write,
      does not accept a query) and the planned adapters (AC-65).
- [x] The README states the U9 result recorded by task 16.1: how partitioned tables and
      materialized views appear in the dataset list on the supported versions (§23.2, L9).
- [x] The README states the PgBouncer guidance of §14.8 with the startup-parameter behaviour task
      16.6 observed, the supported PostgreSQL range and the behaviour on older servers (§14.3).
- [x] The README states, where a user meets them, the readings the code applies:
      `statementTextMaxLength: 0` returns empty texts marked truncated (roadmap G2), `limit` is
      refused on a section that is not a list (G12), and the units of
      `parsePoolParametersFromUrl` (G19).
- [x] `scripts/__tests__/readme.spec.ts` fails when any option name of §4.3, §7.2 and §10.2, any
      code of §12.2, any metric of §9.2, any remedy code of §17.4 or any member of
      `OPERATION_TEXT_WITHHELD_REASONS` is absent from the README.

#### Files to create / modify

- ✎ `README.md`
- ✚ `scripts/__tests__/readme.spec.ts`

#### Agent prompt (EN)

```
You are a senior technical writer and library engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0; optional peers pg ^8.23.0,
@bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 18 (docs-and-release) — Task 18.1 of 5 (FIRST of this phase)

PRECONDITIONS
- Phases 0–17 are merged; every gate and every end-to-end suite passes.
- `test/e2e/admin/admin-known-data.e2e-spec.ts` asserts how partitioned tables and materialized
  views appear (U9), and `test/e2e/admin/admin-pooler.e2e-spec.ts` asserts how PgBouncer treats a
  startup parameter; read both assertions and their JSDoc.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §1 "Vision and Value Proposition", §3.2 "Subpath Exports",
  §4.3 "Options table with defaults", §7.2 "`PostgresAdapterOptions`", §8.5 "Automatic
  Translation — `DatabaseOutageInterceptor`", §9.2 "Metrics — `DatabasePoolMetrics`",
  §10.2 "Options and Bounds", §10.4 "Result Shapes" ("The server version"), §10.8 "Result Cache",
  §12.2 "Code Table", §13.4 "Statement Text",
  §13.6 "Multi-tenancy Stance", §14.3 "PostgreSQL Version Differences", §14.8 "A Pooler in
  Transaction Mode (PgBouncer)", §17 "Setup Guide (PostgreSQL)", §19.3 "Compatibility Matrix",
  §20 "What is NOT in the Package", §23.2 "Known Limitations", §24 "Example Integration",
  §26 "Acceptance Criteria" (the README item)
- `docs/plans/nest-database-plan.md` § Readings, rows G2, G12 and G19
- `README.md` as it stands (keep the badges and the family's tone)
- `bymaxone/nest-cache/README.md` (section layout only)

TASK
Write the README the package ships, covering every item §26 lists and every fact a user needs to
set up and operate the library safely, and add a test that keeps it complete.

DELIVERABLES

1. `README.md`, in this order (headings may be adjusted to the family's layout):
   - Title, one-paragraph summary, status (`0.1.0`, pre-stable: the "Apply to a consumer" note of
     the CHANGELOG is the compatibility contract, §21).
   - Installation: the platform line (Node.js 26, NestJS 12, `@prometheus-io/client` 0.16,
     `@bymax-one/nest-core` 1.8), required and optional peers, "install only your driver".
   - Quick start: the wiring of §24.1 and the pool handed to an ORM (§24.2).
   - Subpaths: the table of §3.2 (`./mongodb` and `./mysql` are reserved, not exported).
   - Configuration: every option of §4.3 with its default and bound; `pool.min` with the warm floor
     next to it (decision D34); every option of §7.2; `parsePoolParametersFromUrl` with the units of
     its parameters (G19).
   - Outage translation: what is automatic, the 503 body, `guard` for guards, middleware, workers
     and jobs, `outageClassifiers`, `isOutageTranslationEnabled`, and what the interceptor does not
     reach (§8.5, §23.2 L8).
   - Admin service: the methods of §10.3, the bounds of §10.2, `not_supported` versus
     `not_available` with the English text of every remedy code of §17.4, the cache and its two
     markers `isCached` and `readAt` and `shouldBypassCache` (§10.8), operation text with the four
     withholding reasons and the constant check (§13.4), `hasHiddenOperations` and the
     `not_available` answer when nothing visible ranks and the source hides operations from the
     admin role (§6.5, §11.5), `statementTextMaxLength: 0` (G2), client
     masking and the two flags (§13.5), `adminAccess`, sections with `limit` refused on a section
     that is not a list (G12), `describeConfig()` with `serverVersion` as the server reports it
     and `null` when the server is unreachable, the read was rejected, or the engine reports none
     (§10.4), and the controller example of §24.4 behind the application's guard.
   - Observability: the readiness indicator and the seven metrics of §9.2 with names, types,
     labels and buckets; the log event codes.
   - Error codes: the table of §12.2.
   - Security model: trust boundaries, the dedicated monitoring role, operator-only admin surface
     (§13.6), "a value written into an identifier is the application's defect" (§13.4).
   - Setup guide: §17.1, §17.2, §17.3 verbatim in substance.
   - Operating notes: PostgreSQL versions (15–19; older servers: pool works, admin reads unproven,
     §14.3), PgBouncer in transaction mode with the startup-parameter finding of task 16.6
     (§14.8), read replicas, TLS, and the dataset-list behaviour for partitioned tables and
     materialized views as task 16.1 asserted it (U9, §23.2 L9).
   - Known limitations: L1–L14 of §23.2 in plain words.
   - What This Library Does NOT Do: §20, opening with "it does not authenticate, does not write,
     does not accept a query".
   - Planned adapters: MongoDB and MySQL, reserved subpaths, no date (decision D18 keeps their
     topics out until they exist).
   - License.
2. `scripts/__tests__/readme.spec.ts`: reads `README.md` and asserts that it contains every option
   name of §4.3, §7.2 and §10.2 (transcribed into the test), every value of `DATABASE_ERROR_CODES`,
   every metric name constant of `./observability`, every remedy code of §17.4, every member of
   `OPERATION_TEXT_WITHHELD_REASONS`, the sentence fragments "does not authenticate", "does not
   write" and "does not accept a query", and "operator-only".

Constraints:
- No code example uses `any`, string injection tokens or a free-form query; every example compiles
  against the public API (copy from §24 and adjust names only).
- No mention of a phase, a task or how the library was built; English only.
- Follow /bymax-workflow:standards.

Verification:
- `pnpm test scripts/__tests__/readme.spec.ts` — expected: passes
- `pnpm format:check` — expected: README formatted
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 18.1 to ✅ Done in `docs/tasks/phase-18-docs-and-release.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P18 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 18.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(18.1)`, without attribution trailers.
```

---

### Task 18.2 — Update `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md` and `AGENTS.md`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 18.1
- **Owns**: no public name (the repository documents around the README)

#### Description

Write the first release's CHANGELOG entry, bring `SECURITY.md` in line with the threat model, give
`CONTRIBUTING.md` the real gates, the end-to-end and mutation workflow, the adapter checklist and
the release steps, and align `AGENTS.md` (and any remaining line of `CLAUDE.md`) with the platform
line and the code as built.

#### Acceptance criteria

- [x] `CHANGELOG.md` has an entry `## [0.1.0] - Unreleased` listing what the first release adds,
      per subpath, with an "Apply to a consumer" section (AC-66).
- [x] `SECURITY.md` states the reporting channel, the supported versions, the threat model in
      summary (§13.1, §13.2), what is out of scope (a value written into an identifier, an admin
      route without a guard, a tenant seeing platform-wide figures) and that the library does not
      authenticate.
- [x] `CONTRIBUTING.md` lists the gates of `pnpm verify`, how to run the end-to-end suites (Docker,
      images pinned by digest), mutation testing, the adapter checklist of §16.1 and the release
      steps (replace "Unreleased" with the date, bump, tag on `main`).
- [x] `AGENTS.md` and `CLAUDE.md` name Node.js 26, NestJS 12 and `@prometheus-io/client`, and the
      status line says the package is implemented and unreleased (roadmap G16).

#### Files to create / modify

- ✎ `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`
- ✎ `CLAUDE.md` — only lines still stale after task 0.6

#### Agent prompt (EN)

```
You are a senior open-source maintainer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0.

CURRENT PHASE: 18 (docs-and-release) — Task 18.2 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 18.1 is ✅ Done: the README is complete and tested.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.3 "Public API", §13.1 "Trust Boundaries", §13.2 "Threats
  and Mitigations", §13.4 "Statement Text" (What stays out of scope), §13.6 "Multi-tenancy
  Stance", §16.1 "Checklist", §18.1 "Gates", §18.4 "End-to-end Proof" (last paragraph),
  §21 "Versioning and Release"
- `docs/plans/nest-database-plan.md` § Readings, rows G16 and G56
- `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`, `CLAUDE.md`, `package.json`
  (`scripts`) as they stand

TASK
Bring the four repository documents (and any stale line of `CLAUDE.md`) in line with the library
as built, and write the first release's CHANGELOG entry.

DELIVERABLES

1. `CHANGELOG.md`: keep the existing header and format. Add `## [0.1.0] - Unreleased` with
   `### Added` grouped by subpath (`.`, `./admin`, `./observability`, `./postgres`, `./testing`,
   `./shared`), naming the public exports of §3.3 in prose (not one bullet per type), the error
   codes, the metric names, the section ids and the remedy codes (they are public contracts, §21);
   and `### Apply to a consumer` with the steps an application takes to adopt the library (peers,
   wiring, monitoring role, `pg_stat_statements`). The word "Unreleased" is replaced by the date
   when the owner tags the release (roadmap G56).
2. `SECURITY.md`: reporting channel (keep the existing one), supported versions (`0.1.x`), the
   threat model in summary with a pointer to the README's security section, and an
   "Out of scope" list: a value an application writes into an identifier, alias or table name
   (§13.4); an admin route mounted without the application's guard (§13.2, T10); a tenant reading
   platform-wide figures through an application that exposed the operator-only surface (§13.6).
   State that the library does not authenticate and ships no route.
3. `CONTRIBUTING.md`: prerequisites (Node.js 26, Corepack with `pnpm@12.28.0`, Docker for the
   end-to-end suites), every script of `pnpm verify` with one line each, `pnpm test:e2e`,
   `pnpm mutation` (incremental) and `pnpm mutation:full`, `pnpm check:threats`, the commit
   convention, the rule that a database or driver fact is cited from official documentation or
   source in the pull request, the adapter checklist of §16.1 in summary, and a "Release" section:
   replace "Unreleased" with the date in `CHANGELOG.md`, confirm `package.json` `version`, merge to
   `main`, tag `vX.Y.Z` on `main`; the release workflow does the rest.
4. `AGENTS.md`: update the platform line (Node.js 26, NestJS 12, `@prometheus-io/client`), the
   status (implemented, `0.1.0` unreleased), the verification commands (the real scripts), and any
   path or name that differs from the code; keep its structure.
5. `CLAUDE.md`: change only lines that still contradict the code or the platform line (task 0.6
   already replaced the verification section); the status line says the package is implemented.

Constraints:
- No mention of a phase, a task or how the library was built; timeless prose; English only.
- Do not invent a reporting e-mail or a version policy the repository does not already state.
- Follow /bymax-workflow:standards.

Verification:
- `pnpm format:check` — expected: formatted
- `grep -n "Node.js 24\|NestJS 11\|prom-client" AGENTS.md CLAUDE.md CONTRIBUTING.md` — expected:
  only in a sentence saying they are not supported
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 18.2 to ✅ Done in `docs/tasks/phase-18-docs-and-release.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P18 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 18.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(18.2)`, without attribution trailers.
```

---

### Task 18.3 — Build the API-surface gate and commit its baseline

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 18.2
- **Owns**: no public name (the `check:api` gate and its baseline)

#### Description

Add the `check:api` gate of §18.1: an API report of each subpath's built declarations, compared
with a committed baseline; a difference passes only when the topmost CHANGELOG entry carries an
"Apply to a consumer" note. The first version has no previous release, so this task commits the
first reports as the baseline (roadmap G11).

#### Acceptance criteria

- [x] `pnpm check:api` produces one API report per subpath from the built declarations and
      compares it with the committed baseline under `etc/api/`.
- [x] A difference fails the gate unless the topmost entry of `CHANGELOG.md` has an
      `### Apply to a consumer` section; the failure names the subpath and prints the diff.
- [x] `pnpm api:update` regenerates the baseline; the baseline for `0.1.0` is committed (G11).
- [x] `check:api` is appended to `pnpm verify` after `build`, and the gate's script has a test with
      a planted declaration change, with and without the CHANGELOG note.

#### Files to create / modify

- ✚ `api-extractor.json` (or one configuration per entry, if the tool requires it)
- ✚ `scripts/check-api.mjs`, `scripts/__tests__/check-api.spec.ts`
- ✚ `etc/api/server.api.md`, `etc/api/admin.api.md`, `etc/api/observability.api.md`,
  `etc/api/postgres.api.md`, `etc/api/testing.api.md`, `etc/api/shared.api.md`
- ✎ `package.json` — dev dependency `@microsoft/api-extractor`; scripts `check:api`, `api:update`;
  `verify`
- ✎ `.prettierignore` — `etc/api` (the reports are generated)

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, tsup.

CURRENT PHASE: 18 (docs-and-release) — Task 18.3 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 18.2 is ✅ Done: `CHANGELOG.md` has the `0.1.0` entry with `### Apply to a consumer`.
- `pnpm build` emits `dist/<dir>/index.d.ts` for the six subpaths.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.2 "Subpath Exports", §18.1 "Gates" (`check:api` row),
  §21 "Versioning and Release"
- `docs/plans/nest-database-plan.md` § Readings, row G11
- The documentation of `@microsoft/api-extractor` for its configuration file, `apiReport`, and the
  programmatic `Extractor.invoke` API — read it, do not configure from memory; confirm the version
  you install supports the repository's TypeScript version

TASK
Add the API-surface gate of §18.1 over the six subpaths' built declarations, with a committed
baseline and the CHANGELOG-note rule.

DELIVERABLES

1. API Extractor configuration producing one report per subpath from `dist/<dir>/index.d.ts`
   (`server`, `admin`, `observability`, `postgres`, `testing`, `shared`) into `etc/api/<dir>.api.md`.
   Declaration rollups and doc models are off; only the report is produced. Imports of
   `@bymax-one/nest-database` inside non-core declarations are treated as external.
2. `scripts/check-api.mjs` (exported functions and a CLI):
   - Requires `dist/` (tells the caller to run `pnpm build` otherwise).
   - Runs the extractor for each subpath in a temporary output directory and compares each report
     with `etc/api/<dir>.api.md`.
   - On any difference: reads `CHANGELOG.md`, finds the topmost `## [` entry, and passes only if
     that entry contains a `### Apply to a consumer` heading; otherwise fails, printing the
     subpath and a unified diff.
   - `--update` writes the reports into `etc/api/` (used by `pnpm api:update`).
3. `scripts/__tests__/check-api.spec.ts`: on fixture reports and fixture CHANGELOG texts, a
   difference without the note fails, a difference with the note passes, no difference passes, and
   a CHANGELOG with no entry fails.
4. The baseline: run `pnpm build && pnpm api:update` and commit the six reports (roadmap G11: the
   first version has no previous release; from now on the gate compares with this baseline).
5. `package.json`: dev dependency `@microsoft/api-extractor`; scripts `check:api`
   (`node scripts/check-api.mjs`) and `api:update` (`node scripts/check-api.mjs --update`);
   `check:api` appended to `verify` after `build`. `.prettierignore` gains `etc/api`.

Constraints:
- The gate reads the built declarations, not the source, so it judges what consumers receive.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm build && pnpm check:api` — expected: no difference
- Add an exported constant to `src/shared/index.ts`, rebuild, run `pnpm check:api` — expected:
  passes only because the `0.1.0` entry has the note; remove the note temporarily — expected:
  fails; revert both
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 18.3 to ✅ Done in `docs/tasks/phase-18-docs-and-release.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P18 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 18.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(18.3)`, without attribution trailers.
```

---

### Task 18.4 — Write the dogfood smoke test and set the final size budgets

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 18.3
- **Owns**: no public name (the `smoke` gate and the final size budgets)

#### Description

Pack the tarball, install it in scratch projects outside the repository, and prove, from an ESM
consumer that `import`s and a CommonJS consumer that `require()`s the ECMAScript-module files
(Node.js 26 loads them; the package ships no CommonJS file), that every subpath resolves, that the
core subpaths load with `pg` absent, that a missing
driver is reported as `database.driver_missing`, and that `./admin` injects the same
`DatabaseService` the core registered. Replace the provisional size budgets with measured sizes
plus headroom.

#### Acceptance criteria

- [x] `pnpm smoke` packs the package, installs the tarball and the required peers into a scratch
      ESM project and a scratch CommonJS project, and resolves all six subpaths in each: the ESM
      project by `import`, the CommonJS project by `require()` of the same `index.mjs` files
      (AC-03).
- [x] In a scratch project without `pg`, `.`, `./admin`, `./observability`, `./testing` and
      `./shared` load by `import` and by `require()`, and booting a module with `postgresAdapter` fails with
      `database.driver_missing` and `details.engine: 'postgres'` (AC-04).
- [x] By `import` and by `require()`, a Nest application wiring `BymaxDatabaseModule` (with `createFakeAdapter`)
      and `BymaxDatabaseAdminModule` resolves `DatabaseAdminService` and lists the connection,
      which proves the subpaths share one copy of the core's classes and tokens (§3.2).
- [x] `scripts/check-size.mjs` holds the measured brotli size of each subpath plus a stated
      headroom, and `pnpm size` passes.
- [x] `smoke` is appended to `pnpm verify` after `check:api`; the scratch projects live under the
      system temporary directory and are removed afterwards.

#### Files to create / modify

- ✚ `scripts/smoke/run-smoke.mjs`
- ✚ `scripts/smoke/esm-consumer.mjs`, `scripts/smoke/cjs-consumer.cjs`
- ✎ `scripts/check-size.mjs` — final budgets
- ✎ `package.json` — script `smoke`; `verify`

#### Agent prompt (EN)

```
You are a senior release engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, tsup (ECMAScript modules only).

CURRENT PHASE: 18 (docs-and-release) — Task 18.4 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 18.3 is ✅ Done: `pnpm verify` runs `build`, `check:exports`, `size`, `check:api`.
- `scripts/check-size.mjs` holds provisional budgets and exports its measuring function.
- The module format is the owner's answer to Q18 (§25.1), recorded in the roadmap: ECMAScript
  modules only (roadmap G15).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.2 "Subpath Exports" (the dual-package hazard paragraph),
  §18.1 "Gates" (`size` row), §18.4 "End-to-end Proof" (Published artifact row; its "in CommonJS"
  is superseded by G15), §19.2 "`peerDependencies`" (missing driver), §25.1 "Open Questions, Each
  With a Recommendation" (Q18)
- `docs/plans/nest-database-plan.md` § Readings, row G15 (the answer and what it supersedes)
- `scripts/check-size.mjs`, `tsup.config.ts`

TASK
Prove the packed artifact works for an ESM consumer and a CommonJS consumer, with and without
the driver, and set the final size budgets.

DELIVERABLES

1. `scripts/smoke/run-smoke.mjs`:
   - `pnpm pack --pack-destination <tmp>` to produce the tarball.
   - Scratch project A (full): `package.json` with `"type": "module"`, dependencies on the tarball
     (`file:` path), the required peers at the floor of §19.2 (`@nestjs/common` and `@nestjs/core`
     `12.6.0`, `reflect-metadata` `0.2.0`, `rxjs` `7.x`) and the optional peers (`pg`,
     `@bymax-one/nest-core`, `@prometheus-io/client` at their floors); install with `npm install
     --no-audit --no-fund --prefer-offline`; run `esm-consumer.mjs` with `node` and
     `cjs-consumer.cjs` with `node`.
   - Scratch project B (no driver): the same without `pg`; run both consumers with
     `SMOKE_EXPECT_NO_DRIVER=1` passed as a command-line argument (the consumers read
     `process.argv`, never the environment, to stay consistent with the library's rule).
   - Removes both projects in a `finally`; exits non-zero on any consumer failure, printing its
     output.
2. `scripts/smoke/esm-consumer.mjs` and `scripts/smoke/cjs-consumer.cjs`, the same checks in
   each: the first `import`s the package, the second `require()`s it (Node.js 26 loads the
   ECMAScript-module `index.mjs` through the `default` condition; there is no `.cjs` output, so
   this file proves that a CommonJS application can still consume the package):
   - `import`/`require` each of the six subpaths and assert one known export of each is defined.
   - Boot a Nest application (`NestFactory.createApplicationContext`) with
     `BymaxDatabaseModule.forRoot({ connections: [{ adapter: createFakeAdapter(...) }] })` and
     `BymaxDatabaseAdminModule.forRoot()`; resolve `DatabaseAdminService` and assert
     `listConnections()` returns the default connection; close the application.
   - In no-driver mode: assert `./postgres` loads, and that booting with
     `postgresAdapter({ connectionString: 'postgresql://localhost/none' })` rejects with a
     `DatabaseException` whose code is `database.driver_missing` and `details.engine` is
     `'postgres'`.
3. `scripts/check-size.mjs`: run `pnpm build`, measure each subpath (brotli, KiB, `index.mjs`),
   and set each budget to the measured size plus 10% rounded up to the next 0.5 KiB. The comment
   above the table states the rule (measured plus headroom) and that a budget is raised only with
   a reason in the pull request.
4. `package.json`: `smoke` (`node scripts/smoke/run-smoke.mjs`), appended to `verify` after
   `check:api`.

Constraints:
- The smoke test uses only the public package specifiers, never `src/` or `dist/` paths.
- The format is the owner's answer to Q18 (§25.1), recorded in the roadmap (G15): ECMAScript
  modules only. Both consumers load the same `index.mjs` files, one through `import` and one
  through `require()`.
- English, timeless comments. Follow /bymax-workflow:standards.

Verification:
- `pnpm build && pnpm smoke` — expected: four consumer runs pass (two consumers × two projects)
- `pnpm size` — expected: every subpath within its new budget
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 18.4 to ✅ Done in `docs/tasks/phase-18-docs-and-release.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P18 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 18.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(18.4)`, without attribution trailers.
```

---

### Task 18.5 — Add the release workflow and audit §26

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 18.4
- **Owns**: no public name (the release workflow, the version bump and the §26 audit)

#### Description

Add the release workflow of §21 (a tag on `main`, the full gate set, `npm publish --provenance`
through OIDC trusted publishing, no long-lived token), prove it with a dry run, set the package
version to `0.1.0`, and audit every one of the 67 items of §26 against evidence, listing the
readings G1–G60, R4-a, R7-a to R7-f, R9-a and R9-b that remain open for the owner. No tag is created and nothing is published.

#### Acceptance criteria

- [x] `.github/workflows/release.yml` runs on a `v*.*.*` tag push and on `workflow_dispatch`. On a
      tag push its `guard` job refuses a tag whose commit is not on `main`, a `package.json`
      version that differs from the tag, and a CHANGELOG entry still marked "Unreleased" (roadmap
      G56); on `workflow_dispatch` the `guard` job is skipped, because a dispatch runs from a
      branch, before the tag and while the entry is still unreleased. The `gates` job runs when
      `guard` passed or was skipped, never when it failed: `pnpm verify`, `pnpm test:e2e`,
      `pnpm mutation:full` and `pnpm check:threats`. On a tag push the `publish` job runs
      `npm publish --provenance --access public` using `id-token: write` and no npm token secret;
      on `workflow_dispatch` it runs `npm publish --dry-run` and never publishes.
- [x] The `workflow_dispatch` dry run and `pnpm release:dry-run` locally run exactly the same gates
      as a tag push — `pnpm verify`, `pnpm test:e2e`, `pnpm mutation:full` and
      `pnpm check:threats` — followed by `npm publish --dry-run`, and both pass; neither runs the
      `guard` checks.
- [x] `package.json` `version` is `0.1.0`.
- [x] 100% coverage on the four axes, with the report attached as evidence (AC-61).
- [x] `pnpm mutation:full` reports a 100% mutation score (AC-62).
- [x] The hygiene gate and lint report no `any` and no suppression directive (AC-63), and no
      comment that narrates history or names a phase (AC-64).
- [x] Every one of the 67 items of §26 (AC-01 to AC-67) has a status and a link to its evidence in
      the "Acceptance traceability (§26)" table of the roadmap; an item without evidence is a
      blocker reported to the owner, never ticked.
- [x] Each reading G1–G60 of the roadmap, and each phase-local reading R4-a, R7-a to R7-f, R9-a and R9-b, is marked "confirmed by the owner" or "open", and the
      open ones are listed in the pull request for the owner's decision.

#### Files to create / modify

- ✚ `.github/workflows/release.yml`
- ✎ `package.json` — `version` `0.1.0`; script `release:dry-run`
- ✎ `docs/plans/nest-database-plan.md` — Evidence column of the §26 table and Status column of the
  Readings table

#### Agent prompt (EN)

```
You are a senior release engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, GitHub
Actions, npm trusted publishing.

CURRENT PHASE: 18 (docs-and-release) — Task 18.5 of 5 (LAST of this phase and of the roadmap)

PRECONDITIONS
- Tasks 18.1–18.4 are ✅ Done: README, CHANGELOG (`0.1.0` entry), repository documents, the
  `check:api` gate and baseline, the smoke test and final size budgets. `pnpm verify`,
  `pnpm test:e2e` and `pnpm check:threats` pass.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §18.1 "Gates", §18.4 "End-to-end Proof" (last paragraph),
  §21 "Versioning and Release", §26 "Acceptance Criteria"
- `docs/plans/nest-database-plan.md` § Readings (rows G55 and G56 apply to this task),
  § Acceptance traceability (§26), § Facts not confirmed in official documentation
- The "Phase-local reading" sections of `docs/tasks/phase-04-database-service-and-module.md`,
  `docs/tasks/phase-07-admin-module-and-common-reads.md` and
  `docs/tasks/phase-09-admin-result-cache.md` (readings R4-a, R7-a to R7-f, R9-a and R9-b)
- npm's documentation of trusted publishing and `npm publish --provenance` — read it for the npm
  CLI version and the workflow permissions it requires; do not configure from memory
- `.github/workflows/ci.yml` and `.github/workflows/mutation.yml` (actions pinned by commit SHA)

TASK
Add the release workflow and prove it with a dry run, set the version to `0.1.0`, and audit every
acceptance criterion of §26 against evidence, so the owner can tag the first release.

DELIVERABLES

1. `.github/workflows/release.yml`:
   - `on: push: tags: ['v*.*.*']` and `workflow_dispatch` with no input: a dispatched run is
     always a dry run.
   - `permissions: contents: read, id-token: write`; concurrency per tag; every third-party action
     pinned by commit SHA with its version in a comment.
   - Job `guard`, with `if: github.event_name == 'push'` (it runs on a tag push only and is
     skipped on `workflow_dispatch`, which runs from a branch before the tag exists and while the
     CHANGELOG entry is still unreleased, roadmap G56): fetch `main`; fail unless the tagged commit
     is an ancestor of `origin/main`; fail unless `package.json` `version` equals the tag without
     its `v`; fail if the CHANGELOG entry for that version still says "Unreleased".
   - Job `gates` (`needs: guard`, with
     `if: ${{ !cancelled() && (needs.guard.result == 'success' || needs.guard.result == 'skipped') }}`,
     so a skipped guard does not skip the gates and a failed guard stops them): Node.js 26,
     Corepack `pnpm@12.28.0`, `pnpm install --frozen-lockfile`, `pnpm verify`, `pnpm test:e2e`,
     `pnpm mutation:full`, `pnpm check:threats`. The same gates run on a tag push and on a
     dispatch.
   - Job `publish` (`needs: gates`, with `if: ${{ !cancelled() && needs.gates.result == 'success' }}`):
     `npm publish --provenance --access public` when `github.event_name == 'push'`;
     `npm publish --dry-run` on `workflow_dispatch`. No `NODE_AUTH_TOKEN` and no
     npm token secret: publication goes through OIDC trusted publishing. A comment states that the
     package must be configured as a trusted publisher on npm by the owner before the first tag.
2. `package.json`: `version` `0.1.0`; `release:dry-run` running `pnpm verify && pnpm test:e2e &&
   pnpm mutation:full && pnpm check:threats && npm publish --dry-run` — the gates of the workflow's
   `gates` job, in the same order, and no `guard` check (the version is not tagged yet).
3. Dry run: run `pnpm release:dry-run` locally and record its result; push the branch and trigger
   the workflow's `workflow_dispatch` dry run on it if the repository allows it, and link the run in
   the pull request.
4. Quality evidence: run `pnpm test:cov` (AC-61), `pnpm mutation:full` (AC-62), `pnpm lint` and
   `pnpm check:hygiene` (AC-63, AC-64); keep the summaries for the audit.
5. The §26 audit, in `docs/plans/nest-database-plan.md`:
   - Add an "Evidence" column to the "Acceptance traceability (§26)" table. For each of AC-01 to
     AC-67, write the test file, gate or document that proves it (for example
     `scripts/__tests__/package-manifest.spec.ts`, `pnpm check:surface`,
     `test/e2e/admin/admin-access.e2e-spec.ts`) and ✅, or ⛔ with what is missing. Read each
     item's wording in §26 itself, not only the abridged column.
   - Add a "Status" column to the "Readings adopted where the specification is silent or
     inconsistent" table: "confirmed by the owner" only where the owner has said so in an issue or
     a review on the repository, otherwise "open".
   - Below that table, add a table "Phase-local readings" with one row for each of R4-a, R7-a to
     R7-f, R9-a and R9-b (its identifier, the task file that states it, a one-line summary) and the same
     "Status" column under the same rule. The roadmap's table holds only G1–G60, so without this
     table those readings would get no status.
   - Do not edit `docs/technical_specification.md`: its checklist is the owner's to tick
     (roadmap G55).
6. Pull request description: the dry-run result, the coverage and mutation summaries, every ⛔
   item of the audit (a blocker for the release), every open reading for the owner, and the
   statement that tagging `v0.1.0` and configuring trusted publishing are the owner's steps.

Constraints:
- Do not create a tag, a GitHub release or an npm publication.
- No long-lived token anywhere; no secret referenced by the workflow except what OIDC provides.
- English, timeless comments. Follow /bymax-workflow:standards.

Verification:
- `pnpm release:dry-run` — expected: every gate passes (`pnpm verify`, `pnpm test:e2e`,
  `pnpm mutation:full`, `pnpm check:threats`) and `npm publish --dry-run` lists `dist`,
  `LICENSE`, `README.md`, `CHANGELOG.md` and `package.json` only
- `pnpm exec prettier --check .github docs/plans` — expected: formatted
- `grep -c "| AC-" docs/plans/nest-database-plan.md` — expected: 67 rows, each with an Evidence
  cell
- `pnpm verify` — expected: passes
- `pnpm mutation` on the files the phase touched — expected: score 100%

Completion Protocol (after the agent reports done):
1. Set task 18.5 to ✅ Done in `docs/tasks/phase-18-docs-and-release.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P18 row in `docs/plans/nest-database-plan.md` (status ✅ when all five tasks are
   done, `5/5`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 18.5 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log, and append the
   P18 line to the roadmap's Completion log.
7. Commit with a Conventional Commit message ending in `(18.5)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 18.1 ✅ 2026-12-13 — README rewritten for the release (every option, code, metric, remedy and withholding reason, the PgBouncer and partitioned-table findings, the limitations) with a completeness test

- 18.2 ✅ 2026-12-13 — CHANGELOG 0.1.0 entry with Apply to a consumer, SECURITY, CONTRIBUTING, AGENTS and CLAUDE aligned with the library as built

- 18.3 ✅ 2026-12-13 — API-surface gate over the built declarations with the CHANGELOG-note rule, its tests and the committed baseline

- 18.4 ✅ 2026-12-13 — dogfood smoke test of the packed tarball by import and require() with and without pg, and the final size budgets

- 18.5 ✅ 2026-12-13 — the release workflow (guard, gates, publish by OIDC with provenance, dry run on dispatch), version 0.1.0, the release:dry-run script, and the section 26 audit with evidence for every acceptance criterion

<!-- entries will be added as tasks complete -->
