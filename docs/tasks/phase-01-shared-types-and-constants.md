# Phase 1 — shared-types-and-constants

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 4 / 4 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-12
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P1
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

Phase 0 left an empty package: six subpath entries that export nothing, the
ECMAScript-modules-only build, the TypeScript, ESLint and Prettier configuration, Jest with 100% thresholds, Stryker, the
`check:core-driver-free` and `check:hygiene` gates, CI, and the `pnpm verify` aggregate. The
`src/shared/index.spec.ts` written in task 0.4 asserts that `./shared` exports nothing yet.

This phase fills `./shared`: every closed set the library names, the error-code catalog, the pool,
tally and read-model types, every §6.3–§6.5 type but `IDatabaseAdminReader` (roadmap reading
G8; the core defines that interface, and its interface files re-export the shared types §3.3
lists), and the common result shapes §3.3 gives `./shared` — the six result shapes of §10.4 the
Admin block names (roadmap reading G24) with the types they need, `DatabaseAdapterDescription`
(§6.2) and the pool option types (§4.1).
`./shared` imports nothing, so a browser dashboard can depend on it; every later subpath takes its
closed sets and its result types from here. When the phase is done, the `./shared` runtime export
list is asserted exactly, an import-free proof exists, and `pnpm verify` passes.

---

## Rules-of-phase

1. Closed sets are `as const` arrays with a derived union type, frozen at run time so no caller can
   add a member to a set that later becomes a metric label.
2. No engine-specific value appears except the engine names of `DATABASE_ENGINES`.
3. Types are copied verbatim, their JSDoc included, from §4.1 (the pool budget), §5.4 (every type
   but `DatabasePoolName`, which task 1.1 defines), §6.2 (the two closed sets and
   `DatabaseAdapterDescription`), §6.3–§6.5 (every type but `IDatabaseAdminReader`), §10.4 and
   §12.3; a member the specification leaves without JSDoc receives one. The other §6.2 types,
   `IDatabaseAdminReader`, the admin parameter types and the PostgreSQL section types are not
   defined here (roadmap G8, G24).
4. Nothing under `src/shared/` imports anything outside `src/shared/`: no NestJS, no `node:`
   module, no Node.js global.

---

## Reference docs

- `docs/technical_specification.md` §3.3, §4.1, §5.4, §6.2, §6.3, §6.4, §6.5, §9.3, §10.4, §12.3,
  §18.1
- `docs/plans/nest-database-plan.md` § Global conventions, § Readings (G8, G9, G10, G24)
- `CLAUDE.md` § Critical Rules 1, 2, 3 and 4
- `/bymax-workflow:standards` skill

---

## Task index

| ID  | Task                                                                            | Status  | Priority | Size | Depends on |
| --- | ------------------------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 1.1 | Define the closed sets and their union types                                    | ✅ Done | P0       | S    | 0.6        |
| 1.2 | Define the error-code catalog                                                   | ✅ Done | P0       | XS   | 1.1        |
| 1.3 | Define the pool, tally, read-model and result types                             | ✅ Done | P0       | M    | 1.1        |
| 1.4 | Publish the `./shared` entry with its import-free proof and export-surface test | ✅ Done | P0       | S    | 1.2, 1.3   |

---

## Tasks

### Task 1.1 — Define the closed sets and their union types

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 0.6
- **Owns**: `DATABASE_ENGINES`, `DatabaseEngine`, `DATABASE_OUTAGE_REASONS`, `DatabaseOutageReason`, `DATABASE_EVENT_NAMES`, `DatabaseEventName`, `DATABASE_ACQUIRE_OUTCOMES`, `DatabaseAcquireOutcome`, `DATABASE_POOL_EVENT_NAMES`, `DatabasePoolEventName`, `DATABASE_ADMIN_READ_NAMES`, `DatabaseAdminReadName`, `DATABASE_ADMIN_READ_OUTCOMES`, `DatabaseAdminReadOutcome`, `SESSION_STATES`, `SessionState`, `DATASET_KINDS`, `DatasetKind`, `OPERATION_TEXT_WITHHELD_REASONS`, `OperationTextWithheldReason`, `DatabasePoolName`, `DatabaseConnectionName`

