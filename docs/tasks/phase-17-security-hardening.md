# Phase 17 — security-hardening

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 4 / 4 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-13
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P17
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

The library is complete and proved end to end: every subpath is implemented at 100% coverage, the
conformance kit passes on PostgreSQL 15 and 19, and the admin end-to-end suites of phase 16 pass
directly and through PgBouncer. What remains before documentation and release is to prove the
security model as a whole rather than piece by piece.

This phase writes the secrets test of §18.3 across every subpath, gives each threat T1–T19 of
§13.2 a test that fails when its mitigation is removed, audits the public surface against §3.3
(export lists, JSDoc, parameters, metric labels, the contract of §6), and reviews §15 against the
contract as built. A finding is fixed here only when it is a confirmed defect of the first version.

---

## Rules-of-phase

1. A finding is fixed in this phase only when it is a confirmed defect of the first version, with
   a test that fails without the fix; anything else is raised to the owner, never patched around.
2. A planted mutation of a mitigation is applied to a temporary copy and reverted in the same run;
   it is never committed.
3. The specification is not edited; a divergence between it and the code is either a code defect
   or an item for the owner.
4. No security test is skipped, retried or weakened to pass.

---

## Reference docs

- `docs/technical_specification.md` §1.5, §3.3, §6, §9.2, §12.1, §13, §15, §16.2, §16.4, §18.3,
  §26
- `docs/plans/nest-database-plan.md` § Readings (G7, G12, G54, G59, G60) and § Acceptance traceability (§26)
- `docs/tasks/README.md` § Ownership register (the expected export lists per subpath)
- `CLAUDE.md` § Critical Rules 5
- `/bymax-workflow:standards` skill

---

## Task index

| ID   | Task                                                                      | Status  | Priority | Size | Depends on |
| ---- | ------------------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 17.1 | Write the secrets test of §18.3                                           | ✅ Done | P0       | L    | 16.6       |
| 17.2 | Write the threat matrix with a failing-without-mitigation test per threat | ✅ Done | P0       | M    | 17.1       |
| 17.3 | Audit the public surface: exports, JSDoc, parameters, labels              | ✅ Done | P0       | M    | 17.1       |
| 17.4 | Review §15 against the contract as built                                  | ✅ Done | P1       | S    | 17.3       |

---

## Tasks

### Task 17.1 — Write the secrets test of §18.3

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 16.6
- **Owns**: no public name (the secrets test, unit and end-to-end)

#### Description

Plant a sentinel in every credential-bearing option and a sentinel host name, exercise every public
method of every subpath through success and failure, and assert that no sentinel appears in any
output the library produces other than the raw driver error. The same test plants a sentinel as an
additional sensitive pattern and as a refused pattern entry.

#### Acceptance criteria

- [x] Sentinels are planted in the connection string, the password, the admin connection string,
      the admin password, a TLS key and the host name, and the test exercises every public method
      of `DatabaseService`, `DatabaseAdminService`, `DatabaseHealthIndicator`,
      `DatabasePoolMetrics`, the PostgreSQL providers and the adapter's `describe` and
      `describeCapabilities`, each through success and failure (AC-57).
- [x] No sentinel appears in any returned value, any thrown exception's `message`, `details` or
      `getResponse()` body, any event payload field other than the raw `error`, any metric line of
      a scrape, any health detail, or any entry of the admin cache (AC-57).
- [x] Every thrown `DatabaseException`'s `details` keys are members of the allowlist of §12.1
      (roadmap G7).
- [x] A sentinel given as an additional sensitive pattern appears in no output, and an
      `additionalSensitivePatterns` entry refused at boot (a control character inside a sentinel)
      is in neither the exception's message nor its `details` (AC-38).
- [x] The admin cache, inspected after every read, holds no raw client address, no withheld text
      and no text beyond the cap (AC-50).
- [x] The test runs once without a socket (the `pg` double) and once against a real PostgreSQL
      container whose password is the sentinel.

#### Files to create / modify

