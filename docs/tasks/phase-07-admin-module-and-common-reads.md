# Phase 7 — admin-module-and-common-reads

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 6 / 6 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-12
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P7
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

The core is complete: `BymaxDatabaseModule` registers one to eight connections, `DatabaseService`
exposes the methods of §5.2 (including `toUnavailable`, `engineOf`, `adapter`, `poolSnapshot` and
`recordAdminRead`), and `@bymax-one/nest-database/testing` exports `createFakeAdapter`, whose reader
outcomes are scriptable. `src/admin/index.ts` exists from the scaffold and exports nothing yet.

This phase builds `./admin` up to every read except slow operations and sections: the module and
its validated, frozen options; the parameter types, with the result shapes `./shared` defines
(roadmap G24); the read pipeline that validates
parameters, builds the deadline, translates errors and counts every read; the in-memory methods,
store size and datasets; sessions with masked client groups; and `describeConfig`. Everything runs
on the fake adapter. The text rules, slow operations and sections arrive in P8 and the result cache
in P9, so the pipeline written here has one clear place where the cache will be inserted.

---

## Rules-of-phase

1. No parameter is coerced; an unknown property is refused with `database.invalid_query` (§10.3).
2. The service holds no counter and imports no metrics client; every read ends in exactly one
   `DatabaseService.recordAdminRead` call (§10.5, step 9).
3. Raw client addresses never leave the method call that read them: not returned, not logged, not
   kept (§13.5).
4. `./admin` imports the core by package specifier (`@bymax-one/nest-database`,
   `@bymax-one/nest-database/shared`), never by a relative path into `src/server/` (§3.2).
5. No engine is named: the service learns everything from `describeCapabilities()` and the reader
   (§6.3, §6.4).
6. Where the specification is silent, the roadmap readings apply: G13 (`isReachable`), G18 (server
   time limit), G24 (the result shapes live in `./shared`). The phase-local readings below apply as
   stated.

### Phase-local readings

These complete the specification where it is silent; each is applied by the task that names it.

- **R7-a — absent versus `undefined`.** A parameter property whose value is `undefined` is treated
  as absent, so the controller of §24.4 (`{ limit: query.limit }` with no `limit` in the query)
  works. Any other value of the wrong type is refused. Applied by 7.3.
- **R7-b — what counts as a read.** A call refused by parameter validation
  (`database.invalid_query`, `database.limit_exceeded`, `database.connection_not_found`,
  `database.unknown_section`) sends nothing and is not recorded. Every call that passes validation
  is recorded once. A caller's own abort and `database.not_ready` are recorded with the outcome
  `error` (§5.4: "anything else"). Applied by 7.3.