#### Description

Write every closed set of the first version as a frozen `as const` array with its derived union
type, plus the two name types `DatabasePoolName` and `DatabaseConnectionName`, under
`src/shared/`, each with JSDoc and a unit test that pins its members and their order.

#### Acceptance criteria

- [x] The ten arrays hold exactly the members of the specification, in its order:
      `DATABASE_ENGINES` (§6.2), `DATABASE_OUTAGE_REASONS` (§6.2), `DATABASE_EVENT_NAMES` (§9.3),
      `DATABASE_ACQUIRE_OUTCOMES`, `DATABASE_POOL_EVENT_NAMES`, `DATABASE_ADMIN_READ_NAMES`,
      `DATABASE_ADMIN_READ_OUTCOMES` (§5.4), `SESSION_STATES`, `DATASET_KINDS`,
      `OPERATION_TEXT_WITHHELD_REASONS` (§6.5).
- [x] Each array is frozen at run time (`Object.isFrozen` is `true`) and typed as a readonly tuple.
- [x] Each union type is derived from its array (`(typeof X)[number]`); `DatabaseEngine` keeps the
      open form of §6.2 (`… | (string & {})`).
- [x] `DatabasePoolName` is `'application' | 'admin'`; `DatabaseConnectionName` is a `string` alias
      whose JSDoc states the pattern `^[a-z][a-z0-9_]{0,31}$` of §2.5 (roadmap G9).
- [x] Every export and every array member carries JSDoc or the explanatory comment the
      specification gives it.

#### Files to create / modify

