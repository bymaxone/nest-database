# Phase 6 — conformance-kit

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 5 / 5 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-12
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P6
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

Phase 2 is merged: the adapter contract of §6 (`IDatabaseAdapter`, `IDatabaseAdapterObserver`,
`IDatabaseAdminReader` and their types), `DatabaseException` with `DATABASE_ERROR_CODES`,
`DATABASE_ADAPTER_CONTRACT_VERSION`, and `createFakeAdapter` with `FakeAdapterOptions`, exported
from `./testing`. No real adapter exists yet. Phases 3 to 5 may or may not be merged; this phase
depends on the contract and the fake adapter only.

This phase writes `ADAPTER_CONFORMANCE_CASES`: every case of §16.2, written against the contract
before the PostgreSQL adapter exists, so that the adapter cannot define the contract by accident
(§22). The kit depends on no test framework and no container library (D17): each case is a
function that throws through `node:assert` on failure, and the harness is where an adapter's author
provides the server. When the phase is done, the kit is proved on scripted harnesses in unit tests,
and `createFakeAdapter` passes every case that needs no server. The PostgreSQL adapter runs the kit
against real containers in phase 15.

---

## Rules-of-phase

1. A case asserts the contract, never a PostgreSQL detail: no SQL, no SQLSTATE, no driver name.
2. A case whose capability is absent asserts the refusal (`not_supported`) instead of skipping
   (§16.2).
3. A case that cannot be expressed through the harness follows roadmap reading G5: it asserts what
   the harness can reach, and the rest becomes a unit-test obligation of each adapter.
4. The kit imports no test framework and no container library; it asserts with
   `node:assert/strict` and imports the core by package specifier (§16.2, D17, §3.2).
5. Every case closes every adapter it opened and restores every process listener it added, even
   when it fails.
6. Case ids are stable public identifiers: `<group>.<kebab-name>`, never renamed once published.

---

## Reference docs

- `docs/technical_specification.md` §3.3, §5.4, §6, §8.2, §8.3, §10.2, §15.8, §16.1, §16.2,
  §16.3, §18.2, §22, §25.2 (D17)
- `docs/plans/nest-database-plan.md` § Readings (G5, G6, G37, G38, G39, G49)
- `docs/tasks/README.md` § Ownership register
- `CLAUDE.md` § Critical Rules 4, 5, 8
- `/bymax-workflow:standards` skill

---

## Task index

| ID  | Task                                                                     | Status  | Priority | Size | Depends on    |
| --- | ------------------------------------------------------------------------ | ------- | -------- | ---- | ------------- |
| 6.1 | Define the harness, the case shape and the case registry                 | ✅ Done | P0       | S    | 2.6           |
| 6.2 | Write the lifecycle and pool cases                                       | ✅ Done | P0       | M    | 6.1           |
| 6.3 | Write the outage and capabilities cases                                  | ✅ Done | P0       | M    | 6.1           |
| 6.4 | Write the admin budget, admin read and read-only cases                   | ✅ Done | P0       | L    | 6.1           |
| 6.5 | Write the secrets and sections cases and run the kit on the fake adapter | ✅ Done | P0       | M    | 6.2, 6.3, 6.4 |

---

## Case catalogue

The ids below are fixed by this phase. Each row of the table of §16.2 is exactly one case; the
registry holds them in this order.

| Order | Id                                              | Group        | Task |
| ----- | ----------------------------------------------- | ------------ | ---- |
| 1     | `lifecycle.handle-before-open`                  | Lifecycle    | 6.2  |
| 2     | `lifecycle.open-opens-no-socket`                | Lifecycle    | 6.2  |
| 3     | `lifecycle.close-idle-graceful`                 | Lifecycle    | 6.2  |
| 4     | `lifecycle.close-past-deadline-destroys`        | Lifecycle    | 6.2  |
| 5     | `lifecycle.close-idempotent`                    | Lifecycle    | 6.2  |
| 6     | `lifecycle.reads-after-close-rejected`          | Lifecycle    | 6.2  |
| 7     | `pool.snapshot-identity`                        | Pool         | 6.2  |
| 8     | `pool.limit-respected`                          | Pool         | 6.2  |
| 9     | `pool.exhausted-classified`                     | Pool         | 6.2  |
| 10    | `pool.acquire-observed`                         | Pool         | 6.2  |
| 11    | `pool.unsupported-option-refused`               | Pool         | 6.2  |
| 12    | `outage.classify-never-throws`                  | Outage       | 6.3  |
| 13    | `outage.unreachable-ping`                       | Outage       | 6.3  |
| 14    | `outage.server-stopped-held-connection`         | Outage       | 6.3  |
| 15    | `outage.server-stopped-idle-connections`        | Outage       | 6.3  |
| 16    | `outage.server-error-not-outage`                | Outage       | 6.3  |
| 17    | `outage.recovers-after-restart`                 | Outage       | 6.3  |
| 18    | `capabilities.static-and-prefixed`              | Capabilities | 6.3  |
| 19    | `admin-budget.reads-with-application-pool-held` | Admin budget | 6.4  |
| 20    | `admin-budget.application-in-use-unchanged`     | Admin budget | 6.4  |
| 21    | `admin-budget.admin-pool-bounded`               | Admin budget | 6.4  |
| 22    | `admin-reads.capabilities-honoured`             | Admin reads  | 6.4  |
| 23    | `admin-reads.datasets-bounded`                  | Admin reads  | 6.4  |
| 24    | `admin-reads.datasets-stable-order`             | Admin reads  | 6.4  |
| 25    | `admin-reads.sessions-include-self`             | Admin reads  | 6.4  |
| 26    | `admin-reads.slow-operations-recorded`          | Admin reads  | 6.4  |
| 27    | `admin-reads.text-within-cap`                   | Admin reads  | 6.4  |
| 28    | `admin-reads.inline-constant-withheld`          | Admin reads  | 6.4  |
| 29    | `admin-reads.withheld-reason-consistent`        | Admin reads  | 6.4  |
| 30    | `admin-reads.session-clients-bounded`           | Admin reads  | 6.4  |
| 31    | `admin-reads.admin-access-shape`                | Admin reads  | 6.4  |
| 32    | `admin-reads.server-version-stable`             | Admin reads  | 6.4  |
| 33    | `admin-reads.timeout-frees-connection`          | Admin reads  | 6.4  |
| 34    | `admin-reads.pre-aborted-signal`                | Admin reads  | 6.4  |
| 35    | `read-only.reads-under-read-only-account`       | Read-only    | 6.4  |
| 36    | `read-only.store-and-statistics-unchanged`      | Read-only    | 6.4  |
| 37    | `secrets.none-in-any-output`                    | Secrets      | 6.5  |
| 38    | `sections.resolve-on-healthy-server`            | Sections     | 6.5  |