- **R7-c — the deadline timer.** The client deadline of §10.2 (`readTimeoutMs + deadlineGraceMs`,
  combined with the caller's `signal`) is built from an `AbortController` and a timer that is
  cleared as soon as the read settles, instead of `AbortSignal.timeout`, so that no timer outlives
  a read (§18.2 asks the cache tests to prove none is left pending). The behaviour of §10.2 and
  §10.5 is unchanged. Applied by 7.3.
- **R7-d — `isRequiredForReadiness`.** `DatabaseService` has no accessor for it. The admin service
  reads it from the core's exported `BYMAX_DATABASE_OPTIONS` token, applying the default of §4.3
  (`true`). Applied by 7.4.
- **R7-e — `not_supported` envelope timing.** A `not_supported` envelope sends nothing: its
  `readAt` is the time of the answer and its `durationMs` is `0`. Applied by 7.3.
- **R7-f — a live read of `describeConfig` that rejects.** §10.4 says of the server-version read
  that a rejection, "any other failure" included, "never fails the call", and §11.7 says the same of
  the admin-access read; §14.9 and §14.12 say a read during or after shutdown rejects with
  `database.not_ready`. The rule written for `describeConfig` governs its live reads: every
  rejection of a live read, `database.not_ready` included, leaves its member `null`, is recorded
  with its outcome (`error` for `database.not_ready`, R7-b), and the call resolves, with
  `isReachable: false` when every live read rejected (G13), which a closed adapter makes true.
  §14.9 and §14.12 govern the envelope reads, whose result is the read itself. Only the caller's own
  abort rejects the call: already aborted before anything is sent (§10.8) or aborted while the live
  reads run (§14.10), because it withdraws the caller and is not a failure of a read. Applied by
  7.6.

---

## Reference docs

- `docs/technical_specification.md` §3.1, §3.2, §3.3, §4.3, §4.4, §5.3, §5.4, §6.2, §6.3, §6.4,
  §6.5, §6.6, §10.1, §10.2, §10.3, §10.4, §10.5, §10.8, §11.7, §12.1, §12.2, §13.5, §13.6, §14.2,
  §14.4, §14.9, §14.10, §14.12, §18.2, §24.4
- `docs/plans/nest-database-plan.md` § Global conventions, § Readings (G13, G18, G24, G32, G40)
- `CLAUDE.md` § Critical Rules 5, 6, 8
- `src/testing/fake-adapter.ts` — how the fake adapter's reads are scripted
- `/bymax-workflow:standards` skill

---

## Task index

| ID  | Task                                                                           | Status  | Priority | Size | Depends on |
| --- | ------------------------------------------------------------------------------ | ------- | -------- | ---- | ---------- |
| 7.1 | Implement the admin options, constants and `BymaxDatabaseAdminModule`          | ✅ Done | P0       | M    | 4.4        |
| 7.2 | Define the admin parameter types and re-export the result shapes               | ✅ Done | P0       | S    | 7.1        |
| 7.3 | Implement the read pipeline: validation, deadline, error translation, counting | ✅ Done | P0       | L    | 7.2        |
| 7.4 | Implement the in-memory methods, `getStoreSize` and `listDatasets`             | ✅ Done | P0       | M    | 7.3        |
| 7.5 | Implement client-address masking and `getSessionsByState`                      | ✅ Done | P0       | M    | 7.4        |
| 7.6 | Implement `describeConfig`                                                     | ✅ Done | P0       | M    | 7.5        |

---

## Tasks

### Task 7.1 — Implement the admin options, constants and `BymaxDatabaseAdminModule`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 4.4
- **Owns**: `BymaxDatabaseAdminModule`, `BymaxDatabaseAdminModuleOptions`, `BymaxDatabaseAdminModuleAsyncOptions`, `BYMAX_DATABASE_ADMIN_OPTIONS`, `BUILT_IN_SENSITIVE_PATTERNS`, `MAX_ADDITIONAL_SENSITIVE_PATTERNS`, `MAX_ADMIN_CACHE_ENTRIES`, `opt:admin.defaultLimit`, `opt:admin.maxLimit`, `opt:admin.readTimeoutMs`, `opt:admin.deadlineGraceMs`, `opt:admin.statementTextMaxLength`, `opt:admin.clientLimit`, `opt:admin.clientAddressLimit`, `opt:admin.additionalSensitivePatterns`, `opt:admin.cacheTtlMs`, `opt:admin.minCallsDefault`, `opt:admin.isGlobal`

#### Description

Define the admin options with every bound of §10.2, validate and resolve them at wiring into a
frozen object, define the admin constants, and build `BymaxDatabaseAdminModule` with
`ConfigurableModuleBuilder` (`forRoot`, `forRootAsync`, not global by default). The module provides
the options token and, from task 7.4 on, `DatabaseAdminService`.

#### Acceptance criteria

- [x] Every numeric option of §10.2 is refused with `database.invalid_options` when it is not an
      integer or lies outside its bounds, with a test on each side of each bound; `defaultLimit`
      above `maxLimit` is refused.
- [x] Every rule of `additionalSensitivePatterns` is refused with `database.invalid_options`
      (not an array, more than 50 entries, a non-string entry, fewer than 3 or more than 64 UTF-16
      units, leading or trailing white space, a control character); `details.option` names the
      path (`additionalSensitivePatterns[2]`), `details.rule` the rule, and no test finds the
      refused entry anywhere in the exception (message, `details`, response body) (AC-38).
- [x] An entry equal to another entry or to a built-in pattern, compared without regard to case,
      is accepted and counted once; the resolved pattern list is lower-cased, built-ins first.
- [x] The resolved options are deeply frozen; omitted options take the defaults of §10.2.
- [x] `BymaxDatabaseAdminModule.forRoot()` with no argument, `forRoot(options)` and
      `forRootAsync({ imports, inject, useFactory, isGlobal })` all wire; the module is not global
      unless `isGlobal: true`.
- [x] Wiring performs no read: with the fake adapter scripted so that every read rejects, or with
      the connection never opened, the application boots (AC-27).
- [x] `BUILT_IN_SENSITIVE_PATTERNS`, `MAX_ADDITIONAL_SENSITIVE_PATTERNS` (50) and
      `MAX_ADMIN_CACHE_ENTRIES` (128) carry the values of §13.4 and §10.2, frozen.

#### Files to create / modify

- ✚ `src/admin/bymax-database-admin.constants.ts`
- ✚ `src/admin/interfaces/database-admin-options.interface.ts`
- ✚ `src/admin/config/validate-admin-options.ts`, `src/admin/config/validate-admin-options.spec.ts`
- ✚ `src/admin/config/resolve-admin-options.ts`, `src/admin/config/resolve-admin-options.spec.ts`
- ✚ `src/admin/bymax-database-admin.module-definition.ts`
- ✚ `src/admin/bymax-database-admin.module.ts`, `src/admin/bymax-database-admin.module.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 7 (admin-module-and-common-reads) — Task 7.1 of 6 (FIRST of this phase)

PRECONDITIONS
- Phases 0–4 are merged: `BymaxDatabaseModule`, `DatabaseService`, `DatabaseException`,
  `DATABASE_ERROR_CODES` and the core tokens are exported from `@bymax-one/nest-database`;
  `createFakeAdapter` is exported from `@bymax-one/nest-database/testing`.
- `src/admin/index.ts` exists and exports nothing; `pnpm verify` passes.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.2 "Subpath Exports" (the dual-package paragraph),
  §3.3 "Public API" (the Admin block), §4.2 "`BymaxDatabaseModuleAsyncOptions` interface",
  §4.4 "Injection Tokens", §10.1 "`BymaxDatabaseAdminModule`", §10.2 "Options and Bounds",
  §12.1 "`DatabaseException`", §13.4 "Statement Text" (Rule 4 and its bullets), §18.2 "Unit Tests"
  (the sensitive-patterns bullet)
- `docs/tasks/phase-07-admin-module-and-common-reads.md` § Rules-of-phase
- `src/server/bymax-database.module.ts` — how the core uses `ConfigurableModuleBuilder` and
  `setExtras`

TASK
Define, validate and resolve the admin options, define the admin constants, and build
`BymaxDatabaseAdminModule` so that malformed options fail the boot and nothing about the server
ever does.

DELIVERABLES

1. `src/admin/bymax-database-admin.constants.ts` (each with JSDoc):
   - `BYMAX_DATABASE_ADMIN_OPTIONS = Symbol('BYMAX_DATABASE_ADMIN_OPTIONS')`.
   - `BUILT_IN_SENSITIVE_PATTERNS`: frozen, exactly `password`, `passwd`, `secret`, `token`,
     `credential`, `authorization`, `private key`, `api key`, `apikey` (§13.4), typed
     `readonly string[]`.
   - `MAX_ADDITIONAL_SENSITIVE_PATTERNS = 50`, `MAX_ADMIN_CACHE_ENTRIES = 128`.
2. `src/admin/interfaces/database-admin-options.interface.ts`:
   `BymaxDatabaseAdminModuleOptions` with the eleven optional members of §10.2 (`defaultLimit`,
   `maxLimit`, `readTimeoutMs`, `deadlineGraceMs`, `statementTextMaxLength`, `clientLimit`,
   `clientAddressLimit`, `additionalSensitivePatterns`, `cacheTtlMs`, `minCallsDefault`,
   `isGlobal`), each JSDoc stating type, default, bounds and meaning exactly as the table says.
   `BymaxDatabaseAdminModuleAsyncOptions` mirrors the core's async interface (§4.2): `imports`,
   `inject`, `useFactory`, `isGlobal`; the builder-generated type is what `forRootAsync` accepts.
   Also an internal (not exported from the entry) `ResolvedDatabaseAdminOptions`: every bound
   present, plus `sensitivePatterns: readonly string[]` (lower-cased, de-duplicated, built-ins
   first).
3. `src/admin/config/validate-admin-options.ts` — `validateAdminOptions(options: unknown): void`:
   - each numeric option, when present, must be an integer (`Number.isInteger`) inside its bounds:
     `defaultLimit` 1 to `maxLimit`; `maxLimit` 1 to 500; `readTimeoutMs` 100 to 30000;
     `deadlineGraceMs` 0 to 5000; `statementTextMaxLength` 0 to 10000; `clientLimit` 0 to 50;
     `clientAddressLimit` 1 to 10000; `cacheTtlMs` 0 to 60000; `minCallsDefault` 1 to 1000000.
     `defaultLimit <= maxLimit` is checked on the resolved pair (an omitted one takes its default).
   - `isGlobal`, when present, must be a boolean.
   - `additionalSensitivePatterns`: an array of at most `MAX_ADDITIONAL_SENSITIVE_PATTERNS`
     strings; each 3 to 64 UTF-16 units (`.length`), no leading or trailing white space
     (`s.trim() !== s`), no control character (U+0000 to U+001F, U+007F).
   - every violation throws `new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS,
     { option, rule })`: `option` is the path (`maxLimit`, `additionalSensitivePatterns[2]`),
     `rule` a fixed English sentence (for example `'must be an integer from 1 to 500'`). Neither
     ever contains the value, and the thrown exception has no `cause` that holds it.
4. `src/admin/config/resolve-admin-options.ts` — `resolveAdminOptions(options?)`: calls the
   validator, applies the defaults (`20`, `100`, `2000`, `500`, `1000`, `10`, `1000`, `[]`,
   `5000`, `1`, `false`), builds `sensitivePatterns` (built-ins then additional entries, each
   lower-cased with `toLowerCase`, duplicates removed without regard to case), and returns the
   result deeply frozen.
5. `src/admin/bymax-database-admin.module-definition.ts`: `ConfigurableModuleBuilder` with
   `setClassMethodName('forRoot')`, `setExtras({ isGlobal: false }, (definition, extras) =>
   ({ ...definition, global: extras.isGlobal }))`, and the options injection token set to
   `BYMAX_DATABASE_ADMIN_OPTIONS`. `forRoot` with no argument must work (an empty object).
6. `src/admin/bymax-database-admin.module.ts`: `BymaxDatabaseAdminModule extends` the configurable
   class. The value under `BYMAX_DATABASE_ADMIN_OPTIONS` is the resolved, frozen options: wrap the
   builder's raw provider with a factory provider (explicit `inject`) that calls
   `resolveAdminOptions`, so a malformed option fails the boot with `database.invalid_options` and
   an async factory's result is validated the same way. The module does not import
   `BymaxDatabaseModule`; it relies on it being resolvable from the importing module (§10.1). No
   provider performs a read. (`DatabaseAdminService` is added to `providers` and `exports` by task
   7.4.)
7. Tests, Arrange–Act–Assert, one behaviour per `it`:
   - `validate-admin-options.spec.ts`: each bound on each side (a table); a non-integer (`10.5`),
     a string (`'10'`), `NaN`, `Infinity`; `defaultLimit: 30, maxLimit: 20` refused and
     `defaultLimit: 20, maxLimit: 20` accepted; `maxLimit: 10` alone refused (default
     `defaultLimit` 20 exceeds it); every pattern rule on each side of its bound (2, 3, 64 and 65
     units; 50 and 51 entries; `' ssn'`, `'ssn '`, `'s\u0007n'`, `'s\u007fn'`), each asserting
     that the sentinel entry appears nowhere in `JSON.stringify` of the exception's response or in
     its message.
   - `resolve-admin-options.spec.ts`: defaults; frozen (assigning throws in strict mode);
     `['SSN', 'ssn', 'Password']` resolves to the nine built-ins plus `ssn` once.
   - `bymax-database-admin.module.spec.ts`: a `Test.createTestingModule` with
     `BymaxDatabaseModule.forRoot({ connections: [{ adapter: createFakeAdapter(...) }] })` and the
     admin module: `forRoot()`, `forRoot({ maxLimit: 50 })`, `forRootAsync({ useFactory })`,
     `isGlobal` true and false (`global` on the dynamic module); a malformed option rejects
     `compile()`/`init()` with `database.invalid_options`; with the fake adapter scripted to reject
     every read, and with `isLazy: true` on a connection whose ping fails, the application still
     initialises (AC-27).

Constraints:
- Import `DatabaseException`, `DATABASE_ERROR_CODES` and `BymaxDatabaseModule` from
  `@bymax-one/nest-database` only; never a relative path into `src/server/`.
- Explicit `@Inject(TOKEN)` on every injected parameter and `inject` on every factory provider.
- No `Scope.REQUEST`; no environment read; no `any`; no suppression directive.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only.

Verification:
- `pnpm test src/admin` — expected: all pass, 100% coverage on the new files
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 7.1 to ✅ Done in `docs/tasks/phase-07-admin-module-and-common-reads.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P7 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 7.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(7.1)`, without attribution trailers.
```