- ✚ `test/security/sentinels.ts` — the sentinels and a deep scanner that walks any value
  (objects, arrays, maps, errors' own properties, strings) and reports where a sentinel occurs
- ✚ `test/security/secrets.spec.ts` — the run on the `pg` double and the fake adapter
- ✚ `test/e2e/security/secrets.e2e-spec.ts` — the run against a real server
- ✎ `jest.config.ts` — add `<rootDir>/test/security` to `roots` (coverage still collected from
  `src/` only)

#### Agent prompt (EN)

```
You are a senior application security engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Testcontainers,
pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 17 (security-hardening) — Task 17.1 of 4 (FIRST of this phase)

PRECONDITIONS
- Phases 0–16 are merged; `pnpm verify` and `pnpm test:e2e` pass.
- The `./postgres` unit specs run `postgresAdapter` over a hand-written `pg` double; read one of
  them first and inject the double the same way.
- The phase 15 and 16 end-to-end helpers under `test/e2e/` start pinned PostgreSQL containers.
- Docker is running.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.7 "What an Adapter May Not Do" (rule 2), §7.2
  "`PostgresAdapterOptions`", §9.1 "Readiness — `DatabaseHealthIndicator`", §9.2 "Metrics —
  `DatabasePoolMetrics`", §9.3 "Events — `IDatabaseEvents`", §10.2 "Options and Bounds"
  (`additionalSensitivePatterns`), §10.8 "Result Cache" (What the cache cannot hold),
  §12.1 "`DatabaseException`", §13.1 "Trust Boundaries", §13.2 "Threats and Mitigations" (T3),
  §14.7 "TLS", §18.3 "The Secrets Test"
- `docs/plans/nest-database-plan.md` § Readings, rows G7 and G60

TASK
Write the secrets test of §18.3 so that a credential, a host or an application's sensitive pattern
cannot reach any output of the library unnoticed, on the `pg` double and against a real server.

DELIVERABLES

1. `test/security/sentinels.ts`:
   - Distinct, unmistakable sentinel strings: `SENTINEL_PASSWORD`, `SENTINEL_ADMIN_PASSWORD`,
     `SENTINEL_HOST` (a syntactically valid host name under the reserved `.invalid` top-level
     domain), `SENTINEL_TLS_KEY`, `SENTINEL_PATTERN`, and the two connection strings built from
     them.
   - `findSentinels(value, sentinels): readonly { path: string; sentinel: string }[]` — walks any
     value: own enumerable and non-enumerable properties of objects and errors (`message`,
     `details`, `cause` only when the caller asks for it), arrays, `Map`, `Set`, strings, and the
     output of `JSON.stringify` where a value defines `toJSON`. Cycles are tolerated.
   - The JSDoc states which places are allowed to carry a sentinel: the raw `error` of an event and
     the `cause` of an exception (§13.1: the application's own process is trusted with them).
2. `test/security/secrets.spec.ts` (no socket):
   - Arrange a Nest testing module with `BymaxDatabaseModule` holding two connections: one
     `postgresAdapter` over the `pg` double with every sentinel planted (`connectionString`
     carrying the sentinel host and password, `password`, `admin.connectionString`,
     `admin.password`, `ssl: { key: SENTINEL_TLS_KEY }`), and one `createFakeAdapter` connection;
     `BymaxDatabaseAdminModule` with `additionalSensitivePatterns: [SENTINEL_PATTERN]`;
     `DatabaseHealthIndicator` and `DatabasePoolMetrics` registered on a fresh `Registry` of
     `@prometheus-io/client`; an `events.onEvent` that records every event.
   - Act through success and failure: every method of `DatabaseService` (including `guard` and
     `translateOutage` with an outage error whose message contains the sentinel host), every
     method of `DatabaseAdminService` with the double answering rows (including an operation text
     that contains `SENTINEL_PATTERN` and one that contains the sentinel host) and with the double
     failing (outage, timeout, a generic server error whose message carries the password), the
     health indicator's check up and down, a scrape (`registry.metrics()`), `describe()` and
     `describeCapabilities()` of the adapter, and the provider's resolution.
   - Assert: `findSentinels` finds nothing in any returned value, any exception's `message`,
     `details` and `getResponse()`, any recorded event other than its `error` field, the scrape
     text, the health result, and every entry of the admin cache (inspect the cache through its
     internal module, imported by path).
   - Assert every thrown `DatabaseException`'s `details` keys belong to the allowlist of §12.1
     (roadmap G7).
   - AC-38: boot a second admin module with `additionalSensitivePatterns: [SENTINEL_PATTERN +
     '\u0001']`; assert the boot fails with `database.invalid_options`, `details.option`
     `additionalSensitivePatterns[0]`, and that the sentinel is in neither `message` nor `details`.
   - AC-50: after a sessions read whose double returned raw addresses and a slow-operation read
     with withheld and over-long texts, assert the cache holds only masked addresses, `null` for
     every withheld text, and no text longer than `statementTextMaxLength`.
3. `test/e2e/security/secrets.e2e-spec.ts`: start a pinned PostgreSQL 19 container whose superuser
   password is `SENTINEL_PASSWORD` and create an admin role whose password is
   `SENTINEL_ADMIN_PASSWORD`; boot the application with both; run every public method through
   success, then stop the container and run them through failure; add a second connection whose
   connection string uses `SENTINEL_HOST` (unresolvable) with `isLazy: true`. Apply the same
   assertions as the unit test. `SENTINEL_TLS_KEY` is planted on the unit run over the double only:
   this run has no TLS key to plant (roadmap G60). The driver's own error (it names the host) may
   appear only on `cause` and in the event's `error`.
4. `jest.config.ts`: add `<rootDir>/test/security` to `roots`; do not change `collectCoverageFrom`.

Constraints:
- A sentinel found in an output is a defect of the library: fix it in `src/` with a unit test next
  to the code that leaked it, never by narrowing the scanner.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm test test/security/secrets.spec.ts` — expected: passes
- `pnpm test:e2e -- test/e2e/security/secrets.e2e-spec.ts` — expected: passes
- Temporarily copy the password into a `details` field in `src/` and rerun — expected: the unit
  test fails naming the path; revert
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 17.1 to ✅ Done in `docs/tasks/phase-17-security-hardening.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P17 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 17.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(17.1)`, without attribution trailers.
```

---

### Task 17.2 — Write the threat matrix with a failing-without-mitigation test per threat

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 17.1
- **Owns**: no public name (the threat matrix, its tests and the `check:threats` gate)

#### Description

Map each threat T1–T19 of §13.2 to one named test and to the line of source that is its
mitigation, and add a gate that, for each threat, removes the mitigation in a temporary copy of the
repository and proves the named test then fails.

#### Acceptance criteria

- [x] `test/security/threat-matrix.ts` holds exactly nineteen entries, T1 to T19, each with the
      threat's title as §13.2 names it, the test file and test name that proves its mitigation,
      and a mitigation-removal patch (file, exact text, replacement) (AC-60).
- [x] Every named test passes on the repository as it is (AC-60).
- [x] `pnpm check:threats` applies each patch to a temporary copy, runs the named test there,
      fails if the test still passes, and fails if a patch's text does not occur exactly once
      (AC-60).
- [x] T16, T17, T18 and T19 each have their own test and patch (AC-60).
- [x] `check:threats` runs in CI on pull requests; the working tree is unchanged after it runs.

#### Files to create / modify

- ✚ `test/security/threat-matrix.ts`
- ✚ `test/security/threats.spec.ts` — one `describe` per threat; tests already written by earlier
  phases may be named in the matrix instead of duplicated
- ✚ `scripts/check-threat-matrix.mjs`, `scripts/__tests__/check-threat-matrix.spec.ts`
- ✎ `package.json` — script `check:threats`
- ✎ `.github/workflows/ci.yml` — a step running `pnpm check:threats`

#### Agent prompt (EN)

```
You are a senior application security engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker.

CURRENT PHASE: 17 (security-hardening) — Task 17.2 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 17.1 is ✅ Done: `test/security/` is a Jest root and the secrets test passes.
- Every mitigation of §13.2 exists in `src/` and is unit-tested.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §13.2 "Threats and Mitigations", §13.4 "Statement Text",
  §13.5 "Client Address Masking", §13.6 "Multi-tenancy Stance", §10.5 "What the Service Adds on
  Top of the Adapter", §10.8 "Result Cache", §11.5 "Slow Operations" (Step 1),
  §11.7 "Admin Access", §26 "Acceptance Criteria" (Security)
- `docs/plans/nest-database-plan.md` § Readings, row G59 (T10 and T14 are mitigated by
  documentation)
- `CLAUDE.md` § Critical Rules 5

TASK
Give each threat of §13.2 a named test and a mitigation-removal patch, and a gate that proves each
test fails when its mitigation is removed.

DELIVERABLES

1. `test/security/threat-matrix.ts`: a frozen array of
   `{ id: 'T1' … 'T19'; title: string; testFile: string; testName: string;
   removal: { file: string; find: string; replace: string } }`. Titles are §13.2's, verbatim. The
   expected mapping (write the test where none exists yet; name an existing one where it does):

   | #   | Threat (§13.2)                                         | Test proves                                                                                                    | Removal patch                                                     |
   | --- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
   | T1  | SQL injection through an admin parameter               | Every query the `pg` double records during a full admin pass has a text from `src/postgres/sql/` and caller values only in its values array | Select the dataset sort by interpolating `sortBy` into the text   |
   | T2  | A caller runs arbitrary SQL                            | `{ limit: 5, where: '1=1' }` is refused with `database.invalid_query`                                          | Remove the unknown-property check                                 |
   | T3  | Credential disclosure (connection string, password, host) in a response, log or metric | The secrets test of task 17.1                                                                                  | Add the host to `describe()`                                      |
   | T4  | Statement text leaks literal values                    | An inline-constant row is returned with `text: null`, `possible_literal`                                       | Make the reader skip `hasPostgresConstant`                        |
   | T5  | The dashboard starves the application of connections   | With the application pool fully held on the double, every read resolves and the reader used the admin pool     | Let the reader take the application pool                          |
   | T6  | A slow statistics read holds a connection or loads the server | A read past its client deadline releases its connection with the destroy flag                                  | Release without the destroy flag                                  |
   | T7  | The admin surface is used to change the database       | The envelope's first statement is `BEGIN TRANSACTION READ ONLY`, and `check:admin-readonly` fails on a planted write | Drop `READ ONLY` from the begin constant                     |
   | T8  | The admin role reads application data                  | Every relation named in a statement of `src/postgres/sql/` is in `pg_catalog` or is the extension's view       | Point a statement at an application table                         |
   | T9  | Client addresses of end users or of infrastructure are disclosed | A sessions read returns only masked addresses; `clientLimit: 0` sends no by-client statement                   | Skip the mask before grouping                                     |
   | T10 | An unauthenticated caller reaches the reads            | No export of any subpath carries NestJS controller or route metadata, and the README states the library does not authenticate | Export a controller-decorated class from `./admin`      |
   | T11 | A hostile schema name reaches statement text (the schema of `pg_stat_statements`) | A step-1 schema that fails the strict pattern refuses the read with `database.admin_read_failed` and sends no completed statement | Remove the schema pattern check                         |
   | T12 | Error messages aid reconnaissance                      | A response built from a driver error carries no server message and a reason from the closed set                | Copy the driver message into `details`                            |
   | T13 | Metric cardinality explosion                           | A ninth connection and an invalid name are refused; every scraped label value is in a closed set               | Remove the `MAX_DATABASE_CONNECTIONS` check                       |
   | T14 | A tenant sees platform-wide statistics                 | The JSDoc of `DatabaseAdminService` and the README state that the surface is operator-only; no parameter narrows by tenant | Remove the operator-only sentence from the class JSDoc   |
   | T15 | A third-party adapter breaks a guarantee               | A fake adapter returning `limit + 5` rows, an over-long text, a raw address and a sensitive text yields a bounded, capped, masked, withheld result | Remove the service's re-applied truncation |
   | T16 | The cache serves a result to someone who should not see it, or keeps what a result would not show | The cache entry after a sessions read holds masked addresses and withheld texts only                           | Store the adapter's raw result in the cache                       |
   | T17 | A stale result hides an incident                       | A rejected read is not stored: the next identical read reaches the adapter                                     | Store rejections                                                  |
   | T18 | An application-supplied pattern becomes an injection or a denial of service | A pattern with regular-expression metacharacters matches only literally, never reaches a query of the double, and a 51st pattern is refused | Compile the patterns as regular expressions |
   | T19 | The monitoring role is over-privileged and nobody notices | The double answering `is_superuser = true` makes `describeConfig().adminAccess` `{ isSuperuser: true, canWrite: true }` | Return `null` for `adminAccess` unconditionally          |

   Choose each `find` string so that it occurs exactly once in its file, and each `replace` so the
   code still compiles: the gate must fail the test, not the type check.
2. `test/security/threats.spec.ts`: the tests the matrix names that do not exist yet, one
   `describe('T<n> …')` each, Arrange–Act–Assert, through public entries where possible and
   internal imports where the mitigation is internal.
3. `scripts/check-threat-matrix.mjs` (exports its functions; the CLI runs them):
   - Loads the matrix (compile it with the repository's TypeScript setup or keep a JSON mirror
     generated and checked by a test; pick one and state it in the file header).
   - Verifies there are exactly nineteen entries with ids T1–T19.
   - Runs every named test once on the repository and requires a pass.
   - For each entry: copies the repository into `os.tmpdir()` (symlinking `node_modules`), applies
     the patch after asserting the `find` text occurs exactly once, runs
     `node --experimental-vm-modules --disable-warning=ExperimentalWarning node_modules/jest/bin/jest.js <testFile> -t "<testName>"` there with `ts-jest` diagnostics off for
     speed (NestJS 12 ships ECMAScript modules only, so Jest always starts through this
     invocation),
     and requires a non-zero exit; removes the copy in a `finally`.
   - Prints one line per threat with its result and exits non-zero on any failure.
4. `scripts/__tests__/check-threat-matrix.spec.ts`: the patch applier refuses a `find` that occurs
   zero or two times; the matrix validator refuses eighteen entries or a duplicate id.
5. `package.json`: `check:threats` (`node scripts/check-threat-matrix.mjs`). Keep it out of
   `pnpm verify` (it runs Jest nineteen times) and add a step `pnpm check:threats` to the CI
   workflow's verify job.

Constraints:
- No patch is ever applied to the working tree; `git status` is clean after the gate runs.
- A mitigation whose removal does not fail its test means the test is too weak: strengthen the
  test, never the patch.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm test test/security/threats.spec.ts` — expected: passes
- `pnpm check:threats` — expected: nineteen lines, each "fails without mitigation", exit 0
- `git status --porcelain` after the gate — expected: only the files this task added or changed
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 17.2 to ✅ Done in `docs/tasks/phase-17-security-hardening.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P17 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 17.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(17.2)`, without attribution trailers.
```

---

### Task 17.3 — Audit the public surface: exports, JSDoc, parameters, labels

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 17.1
- **Owns**: no public name (the `check:surface` gate and the contract type tests)

#### Description

Turn the public-surface rules of §26 into a gate: each subpath exports exactly the names of §3.3,
every export and every member of an exported result type carries JSDoc, the contract of §6 is
exported exactly as written, no method accepts statement text, a filter, an identifier or a
connection string, no metric label comes from an open set, and `describeConfig()` carries no
store name, host or role name.

#### Acceptance criteria

- [x] For each of the six subpaths, the set of exported names (values and types) equals the list
      of §3.3, and `./mongodb` and `./mysql` resolve to nothing (AC-05, AC-06).
- [x] Every export, and every member of every exported interface or type literal, has a non-empty
      JSDoc comment; the gate names each missing one (AC-05).
- [x] `IDatabaseAdapter` and `IDatabaseAdminReader` are type-equal to the declarations of §6.1 and
      §6.4 copied into a type test (AC-53).
- [x] No parameter of a public method or function, at any depth of its parameter type, is named as
      or typed to carry statement text, a filter, an identifier or a connection string, outside a
      closed allowlist of configuration entry points stated in the gate (AC-58).
- [x] Every label name of every collector is in `connection`, `engine`, `pool`, `state`,
      `outcome`, `event`, `read`, and every label value on a scrape with eight connections is a
      member of a closed set or a registered connection name (AC-59).
- [x] `DatabaseAdminConfig` has no member that carries the store's name, a host or a role name, by
      type and by value on a real result (AC-48).
- [x] The packed tarball's `package.json` has `dependencies` empty and the peers of §19.2 (AC-01).

#### Files to create / modify

- ✚ `scripts/check-public-surface.mjs`, `scripts/__tests__/check-public-surface.spec.ts`
- ✚ `test/types/contract.typetest.ts`
- ✚ `test/security/metric-labels.spec.ts`
- ✚ `test/security/admin-config-surface.spec.ts`
- ✎ `package.json` — script `check:surface`, appended to `verify` after `build`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, tsup,
@prometheus-io/client ^0.16.1.

CURRENT PHASE: 17 (security-hardening) — Task 17.3 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 17.1 is ✅ Done.
- Each `src/<subpath>/index.spec.ts` asserts the runtime export list of its entry; `pnpm test:types`
  compiles `test/types/**/*.ts`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §1.5 "Design Principles" (8), §3.2 "Subpath Exports",
  §3.3 "Public API", §6.1 "`IDatabaseAdapter`", §6.4 "`IDatabaseAdminReader`", §9.2 "Metrics —
  `DatabasePoolMetrics`", §10.4 "Result Shapes" (`DatabaseAdminConfig`, D29), §18.1 "Gates"
  (Documentation row), §19.2 "`peerDependencies`", §26 "Acceptance Criteria" (Package and
  surface, Security)
- `docs/tasks/README.md` § Ownership register (rows 1.1, 1.2 and 1.3 list the `./shared` exports,
  the admin result shapes and the types they need included: roadmap G8 and G24)
- `docs/plans/nest-database-plan.md` § Readings, rows G8, G24 and G54 (configuration given once
  at wiring is a closed, reviewed allowlist)

TASK
Build a gate over the built declarations and the source that holds the public surface to §3.3,
the documentation rule, the contract of §6, and the "no free-form parameter" and "closed labels"
rules.

DELIVERABLES

1. `scripts/check-public-surface.mjs`, using the TypeScript compiler API on `src/<dir>/index.ts`
   (exported functions so the spec can call them on fixtures):
   - **Export lists**: for each subpath, the exported names (values and types) equal a constant
     list in the script transcribed from §3.3; `./shared` takes its list from §3.3 and the
     Ownership register rows 1.1–1.3 (symbols only), so the six admin result shapes are expected
     in both `./admin` and `./shared`, and `DatabaseAdapterDescription` and the two pool option
     types in both the core and `./shared` (roadmap G8, G24). Missing and extra names are both
     errors. `package.json` `exports` has no `./mongodb` or `./mysql` key.
   - **JSDoc**: every exported symbol has a documentation comment; for every exported interface,
     type alias of an object type, and class, every member has one too.
   - **No free-form parameter** (§1.5, principle 8): walk the parameters of every exported
     function and every public method of every exported class, expanding object types
     recursively; flag a property or parameter named `sql`, `query`, `statement`, `command`,
     `filter`, `where`, `identifier`, `schema`, `table`, `column`, `connectionString`, `url` or
     `dsn`. The closed allowlist is the application's configuration given once at wiring:
     `postgresAdapter`'s options (`PostgresAdapterOptions`, `PostgresAdminOptions`) and
     `parsePoolParametersFromUrl`. State in the script header that the principle binds the
     methods an application or a dashboard calls at run time, and that a configuration entry
     point added to the allowlist requires a review note in the pull request (roadmap G54).
   - CLI: prints every violation with file, symbol and rule; exits non-zero on any.
2. `scripts/__tests__/check-public-surface.spec.ts`: fixtures with a missing export, an extra
   export, an undocumented member, and a method taking `{ where: string }`; each is reported.
3. `test/types/contract.typetest.ts`: copy the declarations of §6.1 and §6.4 verbatim under other
   names and assert mutual assignability with an exact-equality helper
   (`type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false`)
   against the exported `IDatabaseAdapter` and `IDatabaseAdminReader` (AC-53).
4. `test/security/metric-labels.spec.ts` (AC-59): register eight fake-adapter connections and
   `DatabasePoolMetrics` on a fresh registry, drive every acquisition outcome, pool event and admin
   read outcome, scrape, parse every sample's labels, and assert each label name is in the closed
   list and each value is in `DATABASE_ENGINES` (or the fake engine name), `application`/`admin`,
   `in_use`/`idle`, `DATABASE_ACQUIRE_OUTCOMES`, `DATABASE_POOL_EVENT_NAMES`,
   `DATABASE_ADMIN_READ_NAMES`, `DATABASE_ADMIN_READ_OUTCOMES`, or the eight registered names.
5. `test/security/admin-config-surface.spec.ts` (AC-48): assert by a type test that
   `keyof DatabaseAdminConfig` and `keyof DatabaseAdapterDescription` contain no key naming a
   store, host, port, user or role; and at run time, on the `pg` double with a known database
   name, host and role, that `JSON.stringify(await describeConfig())` contains none of the three.
6. AC-01 on the artifact: in `check-public-surface.mjs`, run `pnpm pack --pack-destination <tmp>`,
   read `package/package.json` from the tarball, and assert `dependencies` is `{}` and the peers
   and optional flags equal §19.2.
7. `package.json`: `check:surface` (`node scripts/check-public-surface.mjs`), appended to `verify`
   after `build`.

Constraints:
- The expected lists are transcribed from §3.3 and the register, never generated from the code
  under test.
- A violation is fixed in `src/` (a missing JSDoc written, an extra export removed); a genuine
  conflict with §3.3 is raised to the owner in the pull request, never hidden in the allowlist.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm check:surface` — expected: no violation
- `pnpm test:types` — expected: compiles
- `pnpm test test/security scripts/__tests__/check-public-surface.spec.ts` — expected: passes
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 17.3 to ✅ Done in `docs/tasks/phase-17-security-hardening.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P17 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 17.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(17.3)`, without attribution trailers.
```

---

### Task 17.4 — Review §15 against the contract as built

- **Status**: ✅ Done
- **Priority**: P1
- **Size**: S
- **Depends on**: 17.3
- **Owns**: no public name (the contract-neutrality type test and the §15 review)

#### Description

Check that every point of §15.8's verdict holds of the contract the code exports, encode each as a
type-level or runtime assertion, and confirm that no member of the contract is one only PostgreSQL
can implement.

#### Acceptance criteria

- [x] Each of the thirteen points of §15.8 is asserted by a type test or a unit test against the
      exported contract (AC-67).
- [x] Each row of the mapping tables of §15.1 to §15.7 is checked against the exported types: every
      neutral member the table maps exists under the same name and nullability (AC-67).
- [x] The pull request lists every point checked and states either "holds" or the divergence; a
      divergence that is a code defect is fixed with a test, and any other is raised to the owner
      (AC-67).

#### Files to create / modify

- ✚ `test/types/contract-neutrality.typetest.ts`
- ✚ `src/server/interfaces/contract-neutrality.spec.ts` — the runtime half (closed-set
  memberships)

#### Agent prompt (EN)

```
You are a senior software architect working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest.

CURRENT PHASE: 17 (security-hardening) — Task 17.4 of 4 (LAST of this phase)

PRECONDITIONS
- Tasks 17.1–17.3 are ✅ Done; `pnpm check:surface` passes.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.2 "Supporting Types", §6.3 "Capabilities",
  §6.4 "`IDatabaseAdminReader`", §6.5 "The Common Read Model", §15 "Planned Adapters — the
  Contract Validated Against MongoDB and MySQL" (§15.1 to §15.8), §16.4 "What an Adapter May Not
  Do", §26 "Acceptance Criteria" (last item)
- `src/server/interfaces/`, `src/shared/types/`, `src/shared/constants/`

TASK
Confirm that §15 is still true of the contract as built, and turn its verdict into assertions that
fail if the contract drifts back toward PostgreSQL.

DELIVERABLES

1. `test/types/contract-neutrality.typetest.ts`, one assertion per point of §15.8:
   1. `DatabasePoolFigures['waiting']` includes `null`.
   2. The observer's acquisition callback takes a duration.
   3. `IDatabaseAdapter['classifyError']` returns `DatabaseOutageReason | null`, and no core type
      names a driver.
   4. (runtime) `read_only` is a member of `DATABASE_OUTAGE_REASONS`.
   5. `StoreSize['dataBytes']`, `StoreSize['indexBytes']` and every optional figure of
      `DatasetStats` include `null`, and the capabilities declare which figures exist.
   6. `DatasetStats['namespace']` includes `null`, and the capabilities declare the namespace kind.
   7. Session states, sort keys and client grouping are capabilities.
   8. The slow-operation capability carries `isAggregated`, and `possible_literal` is a member of
      `OPERATION_TEXT_WITHHELD_REASONS` (runtime).
   9. `source_disabled` and `not_a_member` are members of `AdminUnavailableReason`.
   10. Engine internals are sections (`DatabaseEngineSectionDescriptor`), not common-model members.
   11. `validatePoolOptions` accepts the list of unsupported neutral options.
   12. `AdminAccess['isSuperuser']` includes `null`.
   13. `IDatabaseAdminReader['readDatasets']` resolves `AdminReadOutcome<RawDatasets>`, and
       `RawDatasets['isScanTruncated']` is `boolean`.
   Use the exact-equality and "includes null" helpers in the file; take every member name from
   §6.2–§6.5 as written.
2. `src/server/interfaces/contract-neutrality.spec.ts`: the runtime memberships of points 4 and 8
   and the members of point 9 if they are runtime values.
3. The review, in the pull request description: walk §15.1 to §15.7 row by row and state, for each
   neutral member the tables map, the exported type that carries it and whether it holds. Close
   with the answer to §15.8's last paragraph: whether any member of the contract remains that only
   PostgreSQL can implement.

Constraints:
- No contract member is added or renamed in this task: a divergence is either a defect of the
  first version (fixed with a test) or an item for the owner.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm test:types` — expected: compiles
- `pnpm test src/server/interfaces/contract-neutrality.spec.ts` — expected: passes
- `pnpm verify` — expected: passes
- `pnpm mutation` on the files the phase touched — expected: score 100%

Completion Protocol (after the agent reports done):
1. Set task 17.4 to ✅ Done in `docs/tasks/phase-17-security-hardening.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P17 row in `docs/plans/nest-database-plan.md` (status ✅ when all four tasks are
   done, `4/4`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 17.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(17.4)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 17.1 ✅ 2026-12-13 — the secrets test of §18.3 over the pg double, the fake adapter and a real PostgreSQL 19 server, with a scanner that walks every output, the admin cache and the metrics

- 17.2 ✅ 2026-12-13 — the threat matrix T1-T19 with a named test and a mitigation-removal patch for each, and the check:threats gate that proves each test fails in a temporary copy without its mitigation

- 17.3 ✅ 2026-12-13 — public-surface audit: check:surface gate in verify (export lists, JSDoc, no free-form parameter, reserved subpaths, packed manifest), contract type test, metric-label and admin-config-surface specs; 28 undocumented members documented

- 17.4 ✅ 2026-12-13 — contract neutrality: the thirteen points of section 15.8 and the rows of sections 15.1 to 15.7 asserted by a type test and a runtime spec; no member only PostgreSQL can implement

<!-- entries will be added as tasks complete -->