- ✚ `src/shared/constants/engines.ts`, `src/shared/constants/engines.spec.ts`
- ✚ `src/shared/constants/outage-reasons.ts`, `src/shared/constants/outage-reasons.spec.ts`
- ✚ `src/shared/constants/event-names.ts`, `src/shared/constants/event-names.spec.ts`
- ✚ `src/shared/constants/tally.ts`, `src/shared/constants/tally.spec.ts`
- ✚ `src/shared/constants/read-model.ts`, `src/shared/constants/read-model.spec.ts`
- ✚ `src/shared/types/names.ts`
- ✚ `test/types/shared-closed-sets.types.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 1 (shared-types-and-constants) — Task 1.1 of 4 (FIRST of this phase)

PRECONDITIONS
- Phase 0 is ✅ Done: `pnpm verify` passes; `src/shared/index.ts` exists with a file-header JSDoc
  and no export; `src/shared/index.spec.ts` asserts an empty runtime export list;
  `tsconfig.typetest.json` compiles `test/types/**/*.ts` with `pnpm test:types`.
- Nothing else exists under `src/shared/`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §2.5 "Multiple Named Connections" (the name pattern),
  §3.3 "Public API" (the Shared paragraph), §5.4 "Shapes" (the four tally sets and
  `DatabasePoolName`), §6.2 "Supporting Types" (`DATABASE_ENGINES`, `DATABASE_OUTAGE_REASONS`),
  §6.5 "The Common Read Model" (`DATASET_KINDS`, `SESSION_STATES`,
  `OPERATION_TEXT_WITHHELD_REASONS`), §9.3 "Events — `IDatabaseEvents`" (`DATABASE_EVENT_NAMES`)
- `docs/plans/nest-database-plan.md` § Readings, row G9
- `CLAUDE.md` § Critical Rules 2 and 3

TASK
Define the ten closed sets of the first version and their union types, and the two name types,
in `src/shared/`, frozen at run time and pinned by tests. Do not export them from
`src/shared/index.ts` yet: task 1.4 publishes the entry.

DELIVERABLES

1. `src/shared/constants/engines.ts`: `DATABASE_ENGINES = ['postgres', 'mongodb', 'mysql']` and
   `DatabaseEngine = (typeof DATABASE_ENGINES)[number] | (string & {})`, with the JSDoc of §6.2
   ("Closed set of engines the package names. An external adapter may use another string.").
2. `src/shared/constants/outage-reasons.ts`: `DATABASE_OUTAGE_REASONS` with the eight members of
   §6.2 in order (`unreachable`, `timeout`, `pool_exhausted`, `connection_lost`,
   `server_unavailable`, `too_many_connections`, `read_only`, `closed`), each keeping its
   explanatory comment, and `DatabaseOutageReason`. The JSDoc of the array states that
   authentication failure, a missing database and a permission error are not outage reasons.
3. `src/shared/constants/event-names.ts`: `DATABASE_EVENT_NAMES` with the ten members of §9.3 in
   order (`pool_opened`, `ready`, `connection_opened`, `connection_closed`, `idle_error`,
   `unavailable`, `closing`, `closed`, `shutdown_timeout`, `hook_failed`), each keeping its
   comment, and `DatabaseEventName`.
4. `src/shared/constants/tally.ts`: the four sets of §5.4 — `DATABASE_ACQUIRE_OUTCOMES`
   (`acquired`, `timeout`, `error`), `DATABASE_POOL_EVENT_NAMES` (`connection_opened`,
   `connection_closed`, `idle_error`), `DATABASE_ADMIN_READ_NAMES` (`store_size`, `datasets`,
   `sessions`, `slow_operations`, `admin_access`, `slow_operation_source`, `server_version`,
   `section`),
   `DATABASE_ADMIN_READ_OUTCOMES` (`ok`, `not_supported`, `not_available`, `timeout`, `busy`,
   `unavailable`, `error`, each with the code comment of §5.4) — and their four union types.
5. `src/shared/constants/read-model.ts`: `DATASET_KINDS` (`table`, `collection`), `SESSION_STATES`
   (`active`, `idle`, `idle_in_transaction`, `other`, `unknown`, with their comments) and
   `OPERATION_TEXT_WITHHELD_REASONS` (`server_withheld`, `not_recorded`, `possible_literal`,
   `sensitive_pattern`, with their comments), and `DatasetKind`, `SessionState`,
   `OperationTextWithheldReason`.
6. `src/shared/types/names.ts`: `DatabasePoolName = 'application' | 'admin'` with the JSDoc of §5.4,
   and `DatabaseConnectionName = string` whose JSDoc states that a registered name matches
   `^[a-z][a-z0-9_]{0,31}$`, that `default` is used when a caller names none, and that the core
   validates names at registration (roadmap G9).
7. Freezing: write each array as `Object.freeze([...] as const)`; the inferred type stays the
   readonly tuple of §5.4/§6.2/§6.5, so `(typeof X)[number]` is unchanged. A frozen set cannot gain
   a member at run time, which keeps every metric label and `details.reason` inside its set.
8. One co-located `*.spec.ts` per constants file. For each array: Arrange the expected member list
   copied from the specification, Act by reading the export, Assert deep equality in order,
   `Object.isFrozen(...) === true`, and that a push throws a `TypeError` (strict mode). One `it`
   per array, each naming the set.
9. `test/types/shared-closed-sets.types.ts`: compile-time assertions with a local
   `Equal<A, B>`/`Expect<T extends true>` helper (or the one 0.4 added under `test/types/`, if it
   exists) — each union type equals the literal union of its members; `'other_engine'` is
   assignable to `DatabaseEngine`; `'sql'` is not assignable to `DatabaseOutageReason` (proved with
   a conditional type, never with a suppression directive).

Constraints:
- Zero `any`; no suppression directive; no `process`, `Buffer` or other Node.js global; no import
  from outside `src/shared/`.
- Member order matters: dashboards and metric initialisation iterate these arrays.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, no suppression comments.

Verification:
- `pnpm test src/shared` — expected: every spec passes, each file at 100% coverage
- `pnpm test:types` — expected: 0 errors
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 1.1 to ✅ Done in `docs/tasks/phase-01-shared-types-and-constants.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P1 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 1.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(1.1)`, without attribution trailers.
```

---

### Task 1.2 — Define the error-code catalog

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: XS
- **Depends on**: 1.1
- **Owns**: `DATABASE_ERROR_CODES`, `DatabaseErrorCode`, `database.invalid_options`, `database.adapter_incompatible`, `database.driver_missing`, `database.connection_not_found`, `database.not_ready`, `database.unavailable`, `database.invalid_query`, `database.limit_exceeded`, `database.unknown_section`, `database.read_timeout`, `database.admin_busy`, `database.admin_read_failed`, `database.shutdown_timeout`