---

### Task 7.2 — Define the admin parameter types and re-export the result shapes

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 7.1
- **Owns**: `DatasetListParams`, `EngineSectionParams`, `SessionsParams`, `SlowOperationListParams`, `StoreSizeParams`

#### Description

Define the five parameter types from the parameter table of §10.3, which names their members but
not their declarations, and re-export from `./shared` the six result shapes of §10.4 that task 1.3
defined there, so `src/admin/types` carries every name the Admin block of §3.3 imports from it
(roadmap G24).

#### Acceptance criteria

- [x] `src/admin/types/index.ts` re-exports `AdminReadEnvelope`, `DatasetListResult`,
      `SlowOperationListResult`, `DatabaseConnectionSummary`, `DatabaseAdminBounds` and
      `DatabaseAdminConfig` as types from `@bymax-one/nest-database/shared`; none is defined a
      second time under `src/admin/` (roadmap G24).
- [x] Each parameter type has exactly the members the table of §10.3 gives its method:
      `StoreSizeParams` and `SessionsParams` (`connection`, `signal`, `shouldBypassCache`),
      `DatasetListParams` (plus `limit`, `sortBy: DatasetSortKey`), `SlowOperationListParams`
      (plus `limit`, `sortBy: SlowOperationSortKey`, `minCalls`), `EngineSectionParams` (plus
      `limit`, valid only on a list section, roadmap G12).
- [x] A type test proves that an unknown member (`where`) does not compile on any parameter type
      and that a narrowing on `status` exposes `data`, or `reason` and `remedy`.
- [x] The parameter types import shared types from `@bymax-one/nest-database/shared`, never by a
      relative path outside `src/admin/`.

#### Files to create / modify

- ✚ `src/admin/types/admin-params.ts`
- ✚ `src/admin/types/index.ts`
- ✚ `test/types/admin-types.typetest.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 7 (admin-module-and-common-reads) — Task 7.2 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Task 7.1 is ✅ Done: the admin options, constants and module exist.
- `@bymax-one/nest-database/shared` exports the read-model types of §6.5 (`StoreSize`,
  `DatasetStats`, `DatasetSortKey`, `SessionsByState`, `SlowOperation`, `SlowOperationSortKey`,
  `SlowOperationSourceState`, `AdminAccess`, `AdminUnavailableReason`, `DatabaseEngine`) and the
  six result shapes of §10.4 (`AdminReadEnvelope`, `DatasetListResult`, `SlowOperationListResult`,
  `DatabaseConnectionSummary`, `DatabaseAdminBounds`, `DatabaseAdminConfig`; task 1.3).
- `tsconfig.typetest.json` compiles `test/types/**/*.ts` (`pnpm test:types`).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.3 "Public API" (the Admin block and the Shared paragraph),
  §10.3 "`DatabaseAdminService`" (the parameter table), §10.4 "Result Shapes", §10.6
  "Engine-specific Sections"
- `docs/plans/nest-database-plan.md` § Readings, rows G12 and G24

TASK
Define the five parameter types from the table of §10.3 and make the six result shapes of §10.4,
defined in `./shared`, available from `src/admin/types`, so that every later admin task types
against them.

DELIVERABLES

1. The six result shapes of §10.4 are not written here: task 1.3 defined them in
   `src/shared/types/admin-results.ts`, because §3.3 gives `./shared` every result type the Admin
   block names (roadmap G24).
2. The parameter types stay here: §3.3 names them only in the Admin block, and they are
   parameters, not results (roadmap G24).
3. `src/admin/types/admin-params.ts`, one interface per parameter type, every member optional and
   JSDoc'd with its rule and default from §10.3:
   - `StoreSizeParams`, `SessionsParams`: `connection?: string`, `signal?: AbortSignal`,
     `shouldBypassCache?: boolean`.
   - `DatasetListParams`: those three, `limit?: number` (1 to `maxLimit`, default `defaultLimit`),
     `sortBy?: DatasetSortKey` (one of `capabilities.datasetSortKeys`, default `'total_bytes'`).
   - `SlowOperationListParams`: those three, `limit?: number`, `sortBy?: SlowOperationSortKey`
     (default `'total_time'`), `minCalls?: number` (1 to 1000000, default `minCallsDefault`).
   - `EngineSectionParams`: those three and `limit?: number`, whose JSDoc says it is accepted only
     when the section's descriptor has `isList: true` and is refused with `database.invalid_query`
     on any other section (roadmap G12).
4. `src/admin/types/index.ts`: re-exports the five parameter types of 3 and, with `export type`
   from `@bymax-one/nest-database/shared`, the six result shapes.
5. `test/types/admin-types.typetest.ts`: compile-time assertions (a local `Expect<Equal<…>>`
   helper, no library): an object literal with `where: '1=1'` is not assignable to each parameter
   type (assert with a conditional type on `keyof`, not with an error directive — suppression
   directives are banned); each of the six result shapes imported from `src/admin/types` equals
   the one imported from `@bymax-one/nest-database/shared`; narrowing `AdminReadEnvelope<StoreSize>`
   on `status === 'ok'` gives `data: StoreSize`, on `'not_available'` gives `reason` and `remedy`.

Constraints:
- `export type` for every type; no runtime code in these files.
- Shared types come from `@bymax-one/nest-database/shared`; core types from
  `@bymax-one/nest-database`; never a relative path outside `src/admin/`.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export and member, English comments.

Verification:
- `pnpm test:types` — expected: 0 errors
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 7.2 to ✅ Done in `docs/tasks/phase-07-admin-module-and-common-reads.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P7 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 7.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(7.2)`, without attribution trailers.
```

---

### Task 7.3 — Implement the read pipeline: validation, deadline, error translation, counting

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 7.2
- **Owns**: `param:connection`, `param:signal`, `param:shouldBypassCache`, `param:limit`, `param:sortBy`, `param:minCalls`

#### Description

Write the machinery every server read goes through (§10.5 steps 1, 2, 3, 7 and 9): parameter
validation by type and value with no coercion, the read context with its deadline, row truncation,
error translation, the envelope, and exactly one `recordAdminRead` per read. The read methods of
7.4 to 8.3 are thin calls into it, and P9 inserts the cache at the one seam it exposes.