---

## Tasks

### Task 6.1 — Define the harness, the case shape and the case registry

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 2.6
- **Owns**: `ADAPTER_CONFORMANCE_CASES`, `AdapterConformanceCase`, `AdapterConformanceHarness`

#### Description

Define the two public types of §16.2 verbatim, the registry `ADAPTER_CONFORMANCE_CASES` that later
tasks fill in a fixed order, the internal helpers every case uses (opening with a recording
observer, walking a cause chain through `classifyError`, building a read context, closing
quietly, asserting a `DatabaseException` code), the shape checks of the common read model, and the
scripted harness the kit's own unit tests run on.

#### Acceptance criteria

- [x] `AdapterConformanceHarness` and `AdapterConformanceCase` equal §16.2, JSDoc included.
- [x] `ADAPTER_CONFORMANCE_CASES` is a frozen array of frozen cases assembled from group arrays in
      the order of the case catalogue; a test asserts ids are unique and match
      `^[a-z-]+\.[a-z0-9-]+$`.
- [x] The kit's files import only `node:` builtins, `@bymax-one/nest-database`, `…/shared` and
      relative files; a test scans `src/testing/` (specs excluded) and fails on
      any other import, `jest` or `@jest/globals` included.
- [x] The helpers and the shape checks have their own tests at 100% coverage.
- [x] `./testing` exports `ADAPTER_CONFORMANCE_CASES` and the two types, and its export-list test
      is updated.

#### Files to create / modify