#### Description

Write `DATABASE_ERROR_CODES` and `DatabaseErrorCode` exactly as §12.3 states them, in
`src/shared/`, frozen, with JSDoc per code taken from the code table of §12.2. The core
re-exports them later and adds the messages and statuses (roadmap G10).

#### Acceptance criteria

- [x] `DATABASE_ERROR_CODES` has exactly the 13 keys and values of §12.3, in order, and satisfies
      ``Record<string, `database.${string}`>``.
- [x] The object is frozen; `DatabaseErrorCode` is the union of its 13 values.
- [x] Each key's JSDoc states when the code is raised and its HTTP status, from §12.2.
- [x] The catalog's JSDoc states it is append-only (§12.3).

#### Files to create / modify

- ✚ `src/shared/constants/error-codes.ts`
- ✚ `src/shared/constants/error-codes.spec.ts`
- ✚ `test/types/shared-error-codes.types.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 1 (shared-types-and-constants) — Task 1.2 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 1.1 is ✅ Done: the closed sets exist under `src/shared/constants/`.
- `src/shared/index.ts` still exports nothing.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §12.2 "Code Table", §12.3 "Exported Constants", §3.3
  "Public API" (the Shared paragraph)
- `docs/plans/nest-database-plan.md` § Readings, row G10

TASK
Define the error-code catalog once, in `./shared`, so that a dashboard client and every subpath
share one source for the 13 `database.*` codes.

DELIVERABLES

1. `src/shared/constants/error-codes.ts`:
   - `DATABASE_ERROR_CODES` with the 13 entries of §12.3 in order (`INVALID_OPTIONS`,
     `ADAPTER_INCOMPATIBLE`, `DRIVER_MISSING`, `CONNECTION_NOT_FOUND`, `NOT_READY`, `UNAVAILABLE`,
     `INVALID_QUERY`, `LIMIT_EXCEEDED`, `UNKNOWN_SECTION`, `READ_TIMEOUT`, `ADMIN_BUSY`,
     `ADMIN_READ_FAILED`, `SHUTDOWN_TIMEOUT`), each mapped to its `database.<snake>` value.
   - Write it as `Object.freeze({ ... } as const) satisfies Record<string, `database.${string}`>`
     so the literal types survive and the object cannot be mutated.
   - `export type DatabaseErrorCode = (typeof DATABASE_ERROR_CODES)[keyof typeof DATABASE_ERROR_CODES]`.
   - JSDoc on the object stating the catalog is append-only (a code is never renamed or removed
     without a release that says so), and on each key: one line from the "When" column of §12.2
     plus its HTTP status. `database.shutdown_timeout` says it is never thrown, only reported
     through `events.onEvent`.
2. `src/shared/constants/error-codes.spec.ts`: the 13 values equal the expected list in order;
   every value starts with `database.`; values are unique; each key is the upper-snake form of its
   value's suffix (`database.not_ready` ↔ `NOT_READY`); the object is frozen and assignment throws.
3. `test/types/shared-error-codes.types.ts`: `DatabaseErrorCode` equals the union of the 13 literal
   values; `'database.other'` is not assignable to it.

Constraints:
- No message text and no HTTP status object here: `./shared` imports nothing, and messages and
  statuses belong to the core (task 2.1).
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, no suppression comments.

Verification:
- `pnpm test src/shared/constants/error-codes.spec.ts` — expected: all pass
- `pnpm test:types` — expected: 0 errors
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 1.2 to ✅ Done in `docs/tasks/phase-01-shared-types-and-constants.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P1 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 1.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(1.2)`, without attribution trailers.
```

---