#### Acceptance criteria

- [x] Every row of the parameter table of §10.3 is enforced with its code: `connection` unknown →
      `database.connection_not_found` with no `details` (G32); `signal` not an `AbortSignal`,
      `shouldBypassCache` not a boolean (`'true'` included), `limit` not an integer in 1 to
      `maxLimit` (`'10'`, `10.5`, `0`, `-1`, `NaN`, `Infinity`), `sortBy` outside the engine's
      keys, `minCalls` outside 1 to 1000000, an unknown property (`{ limit: 5, where: '1=1' }`) →
      `database.invalid_query`; `limit` above `maxLimit` → `database.limit_exceeded` with
      `details.limit` and `details.maxLimit` (AC-28).
- [x] A property whose value is `undefined` is treated as absent (R7-a); `params` itself may be
      omitted; a `params` that is not a plain object is refused.
- [x] The read context has `timeoutMs: readTimeoutMs` and a signal that aborts at
      `readTimeoutMs + deadlineGraceMs` or when the caller's signal does; the timer is cleared when
      the read settles (R7-c).
- [x] A caller whose signal is already aborted is rejected with its abort reason before the reader
      is called; an abort mid-read rejects with the abort.
- [x] Error translation follows §10.5 step 7 and G18: a `DatabaseException` passes through by
      identity; the client deadline becomes `database.read_timeout`; an outage becomes
      `database.unavailable`; anything else becomes `database.admin_read_failed` with the original on
      `cause` and nothing of it in the message or `details`.
- [x] A list read asks the reader for `limit`, drops every row past `limit` and sets `isTruncated`
      when more than `limit` rows came back.
- [x] Every read that passed validation ends in exactly one `recordAdminRead` call with the outcome
      of §5.4 (`ok`, `not_supported`, `not_available`, `timeout`, `busy`, `unavailable`, `error`) and
      `isCached: false`; a refused call is not recorded (R7-b).
- [x] A capability that is `false` resolves `not_supported` without calling the reader (R7-e).
- [x] `AdminReadRunner.run` accepts `cacheKey: null`, documented as a read its caller caches as
      part of a larger result (the live reads of `describeConfig`, §10.8); in this task it behaves
      as any other key.

#### Files to create / modify

- ✚ `src/admin/config/validate-read-params.ts`, `src/admin/config/validate-read-params.spec.ts`
- ✚ `src/admin/utils/deadline.ts`, `src/admin/utils/deadline.spec.ts`
- ✚ `src/admin/services/translate-admin-error.ts`,
  `src/admin/services/translate-admin-error.spec.ts`
- ✚ `src/admin/services/admin-read-runner.ts`, `src/admin/services/admin-read-runner.spec.ts`

#### Agent prompt (EN)

````
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 7 (admin-module-and-common-reads) — Task 7.3 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Tasks 7.1 and 7.2 are ✅ Done: resolved admin options (`ResolvedDatabaseAdminOptions`) and the
  admin parameter types exist under `src/admin/`, and `src/admin/types` re-exports the result
  shapes `./shared` defines.