- ✚ `src/testing/conformance-types.ts`
- ✚ `src/testing/conformance-cases.ts`, `src/testing/conformance-cases.spec.ts`
- ✚ `src/testing/cases/support.ts`, `src/testing/cases/support.spec.ts`
- ✚ `src/testing/cases/shapes.ts`, `src/testing/cases/shapes.spec.ts`
- ✚ `test/support/scripted-harness.ts`
- ✎ `src/testing/index.ts`, `src/testing/index.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 6 (conformance-kit) — Task 6.1 of 5 (FIRST of this phase)

PRECONDITIONS
- Phase 2 is merged: the contract types in `src/server/interfaces/`, the shared types in
  `src/shared/`, `DatabaseException` and `DATABASE_ERROR_CODES`, `DATABASE_ADAPTER_CONTRACT_VERSION`,
  and `createFakeAdapter` with `FakeAdapterOptions` in `src/testing/fake-adapter.ts`, exported from
  `src/testing/index.ts`. Read `fake-adapter.ts` first: the scripted harness of this task is built
  on it.
- The Jest mapper resolves `@bymax-one/nest-database`, `…/shared` and `…/testing` to `src/`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §16.2 "The Conformance Kit (`./testing`)", §3.3 "Public API"
  (testing block), §6.1 "`IDatabaseAdapter`", §6.2 "Supporting Types", §6.4
  "`IDatabaseAdminReader`", §6.5 "The Common Read Model", §8.2 "The Rule" (the walk), §25.2
  "Decisions Taken in Place of a Question" (row D17)
- `docs/tasks/phase-06-conformance-kit.md` § Case catalogue

TASK
Create the public types and the registry of the conformance kit, the helpers and shape checks its
cases share, and the scripted harness its unit tests use.

DELIVERABLES

1. `src/testing/conformance-types.ts`: `AdapterConformanceHarness<THandle = unknown>` and
   `AdapterConformanceCase` copied verbatim from §16.2 with their JSDoc (types from the core by
   `import type … from '@bymax-one/nest-database'`).

2. `src/testing/conformance-cases.ts`: re-exports the two types (§3.3 exports them from this file)
   and declares `ADAPTER_CONFORMANCE_CASES: readonly AdapterConformanceCase[]` as
   `Object.freeze([...LIFECYCLE_CASES, ...POOL_CASES, ...])` over the group arrays in catalogue
   order. Group files do not exist yet: start with an empty frozen array and a JSDoc stating the
   catalogue order; tasks 6.2 to 6.5 add their groups. Every case object is frozen. JSDoc from
   §16.2, including the loop an adapter's end-to-end suite runs.

3. `src/testing/cases/support.ts` (internal, not exported from the entry):
   - `openRecorded(adapter, connectionName = 'conformance')`: calls `adapter.open` with an observer
     that records every `acquire` and `event` call in arrays it returns; the observer never throws.
   - `readContext(timeoutMs = 5000)`: `{ timeoutMs, signal }` from a fresh `AbortController`, plus
     `abort()`.
   - `classifyChain(adapter, error)`: the walk of §8.2 (at most 8 links, cycle-safe) through
     `adapter.classifyError`, returning the first reason or `null`; never throws.
   - `assertDatabaseError(error, code, reason?)`: `node:assert/strict` that `error` is a
     `DatabaseException` with that code and, when given, `details.reason`.
   - `closeQuietly(adapter, deadlineMs = 2000)`: awaits `close` and swallows nothing it should
     report: `close` never rejects by contract, so a rejection fails the case.
   - `withProcessErrorTrap(fn)`: adds `uncaughtException` and `unhandledRejection` listeners for the
     duration of `fn`, removes them in `finally`, and fails when either fired.
   - `poll(predicate, { timeoutMs, intervalMs })`: bounded waiting with real timers.
   - `uniqueMarker()`: `conformance_` followed by `randomUUID()` without dashes (`node:crypto`).

4. `src/testing/cases/shapes.ts` (internal): `assertStoreSize`, `assertDatasetStats(item,
   capabilities)`, `assertRawDatasets(value, capabilities)` (every item through
   `assertDatasetStats`, `isScanTruncated` a boolean), `assertRawSessions(value, capabilities)`,
   `assertAdminAccess`, `assertRawSlowOperations`, `assertSlowOperationSourceState`,
   `assertAdminReadOutcome`. Each checks the shape of §6.4 and §6.5: field types, every count and
   byte figure a finite non-negative safe integer, `null` where the type allows it, `DatasetKind`,
   `SessionState` and withheld reasons members of their closed sets (imported from
   `@bymax-one/nest-database/shared`), `hasHiddenOperations` a boolean or `null`, and, with
   capabilities, that a figure declared `false` is `null`.

5. `test/support/scripted-harness.ts` (outside `src/`, so it is neither published nor mutated): a
   builder of `AdapterConformanceHarness` objects over `createFakeAdapter`, with scripted
   `holdConnection`, `seedDataset`, `runRecordedOperation`, `runOperationWithInlineConstant`,
   `stopServer` and `secrets`, and a way to swap in an adapter that breaks one rule, so each later
   case can be shown to pass on a conformant adapter and fail on a broken one.

6. `src/testing/conformance-cases.spec.ts`: ids unique and matching the pattern; the array and
   every case frozen; the import scan of `src/testing/**/*.ts` (specs excluded) allowing only
   `node:*`, `@bymax-one/nest-database` and `@bymax-one/nest-database/shared` and relative paths.
   `support.spec.ts` and `shapes.spec.ts`: each helper and each check on each side.

7. `src/testing/index.ts`: add `ADAPTER_CONFORMANCE_CASES` and the two types from
   `./conformance-cases`, as §3.3 lists them; `src/testing/index.spec.ts`: update the expected
   runtime export list.

Constraints:
- No test framework import in `src/testing/` outside `*.spec.ts`; no container library anywhere.
- Engine-neutral: no SQL, no SQLSTATE, no driver name.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/testing` — expected: all pass
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 6.1 to ✅ Done in `docs/tasks/phase-06-conformance-kit.md` (its block and its Task index
   row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P6 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 6.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(6.1)`, without attribution trailers.
```

---

### Task 6.2 — Write the lifecycle and pool cases

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 6.1
- **Owns**: no public name (cases 1 to 11 of the case catalogue)

#### Description

Write the six lifecycle cases and the five pool cases of §16.2, each as one assertion about the
contract, with the pool case on unsupported options expressed as reading G5 states.

#### Acceptance criteria

- [x] Cases 1 to 11 of the case catalogue exist with their ids, in order, in
      `ADAPTER_CONFORMANCE_CASES` (AC-54).
- [x] Each case passes on the conformant scripted harness and fails, with an `AssertionError`, on a
      scripted adapter that breaks the rule it asserts.
- [x] `pool.unsupported-option-refused` asserts what reading G5 states: an adapter applies the
      library's defaults to every neutral option it was not given. With
      `createAdapter({ poolMax: 3, acquireTimeoutMs: 1500 })`, `describe().pool` has `max === 3`,
      `acquireTimeoutMs === 1500`, and `min`, `idleTimeoutMs` and `maxLifetimeMs` equal to the
      defaults `validatePoolOptions(undefined)` returns; its JSDoc states that the factory refusal
      is the adapter's unit-test obligation (G5).
- [x] Every case closes each adapter it opened, also on failure.

#### Files to create / modify

- ✚ `src/testing/cases/lifecycle-cases.ts`, `src/testing/cases/lifecycle-cases.spec.ts`
- ✚ `src/testing/cases/pool-cases.ts`, `src/testing/cases/pool-cases.spec.ts`
- ✎ `src/testing/conformance-cases.ts`, `src/testing/conformance-cases.spec.ts`
- ✎ `test/support/scripted-harness.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 6 (conformance-kit) — Task 6.2 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 6.1 is ✅ Done: `src/testing/conformance-types.ts`, `src/testing/conformance-cases.ts` (the
  registry), `src/testing/cases/support.ts`, `src/testing/cases/shapes.ts`,
  `test/support/scripted-harness.ts`. Read them first.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §16.2 "The Conformance Kit (`./testing`)" (Lifecycle and Pool
  rows), §6.1 "`IDatabaseAdapter`", §6.6 "Lifecycle", §5.4 "Shapes" (`DatabasePoolFigures` and the
  identity under it), §4.1 "`BymaxDatabaseModuleOptions` interface" (`DatabasePoolOptions` bounds),
  §8.3 "What the PostgreSQL Adapter Classifies" (only to see that `pool_exhausted` is a reason, not
  to copy a driver detail), §15.1 "Pooling Model" (`validatePoolOptions` and its `unsupported`
  constraint)
- `docs/plans/nest-database-plan.md` § Readings, row G5
- `docs/tasks/phase-06-conformance-kit.md` § Case catalogue

TASK
Write the lifecycle and pool cases of §16.2 as framework-neutral functions that throw through
`node:assert/strict`, and prove each on a conformant and a broken scripted adapter.

DELIVERABLES

1. `src/testing/cases/lifecycle-cases.ts` exporting `LIFECYCLE_CASES` (internal), in this order:
   - `lifecycle.handle-before-open`: a fresh adapter's `handle()` throws `database.not_ready`.
   - `lifecycle.open-opens-no-socket`: after `open`, `poolSnapshot()` reports `open: 0` on both
     pools and the observer has received no `connection_opened`; when `commonReads.sessions` is
     true, a second adapter from the harness reads sessions before and after the first adapter's
     `open` and `total` is unchanged, and after the first `ping` it has grown.
   - `lifecycle.close-idle-graceful`: open, ping, close → `isGraceful: true`,
     `destroyedConnections: 0`, `poolSnapshot()` zeros; with sessions readable, the observer
     adapter's `total` returns to its value before the case.
   - `lifecycle.close-past-deadline-destroys`: hold a connection with `harness.holdConnection`,
     close with a deadline of 300 ms → resolves within a bounded time with `isGraceful: false` and
     `destroyedConnections >= 1`; calling the release function afterwards does not fail the case.
   - `lifecycle.close-idempotent`: two `close` calls return the same promise object and the same
     result; `close` on an adapter never opened resolves.
   - `lifecycle.reads-after-close-rejected`: after `close`, `handle()` throws and `ping` and every
     reader method reject with `database.not_ready` and `details.reason: 'closed'`.
2. `src/testing/cases/pool-cases.ts` exporting `POOL_CASES`, in this order:
   - `pool.snapshot-identity`: `open === inUse + idle` on both pools at rest after a ping, while
     holding a connection, and after releasing it.
   - `pool.limit-respected`: `createAdapter({ poolMax: 2 })`; `application.limit === 2`; 8
     concurrent pings with the snapshot sampled on every turn of the event loop until they settle;
     `open` never exceeds 2.
   - `pool.exhausted-classified`: `createAdapter({ poolMax: 1, acquireTimeoutMs: 200 })`; hold the
     one connection; a ping with `timeoutMs: 5000` rejects no earlier than about 200 ms (allow a
     tolerance) and `classifyChain` returns `pool_exhausted`.
   - `pool.acquire-observed`: one ping records exactly one application `acquire` with outcome
     `acquired` and a finite, non-negative `durationMs`; the refused caller of the exhausted
     scenario records `timeout`.
   - `pool.unsupported-option-refused`: as reading G5 states, the case asserts that an adapter
     applies the library's defaults to every neutral option it was not given.
     `createAdapter({ poolMax: 3, acquireTimeoutMs: 1500 })`; `describe().pool` deep-equals
     `{ ...validatePoolOptions(undefined), max: 3, acquireTimeoutMs: 1500 }`, so `min`,
     `idleTimeoutMs` and `maxLifetimeMs`, which the harness does not give, hold the defaults of
     §4.1 (`0`, `10000`, `0`). The defaults are read from `validatePoolOptions` (imported from
     `@bymax-one/nest-database`), never copied into the kit. The case's JSDoc says that the
     harness gives no neutral pool option other than its two overrides, that the harness cannot
     reach the factory, and that refusing a non-default value of an unsupported neutral option is
     proved by the adapter's unit tests through `validatePoolOptions(…, { unsupported })`. The
     broken scripted adapter for this case reports a `min` of `1` it was not given.
   Each case opens through `openRecorded`, closes through `closeQuietly` in `finally`, and uses
   bounded waits only.
3. `src/testing/conformance-cases.ts`: append `...LIFECYCLE_CASES, ...POOL_CASES` in catalogue
   order; `conformance-cases.spec.ts`: the ids of cases 1 to 11 appear in order.
4. `lifecycle-cases.spec.ts`, `pool-cases.spec.ts`: for every case, one test on the conformant
   scripted harness (resolves) and at least one on a scripted adapter that breaks the asserted rule
   (rejects with `AssertionError`), extending `test/support/scripted-harness.ts` as needed.

Constraints:
- Cases import only `node:` builtins, `@bymax-one/nest-database`, `…/shared` and relative kit files.
- No engine detail; no skipped case.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/testing` — expected: all pass, no open handle
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 6.2 to ✅ Done in `docs/tasks/phase-06-conformance-kit.md` (its block and its Task index
   row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P6 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 6.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(6.2)`, without attribution trailers.
```

---

### Task 6.3 — Write the outage and capabilities cases

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 6.1
- **Owns**: no public name (cases 12 to 18 of the case catalogue)

#### Description

Write the six outage cases and the capabilities case of §16.2: `classifyError` robustness, an
unreachable address, a server stopped with held and idle connections, a server error that is not
an outage, recovery after a restart, and static, engine-prefixed capabilities.

#### Acceptance criteria

- [x] Cases 12 to 18 of the case catalogue exist with their ids, in order, in
      `ADAPTER_CONFORMANCE_CASES` (AC-54).
- [x] `outage.classify-never-throws` covers `null`, `undefined`, a string, a number, `{}`, a frozen
      object, an object with a throwing getter and a Proxy that throws on every trap, before `open`
      and after.
- [x] `outage.server-stopped-idle-connections` fails when an `uncaughtException` or
      `unhandledRejection` fires during the case, and restores the process listeners afterwards.
- [x] `outage.server-error-not-outage` runs a read whose capability is `true` with a 1 ms time
      limit and asserts that a rejection classifies as `null` (roadmap G37); with no such read, or
      when the read resolves, it passes without a verdict. It never pings, because a ping timeout
      classifies as `timeout` (roadmap G49).
- [x] Every case that stops the server starts it again in `finally`.
- [x] Each case passes on the conformant scripted harness and fails on a scripted adapter that
      breaks its rule.

#### Files to create / modify

- ✚ `src/testing/cases/outage-cases.ts`, `src/testing/cases/outage-cases.spec.ts`
- ✚ `src/testing/cases/capabilities-cases.ts`, `src/testing/cases/capabilities-cases.spec.ts`
- ✎ `src/testing/conformance-cases.ts`, `src/testing/conformance-cases.spec.ts`
- ✎ `test/support/scripted-harness.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 6 (conformance-kit) — Task 6.3 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 6.1 is ✅ Done: the registry, `src/testing/cases/support.ts` (`openRecorded`,
  `classifyChain`, `withProcessErrorTrap`, `poll`, `closeQuietly`, `readContext`) and the scripted
  harness. Task 6.2 may or may not be done; this task touches different group files.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §16.2 "The Conformance Kit (`./testing`)" (Outage and
  Capabilities rows), §6.1 "`IDatabaseAdapter`" (`classifyError`), §6.2 "Supporting Types"
  (`DATABASE_OUTAGE_REASONS` and the paragraph after it), §6.3 "Capabilities", §6.7 "What an Adapter
  May Not Do" (rule 7), §8.2 "The Rule", §8.3 "What the PostgreSQL Adapter Classifies" (the
  "Deliberately not classified" paragraph only), §14.5 "Failover, Restart and Network Loss"
- `docs/plans/nest-database-plan.md` § Readings, rows G37, G39 and G49
- `docs/tasks/phase-06-conformance-kit.md` § Case catalogue

TASK
Write the outage and capabilities cases of §16.2 as framework-neutral functions, and prove each on
a conformant and a broken scripted adapter.

DELIVERABLES

1. `src/testing/cases/outage-cases.ts` exporting `OUTAGE_CASES` (internal), in this order:
   - `outage.classify-never-throws`: for each input of §16.2 (`null`, `undefined`, `'error'`, `42`,
     `{}`, `Object.freeze({ code: 'x' })`, an object whose `code`, `message` and `cause` getters
     throw, `new Proxy({}, handler)` with every trap throwing), on a fresh adapter and again after
     `open`, `classifyError` returns `null` and does not throw.
   - `outage.unreachable-ping`: `harness.createUnreachableAdapter()`, open, ping with
     `timeoutMs: 5000` rejects; `classifyChain` returns `unreachable` or `timeout`.
   - `outage.server-stopped-held-connection`: open, hold a connection, `harness.stopServer()`, then
     the adapter's next use (a ping) rejects and `classifyChain` returns a non-null reason; release
     the held connection tolerating its failure; start the server again in `finally`.
   - `outage.server-stopped-idle-connections`: inside `withProcessErrorTrap`: open, ping (leaving
     an idle connection), stop the server, `poll` until the observer has recorded an `idle_error`
     event with an `error` value (bounded, 15 s), start the server again in `finally`.
   - `outage.server-error-not-outage`: the harness has no member that runs an arbitrary failing
     operation, so the case uses the one server error it can provoke through the contract: a read
     with a `timeoutMs` of 1 ms against a healthy server (the first read whose capability is
     `true`; with none, the case passes without a verdict). It never falls back to a ping: a ping
     that times out is an adapter-owned error the classifier maps to `timeout` (roadmap G49), not
     a server error. When the read rejects, `classifyChain` over the rejection returns `null`: a
     cancellation is the caller's slow work, not an outage (§8.3, roadmap G37). When it resolves,
     the case passes without a verdict for that run. The JSDoc states that syntax and permission
     errors are covered by each adapter's classifier unit tests (§18.2).
   - `outage.recovers-after-restart`: open, ping, stop the server, start it again, then `poll` a
     ping on the same adapter until it resolves (bounded, 30 s), without reopening.
2. `src/testing/cases/capabilities-cases.ts` exporting `CAPABILITIES_CASES`:
   - `capabilities.static-and-prefixed`: on a fresh adapter `describeCapabilities()` does not
     throw, returns a value deep-equal to a second call, has `engine === adapter.engine`,
     `contractVersion === DATABASE_ADAPTER_CONTRACT_VERSION`, all five `commonReads` keys as
     booleans, and every `sections[].id` starts with `${engine}.` and is unique; the same holds
     after `open`.
3. `src/testing/conformance-cases.ts`: insert `...OUTAGE_CASES, ...CAPABILITIES_CASES` at their
   catalogue position (after the pool group); update the order test.
4. `outage-cases.spec.ts`, `capabilities-cases.spec.ts`: each case on the conformant scripted
   harness and on a scripted adapter breaking its rule (a throwing `classifyError`, a classifier
   returning `null` for a scripted outage, an idle error that escapes as an `error` event with no
   listener, a ping that never recovers, capabilities that change between calls or carry an
   unprefixed section id).

Constraints:
- The kit holds no engine knowledge: reasons are compared with members of `DATABASE_OUTAGE_REASONS`
  only.
- Every wait is bounded; every stopped server is started again in `finally`.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/testing` — expected: all pass, no open handle
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 6.3 to ✅ Done in `docs/tasks/phase-06-conformance-kit.md` (its block and its Task index
   row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P6 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 6.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(6.3)`, without attribution trailers.
```

---

### Task 6.4 — Write the admin budget, admin read and read-only cases

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 6.1
- **Owns**: no public name (cases 19 to 36 of the case catalogue)

#### Description

Write the three admin-budget cases, the thirteen admin-read cases and the two read-only cases of
§16.2, covering every method of `IDatabaseAdminReader`, the inline-constant and admin-access cases
included.

#### Acceptance criteria

- [x] Cases 19 to 36 of the case catalogue exist with their ids, in order, in
      `ADAPTER_CONFORMANCE_CASES`, the inline-constant, admin-access and server-version cases
      included (AC-54).
- [x] `admin-budget.reads-with-application-pool-held` holds every application connection and
      every supported read still resolves (AC-34).
- [x] A read whose capability is `false` is asserted to resolve `not_supported`; nothing is
      skipped.
- [x] `admin-reads.inline-constant-withheld` and `admin-reads.slow-operations-recorded` use a fresh
      `uniqueMarker()` per run and assert that no returned text contains it.
- [x] Each case passes on the conformant scripted harness and fails on a scripted adapter that
      breaks its rule (a read on the application pool, a fabricated `0`, a text holding the marker,
      `limit + 2` rows, `isScanTruncated: true` on the harness's store, a server version that is
      empty or changes between two reads, an admin pool above its budget, a reader that writes).

#### Files to create / modify

- ✚ `src/testing/cases/admin-budget-cases.ts`, `src/testing/cases/admin-budget-cases.spec.ts`
- ✚ `src/testing/cases/admin-read-cases.ts`, `src/testing/cases/admin-read-cases.spec.ts`
- ✚ `src/testing/cases/read-only-cases.ts`, `src/testing/cases/read-only-cases.spec.ts`
- ✎ `src/testing/conformance-cases.ts`, `src/testing/conformance-cases.spec.ts`
- ✎ `test/support/scripted-harness.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 6 (conformance-kit) — Task 6.4 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 6.1 is ✅ Done: the registry, `src/testing/cases/support.ts`, `src/testing/cases/shapes.ts`
  (`assertStoreSize`, `assertDatasetStats`, `assertRawDatasets`, `assertRawSessions`,
  `assertAdminAccess`,
  `assertRawSlowOperations`, `assertSlowOperationSourceState`) and the scripted harness.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §16.2 "The Conformance Kit (`./testing`)" (Admin budget, Admin
  reads and Read-only rows), §6.3 "Capabilities", §6.4 "`IDatabaseAdminReader`", §6.5 "The Common
  Read Model", §6.7 "What an Adapter May Not Do" (rules 3 to 6 and 11), §10.2 "Options and Bounds"
  (the defaults used as case parameters), §14.4 "Pool Exhausted"
- `docs/tasks/phase-06-conformance-kit.md` § Case catalogue

TASK
Write the admin-budget, admin-read and read-only cases of §16.2 as framework-neutral functions
against `IDatabaseAdminReader`, and prove each on a conformant and a broken scripted adapter.

DELIVERABLES

Shared conventions for these cases: obtain the reader with `adapter.admin()` after `openRecorded`;
read contexts from `readContext(5000)`; the parameters the service would have validated are the
library defaults of §10.2 unless a case says otherwise (`limit` 20, `clientAddressLimit` 1000,
`textMaxLength` 1000, `minCalls` 1, a `sortBy` taken from the capabilities); every read whose
capability is `false` is asserted to resolve `{ status: 'not_supported' }`.
`slow_operations` counts as answerable only when `readSlowOperationSource` reports `available`;
otherwise the case asserts `not_available` with the source's state as `reason`.

1. `src/testing/cases/admin-budget-cases.ts` exporting `ADMIN_BUDGET_CASES`:
   - `admin-budget.reads-with-application-pool-held`: `createAdapter({ poolMax: 1 })`, hold the
     application connection, then every supported read resolves (§14.4: reads use the admin pool).
   - `admin-budget.application-in-use-unchanged`: around each supported read, the application
     pool's `inUse` before, during (sampled) and after is unchanged.
   - `admin-budget.admin-pool-bounded`: issue `4 × describe().adminMaxConnections` concurrent reads
     of one supported read; `poolSnapshot().admin.open` never exceeds `adminMaxConnections` while
     they run (a read may reject with `database.admin_busy`; that is allowed).
2. `src/testing/cases/admin-read-cases.ts` exporting `ADMIN_READ_CASES`, in catalogue order:
   - `admin-reads.capabilities-honoured`: each common read resolves `ok` with the declared shape
     (shape checks of task 6.1) when its capability is `true`, `not_supported` when `false`.
   - `admin-reads.datasets-bounded`: seed two datasets; `readDatasets({ limit: 1, sortBy })` returns
     at most 2 items and a boolean `isScanTruncated`, `false` on the harness's store;
     `readDatasets({ limit: 100, sortBy })` contains the seeded names; no figure is negative; a
     figure whose `datasetFigures` flag is `false` is `null`, never `0`.
   - `admin-reads.datasets-stable-order`: two consecutive reads of an unchanged store return the
     same `(namespace, name)` sequence.
   - `admin-reads.sessions-include-self`: `total >= 1`; `byState` has exactly one entry per state of
     `sessionStates`, zero included, and no other state.
   - `admin-reads.slow-operations-recorded`: with a fresh marker, read with `sortBy: 'calls'` (or the
     first supported key) and `limit: 100`, run `harness.runRecordedOperation(adapter, marker)` three
     times, read again: some item's `calls` grew by at least 3 (or a new item has `calls >= 3`), and
     no item's text contains the marker.
   - `admin-reads.text-within-cap`: `textMaxLength: 16` → no returned text is longer than 17 UTF-16
     units.
   - `admin-reads.inline-constant-withheld`: with a fresh marker, run
     `harness.runOperationWithInlineConstant(adapter, marker)` three times, read: no item's text
     contains the marker; the item that grew carries a text without it or `text: null` with
     `textWithheldReason: 'possible_literal'`, and keeps `calls`, `totalTimeMs` and `meanTimeMs`.
   - `admin-reads.withheld-reason-consistent`: every item with `text: null` has a reason from
     `OPERATION_TEXT_WITHHELD_REASONS` and `isTextTruncated: false`; every item with a text has
     `textWithheldReason: null`.
   - `admin-reads.session-clients-bounded`: `clientAddressLimit: 0` → `byClient: null`; with
     `clientAddressLimit: 2` and `hasSessionClients: true` → at most 3 entries, counts
     non-increasing; with `hasSessionClients: false` → `byClient: null`.
   - `admin-reads.admin-access-shape`: `readAdminAccess` resolves `ok` with `isSuperuser` and
     `canWrite` each `true`, `false` or `null` when `commonReads.admin_access` is `true`, and
     `not_supported` otherwise; on `harness.createAdapterWithReadOnlyAdmin()` `canWrite` is not
     `true`.
   - `admin-reads.server-version-stable`: `readServerVersion` resolves a non-empty string or
     `null`, the same value on two consecutive reads, on the adapter of `createAdapter` and on
     `harness.createAdapterWithReadOnlyAdmin()` alike.
   - `admin-reads.timeout-frees-connection`: a read with `timeoutMs: 1` rejects (or, if the read
     finished first, the case continues); the next read with `timeoutMs: 5000` resolves, and the
     admin pool's `inUse` returns to 0.
   - `admin-reads.pre-aborted-signal`: on a freshly opened adapter, a read whose `signal` is already
     aborted rejects, and `poolSnapshot().admin.open` is still 0.
3. `src/testing/cases/read-only-cases.ts` exporting `READ_ONLY_CASES`:
   - `read-only.reads-under-read-only-account`: on `createAdapterWithReadOnlyAdmin()` every supported
     read resolves `ok` (slow operations per the shared convention).
   - `read-only.store-and-statistics-unchanged`: record the `(namespace, name)` set of
     `readDatasets({ limit: 100 })` and, when slow operations are answerable, `since` of
     `readSlowOperations`; run every reader method once, sections included
     (`readSection(id, { limit: 20 })` for each declared section); read both again: unchanged.
4. `src/testing/conformance-cases.ts`: insert the three groups at their catalogue position; update
   the order test.
5. The three `*.spec.ts` files: each case on the conformant scripted harness and on a scripted
   adapter breaking its rule, extending `test/support/scripted-harness.ts` (scripted sessions,
   datasets with and without figures, slow operations whose text holds the marker, an admin pool
   that opens above its budget, a reader that uses the application pool, a reader whose `since`
   changes after a read).

Constraints:
- No SQL, no engine name, no driver detail in any case.
- A capability `false` is asserted as a refusal, never skipped.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/testing` — expected: all pass, no open handle
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 6.4 to ✅ Done in `docs/tasks/phase-06-conformance-kit.md` (its block and its Task index
   row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P6 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 6.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(6.4)`, without attribution trailers.
```

---

### Task 6.5 — Write the secrets and sections cases and run the kit on the fake adapter

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 6.2, 6.3, 6.4
- **Owns**: no public name (cases 37 and 38, and the fake-harness run with its classification)

#### Description

Write the secrets case and the sections case, complete the registry with all 38 cases, and run the
kit against a plain `createFakeAdapter` harness, with every case id classified as "runs on the
fake" or "needs a server" (reading G6).

#### Acceptance criteria

- [x] `ADAPTER_CONFORMANCE_CASES` holds the 38 cases of the case catalogue, in order, one per row of
      the table of §16.2 (AC-54).
- [x] `secrets.none-in-any-output` searches `describe()`, `describeCapabilities()`, every read and
      section result, every `DatabaseException` rejection's message, `details` and response body,
      and every observer event field other than `error`, for each of `harness.secrets`.
- [x] `sections.resolve-on-healthy-server` reads every declared section and accepts `ok` or
      `not_available` with a reason; a rejection fails the case.
- [x] A fake-harness test runs every case listed "runs on the fake" against `createFakeAdapter` and
      each passes (AC-56); the "needs a server" list gives a one-line reason per id; an id in neither
      list, or in both, fails the test (G6).
- [x] The `./testing` entry's export list equals §3.3 (AC-05).
- [x] `pnpm mutation` reports 100% on `src/testing/`.

#### Files to create / modify

- ✚ `src/testing/cases/secrets-cases.ts`, `src/testing/cases/secrets-cases.spec.ts`
- ✚ `src/testing/cases/sections-cases.ts`, `src/testing/cases/sections-cases.spec.ts`
- ✚ `src/testing/fake-conformance.spec.ts`
- ✎ `src/testing/conformance-cases.ts`, `src/testing/conformance-cases.spec.ts`
- ✎ `src/testing/fake-adapter.ts` — only to fix a defect a fake-run case exposes
- ✎ `src/testing/index.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 6 (conformance-kit) — Task 6.5 of 5 (LAST of this phase)

PRECONDITIONS
- Tasks 6.1 to 6.4 are ✅ Done: cases 1 to 36 are in `ADAPTER_CONFORMANCE_CASES`; the helpers, the
  shape checks and the scripted harness exist.
- `createFakeAdapter` and `FakeAdapterOptions` live in `src/testing/fake-adapter.ts`; read them to
  know what the fake can script.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §16.2 "The Conformance Kit (`./testing`)" (Secrets and Sections
  rows, and the paragraph after the table), §6.7 "What an Adapter May Not Do" (rules 2 and 12),
  §12.1 "`DatabaseException`", §9.3 "Events — `IDatabaseEvents`" (what `error` may contain), §3.3
  "Public API" (testing block), §26 "Acceptance Criteria" (Contract and kit)
- `docs/plans/nest-database-plan.md` § Readings, row G6
- `docs/tasks/phase-06-conformance-kit.md` § Case catalogue

TASK
Write the last two cases, complete the registry, and prove that `createFakeAdapter` passes every
case that needs no server, with every case classified.

DELIVERABLES

1. `src/testing/cases/secrets-cases.ts` exporting `SECRETS_CASES`:
   - `secrets.none-in-any-output`: open an adapter with `openRecorded`; collect as strings
     (`JSON.stringify` with a replacer that keeps `bigint` and survives cycles) `describe()` before
     and after `open`, `describeCapabilities()`, every reader result (sections included), and the
     rejections of a read with a pre-aborted signal, of `ping` on `createUnreachableAdapter()` and
     of `handle()` after `close`. For a rejection that is a `DatabaseException`, collect its
     `message`, `details` and `getResponse()`. A rejection that is not a `DatabaseException` is the
     driver's own error, which the contract lets an adapter reject with (§6.1) and the core places
     on `cause`, never serializing it (§12.1); like the raw `error` of an event, it is not searched.
     Collect every
     observer event with its `error` field removed. Assert that no entry of `harness.secrets`
     appears in any collected string.
2. `src/testing/cases/sections-cases.ts` exporting `SECTIONS_CASES`:
   - `sections.resolve-on-healthy-server`: for each declared section,
     `readSection(id, { limit: 20 }, readContext(5000))` resolves `ok`, or `not_available` with a
     `reason` from the closed set and `remedy` a string or `null`; a rejection fails the case. With
     no declared section the case asserts that `sections` is an empty array.
3. `src/testing/conformance-cases.ts`: append both groups; `conformance-cases.spec.ts`: the full
   ordered id list equals the case catalogue (38 ids).
4. `src/testing/fake-conformance.spec.ts`: a harness over `createFakeAdapter` alone, with no
   scripted defect, whose server-facing members (`stopServer`, `holdConnection`, `seedDataset`,
   `runRecordedOperation`, `runOperationWithInlineConstant`) do what the fake can honestly
   simulate. Two `readonly string[]` lists, `RUNS_ON_FAKE` and `NEEDS_SERVER` (the second as a
   record of id to a one-line reason). Tests: every id of `ADAPTER_CONFORMANCE_CASES` is in exactly
   one list; no list names an unknown id; every `RUNS_ON_FAKE` case resolves on the fake harness.
   `RUNS_ON_FAKE` includes at least: `lifecycle.handle-before-open`, `lifecycle.close-idempotent`,
   `lifecycle.reads-after-close-rejected`, `pool.unsupported-option-refused`,
   `outage.classify-never-throws`, `capabilities.static-and-prefixed`,
   `admin-reads.capabilities-honoured`, `admin-reads.withheld-reason-consistent`,
   `admin-reads.session-clients-bounded`, `admin-reads.admin-access-shape`,
   `admin-reads.server-version-stable`, `admin-reads.pre-aborted-signal`,
   `secrets.none-in-any-output`, `sections.resolve-on-healthy-server`. A case in that minimum set
   that fails on the fake is a defect of the fake: fix it in `src/testing/fake-adapter.ts` with a
   test, never by moving the id.
5. `src/testing/index.spec.ts`: the expected runtime export list equals the §3.3 testing block
   (`ADAPTER_CONFORMANCE_CASES`, `createFakeAdapter`).
6. Run `pnpm mutation --mutate "src/testing/**/*.ts"` (incremental) and kill every surviving mutant
   with a test.

Constraints:
- The kit holds no engine knowledge and imports no test framework outside `*.spec.ts`.
- A classification list never hides a failure: an id moves to `NEEDS_SERVER` only with a reason
  that names what the fake cannot simulate.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/testing` — expected: all pass, no open handle
- `pnpm verify` — expected: every step passes
- `pnpm mutation --mutate "src/testing/**/*.ts"` — expected: mutation score 100%

Completion Protocol (after the agent reports done):
1. Set task 6.5 to ✅ Done in `docs/tasks/phase-06-conformance-kit.md` (its block and its Task index
   row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P6 row in `docs/plans/nest-database-plan.md` (status ✅ when all five tasks are done,
   `5/5`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 6.5 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(6.5)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 6.1 ✅ 2026-12-12 — added the harness and case types, the frozen registry, the shared helpers, the shape checks of the common read model and the scripted harness the kit is proved on
- 6.2 ✅ 2026-12-12 — added the six lifecycle cases and the five pool cases, each proved on the scripted harness against a conformant adapter and against adapters that break the rule it asserts
- 6.3 ✅ 2026-12-12 — added the six outage cases and the capabilities case, with every server a case stops started again in finally and every wait bounded
- 6.4 ✅ 2026-12-12 — added the three admin budget cases, the thirteen admin read cases and the two read-only cases, each shown to fail on a reader that breaks the rule it asserts
- 6.5 ✅ 2026-12-12 — added the secrets and sections cases, the fake-run classification of all 38 cases, and killed every surviving mutant of the kit