### Task 1.3 — Define the pool, tally, read-model and result types

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 1.1
- **Owns**: `DatabasePoolFigures`, `DatabasePoolSnapshot`, `DatabaseAcquireObservation`, `DatabaseAdminReadObservation`, `DatabasePoolTally`, `DatabaseTallySnapshot`, `StoreSize`, `DatasetStats`, `DatasetSortKey`, `RawDatasets`, `RawSessions`, `SessionClientGroups`, `SessionsByState`, `AdminAccess`, `SlowOperationSortKey`, `SlowOperation`, `RawSlowOperations`, `SlowOperationSourceState`, `AdminUnavailableReason`, `AdminReadOutcome`, `DatabaseCommonRead`, `DatabaseCapabilities`, `DatabaseEngineSectionDescriptor`, `DatabasePoolOptions`, `ResolvedDatabasePoolOptions`, `DatabaseAdapterDescription`, `AdminReadEnvelope`, `DatasetListResult`, `SlowOperationListResult`, `DatabaseConnectionSummary`, `DatabaseAdminBounds`, `DatabaseAdminConfig`

#### Description

Copy every type of §5.4 but `DatabasePoolName` (task 1.1), every §6.3–§6.5 type but
`IDatabaseAdminReader` (which the core defines, task 2.3), the six result shapes of §10.4 that §3.3
names in the Admin block, and the types they need (`DatabaseAdapterDescription` of §6.2,
`DatabasePoolOptions` and `ResolvedDatabasePoolOptions` of §4.1) into `src/shared/types/`, JSDoc on
every member, so that the core, the admin service, every adapter and a browser dashboard share one
definition (roadmap G8, G9, G24).

#### Acceptance criteria

- [x] Every type in the Owns list exists with the exact shape of §4.1, §5.4, §6.2, §6.3, §6.4, §6.5
      or §10.4, including `readonly` modifiers, `| null` members and `Omit`/`extends` relations;
      `ResolvedDatabasePoolOptions` is `Readonly<Required<DatabasePoolOptions>>` (roadmap G9).
- [x] Every exported type and every member carries JSDoc; members the specification documents keep
      its wording.
- [x] The files contain types only, no runtime value, and import only from `src/shared/`.
- [x] Type tests assert the shapes that the specification makes load-bearing (listed in the prompt).

#### Files to create / modify