- `DatabaseService` (core) exposes `hasConnection`, `engineOf`, `adapter`, `toUnavailable` and
  `recordAdminRead`; `createFakeAdapter` scripts reader outcomes, rejections and delays.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §5.3 "Critical Signatures" (`toUnavailable`,
  `recordAdminRead`), §5.4 "Shapes" (`DATABASE_ADMIN_READ_NAMES`, `DATABASE_ADMIN_READ_OUTCOMES`,
  `DatabaseAdminReadObservation`), §6.2 "Supporting Types" (`DatabaseReadContext`), §6.4
  "`IDatabaseAdminReader`", §6.6 "Lifecycle", §10.2 "Options and Bounds" (the table "How one read
  is bounded"), §10.3 "`DatabaseAdminService`" (parameter table and the paragraph after it),
  §10.4 "Result Shapes", §10.5 "What the Service Adds on Top of the Adapter", §12.1
  "`DatabaseException`" (the `details` allowlist), §12.2 "Code Table", §14.4 "Pool Exhausted",
  §14.10 "Input and Concurrency"
- `docs/plans/nest-database-plan.md` § Readings, rows G18 and G32
- `docs/tasks/phase-07-admin-module-and-common-reads.md` § Phase-local readings (R7-a, R7-b, R7-c,
  R7-e)

TASK
Implement the internal read pipeline that every admin server read runs through: parameter
validation, the deadline, the reader call, truncation, error translation, the envelope and the
single tally record.

DELIVERABLES

1. `src/admin/config/validate-read-params.ts` — pure functions, no NestJS:
   - `assertKnownProperties(params: unknown, allowed: readonly string[])`: `undefined` is accepted
     as "no params"; anything that is not a plain object (`null`, an array, a class instance other
     than a plain object, a primitive) is `database.invalid_query`; an own enumerable key outside
     `allowed` is `database.invalid_query` with `details.parameter` naming it. A key whose value is
     `undefined` counts as absent (R7-a).
   - One validator per parameter, each refusing with
     `new DatabaseException(DATABASE_ERROR_CODES.INVALID_QUERY, { parameter, rule })` and never
     coercing: `signal` must be `instanceof AbortSignal`; `shouldBypassCache` must be
     `typeof === 'boolean'`; `limit` must be `typeof === 'number'` and `Number.isInteger` and
     `>= 1`, else `invalid_query`; above `maxLimit` it is
     `new DatabaseException(DATABASE_ERROR_CODES.LIMIT_EXCEEDED, { parameter: 'limit', limit,
     maxLimit })` (never clamped); `sortBy` must be a string that is a member of the allowed keys
     passed in (the connection's capabilities); `minCalls` an integer in 1 to 1000000.
   - `resolveConnectionName(value)`: `undefined` → `DEFAULT_DATABASE_CONNECTION`; a non-string →
     `invalid_query`; a name `DatabaseService.hasConnection` does not know →
     `new DatabaseException(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)`, with no `details`: §12.1
     allows `connection` only for a registered name, and the caller's string is not one (roadmap
     G32).
   - Validation order, the same for every read: shape and unknown properties → `connection` →
     `signal` → `shouldBypassCache` → `limit` → `minCalls` → capability check → `sortBy`. The
     `sortBy` membership test runs only when the read is supported, because an unsupported read's
     key list is empty and the answer is `not_supported`, not an error.
2. `src/admin/utils/deadline.ts` — `createReadDeadline({ timeoutMs, graceMs, callerSignal })`
   returns `{ signal, isDeadlineReached(): boolean, isCallerAbort(): boolean, dispose(): void }`.
   It uses one `AbortController`, one `setTimeout(timeoutMs + graceMs)` and a listener on the
   caller's signal; `dispose` clears the timer and removes the listener. Do not use
   `AbortSignal.timeout`: its timer cannot be cleared (R7-c). The abort reason for the deadline is
   a `DatabaseException(READ_TIMEOUT)`; for a caller abort it is the caller's `signal.reason`.
3. `src/admin/services/translate-admin-error.ts` —
   `translateAdminError(error, { connection, deadline, databaseService })`, in this order:
   (a) the caller aborted → return the caller's abort reason unchanged;
   (b) `error instanceof DatabaseException` → return it by identity (an adapter's
   `database.not_ready`, `database.admin_busy`, or `database.read_timeout` for the server's time
   limit, G18);
   (c) the deadline was reached → `DatabaseException(READ_TIMEOUT, { connection }, undefined,
   { cause: error })`;
   (d) `databaseService.toUnavailable(error, connection)` is not `null` → return it;
   (e) otherwise `DatabaseException(ADMIN_READ_FAILED, { connection }, undefined, { cause: error })`.
   Plus `toReadOutcome(errorOrOutcome)` mapping to `DatabaseAdminReadOutcome`:
   `read_timeout` → `timeout`, `admin_busy` → `busy`, `unavailable` → `unavailable`, every other
   rejection (a caller's abort and `database.not_ready` included) → `error` (R7-b).
4. `src/admin/services/admin-read-runner.ts` — an internal `AdminReadRunner` class (constructed by
   the service with the resolved options and `DatabaseService`; not exported from the entry) with
   one method used by every read:

   ```ts
   run<TRaw, TResult>(request: {
     connection: string
     read: DatabaseAdminReadName
     isSupported: boolean
     signal: AbortSignal | undefined
     shouldBypassCache: boolean
     cacheKey: readonly (string | number | null)[] | null
     execute: (reader: IDatabaseAdminReader, context: DatabaseReadContext) =>
       Promise<AdminReadOutcome<TRaw>>
     finish: (data: TRaw) => TResult
   }): Promise<AdminReadEnvelope<TResult>>
   ```

   Behaviour: an already-aborted caller signal rejects with its reason before anything else (and is
   recorded `error`); `isSupported: false` → `not_supported` envelope with no reader call (R7-e);
   otherwise build the deadline, take `databaseService.adapter(connection).admin()`, call
   `execute`, measure `durationMs` with `performance.now()`, set `readAt` with
   `new Date().toISOString()` when the read finishes, run `finish` on `ok` data only, copy
   `reason` and `remedy` of `not_available` unchanged, dispose the deadline in `finally`, translate
   any rejection with `translateAdminError`, and call `databaseService.recordAdminRead({
   connection, read, outcome, isCached: false })` exactly once on every path. `cacheKey` and
   `shouldBypassCache` are accepted and unused here: P9 inserts the cache at this one place; leave
   a timeless comment saying the method is the single point every server read passes through.
   `cacheKey: null` marks a read whose caller caches it as part of a larger result: the live
   reads of `describeConfig`, which §10.8 stores only together, as one entry (task 7.6). The JSDoc
   of `cacheKey` states that the runner never looks such a read up, joins it or stores it on its own.
   Also export a helper `truncateRows(rows, limit)` returning `{ items, isTruncated }` (drops
   every row past `limit`, so an adapter that returned too many cannot exceed the bound, §13.2 T15).
5. Tests (fake adapter through a real `DatabaseService`, or a minimal stub of the four
   `DatabaseService` methods where that is clearer):
   - `validate-read-params.spec.ts`: one row per case of §14.10 that concerns parameters
     (`limit: '10'`, `10.5`, `0`, `-1`, `NaN`, `Infinity`, above `maxLimit` and exactly `maxLimit`,
     an unknown `sortBy`, `{ limit: 5, where: '1=1' }`, `shouldBypassCache: 'true'`), `minCalls`
     `0`, `1`, `1000000`, `1000001`; `{ limit: undefined }` accepted; `null` and `[]` as params
     refused; an unknown connection → `connection_not_found`; the `details` of each refusal hold
     only allowlisted keys and never the refused value except `limit`/`maxLimit`.
   - `deadline.spec.ts` (Jest modern fake timers): aborts at `timeoutMs + graceMs`, not before;
     caller abort propagates with the caller's reason; `dispose` leaves `jest.getTimerCount()` at
     `0`.
   - `translate-admin-error.spec.ts`: each branch, with identity assertions for (a) and (b), `cause`
     identity for (c) and (e), and an assertion that the serialised response of (e) contains no
     text of the original error.
   - `admin-read-runner.spec.ts`: the envelope of `ok`, `not_available` (reason and remedy copied),
     `not_supported` (reader never called); every rejection maps to its outcome and is recorded
     once; an already-aborted signal rejects before `admin()` is called; an abort mid-read rejects
     with the abort; a scripted reader that never settles is rejected with
     `database.read_timeout` at `readTimeoutMs + deadlineGraceMs` and its signal is aborted;
     `truncateRows` at `limit - 1`, `limit`, `limit + 1` and `limit + 5` rows.

Constraints:
- Import `DatabaseService`, `DatabaseException`, `DATABASE_ERROR_CODES`,
  `DEFAULT_DATABASE_CONNECTION` and the contract types from `@bymax-one/nest-database`, and the
  shared closed sets from `@bymax-one/nest-database/shared`.
- `details` keys only from the allowlist of §12.1 (`connection`, `parameter`, `rule`, `limit`,
  `maxLimit`, `section`); never a server message, never a caller value other than `limit`.
- The pipeline names no engine and holds no counter.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/admin` — expected: all pass, 100% coverage on the new files
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 7.3 to ✅ Done in `docs/tasks/phase-07-admin-module-and-common-reads.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P7 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 7.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(7.3)`, without attribution trailers.
````

---

### Task 7.4 — Implement the in-memory methods, `getStoreSize` and `listDatasets`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 7.3
- **Owns**: `DatabaseAdminService`, `DatabaseAdminService.listConnections`, `DatabaseAdminService.describeCapabilities`, `DatabaseAdminService.getPoolFigures`, `DatabaseAdminService.getStoreSize`, `DatabaseAdminService.listDatasets`

#### Description

Create `DatabaseAdminService`, register it in the admin module, and implement the three in-memory
methods and the first two server reads on top of the read pipeline.

#### Acceptance criteria

- [x] `listConnections()` returns one `DatabaseConnectionSummary` per connection in declaration
      order (`name`, `engine`, `isDefault`, `isRequiredForReadiness`) and nothing that identifies a
      server (R7-d).
- [x] `describeCapabilities(connection?)` and `getPoolFigures(connection?)` return the adapter's
      capabilities and `DatabaseService.poolSnapshot` for the named or default connection, and
      throw `database.connection_not_found` for an unknown name, without any read.
- [x] `getStoreSize(params?)` returns `AdminReadEnvelope<StoreSize>`; `not_supported` when
      `commonReads.store_size` is `false`; parameters other than `connection`, `signal`,
      `shouldBypassCache` refused (AC-28).
- [x] `listDatasets(params?)` validates `limit` and `sortBy` as §10.3 states (default
      `defaultLimit` and `'total_bytes'`), calls `readDatasets({ limit, sortBy })`, and returns
      `{ items, limit, isTruncated, sortBy }` with at most `limit` items (AC-28).
- [x] `isTruncated` is `true` when the adapter returned `limit + 1` items or reported
      `isScanTruncated`, whatever the number of items, and only then (§10.5 step 3, AC-31).
- [x] Every parameter rule of §10.3 on these two methods (`connection`, `signal`,
      `shouldBypassCache`, and `limit` and `sortBy` of `listDatasets`) and every case of §14.10
      that needs no server and names no section hold on them: the `limit` table and
      `limit_exceeded`, an unknown `sortBy`, an extra property, `shouldBypassCache: 'true'`, and a
      `signal` already aborted or aborting mid-read (AC-28).
- [x] Each read records one observation with the read names `store_size` and `datasets`.
- [x] `DatabaseAdminService` injects `DatabaseService`, `BYMAX_DATABASE_OPTIONS` and
      `BYMAX_DATABASE_ADMIN_OPTIONS` with explicit `@Inject`, and is provided and exported by
      `BymaxDatabaseAdminModule`.

#### Files to create / modify

- ✚ `src/admin/services/database-admin.service.ts`,
  `src/admin/services/database-admin.service.spec.ts`
- ✎ `src/admin/bymax-database-admin.module.ts` — provide and export `DatabaseAdminService`
- ✎ `src/admin/bymax-database-admin.module.spec.ts` — the service resolves from DI

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 7 (admin-module-and-common-reads) — Task 7.4 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Tasks 7.1–7.3 are ✅ Done: the admin module and options, the types, and the internal
  `AdminReadRunner`, `validate-read-params` and `truncateRows` under `src/admin/`.
- The core exports `DatabaseService`, `BYMAX_DATABASE_OPTIONS` and `DEFAULT_DATABASE_CONNECTION`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §4.3 "Options table with defaults"
  (`connections[].isRequiredForReadiness`), §4.4 "Injection Tokens", §5.3 "Critical Signatures"
  (`connectionNames`, `engineOf`, `adapter`, `poolSnapshot`), §6.3 "Capabilities", §6.4
  "`IDatabaseAdminReader`" (`readStoreSize`, `readDatasets`), §6.5 "The Common Read Model"
  (`StoreSize`, `DatasetStats`, `RawDatasets`), §10.3 "`DatabaseAdminService`", §10.4 "Result
  Shapes" (`DatasetListResult`, `DatabaseConnectionSummary`, and "No cursor"), §10.5 "What the
  Service Adds on Top of the Adapter", §14.2 "Insufficient Privilege"
- `docs/tasks/phase-07-admin-module-and-common-reads.md` § Phase-local readings (R7-d)
- `src/admin/services/admin-read-runner.ts`, `src/admin/config/validate-read-params.ts`

TASK
Create `DatabaseAdminService` with `listConnections`, `describeCapabilities`, `getPoolFigures`,
`getStoreSize` and `listDatasets`, and register it in `BymaxDatabaseAdminModule`.

DELIVERABLES

1. `src/admin/services/database-admin.service.ts` — `@Injectable() export class
   DatabaseAdminService` with a file-header JSDoc stating that the service is read-only,
   platform-wide and operator-only (§13.6) and that it ships no controller or guard (§10).
   Constructor: `@Inject(DatabaseService) databaseService`, `@Inject(BYMAX_DATABASE_OPTIONS)
   moduleOptions: BymaxDatabaseModuleOptions`, `@Inject(BYMAX_DATABASE_ADMIN_OPTIONS) options:
   ResolvedDatabaseAdminOptions`; it builds one `AdminReadRunner`.
   - `listConnections(): readonly DatabaseConnectionSummary[]`: for each name of
     `databaseService.connectionNames()`: `engine` from `engineOf(name)`, `isDefault: name ===
     DEFAULT_DATABASE_CONNECTION`, `isRequiredForReadiness` from the module options' connection
     whose resolved name (`name ?? 'default'`) matches, `?? true` (R7-d). Returns a frozen array.
   - `describeCapabilities(connection?)`: resolves the name (`connection_not_found` for an unknown
     one) and returns `databaseService.adapter(name).describeCapabilities()`.
   - `getPoolFigures(connection?)`: resolves the name and returns `databaseService.poolSnapshot(name)`.
   - `getStoreSize(params?)`: allowed keys `connection`, `signal`, `shouldBypassCache`; runs the
     runner with `read: 'store_size'`, `isSupported: capabilities.commonReads.store_size`,
     `execute: (reader, ctx) => reader.readStoreSize(ctx)`, `finish` identity, `cacheKey:
     [connection, 'store_size']`.
   - `listDatasets(params?)`: allowed keys plus `limit`, `sortBy`; `limit` default
     `options.defaultLimit`; `sortBy` default `'total_bytes'`, validated against
     `capabilities.datasetSortKeys` when `commonReads.datasets` is `true`; `execute` calls
     `reader.readDatasets({ limit, sortBy }, ctx)`, which resolves `AdminReadOutcome<RawDatasets>`;
     `finish` applies `truncateRows` to `data.items` and returns `{ items, limit, isTruncated,
     sortBy }`, where `isTruncated` is the truncation of `truncateRows` OR `data.isScanTruncated`
     (§10.5 step 3); `cacheKey: [connection, 'datasets', limit, sortBy]` (built after defaults).
   Every method carries JSDoc with its `@throws`, copied from §10.3.
2. `src/admin/bymax-database-admin.module.ts`: add `DatabaseAdminService` to `providers` and
   `exports`.
3. `src/admin/services/database-admin.service.spec.ts` (a Nest testing module with
   `BymaxDatabaseModule` on two fake adapters, `default` and `replica`, one with
   `isRequiredForReadiness: false`):
   - `listConnections` order, flags, and no member beyond the four of §10.4;
   - `describeCapabilities` and `getPoolFigures` for each connection and for an unknown name;
   - `getStoreSize`: `ok`, `not_available` with reason and remedy, `not_supported` with the reader
     never called, an unknown property refused;
   - `listDatasets` (§18.2): default `limit` and `sortBy`; fewer than `limit + 1` items with
     `isScanTruncated: false` → `isTruncated: false` (exactly `limit` included); `limit + 1` items
     with `isScanTruncated: false` → `limit` items and `isTruncated: true`; `isScanTruncated: true`
     with fewer than `limit` items → every item returned and `isTruncated: true`; `isScanTruncated:
     true` with `limit + 1` items → `limit` items and `isTruncated: true`; a `sortBy` not in
     `datasetSortKeys` refused
     with `database.invalid_query`; a read with `commonReads.datasets: false` and an explicit
     `sortBy` resolves `not_supported`;
   - on `getStoreSize` and `listDatasets`, each case of §14.10 that needs no server and names no
     section, through the method rather than the validator alone: `limit: '10'`, `10.5`, `0`,
     `-1`, `NaN`, `Infinity` and above `maxLimit` (`listDatasets`), an extra property,
     `shouldBypassCache: 'true'`, a `signal` already aborted (the reader never called) and an
     abort mid-read;
   - one `recordAdminRead` per read with the right read name and outcome (spy on
     `DatabaseService.recordAdminRead`).
4. `src/admin/bymax-database-admin.module.spec.ts`: `DatabaseAdminService` resolves from DI, and
   resolving it without `BymaxDatabaseModule` in scope fails at compile.

Constraints:
- No engine name, no counter, no metrics import, no logger.
- Import the core by package specifier only; explicit `@Inject` on every parameter.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/admin` — expected: all pass, 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 7.4 to ✅ Done in `docs/tasks/phase-07-admin-module-and-common-reads.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P7 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 7.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(7.4)`, without attribution trailers.
```

---

### Task 7.5 — Implement client-address masking and `getSessionsByState`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 7.4
- **Owns**: `DatabaseAdminService.getSessionsByState`

#### Description

Mask client addresses by the rule of §13.5, group the masked addresses in the fixed order of D36,
and implement `getSessionsByState` so that no raw address leaves the method call that read it.

#### Acceptance criteria

- [x] `203.0.113.47` → `203.0.113.x`; `2001:db8:12:3400::5` → `2001:db8:12:x`;
      `::ffff:203.0.113.47` → `203.0.113.x`; an unparseable value (an empty string, a host name,
      `999.1.1.1`, a CIDR suffix) → `x`; parsing uses `node:net` `isIPv4`/`isIPv6` only (AC-45).
- [x] Masking precedes grouping: `203.0.113.47` with 3 sessions and `203.0.113.48` with 2 become one
      group of 5 (AC-45).
- [x] With `clientLimit > 0` the reader is called with `clientAddressLimit`; more than
      `clientAddressLimit` addresses → the last is dropped and `hasExactCounts: false`; at most the
      limit → `true`; groups sorted by count descending then by masked address; more than
      `clientLimit` groups → the smallest dropped and `isTruncated: true` (AC-46).
- [x] With `clientLimit: 0` the reader is called with `clientAddressLimit: 0` and `byClient` is
      `null`; a reader `byClient: null` stays `null` (AC-46).
- [x] `getSessionsByState` returns `AdminReadEnvelope<SessionsByState>` with `total`, `limit`,
      `byState` and `waitingOnLock` copied from the reader, records `sessions`, and accepts only
      `connection`, `signal`, `shouldBypassCache`; every case of §14.10 that needs no server and
      names no section holds on it (an extra property, `shouldBypassCache: 'true'`, a `signal`
      already aborted or aborting mid-read) (AC-28).
- [x] No raw address appears in the result, in a thrown error, in the recorded observation, or in
      any object reachable from the service after the call.

#### Files to create / modify

- ✚ `src/admin/utils/mask-client-address.ts`, `src/admin/utils/mask-client-address.spec.ts`
- ✚ `src/admin/utils/group-client-addresses.ts`, `src/admin/utils/group-client-addresses.spec.ts`
- ✎ `src/admin/services/database-admin.service.ts` — `getSessionsByState`
- ✎ `src/admin/services/database-admin.service.spec.ts`

#### Agent prompt (EN)

```
You are a senior security-minded TypeScript engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 7 (admin-module-and-common-reads) — Task 7.5 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Task 7.4 is ✅ Done: `DatabaseAdminService` exists with the in-memory methods, `getStoreSize`
  and `listDatasets`, built on `AdminReadRunner`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.4 "`IDatabaseAdminReader`" (`readSessions`), §6.5 "The
  Common Read Model" (`RawSessions`, `SessionClientGroups`, `SessionsByState`), §10.2 "Options and
  Bounds" (`clientLimit`, `clientAddressLimit`), §13.5 "Client Address Masking", §14.2
  "Insufficient Privilege", §18.2 "Unit Tests" (the masking and client-groups bullets)
- `src/admin/services/database-admin.service.ts`

TASK
Implement the masking function, the grouping procedure of §13.5 and `getSessionsByState`, so that
every client address leaves the service masked and every count means what §13.5 says it means.

DELIVERABLES

1. `src/admin/utils/mask-client-address.ts` — `maskClientAddress(raw: string): string`:
   - `isIPv4(raw)` → the first three octets followed by `.x`.
   - `isIPv6(raw)`: drop a zone suffix (`%…`) first; an IPv4-mapped address (`::ffff:a.b.c.d`,
     any letter case) is masked as IPv4; otherwise expand `::` to the full eight groups and return
     the first three groups, each in lower case without leading zeros, followed by `:x`
     (`2001:db8:12:3400::5` → `2001:db8:12:x`; `2001:db8::1` → `2001:db8:0:x`).
   - anything else (empty, a host name, `999.1.1.1`, `203.0.113.47/32`, a non-string at runtime)
     → `x`. Nothing of an unrecognised value is returned.
   - Only `node:net` (`isIPv4`, `isIPv6`); no dependency, no regular expression that could
     backtrack on a long input.
2. `src/admin/utils/group-client-addresses.ts` —
   `groupClientAddresses(raw: readonly { address: string; count: number }[], { clientLimit,
   clientAddressLimit }): SessionClientGroups`, in the fixed order of §13.5:
   (1) if `raw.length > clientAddressLimit`, keep the first `clientAddressLimit` and set
   `hasExactCounts: false`, else `true`; (2) mask each address and add the counts of equal masked
   addresses; (3) sort by count descending, then by masked address ascending (code-unit order);
   (4) if more than `clientLimit` groups remain, keep the first `clientLimit` and set
   `isTruncated: true`. The input array is never mutated and never retained.
3. `src/admin/services/database-admin.service.ts` — `getSessionsByState(params?:
   SessionsParams)`: allowed keys `connection`, `signal`, `shouldBypassCache`; read name
   `sessions`; `isSupported: capabilities.commonReads.sessions`; `execute` calls
   `reader.readSessions({ clientAddressLimit: options.clientLimit === 0 ? 0 :
   options.clientAddressLimit }, ctx)`; `finish` returns `{ total, limit, byState, waitingOnLock,
   byClient }` where `byClient` is `null` when `clientLimit` is `0` or the reader returned `null`,
   and `groupClientAddresses(...)` otherwise. `cacheKey: [connection, 'sessions']`. The raw value
   exists only inside `finish`.
4. Tests:
   - `mask-client-address.spec.ts`: a table with every form of §13.5 plus `2001:DB8:0012::1`,
     `fe80::1%eth0`, `::`, `::1`, `::ffff:7f00:1`, `0.0.0.0`, the empty string, `localhost`,
     `999.1.1.1`, `203.0.113.47/32`, and a 10000-character garbage string (returns `x`).
   - `group-client-addresses.spec.ts`: fewer addresses than `clientAddressLimit` (exact), exactly
     the limit (exact), one more (not exact, and the extra one is not counted); fewer, exactly and
     more groups than `clientLimit`; two addresses that mask to one group; equal counts ordered by
     address; the input array unchanged after the call.
   - `database-admin.service.spec.ts`: the reader receives `clientAddressLimit: 0` when
     `clientLimit: 0` and the result has `byClient: null`; a reader with `byClient: null` (engine
     cannot group) gives `null`; an end-to-end case through the fake adapter where a sentinel raw
     address (`198.51.100.77`) is scripted, and `JSON.stringify` of the envelope, of every
     recorded observation and of a thrown error contains `198.51.100.` followed by `x` only, never
     `.77`; `not_supported` when `commonReads.sessions` is `false`; an extra property and
     `shouldBypassCache: 'true'` refused, a `signal` already aborted rejecting with the reader never
     called, and an abort mid-read rejecting with the abort (§14.10).

Constraints:
- No raw address is logged, cached, counted or attached to an error (§13.5 last paragraphs).
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/admin` — expected: all pass, 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 7.5 to ✅ Done in `docs/tasks/phase-07-admin-module-and-common-reads.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P7 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 7.5 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(7.5)`, without attribution trailers.
```

---

### Task 7.6 — Implement `describeConfig`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 7.5
- **Owns**: `DatabaseAdminService.describeConfig`

#### Description

Implement `describeConfig`: the bounds, the adapter's description and capabilities, and the live
members (`isReachable`, `slowOperationSource`, `serverVersion`, `adminAccess`), never rejecting
because the server is down, and never carrying the store's name, a host or a role name.

#### Acceptance criteria

- [x] `bounds` carries every member of `DatabaseAdminBounds`: the option values,
      `cacheMaxEntries: MAX_ADMIN_CACHE_ENTRIES`, `sensitivePatternCount` (built-ins plus distinct
      additional patterns) and `maxConcurrentReads` (`describe().adminMaxConnections`) (AC-29).
- [x] `slowOperationSource` comes from `readSlowOperationSource` when
      `commonReads.slow_operations` is `true`, and `adminAccess` from `readAdminAccess` when
      `commonReads.admin_access` is `true`; each is `null` when its read is unsupported, rejected,
      or (for `adminAccess`) not `ok` (AC-29, AC-47).
- [x] `serverVersion` comes from `readServerVersion`, called on every engine, and follows the
      table of §10.4: a string is copied unchanged and counted `ok`; `null` stays `null` and is
      counted `not_supported`; a rejection leaves it `null`, does not fail the call and is counted
      with the rejection's outcome (AC-29, AC-30).
- [x] `isReachable` follows roadmap G13: `true` when at least one live read resolved, `false` when
      every live read rejected (AC-29).
- [x] An outage, a timeout, `database.admin_busy`, `database.admin_read_failed` or
      `database.not_ready` on a live read yields a `null` member, and `isReachable: false` with
      `serverVersion: null` when every live read failed, never a rejection; only the caller's own
      abort rejects the call (R7-f) (AC-29, AC-30).
- [x] Each live read runs through `AdminReadRunner.run` with `cacheKey: null`, because §10.8
      stores the live members of `describeConfig` only together, as one entry (task 9.3), and never
      one by one.
- [x] Each live read records one observation (`server_version`, `slow_operation_source`,
      `admin_access`); `describeConfig` accepts only `connection`, `signal` and
      `shouldBypassCache`, and an unknown connection throws `database.connection_not_found`
      (AC-28).
- [x] The result has exactly the members of `DatabaseAdminConfig`; a sentinel store name, host and
      role name planted in the fake adapter appear nowhere in it (AC-48).

#### Files to create / modify

- ✎ `src/admin/services/database-admin.service.ts` — `describeConfig`
- ✚ `src/admin/services/database-admin.describe-config.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 7 (admin-module-and-common-reads) — Task 7.6 of 6 (LAST of this phase)

PRECONDITIONS
- Tasks 7.1–7.5 are ✅ Done: `DatabaseAdminService` with the in-memory methods, `getStoreSize`,
  `listDatasets` and `getSessionsByState`, on `AdminReadRunner`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.2 "Supporting Types" (`DatabaseAdapterDescription`), §6.3
  "Capabilities", §6.4 "`IDatabaseAdminReader`" (`readAdminAccess`, `readSlowOperationSource`,
  `readServerVersion`), §6.5 "The Common Read Model" (`AdminAccess`, `SlowOperationSourceState`),
  §10.3 "`DatabaseAdminService`" (`describeConfig`), §10.4 "Result Shapes" (`DatabaseAdminBounds`,
  `DatabaseAdminConfig`, D29, D33, "The server version"), §10.8 "Result Cache" (the Scope and
  "Never stored" rows), §13.3 "The Dedicated Monitoring Role",
  §13.4 "Statement Text" (the `sensitivePatternCount` bullet)
- `docs/plans/nest-database-plan.md` § Readings, row G13
- `docs/tasks/phase-07-admin-module-and-common-reads.md` § Phase-local readings (R7-b, R7-f)
- `src/admin/services/database-admin.service.ts`, `src/admin/services/admin-read-runner.ts`

TASK
Implement `describeConfig(params?)` so that a dashboard can always render the configuration of a
connection, with its live state when the server answers and `null` members when it does not.

DELIVERABLES

1. `src/admin/services/database-admin.service.ts` — `describeConfig(params?: { connection?,
   signal?, shouldBypassCache? }): Promise<DatabaseAdminConfig>`:
   - validation as every read (allowed keys `connection`, `signal`, `shouldBypassCache`); an
     unknown connection → `database.connection_not_found`; an already-aborted caller signal
     rejects with its reason.
   - `bounds`: `defaultLimit`, `maxLimit`, `readTimeoutMs`, `deadlineGraceMs`,
     `statementTextMaxLength`, `clientLimit`, `clientAddressLimit`, `cacheTtlMs` from the resolved
     options; `cacheMaxEntries: MAX_ADMIN_CACHE_ENTRIES`; `sensitivePatternCount:
     options.sensitivePatterns.length`; `maxConcurrentReads: adapter.describe().adminMaxConnections`.
   - `adapter: adapter.describe()`; `capabilities: adapter.describeCapabilities()`.
   - live members, read concurrently through `AdminReadRunner` so that each has its own deadline,
     translation and single `recordAdminRead`, each with `cacheKey: null`: §10.8 stores the live
     members of `describeConfig` only together, and never a result whose admin-access or
     server-version read was rejected, so task 9.3 caches them as one entry around the three runs
     and the runner never caches them one by one:
     - when `commonReads.slow_operations` is `true`: `readSlowOperationSource(ctx)` with read name
       `slow_operation_source`; the outcome recorded is `ok` when `state === 'available'` and
       `not_available` otherwise. The runner's `execute` adapts the source state into an
       `AdminReadOutcome` for counting; the member keeps the full `SlowOperationSourceState`.
     - when `commonReads.admin_access` is `true`: `readAdminAccess(ctx)` with read name
       `admin_access`; the member is the `data` of an `ok` outcome, `null` otherwise.
     - always (the server version is not a member of `commonReads`): `readServerVersion(ctx)` with
       read name `server_version`. The runner's `execute` adapts its value for counting, as the
       table of §10.4 states: a string → `ok` with the string as `data`; `null` → `not_supported`.
       The member is the string copied unchanged (the service does not parse it), `null`
       otherwise.
     - a live read that rejects with `database.unavailable`, `database.read_timeout`,
       `database.admin_busy`, `database.admin_read_failed` or `database.not_ready` leaves its
       member `null` and the call resolves (§10.4: a rejection "never fails the call"; R7-f); only
       the caller's own abort rejects the whole call, with the caller's reason (it withdraws the
       caller and is not a failure of a read).
   - `isReachable` (G13): `true` when at least one live read resolved, `false` when every live
     read rejected.
   - `readAt`: when the live members were read (ISO 8601); `isCached: false` (the cache of P9 sets
     it). `connection`, `engine` from the resolved name and `engineOf`.
   - The returned object is frozen and built member by member, so no field of the adapter's
     objects beyond the declared ones can pass through.
2. `src/admin/services/database-admin.describe-config.spec.ts`:
   - bounds equal the resolved options, `sensitivePatternCount` is `9` with no additional pattern
     and `10` with `['ssn', 'SSN', 'password']`;
   - every live read `ok`, the version `'18.1'`: `isReachable: true`, every member set,
     `serverVersion: '18.1'` unchanged, three observations recorded, and each of the three runner
     calls made with `cacheKey: null` (spy on `run`);
   - `readServerVersion` resolving `null`: `serverVersion: null`, recorded as `server_version`
     with outcome `not_supported`, the rest of the result unchanged;
   - `readServerVersion` rejecting with each code of §10.5 step 7 (`database.unavailable`,
     `database.read_timeout`, `database.admin_busy`, `database.admin_read_failed`): resolves (never
     rejects), `serverVersion: null`, the other members returned, recorded as `server_version`
     with `unavailable`, `timeout`, `busy` and `error` (AC-30);
   - source `not_available` / `source_not_installed` with remedy: member carries it, recorded
     `not_available`, `isReachable: true`;
   - admin access `ok` with `{ isSuperuser: null, canWrite: true }` copied unchanged; `not_available`
     → `null` (AC-47);
   - every live read rejects with an outage: resolves (never rejects), `isReachable: false`,
     `slowOperationSource`, `serverVersion` and `adminAccess` `null`, three observations with
     outcome `unavailable` (AC-29, AC-30);
   - one rejects, the others resolve: `isReachable: true`;
   - neither capability: only `readServerVersion` is called and recorded, and `isReachable`
     follows it;
   - `database.not_ready` from every live read (a closed adapter): resolves (never rejects),
     `isReachable: false`, the three members `null`, three observations with outcome `error`
     (R7-f); an already-aborted caller signal and a caller abort while the live reads run reject
     with the caller's reason;
   - AC-48: the fake adapter scripted with a store name, a host-like string and a role name inside
     `StoreSize` and section data; `Object.keys(result)` equals the eleven members of
     `DatabaseAdminConfig` and `JSON.stringify(result)` contains none of the sentinels.
3. Run `pnpm mutation` on the files of this phase and kill every surviving mutant before the pull
   request; record the score in the pull request description.

Constraints:
- `describeConfig` never rejects because the server is down (§10.3, §14.1); it carries no store
  name, host or user name (D29).
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/admin` — expected: all pass, 100% coverage
- `pnpm mutation` — expected: 100% mutation score on `src/admin/**`
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 7.6 to ✅ Done in `docs/tasks/phase-07-admin-module-and-common-reads.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P7 row in `docs/plans/nest-database-plan.md` (status ✅ when all six tasks are
   done, `6/6`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 7.6 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(7.6)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 7.1 ✅ 2026-12-12 — added the admin options with every bound of the table, the sensitive-pattern rules that never repeat an entry, the frozen resolution and BymaxDatabaseAdminModule on ConfigurableModuleBuilder
- 7.2 ✅ 2026-12-12 — added the five parameter types of the table of section 10.3 and re-exported the six shared result shapes, with a type test that refuses an unknown member
- 7.3 ✅ 2026-12-12 — added the parameter validators with no coercion, the clearable read deadline, the error translation and the runner that gives every read one envelope and exactly one tally record
- 7.4 ✅ 2026-12-12 — added DatabaseAdminService with the connection list, the capabilities and pool figures, getStoreSize and listDatasets, registered in the admin module
- 7.5 ✅ 2026-12-12 — added the client address masking and grouping and getSessionsByState, which returns masked groups and never a raw address
- 7.6 ✅ 2026-12-12 — added describeConfig: the bounds, the adapter description and the live members read through the pipeline, never rejecting because the server is down