- ✚ `src/shared/types/pool.ts`
- ✚ `src/shared/types/tally.ts`
- ✚ `src/shared/types/capabilities.ts`
- ✚ `src/shared/types/admin-read.ts`
- ✚ `src/shared/types/read-model.ts`
- ✚ `src/shared/types/pool-options.ts`
- ✚ `src/shared/types/adapter-description.ts`
- ✚ `src/shared/types/admin-results.ts`
- ✚ `test/types/shared-read-model.types.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 1 (shared-types-and-constants) — Task 1.3 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 1.1 is ✅ Done: the closed sets and union types exist in `src/shared/constants/` and
  `DatabasePoolName` / `DatabaseConnectionName` in `src/shared/types/names.ts`.
- `src/shared/index.ts` still exports nothing.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §5.4 "Shapes", §6.3 "Capabilities", §6.4
  "`IDatabaseAdminReader`" (only `AdminReadOutcome` and `AdminUnavailableReason`; the interface
  itself belongs to the core), §6.5 "The Common Read Model", §4.1 "`BymaxDatabaseModuleOptions`
  interface" (`DatabasePoolOptions` and the D34 note), §6.2 "Supporting Types" (only
  `DatabaseAdapterDescription`), §10.4 "Result Shapes", §3.3 "Public API" (the Admin block and the
  Shared paragraph), §18.1 "Gates" (the Documentation row)
- `docs/plans/nest-database-plan.md` § Readings, rows G8, G9 and G24

TASK
Define every shape the tally, the pool figures, the capabilities, the common read model and the
admin results use, with the pool budget and the adapter description they need, copied from the
specification, as type-only modules under `src/shared/types/`.

DELIVERABLES

1. `src/shared/types/pool.ts`: `DatabasePoolFigures` (`limit`, `open`, `inUse`, `idle`,
   `waiting: number | null`) and `DatabasePoolSnapshot` (`connection`, `engine: DatabaseEngine`,
   `application`, `admin`), from §5.4. The JSDoc of `DatabasePoolFigures` states the identity
   `open === inUse + idle` that holds for every snapshot. `connection` and `engine` get JSDoc
   ("The registered connection name." / "The engine of the connection's adapter.").
2. `src/shared/types/tally.ts`: `DatabaseAcquireObservation`, `DatabaseAdminReadObservation`,
   `DatabasePoolTally`, `DatabaseTallySnapshot`, from §5.4, typed with the unions of task 1.1
   (`DatabaseAcquireOutcome`, `DatabasePoolEventName`, `DatabaseAdminReadName`,
   `DatabaseAdminReadOutcome`, `DatabasePoolName`, `DatabaseEngine`). Keep every `Readonly<Record<…>>`
   exactly. The file JSDoc states the tally's invariant from §5.4: integers and summed acquisition
   times, no error, no text, no address, never reset.
3. `src/shared/types/capabilities.ts`: `DatabaseCommonRead` (the five-member union of §6.3),
   `DatabaseCapabilities` (every member of §6.3, including the nested `slowOperations` object and
   `datasetFigures: Readonly<Record<'dataBytes' | 'indexBytes' | 'recordEstimate', boolean>>`) and
   `DatabaseEngineSectionDescriptor` (`id`, `title`, `description`, `isList`). The JSDoc of
   `DatabaseCapabilities` states they are static: no connection needed, never fail.
4. `src/shared/types/admin-read.ts`: `AdminReadOutcome<T>` (the three-arm discriminated union on
   `status`, `remedy: string | null` on `not_available`) and `AdminUnavailableReason` (the five
   members with their comments), from §6.4.
5. `src/shared/types/read-model.ts`: from §6.5 — `StoreSize`, `DatasetSortKey`, `DatasetStats`,
   `RawDatasets` (`items: readonly DatasetStats[]`, `isScanTruncated: boolean`, each with the JSDoc
   of §6.5), `RawSessions`, `SessionClientGroups`, `SessionsByState` (`extends Omit<RawSessions,
   'byClient'>` with `byClient: SessionClientGroups | null`), `AdminAccess`, `SlowOperationSortKey`,
   `SlowOperation`, `RawSlowOperations` (its last member `hasHiddenOperations: boolean | null`),
   `SlowOperationSourceState`
   (`state: 'available' | AdminUnavailableReason`). The file JSDoc carries the four neutral terms
   (store, dataset, operation, session) and the two paragraphs "Numbers" and "Estimates are named as
   estimates" of §6.5, shortened to their rule.
6. `src/shared/types/pool-options.ts`: `DatabasePoolOptions` copied from §4.1 with the JSDoc of each
   member (bounds and default) and the D34 note on `min` (a busy service should raise it), and
   `ResolvedDatabasePoolOptions = Readonly<Required<DatabasePoolOptions>>`, JSDoc: "The neutral pool
   budget with every library default applied, as `validatePoolOptions` returns it." (roadmap G9).
   The file JSDoc states that the core defines the pool budget so that every adapter names the
   same five things the same way (§4.1), and that the core's option interface file re-exports both
   types (G8).
7. `src/shared/types/adapter-description.ts`: `DatabaseAdapterDescription` copied from §6.2 with its
   JSDoc (`engine`, `driver`, `pool: ResolvedDatabasePoolOptions`, `adminMaxConnections`,
   `hasDedicatedAdminCredentials`, `isTlsEnabled: boolean | null`). The other types of §6.2 stay in
   the core (task 2.3).
8. `src/shared/types/admin-results.ts`: `AdminReadEnvelope<T>` (the base members `connection`,
   `engine`, `readAt`, `durationMs`, `isCached` with every JSDoc line, and the three-way union on
   `status`), `DatasetListResult`, `SlowOperationListResult`, `DatabaseConnectionSummary`,
   `DatabaseAdminBounds` and `DatabaseAdminConfig`, copied from §10.4 (`SlowOperationListResult`
   ends with `hasHiddenOperations: boolean | null`, documented as in `RawSlowOperations`;
   `DatasetListResult.isTruncated` and `DatabaseAdminConfig.serverVersion` keep the JSDoc of §10.4
   that names `isScanTruncated` and `readServerVersion`). Members are `readonly` only where §10.4
   writes them so (`items`). `./admin` re-exports these six names (task 7.2, roadmap G24).
9. `test/types/shared-read-model.types.ts` — compile-time assertions:
   - `SessionsByState['byClient']` equals `SessionClientGroups | null`, and `SessionsByState` has
     every other member of `RawSessions`;
   - `AdminReadOutcome<number>` narrowed on `status: 'ok'` has `data: number`; on `not_available`
     has `reason` and `remedy`; `not_supported` has no other member;
   - `DatabaseCapabilities['commonReads']` has exactly the five keys of `DatabaseCommonRead`;
   - `DatabaseTallySnapshot['adminReads']` is keyed by every `DatabaseAdminReadName` and each value
     by every `DatabaseAdminReadOutcome`;
   - every optional figure of `DatasetStats` and `StoreSize` admits `null`;
   - `RawDatasets['items']` equals `readonly DatasetStats[]` and `RawDatasets['isScanTruncated']`
     equals `boolean`;
   - `RawSlowOperations['hasHiddenOperations']` equals `boolean | null`;
   - `ResolvedDatabasePoolOptions` has the five members of `DatabasePoolOptions`, each a required
     readonly `number`, and `DatabaseAdapterDescription['pool']` equals it;
   - `DatabaseAdminConfig['adapter']` equals `DatabaseAdapterDescription` and
     `DatabaseAdminConfig['serverVersion']` equals `string | null`;
   - narrowing `AdminReadEnvelope<StoreSize>` on `status === 'ok'` gives `data: StoreSize`, on
     `'not_available'` gives `reason` and `remedy`.

Constraints:
- Copy the shapes verbatim; add nothing to them and remove nothing. A member the specification
  leaves without JSDoc gets one sentence stating what it holds and its unit.
- Types only: these files must emit no JavaScript. Import types with `import type` from
  `../constants/...` and `./names`.
- The admin parameter types (`StoreSizeParams`, `DatasetListParams`, `SessionsParams`,
  `SlowOperationListParams`, `EngineSectionParams`), `EngineSectionKey` and the PostgreSQL section
  types are not defined here: they are not results named for `./shared`, or they name an engine
  (roadmap G24). No type here uses `AbortSignal` or another Node.js global.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export and every member, no suppression comments.

Verification:
- `pnpm typecheck && pnpm test:types` — expected: 0 errors
- `pnpm build` and inspect `dist/shared/index.d.ts` after task 1.4 — the types are emitted as
  declarations only
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 1.3 to ✅ Done in `docs/tasks/phase-01-shared-types-and-constants.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P1 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 1.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(1.3)`, without attribution trailers.
```

---

### Task 1.4 — Publish the `./shared` entry with its import-free proof and export-surface test

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 1.2, 1.3
- **Owns**: no public name (the `./shared` entry, its import-free proof and its export-surface test)

#### Description

Export everything tasks 1.1–1.3 defined from `src/shared/index.ts` (the admin result shapes and
the types they need included, roadmap G8 and G24), prove the directory imports
nothing outside itself and uses no Node.js global, and pin the runtime export list and the type
export list of `./shared`.

#### Acceptance criteria

- [x] `src/shared/index.ts` exports the 11 runtime constants and every type of tasks 1.1–1.3, using
      `export type` for types (AC-05).
- [x] `src/shared/index.spec.ts` asserts the sorted runtime export list equals exactly the 11
      constant names, nothing more (AC-05).
- [x] A test proves every import and export-from specifier under `src/shared/` is relative and
      resolves inside `src/shared/`, and that no file references `process`, `Buffer`, `require`,
      `__dirname` or `globalThis`.
- [x] A type test imports every type name from `@bymax-one/nest-database/shared`.
- [x] `pnpm build` emits `dist/shared/index.{mjs,d.ts}`, `pnpm size` keeps `./shared`
      within its budget, and `pnpm check:core-driver-free` passes.
- [x] `pnpm mutation` on `src/shared/` reports a 100% score.

#### Files to create / modify

- ✎ `src/shared/index.ts`
- ✎ `src/shared/index.spec.ts`
- ✚ `src/shared/import-free.spec.ts`
- ✚ `test/types/shared-exports.types.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 1 (shared-types-and-constants) — Task 1.4 of 4 (LAST of this phase)

PRECONDITIONS
- Tasks 1.1, 1.2 and 1.3 are ✅ Done: `src/shared/constants/{engines,outage-reasons,event-names,
  tally,read-model,error-codes}.ts` and `src/shared/types/{names,pool,tally,capabilities,
  admin-read,read-model,pool-options,adapter-description,admin-results}.ts` exist with tests.
- `src/shared/index.ts` exports nothing; `src/shared/index.spec.ts` expects an empty list.
- The module format is the owner's answer to Q18 (§25.1), recorded in the roadmap: ECMAScript
  modules only (roadmap G15).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.2 "Subpath Exports" (the `./shared` row), §3.3 "Public API"
  (the Shared paragraph and the closing note "Public vs internal"), §18.1 "Gates"
  (Documentation and `check:core-driver-free` rows), §26 "Acceptance Criteria" (Package and
  surface)
- `CLAUDE.md` § Critical Rules 1

TASK
Publish `./shared` as the import-free entry a browser dashboard can depend on, and pin its runtime
and type export surface.

DELIVERABLES

1. `src/shared/index.ts`: keep the file-header JSDoc and add
   - `export { ... }` of the 11 runtime constants: `DATABASE_ACQUIRE_OUTCOMES`,
     `DATABASE_ADMIN_READ_NAMES`, `DATABASE_ADMIN_READ_OUTCOMES`, `DATABASE_ENGINES`,
     `DATABASE_ERROR_CODES`, `DATABASE_EVENT_NAMES`, `DATABASE_OUTAGE_REASONS`,
     `DATABASE_POOL_EVENT_NAMES`, `DATASET_KINDS`, `OPERATION_TEXT_WITHHELD_REASONS`,
     `SESSION_STATES`;
   - `export type { ... }` of every type the Owns lines of tasks 1.1–1.3 list (the ten union types,
     `DatabaseErrorCode`, `DatabasePoolName`, `DatabaseConnectionName` and the 32 types of 1.3).
   Each export statement names its source file; no `export *`.
2. `src/shared/index.spec.ts`: replace the empty expected list with the 11 constant names (sorted)
   and assert `Object.keys(await import('@bymax-one/nest-database/shared')).sort()` equals it.
3. `src/shared/import-free.spec.ts`: Arrange the list of non-spec `.ts` files under `src/shared/`
   (read with `node:fs` in the test, which is outside the shipped code); Act by extracting every
   `import … from '…'`, `export … from '…'`, `import('…')` and `require('…')` specifier; Assert each
   is relative and its resolved path stays under `src/shared/`, and that no file contains the
   identifiers `process`, `Buffer`, `require`, `__dirname` or `globalThis`. Add one test per rule on
   an in-memory fixture string proving the matcher catches a violation (`import 'node:fs'`,
   `import { Injectable } from '@nestjs/common'`, `process.env.X`).
4. `test/types/shared-exports.types.ts`: `import type { ... } from '@bymax-one/nest-database/shared'`
   of every type name, each used in one trivial alias, so a missing export fails `pnpm test:types`.

Constraints:
- `./shared` is public: only what `index.ts` exports is public; keep internal helpers out.
- No `export *`: the surface is reviewed name by name.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, no suppression comments.

Verification:
- `pnpm test src/shared` — expected: all pass at 100% coverage
- `pnpm test:types` — expected: 0 errors
- `pnpm build && pnpm check:exports && pnpm size && pnpm check:core-driver-free` — expected: pass
- `pnpm mutation` (incremental, covering `src/shared/`) — expected: 100% mutation score
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 1.4 to ✅ Done in `docs/tasks/phase-01-shared-types-and-constants.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P1 row in `docs/plans/nest-database-plan.md` (status ✅ when all four tasks are done,
   `4/4`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 1.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(1.4)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 1.1 ✅ 2026-12-12 — the ten closed sets, their union types and the two name types, frozen and pinned by tests
- 1.2 ✅ 2026-12-12 — DATABASE_ERROR_CODES and DatabaseErrorCode, the thirteen frozen codes of the specification
- 1.3 ✅ 2026-12-12 — the pool, tally, capability, read-model, pool-option, adapter-description and admin-result types as type-only modules, with type tests
- 1.4 ✅ 2026-12-12 — the ./shared entry publishes its eleven constants and 45 types, with an import-free proof and export-surface tests; `pnpm mutation` passes the break threshold with no mutant generated, because the sources are literals only
