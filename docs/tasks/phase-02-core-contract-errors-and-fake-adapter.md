# Phase 2 — core-contract-errors-and-fake-adapter

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 6 / 6 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-12
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P2
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

Phase 1 published `./shared`: every closed set, `DATABASE_ERROR_CODES`, and the pool, tally,
capabilities and read-model types, the pool option types, `DatabaseAdapterDescription` and the
admin result shapes (roadmap G8, G24), with an import-free proof. The core entry
(`src/server/index.ts`) and the testing entry (`src/testing/index.ts`) still export nothing, and
their `index.spec.ts` files assert empty lists.

This phase lays the core's typed foundation: `DatabaseException` with its messages and statuses,
the injection tokens and limits, the module option and event types, the adapter contract of §6,
`validatePoolOptions`, and `createFakeAdapter`, the in-memory adapter every later core test runs
on. Nothing here opens a socket or registers a NestJS module; the registry, `DatabaseService` and
the module arrive in phases 3 and 4.

---

## Rules-of-phase

1. `details` keys come from the allowlist of §12.1 only (roadmap G7); no option value, server
   message, host or statement text ever enters `details` or a message.
2. Interfaces are copied from §6 with their JSDoc; nothing is added to the contract (AC-53).
3. The fake adapter lives in `./testing` and imports the core by package specifier
   (`@bymax-one/nest-database`), never relatively (§3.2).
4. The core imports `./shared` relatively, as §3.3 writes it (`'../shared'`), and re-exports the
   names §3.3 lists; shared constants are plain frozen data and are never compared by identity.
5. No unit test opens a socket (§18.2).

---

## Reference docs

- `docs/technical_specification.md` §3.3, §4.1, §4.2, §4.3, §4.4, §6.1, §6.2, §6.4, §6.6, §6.7,
  §9.3, §12.1, §12.2, §12.3, §15.1, §16.2, §18.2
- `docs/plans/nest-database-plan.md` § Global conventions, § Readings (G4, G5, G7, G8, G9, G10, G22, G23, G31)
- `CLAUDE.md` § Critical Rules 3, 4, 5 and 6
- `/bymax-workflow:standards` skill

---

## Task index

| ID  | Task                                                                | Status  | Priority | Size | Depends on |
| --- | ------------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 2.1 | Implement `DatabaseException`, its messages and its statuses        | ✅ Done | P0       | M    | 1.4        |
| 2.2 | Define the tokens, the limits and the module option and event types | ✅ Done | P0       | S    | 2.1        |
| 2.3 | Define the adapter contract interfaces                              | ✅ Done | P0       | S    | 2.2        |
| 2.4 | Implement `validatePoolOptions`                                     | ✅ Done | P0       | M    | 2.2        |
| 2.5 | Implement `createFakeAdapter`                                       | ✅ Done | P0       | L    | 2.3, 2.4   |
| 2.6 | Publish the core and `./testing` entry export lists                 | ✅ Done | P0       | S    | 2.5        |

> **Compile unit.** `DatabaseConnectionOptions.adapter` (task 2.2) is typed by `IDatabaseAdapter`
> (task 2.3), so the option file does not compile before the contract file exists. Tasks 2.2 and
> 2.3 are verified together and land in one commit, after `pnpm verify` passes with both files
> present (roadmap G22). `DatabaseAdapterDescription` and the pool option types come from
> `./shared` (roadmap G8).

---

## Tasks

### Task 2.1 — Implement `DatabaseException`, its messages and its statuses

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 1.4
- **Owns**: `DatabaseException`, `DATABASE_ERROR_MESSAGES`

#### Description

Implement the library's one exception class as §12.1 writes it, the default English messages and
the internal code-to-status map of §12.2, and the internal details allowlist type through which
every library call site builds `details` (roadmap G7). The core re-exports `DATABASE_ERROR_CODES`
and `DatabaseErrorCode` from `./shared` (roadmap G10).

#### Acceptance criteria

- [x] `new DatabaseException(code)` for each of the 13 codes has `getStatus()` equal to the HTTP
      column of §12.2 and `getResponse()` equal to `{ error: { code, message, details: null } }`.
- [x] An explicit `statusCode` overrides the map; `options.cause` is kept on `cause` and never in
      the response body or `details`.
- [x] `DATABASE_ERROR_MESSAGES` is a `ReadonlyMap` with exactly one fixed English sentence per code;
      no message contains a placeholder or interpolates a value.
- [x] `DATABASE_ERROR_STATUS` is internal (not exported from the entry) and covers all 13 codes.
- [x] `DatabaseExceptionDetails` lists exactly the keys of §12.1 (`connection`, `engine`, `reason`,
      `option`, `rule`, `parameter`, `limit`, `maxLimit`, `section`, `expected`, `received`), and
      `DATABASE_EXCEPTION_DETAIL_KEYS` holds the same names at run time for the secrets test.
- [x] An unknown code (cast through `unknown` in the test) falls back to the message
      `'Database error'` and status 500, as §12.1 writes it.

#### Files to create / modify

- ✚ `src/server/errors/database-error-codes.ts`, `src/server/errors/database-error-codes.spec.ts`
- ✚ `src/server/errors/database.exception.ts`, `src/server/errors/database.exception.spec.ts`
- ✚ `src/server/errors/database-exception-details.ts`,
  `src/server/errors/database-exception-details.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 2 (core-contract-errors-and-fake-adapter) — Task 2.1 of 6 (FIRST of this phase)

PRECONDITIONS
- Phase 1 is ✅ Done: `./shared` exports `DATABASE_ERROR_CODES`, `DatabaseErrorCode`,
  `DATABASE_OUTAGE_REASONS`, `DatabaseEngine` and the other closed sets and types.
- `src/server/index.ts` exists and exports nothing.
- `@nestjs/common` 12.x is installed as a dev dependency.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §12.1 "`DatabaseException`", §12.2 "Code Table",
  §12.3 "Exported Constants", §13.2 "Threats and Mitigations" (rows T3 and T12)
- `docs/plans/nest-database-plan.md` § Readings, rows G7 and G10
- The installed typings of `HttpException` and `HttpStatus` in
  `node_modules/@nestjs/common/exceptions/http.exception.d.ts` and
  `node_modules/@nestjs/common/enums/http-status.enum.d.ts` — read them; do not write the
  `HttpException` constructor from memory

TASK
Implement `DatabaseException` exactly as §12.1 states it, the messages map, the internal status map
and the internal details allowlist, all under `src/server/errors/`.

DELIVERABLES

1. `src/server/errors/database-error-codes.ts`:
   - `export { DATABASE_ERROR_CODES } from '../../shared/constants/error-codes'` and
     `export type { DatabaseErrorCode } …` (one definition, in `./shared`: roadmap G10).
   - `DATABASE_ERROR_MESSAGES: ReadonlyMap<DatabaseErrorCode, string>` with one fixed English
     sentence per code. Suggested wording (each a complete sentence with no value in it):
     invalid_options "The database options are invalid."; adapter_incompatible "The database
     adapter was built for another contract version."; driver_missing "The database driver is not
     installed."; connection_not_found "No database connection is registered under that name.";
     not_ready "The database connection is not open."; unavailable "The database is unavailable.";
     invalid_query "A database request parameter is invalid."; limit_exceeded "The requested
     limit exceeds the maximum."; unknown_section "The database section is unknown.";
     read_timeout "The database read timed out."; admin_busy "No admin database connection became
     free in time."; admin_read_failed "The database read failed."; shutdown_timeout "Closing the
     database connections exceeded the time limit." No message names an engine, a host, a code
     value from the server or any option value (T3, T12).
   - `DATABASE_ERROR_STATUS: ReadonlyMap<DatabaseErrorCode, HttpStatus>` from the HTTP column of
     §12.2 (500, 500, 500, 404, 503, 503, 400, 400, 404, 503, 503, 500, 500 in catalog order).
     Exported from this file for the exception, never from `src/server/index.ts`.
2. `src/server/errors/database-exception-details.ts` (internal, roadmap G7):
   - `interface DatabaseExceptionDetails` with optional members `connection: string`,
     `engine: DatabaseEngine`, `reason: DatabaseOutageReason | 'not_open'`, `option: string`,
     `rule: string`, `parameter: string`, `limit: number`, `maxLimit: number`, `section: string`,
     `expected: number`, `received: number`. JSDoc per key from §12.1 (what it may hold, and that
     a key never carries a connection string, a host, a port, a user name, a database name,
     statement text, a server message or any part of the original error).
   - `DATABASE_EXCEPTION_DETAIL_KEYS`: a frozen array of those 11 key names, typed
     `readonly (keyof DatabaseExceptionDetails)[]`, with a compile-time check that it lists every
     key. The secrets test reads it.
   - Library call sites pass `details` as `{ ... } satisfies DatabaseExceptionDetails`; the
     constructor keeps the `Record<string, unknown>` signature of §12.1.
3. `src/server/errors/database.exception.ts`: the class of §12.1, verbatim in behaviour — extends
   `HttpException`; `readonly code`, `readonly details: Record<string, unknown> | null`; body
   `{ error: { code, message: DATABASE_ERROR_MESSAGES.get(code) ?? 'Database error', details:
   details ?? null } }`; status `statusCode ?? DATABASE_ERROR_STATUS.get(code) ??
   HttpStatus.INTERNAL_SERVER_ERROR`; `options` passed to `HttpException` so `cause` is set the way
   NestJS 12 sets it. The `details` member and the body hold `details ?? null`, the object the
   caller gave, neither copied nor frozen, as §12.1 writes it. JSDoc on the class and on each
   constructor parameter.
4. Tests (`*.spec.ts`, one behaviour per `it`):
   - a table over all 13 codes: status and body as stated, `details: null` when omitted;
   - `details` and the body's `details` are the given object by identity, and `null` when
     omitted;
   - an explicit `statusCode` wins over the map;
   - `cause` is the given value by identity and is absent from `getResponse()`;
   - fallback message and status for a value outside the catalog (cast through `unknown`, never
     `any`);
   - every message is a non-empty string ending in `.`, without `{`, `$` or `%`;
   - `DATABASE_EXCEPTION_DETAIL_KEYS` equals the 11 names of §12.1 and is frozen.

Constraints:
- No `any`; narrowing through `unknown` only.
- The serializer never reads `cause`; nothing copies any part of `cause` into the body.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, no suppression comments.

Verification:
- `pnpm test src/server/errors` — expected: all pass at 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 2.1 to ✅ Done in `docs/tasks/phase-02-core-contract-errors-and-fake-adapter.md` (its
   block and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P2 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 2.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(2.1)`, without attribution trailers.
```

---

### Task 2.2 — Define the tokens, the limits and the module option and event types

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 2.1
- **Owns**: `BYMAX_DATABASE_OPTIONS`, `BYMAX_DATABASE_EVENTS`, `DEFAULT_DATABASE_CONNECTION`, `MAX_DATABASE_CONNECTIONS`, `DATABASE_ADAPTER_CONTRACT_VERSION`, `BymaxDatabaseModuleOptions`, `BymaxDatabaseModuleAsyncOptions`, `DatabaseConnectionOptions`, `IDatabaseEvents`, `DatabaseOutageClassifier`

#### Description

Write the constants of §4.4, the module option interfaces of §4.1 and §4.2 (re-exporting
`DatabasePoolOptions` and `ResolvedDatabasePoolOptions` from `./shared`, roadmap G8 and G9),
`IDatabaseEvents` of §9.3 and the `DatabaseOutageClassifier` type of §8.2, each with JSDoc, without
behaviour.

#### Acceptance criteria

- [x] `BYMAX_DATABASE_OPTIONS` and `BYMAX_DATABASE_EVENTS` are `Symbol`s with the descriptions of
      §4.4; `DEFAULT_DATABASE_CONNECTION === 'default'`, `MAX_DATABASE_CONNECTIONS === 8`,
      `DATABASE_ADAPTER_CONTRACT_VERSION === 1`.
- [x] `DatabaseConnectionOptions` and `BymaxDatabaseModuleOptions` equal §4.1, their JSDoc
      included (bounds and defaults in each member's JSDoc).
- [x] The option interface file re-exports `DatabasePoolOptions` and `ResolvedDatabasePoolOptions`
      as types from `./shared`, where task 1.3 defined them; no type is defined twice (roadmap
      G8).
- [x] `BymaxDatabaseModuleAsyncOptions` has the members of §4.2, and a type test proves the factory
      of the §4.5 example (`(config: ConfigService) => ({ … })`) is assignable to it.
- [x] `IDatabaseEvents` equals §9.3; `DatabaseOutageClassifier` equals §8.2.
- [x] The interface file and the adapter-interface file of task 2.3 compile together (see the
      compile-unit note above the task list).

#### Files to create / modify

- ✚ `src/server/bymax-database.constants.ts`, `src/server/bymax-database.constants.spec.ts`
- ✚ `src/server/interfaces/database-module-options.interface.ts`
- ✚ `src/server/interfaces/database-events.interface.ts`
- ✚ `src/server/outage/classify.ts` (the `DatabaseOutageClassifier` type only)
- ✚ `test/types/module-options.types.ts`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 2 (core-contract-errors-and-fake-adapter) — Task 2.2 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Task 2.1 is ✅ Done: `src/server/errors/` holds `DatabaseException` and the messages.
- `./shared` exports `DatabaseOutageReason`, `DatabaseEventName`, the other closed sets,
  `DatabasePoolOptions` and `ResolvedDatabasePoolOptions`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §4.1 "`BymaxDatabaseModuleOptions` interface", §4.2
  "`BymaxDatabaseModuleAsyncOptions` interface", §4.3 "Options table with defaults", §4.4
  "Injection Tokens", §4.5 "Registration Example", §8.2 "The Rule" (the classifier type),
  §9.3 "Events — `IDatabaseEvents`"
- `docs/plans/nest-database-plan.md` § Readings, rows G8, G9 and G22
- The installed typings of `Type`, `DynamicModule`, `ForwardReference`, `InjectionToken` and
  `OptionalFactoryDependency` in `node_modules/@nestjs/common` (confirm each name is exported by
  NestJS 12 and from where)

TASK
Define the core's tokens, limits and option, event and classifier types exactly as §4 and §9.3
write them.

DELIVERABLES

1. `src/server/bymax-database.constants.ts`: copy §4.4 — `BYMAX_DATABASE_OPTIONS =
   Symbol('BYMAX_DATABASE_OPTIONS')`, `BYMAX_DATABASE_EVENTS = Symbol('BYMAX_DATABASE_EVENTS')`,
   `DEFAULT_DATABASE_CONNECTION = 'default'`, `MAX_DATABASE_CONNECTIONS = 8`,
   `DATABASE_ADAPTER_CONTRACT_VERSION = 1`, each with JSDoc (the tokens' JSDoc says what they
   resolve to: the resolved module options; the events hook). `bymax-database.constants.spec.ts`
   asserts each value and that each token is a `symbol` with its description.
2. `src/server/interfaces/database-module-options.interface.ts`:
   - `DatabaseConnectionOptions` and `BymaxDatabaseModuleOptions` copied from §4.1 with their
     JSDoc. `DatabaseConnectionOptions.adapter` is typed `IDatabaseAdapter` with an `import type`
     from `./database-adapter.interface` (written by task 2.3).
   - `export type { DatabasePoolOptions, ResolvedDatabasePoolOptions } from '../../shared/…'`: the
     pool budget, its D34 note and the resolved form are defined once, in `./shared` (task 1.3,
     roadmap G8 and G9), so this file carries the names §3.3 lists without a second definition.
   - `BymaxDatabaseModuleAsyncOptions` with the members of §4.2 (`imports`, `inject`, `useFactory`,
     `isGlobal`). Declare `useFactory` with method syntax —
     `useFactory(...args: unknown[]): Promise<BymaxDatabaseModuleOptions> | BymaxDatabaseModuleOptions`
     — so its parameters are checked bivariantly: with property syntax and `strictFunctionTypes`, a
     factory typed `(config: ConfigService) => …` (the example of §4.5) would not be assignable.
     The JSDoc states that `forRootAsync` accepts the builder-generated async-options type, a
     superset admitting `useClass` and `useExisting` (§4.2), and that `isGlobal` is decided at the
     call site.
3. `src/server/interfaces/database-events.interface.ts`: `IDatabaseEvents` of §9.3 with the full
   JSDoc of `onEvent` (the data keys per event), plus the paragraph on what `error` may contain:
   the original driver error, which may name a host, given to the application's process only and
   never serialised by the library.
4. `src/server/outage/classify.ts`: `export type DatabaseOutageClassifier = (error: unknown) =>
   DatabaseOutageReason | null | undefined` with the JSDoc of §8.2. Only the type: the walk of §8.2
   is written by a later task in this same file.
5. `test/types/module-options.types.ts`: assert that a literal of the §4.5 shape (a factory with
   one typed parameter returning `{ connections: [{ adapter }] }`) is assignable to
   `BymaxDatabaseModuleAsyncOptions`; that `ResolvedDatabasePoolOptions` imported from
   `@bymax-one/nest-database` equals the one from `@bymax-one/nest-database/shared`; that
   `outageClassifiers` accepts a function returning `undefined`; and that
   `DatabaseConnectionOptions` without `adapter` is not assignable.

Constraints:
- Compile unit: `DatabaseConnectionOptions` needs `IDatabaseAdapter` (task 2.3), so this file
  does not compile alone. Write this task's files, then do task 2.3, then run the verification of
  both and make one commit for the two tasks (roadmap G22).
- No runtime behaviour beyond the five constants; zero `any` (the `unknown[]` rest parameter stays
  `unknown`).
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export and member, no suppression comments.

Verification (after task 2.3's file exists):
- `pnpm typecheck && pnpm test:types` — expected: 0 errors
- `pnpm test src/server/bymax-database.constants.spec.ts` — expected: all pass
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 2.2 to ✅ Done in `docs/tasks/phase-02-core-contract-errors-and-fake-adapter.md` (its
   block and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P2 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 2.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit together with task 2.3, with a Conventional Commit message ending in `(2.2, 2.3)`,
   without attribution trailers.
```

---

### Task 2.3 — Define the adapter contract interfaces

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 2.2
- **Owns**: `IDatabaseAdapter`, `IDatabaseAdapterObserver`, `IDatabaseAdminReader`, `DatabaseAdapterContext`, `DatabaseReadContext`, `DatabaseCloseResult`

#### Description

Copy the adapter contract of §6.1, §6.2 and §6.4 into the core's interface file, JSDoc included,
re-export `DatabaseAdapterDescription`, `DatabaseCapabilities` and
`DatabaseEngineSectionDescriptor` from `./shared` there (roadmap G8), and prove the shapes with
type tests.

#### Acceptance criteria

- [x] `IDatabaseAdapter<THandle = unknown>` has exactly the eleven members of §6.1 with their
      signatures and JSDoc (AC-53).
- [x] `IDatabaseAdminReader` has exactly the eight methods of §6.4 with their parameter objects and
      JSDoc, `readDatasets` resolving `AdminReadOutcome<RawDatasets>` and `readServerVersion`
      resolving `string | null` (AC-53).
- [x] `DatabaseAdapterContext`, `IDatabaseAdapterObserver`, `DatabaseReadContext` and
      `DatabaseCloseResult` equal §6.2.
- [x] The file re-exports `DatabaseAdapterDescription`, `DatabaseCapabilities` and
      `DatabaseEngineSectionDescriptor` as types from `./shared` (roadmap G8); no type is defined
      twice.
- [x] Type tests pin every member and parameter type (listed in the prompt).

#### Files to create / modify

- ✚ `src/server/interfaces/database-adapter.interface.ts`
- ✚ `test/types/adapter-contract.types.ts`
- ✚ `test/types/type-assertions.ts` (the `Equal` / `Expect` helpers, if task 0.4 or phase 1 did not
  add them)

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 2 (core-contract-errors-and-fake-adapter) — Task 2.3 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Task 2.2's files are written: `src/server/interfaces/database-module-options.interface.ts`
  imports `type IDatabaseAdapter` from the file this task creates.
- `./shared` exports `DatabaseAdapterDescription`, `DatabaseEngine`, `DatabasePoolName`,
  `DatabasePoolSnapshot`, `DatabaseOutageReason`, `DatabaseCapabilities`,
  `DatabaseEngineSectionDescriptor`, `AdminReadOutcome`, `StoreSize`, `DatasetStats`,
  `DatasetSortKey`, `RawDatasets`, `RawSessions`, `AdminAccess`, `SlowOperationSourceState`,
  `SlowOperationSortKey`, `RawSlowOperations`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6 "The Adapter Contract" (the two introductory paragraphs),
  §6.1 "`IDatabaseAdapter`", §6.2 "Supporting Types", §6.3 "Capabilities" (for the re-export
  only), §6.4 "`IDatabaseAdminReader`", §6.6 "Lifecycle", §3.3 "Public API" (the core list)
- `docs/plans/nest-database-plan.md` § Readings, row G8

TASK
Write the adapter contract exactly as §6 states it; the contract is versioned and exported, so an
added or changed member is a breaking change.

DELIVERABLES

1. `src/server/interfaces/database-adapter.interface.ts`:
   - `IDatabaseAdapter<THandle = unknown>` from §6.1: `engine`, `contractVersion`, `describe()`,
     `open(context)`, `handle()`, `ping(context)`, `poolSnapshot()` returning
     `Omit<DatabasePoolSnapshot, 'connection'>`, `classifyError(error)`, `describeCapabilities()`,
     `admin()`, `close(options: { deadlineMs: number })`. Every JSDoc of §6.1 is kept word for word
     (it states the rules each member owes: callable in any state, never throws, same object on
     every call, idempotent close).
   - From §6.2: `DatabaseAdapterContext`, `IDatabaseAdapterObserver` (with the inline observation
     object types exactly as written, `outcome: 'acquired' | 'timeout' | 'error'` and
     `event: 'connection_opened' | 'connection_closed' | 'idle_error'`), `DatabaseReadContext`,
     `DatabaseCloseResult`. `DatabaseAdapterDescription` is defined in `./shared` (task 1.3,
     roadmap G8) and re-exported below.
   - `IDatabaseAdminReader` from §6.4 with its eight methods and their JSDoc, including the
     paragraph that "not supported" and "not available" are outcomes, not errors, that every
     method runs on the admin pool, and that `readSlowOperationSource` and `readServerVersion`
     resolve their value directly instead of an `AdminReadOutcome`.
   - `export type { DatabaseAdapterDescription, DatabaseCapabilities,
     DatabaseEngineSectionDescriptor } from '../../shared/…'` so the core's interface file carries
     the names §3.3 lists, defined once in `./shared`.
   - A file-header JSDoc stating that the contract is versioned by
     `DATABASE_ADAPTER_CONTRACT_VERSION` and that a change which makes an existing adapter wrong
     raises it.
2. `test/types/type-assertions.ts` (if absent): `export type Equal<A, B> = (<T>() => T extends A ? 1
   : 2) extends <T>() => T extends B ? 1 : 2 ? true : false` and `export type Expect<T extends
   true> = T`.
3. `test/types/adapter-contract.types.ts`: for each member, `Expect<Equal<Parameters<…>,
   [...]>>` and `Expect<Equal<ReturnType<…>, …>>` against the §6 signature; `keyof
   IDatabaseAdapter` equals the eleven names; `keyof IDatabaseAdminReader` equals the eight names;
   `IDatabaseAdapter<Pool>['handle']` returns the type argument; the observer's outcome union equals
   `DatabaseAcquireOutcome` and its event union equals `DatabasePoolEventName`.

Constraints:
- Copy, do not design: nothing is added to or removed from §6. A missing piece of the contract is
  raised with the owner, never patched here.
- Compile unit with task 2.2: run the verification with both tasks' files present and make one
  commit for the two tasks.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export and member, no suppression comments.

Verification:
- `pnpm typecheck && pnpm test:types` — expected: 0 errors
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 2.3 to ✅ Done in `docs/tasks/phase-02-core-contract-errors-and-fake-adapter.md` (its
   block and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P2 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 2.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit together with task 2.2, with a Conventional Commit message ending in `(2.2, 2.3)`,
   without attribution trailers.
```

---

### Task 2.4 — Implement `validatePoolOptions`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 2.2
- **Owns**: `validatePoolOptions`, `opt:pool.max`, `opt:pool.min`, `opt:pool.acquireTimeoutMs`, `opt:pool.idleTimeoutMs`, `opt:pool.maxLifetimeMs`

#### Description

Implement the function every adapter calls to apply the library's defaults and bounds to the five
neutral pool options and to refuse a non-default value of an option the adapter cannot honour
(§15.1). It throws `database.invalid_options` naming the option path, never its value.

#### Acceptance criteria

- [x] `validatePoolOptions(undefined)` returns the frozen defaults (§4.1, §15.1): `max` 10, `min`
      0, `acquireTimeoutMs` 10000, `idleTimeoutMs` 10000, `maxLifetimeMs` 0.
- [x] Each option is refused when it is not an integer or is outside its bound — `max` 1 to 1000,
      `min` 0 to `max`, `acquireTimeoutMs` 100 to 2147483647, `idleTimeoutMs` 0 to 2147483647,
      `maxLifetimeMs` 0 to 2147483647 — with a test on each side of every bound (§18.2).
- [x] `min` greater than the resolved `max` is refused naming `pool.min`.
- [x] An option listed in `constraints.unsupported` is refused when given a value other than its
      default, and accepted when omitted or given its default (roadmap G5).
- [x] `details` is `{ option: 'pool.<name>', rule: <fixed sentence> }`; a test asserts that the
      offending value appears in neither `details` nor the message.
- [x] A non-object `options` (`null`, a number, an array) is refused naming `pool`.

#### Files to create / modify

- ✚ `src/server/config/validate-pool-options.ts`
- ✚ `src/server/config/validate-pool-options.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 2 (core-contract-errors-and-fake-adapter) — Task 2.4 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Tasks 2.1–2.3 are ✅ Done: `DatabaseException` and `DatabaseExceptionDetails` exist under
  `src/server/`; `DatabasePoolOptions` and `ResolvedDatabasePoolOptions` are defined in
  `src/shared/` (task 1.3) and re-exported by the core's option interface file.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §4.1 "`BymaxDatabaseModuleOptions` interface"
  (`DatabasePoolOptions` and the D34 note), §7.3 "Validation" (the `pool` bullet: integer, bounds,
  `min` against `max`), §12.1 "`DatabaseException`" (the details allowlist), §15.1 "Pooling Model"
  (the consequences and the signature of `validatePoolOptions`), §18.2 "Unit Tests" (each rule
  tested on both sides of its bound)
- `docs/plans/nest-database-plan.md` § Readings, row G5

TASK
Implement `validatePoolOptions(options, constraints?)` with the signature of §15.1, returning a
frozen `ResolvedDatabasePoolOptions` or throwing `database.invalid_options`.

DELIVERABLES

1. `src/server/config/validate-pool-options.ts`:
   - Signature exactly as §15.1: `validatePoolOptions(options: DatabasePoolOptions | undefined,
     constraints?: { unsupported?: readonly (keyof DatabasePoolOptions)[] }):
     ResolvedDatabasePoolOptions`, with the JSDoc of §15.1 plus `@throws`.
   - A module-level frozen table of the five options in declaration order with default, minimum
     and maximum (`max` 10 / 1 / 1000; `min` 0 / 0 / resolved `max`; `acquireTimeoutMs`
     10000 / 100 / 2147483647; `idleTimeoutMs` 10000 / 0 / 2147483647; `maxLifetimeMs`
     0 / 0 / 2147483647).
   - Order of checks: `options` must be `undefined` or a plain object (else option `pool`); then
     each option in table order — a member that is `undefined` takes its default; a given member
     must satisfy `Number.isInteger` and the bounds; `min` is checked against the resolved `max`;
     finally each name in `constraints.unsupported` that was given a value other than its default
     is refused (rule "is not supported by this adapter"). The first failure throws.
   - Throw `new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, { option: 'pool.max',
     rule: 'must be an integer from 1 to 1000' } satisfies DatabaseExceptionDetails)`. Rules are
     fixed sentences built from the table's constants, never from the caller's value.
   - Return `Object.freeze({ max, min, acquireTimeoutMs, idleTimeoutMs, maxLifetimeMs })`.
   - Members not among the five are not read: the specification gives no rule for them, and the
     adapter's own option validation owns its other fields.
2. `src/server/config/validate-pool-options.spec.ts` (Arrange–Act–Assert, one rule per `it`):
   - defaults for `undefined` and for `{}`; the result is frozen;
   - for each option: the minimum and maximum accepted, one below and one above refused, a
     fractional value, `NaN`, `Infinity`, a numeric string (`'10'`) and `null` refused, each
     asserting `code`, `details.option` and `details.rule`;
   - `{ max: 5, min: 6 }` refused naming `pool.min`; `{ max: 5, min: 5 }` accepted; `{ min: 11 }`
     refused because the default `max` is 10;
   - `unsupported: ['maxLifetimeMs']` with `maxLifetimeMs` omitted, `0`, and `60000` (refused);
   - `options` `null`, `5`, `[]` refused naming `pool`;
   - a sentinel value (for example `123456789` on `max`) appears neither in `JSON.stringify(details)`
     nor in the message.

Constraints:
- Never coerce: `'10'` is refused, not parsed.
- No option value in any output (§4.6, T3).
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, no suppression comments.

Verification:
- `pnpm test src/server/config/validate-pool-options.spec.ts` — expected: all pass, 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 2.4 to ✅ Done in `docs/tasks/phase-02-core-contract-errors-and-fake-adapter.md` (its
   block and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P2 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 2.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(2.4)`, without attribution trailers.
```

---

### Task 2.5 — Implement `createFakeAdapter`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 2.3, 2.4
- **Owns**: `createFakeAdapter`, `FakeAdapterOptions`

#### Description

Implement the in-memory `IDatabaseAdapter` of §16.2 with scriptable outcomes, which the core's own
unit tests and an application's unit tests use in place of a database. Its options shape is
designed here (roadmap G4); it follows the lifecycle of §6.6 and every rule of §6.7 that applies to
an adapter with no server.

#### Acceptance criteria

- [x] `createFakeAdapter(options?)` returns an `IDatabaseAdapter<THandle>` whose `engine`,
      `contractVersion`, handle, capabilities, pool budget, ping, classifier, admin reads, sections
      and close result are each scriptable through `FakeAdapterOptions`, with deterministic
      defaults.
- [x] The state machine of §6.6 holds: `handle()`, `ping()` and every reader method reject with
      `database.not_ready` and `reason: 'not_open'` before `open`, `reason: 'closed'` from
      `close()` on; `poolSnapshot()` is zeros in `created` and `closed`; the adapter cannot be
      reopened.
- [x] `describe()`, `describeCapabilities()`, `poolSnapshot()` and `classifyError()` never throw, for
      any input (`null`, primitives, a frozen object, a throwing getter, a Proxy that throws on
      every trap); `close()` never rejects and returns the first call's promise on a second call.
- [x] `describeCapabilities()` returns the same frozen object twice and every section id is
      prefixed by the engine name; a common read whose capability is `false` resolves
      `not_supported`.
- [x] Every reader method can be scripted to resolve or reject: `readServerVersion` with a string
      or `null`, `readDatasets` with either value of `isScanTruncated` (§16.2).
- [x] `readDatasets` returns at most `limit + 1` items with the script's `isScanTruncated`,
      `readSessions` with `clientAddressLimit: 0` returns `byClient: null`, and a read whose
      `signal` is already aborted rejects with the abort reason without calling its script.
- [x] The test hands the observer to the caller through `onOpen`, so a test can drive acquisitions
      and pool events; the fake reads no environment variable and has no logger (§6.7 rules 9, 14).
- [x] The file imports the core only by package specifier.

#### Files to create / modify

- ✚ `src/testing/fake-adapter.ts`
- ✚ `src/testing/fake-adapter.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 2 (core-contract-errors-and-fake-adapter) — Task 2.5 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Tasks 2.1–2.4 are ✅ Done: `DatabaseException`, the constants, the option types, the adapter
  contract and `validatePoolOptions` exist under `src/server/`.
- The core entry does not export them yet (task 2.6 does). Import them in this task through the
  package specifier `@bymax-one/nest-database`; until 2.6 lands, the Jest mapper and the `paths`
  alias resolve that specifier to `src/server/index.ts`, so add the names this file needs to
  `src/server/index.ts` as part of this task if 2.6 has not run (2.6 then completes and pins the
  list).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.1 "`IDatabaseAdapter`", §6.2 "Supporting Types", §6.3
  "Capabilities", §6.4 "`IDatabaseAdminReader`", §6.5 "The Common Read Model", §6.6 "Lifecycle",
  §6.7 "What an Adapter May Not Do", §16.2 "The Conformance Kit (`./testing`)" (the paragraph on
  `createFakeAdapter` and the case table, to know what the fake must be able to pass)
- `docs/plans/nest-database-plan.md` § Readings, rows G4 and G6

TASK
Implement `createFakeAdapter(options?)` and its `FakeAdapterOptions`: an in-memory adapter that
obeys the contract and whose every outcome a test can script.

DELIVERABLES

1. `src/testing/fake-adapter.ts`:
   - `export interface FakeAdapterOptions<THandle = unknown>` (JSDoc on every member; every member
     optional):
     - `engine?: DatabaseEngine` (default `'fake'`), `contractVersion?: number` (default
       `DATABASE_ADAPTER_CONTRACT_VERSION`; set another value to test the refusal),
     - `handle?: THandle` (default a frozen `{ kind: 'fake-handle' }`),
     - `pool?: DatabasePoolOptions` (resolved with `validatePoolOptions` in the factory, so a bad
       budget throws where it is written), `adminMaxConnections?: number` (default 2),
     - `capabilities?: Partial<Omit<DatabaseCapabilities, 'engine' | 'contractVersion'>>`
       (shallow-merged over the defaults below),
     - `onOpen?: (context: DatabaseAdapterContext) => void` (hands the observer to the test),
     - `open?: () => Promise<void>` (a rejection makes `open` reject, for the boot-failure tests),
     - `ping?: (context: DatabaseReadContext) => Promise<void>`,
     - `classifyError?: (error: unknown) => DatabaseOutageReason | null`,
     - `poolFigures?: () => Pick<DatabasePoolSnapshot, 'application' | 'admin'>`,
     - `reads?: { storeSize?, datasets?, sessions?, adminAccess?, slowOperationSource?,
       serverVersion?, slowOperations?, section? }`, each a function with the parameters of the
       matching `IDatabaseAdminReader` method returning its promise (`serverVersion` resolves a
       string or `null`; `datasets` resolves `AdminReadOutcome<RawDatasets>`, so a test sets
       `isScanTruncated` either way),
     - `close?: (options: { deadlineMs: number }) => Promise<DatabaseCloseResult>`.
   - Defaults (frozen, deterministic): capabilities with every `commonReads` member `true`,
     `datasetKinds: ['table']`, `datasetNamespaceKind: 'schema'`, every `datasetFigures` member
     `true`, `datasetSortKeys: ['total_bytes', 'record_estimate']`, `sessionStates` = all five,
     `hasSessionClients: true`, `slowOperations: { source: 'fake_statements', isAggregated: true,
     sortKeys: ['total_time', 'mean_time', 'calls'], hasRecordCount: true, needsServerSetup: false
     }`, `sections`: one non-list section `<engine>.summary` and one list section `<engine>.items`.
     Default reads resolve `ok` with small fixed data of the declared shapes (a store size, two
     datasets with `isScanTruncated: false`, sessions with one entry per declared state and one
     client address, an admin access of `{ isSuperuser: false, canWrite: false }`, an available
     source, two slow operations with texts free of constants and `hasHiddenOperations: false`, and
     an empty object per section); the default `readServerVersion` resolves a fixed non-empty
     string, the same on every call.
   - Lifecycle (§6.6): states `created` → `open` → `closing` → `closed`. `open` runs `onOpen`,
     then `options.open`; a second `open` while open resolves without effect; `open` after `close`
     began rejects with `database.not_ready` `{ reason: 'closed' }`. `handle()`, `ping()` and every
     reader method check the state first (`'not_open'` / `'closed'`), then the `signal` (already
     aborted → reject with `signal.reason`, the script is not called), then the capability (a common
     read whose `commonReads` member is `false` resolves `{ status: 'not_supported' }`), then call
     the script. `readServerVersion` is not a common read and has no capability check.
     `readDatasets` returns at most `limit + 1` items of what the script gave, with its
     `isScanTruncated` unchanged;
     `readSessions` with `clientAddressLimit: 0` returns `byClient: null`; `readSection` with an id
     not declared rejects with `database.unknown_section` `{ section }`.
   - `describe()`: `{ engine, driver: { name: 'fake', version: null before open, '1' after },
     pool, adminMaxConnections, hasDedicatedAdminCredentials: false, isTlsEnabled: null }`. No
     field carries a host, a port, a user name, a password or a connection string.
   - `poolSnapshot()`: zeros (`waiting: 0`) in `created` and `closed`; the script's figures, or
     `limit` = budget with everything else `0`, in `open` and `closing`. Never throws.
   - `classifyError(error)`: wraps the script in `try`/`catch` and returns `null` on a throw or a
     value outside `DATABASE_OUTAGE_REASONS`; without a script returns `null` for everything.
   - `close(options)`: memoised; never rejects; a script that rejects or throws yields
     `{ isGraceful: false, destroyedConnections: 0 }`; on a never-opened adapter resolves
     `{ isGraceful: true, destroyedConnections: 0 }`; ends in `closed`.
   - `admin()` returns the same reader object on every call.
2. `src/testing/fake-adapter.spec.ts`: one `it` per behaviour above, including the full §6.6 state
   table, the eight hostile inputs of the Outage case of §16.2 against `classifyError`, the memoised
   `close`, the frozen and stable capabilities, the section prefix, the aborted signal, the
   `limit + 1` cut with `isScanTruncated` passed through either way, `readServerVersion` scripted
   with a string, with `null` and with a rejection, `clientAddressLimit: 0`, `onOpen` receiving the
   context, and a sentinel string placed in `options.handle` never appearing in `describe()`.

Constraints:
- `import { … } from '@bymax-one/nest-database'` only; never a relative path into `src/server/`
  (the lint rule of task 0.2 refuses it).
- No timer, no socket, no environment read, no logger.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export and member, no suppression comments.

Verification:
- `pnpm test src/testing/fake-adapter.spec.ts` — expected: all pass, 100% coverage of the file
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 2.5 to ✅ Done in `docs/tasks/phase-02-core-contract-errors-and-fake-adapter.md` (its
   block and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P2 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 2.5 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(2.5)`, without attribution trailers.
```

---

### Task 2.6 — Publish the core and `./testing` entry export lists

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 2.5
- **Owns**: no public name (the core and `./testing` export lists as far as phase 2 reaches)

#### Description

Export from `src/server/index.ts` every name phase 2 built plus the `./shared` re-exports §3.3
lists, export `createFakeAdapter` and `FakeAdapterOptions` from `src/testing/index.ts`, and pin both
runtime export lists and type export lists with tests.

#### Acceptance criteria

- [x] `src/server/index.ts` exports, as §3.3 writes them: `DatabaseException`,
      `DATABASE_ERROR_CODES`, `DATABASE_ERROR_MESSAGES`, `type DatabaseErrorCode`, the five constants,
      `validatePoolOptions`, the five option types, `type IDatabaseEvents`, the nine contract types,
      `type DatabaseOutageClassifier`, the seven `./shared` constants and the 24 `./shared` types of
      the core list (AC-05).
- [x] `src/server/index.spec.ts` asserts the sorted runtime export list equals the 16 runtime names
      now present (AC-05); the module, service and interceptor are added by the tasks that build
      them.
- [x] `src/testing/index.ts` exports `createFakeAdapter` and `type FakeAdapterOptions`;
      `src/testing/index.spec.ts` asserts the runtime list `['createFakeAdapter']` (AC-05).
- [x] Type tests import every type name of both entries by package specifier.
- [x] `pnpm build`, `pnpm check:exports`, `pnpm size` and `pnpm check:core-driver-free` pass; the
      built `./testing` bundle imports the core as an external specifier.
- [x] `pnpm mutation` on the phase's files reports a 100% score.

#### Files to create / modify

- ✎ `src/server/index.ts`, `src/server/index.spec.ts`
- ✎ `src/testing/index.ts`, `src/testing/index.spec.ts`
- ✚ `test/types/core-exports.types.ts`, `test/types/testing-exports.types.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 2 (core-contract-errors-and-fake-adapter) — Task 2.6 of 6 (LAST of this phase)

PRECONDITIONS
- Tasks 2.1–2.5 are ✅ Done: errors, constants, option and event types, the contract,
  `validatePoolOptions` and `createFakeAdapter` exist with tests.
- `src/server/index.ts` may already export the names task 2.5 needed.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.2 "Subpath Exports" (the paragraph on the dual-package
  hazard), §3.3 "Public API" (the Core and Testing lists, and the note "Public vs internal"),
  §26 "Acceptance Criteria" (Package and surface)
- `docs/plans/nest-database-plan.md` § Readings, rows G4, G8 and G10

TASK
Publish what phase 2 built through the core and `./testing` entries, exactly in the form §3.3
lists, and pin both surfaces with runtime and type tests.

DELIVERABLES

1. `src/server/index.ts`: export, with one statement per source file and no `export *`:
   - `DatabaseException` from `./errors/database.exception`;
   - `DATABASE_ERROR_CODES`, `DATABASE_ERROR_MESSAGES` and `type DatabaseErrorCode` from
     `./errors/database-error-codes`;
   - `BYMAX_DATABASE_OPTIONS`, `BYMAX_DATABASE_EVENTS`, `DATABASE_ADAPTER_CONTRACT_VERSION`,
     `DEFAULT_DATABASE_CONNECTION`, `MAX_DATABASE_CONNECTIONS` from `./bymax-database.constants`;
   - `validatePoolOptions` from `./config/validate-pool-options`;
   - the types `BymaxDatabaseModuleAsyncOptions`, `BymaxDatabaseModuleOptions`,
     `DatabaseConnectionOptions`, `DatabasePoolOptions`, `ResolvedDatabasePoolOptions`;
     `IDatabaseEvents`; `DatabaseAdapterContext`, `DatabaseAdapterDescription`,
     `DatabaseCapabilities`, `DatabaseCloseResult`, `DatabaseEngineSectionDescriptor`,
     `DatabaseReadContext`, `IDatabaseAdapter`, `IDatabaseAdapterObserver`, `IDatabaseAdminReader`;
     `DatabaseOutageClassifier`;
   - from `../shared`: the runtime constants `DATABASE_ACQUIRE_OUTCOMES`,
     `DATABASE_ADMIN_READ_NAMES`, `DATABASE_ADMIN_READ_OUTCOMES`, `DATABASE_ENGINES`,
     `DATABASE_EVENT_NAMES`, `DATABASE_OUTAGE_REASONS`, `DATABASE_POOL_EVENT_NAMES`, and the types
     `AdminAccess`, `AdminReadOutcome`, `DatabaseAcquireObservation`, `DatabaseAcquireOutcome`,
     `DatabaseAdminReadName`, `DatabaseAdminReadObservation`, `DatabaseAdminReadOutcome`,
     `DatabaseConnectionName`, `DatabaseEngine`, `DatabaseEventName`, `DatabaseOutageReason`,
     `DatabasePoolEventName`, `DatabasePoolFigures`, `DatabasePoolName`, `DatabasePoolSnapshot`,
     `DatabasePoolTally`, `DatabaseTallySnapshot`, `DatasetStats`, `OperationTextWithheldReason`,
     `SessionClientGroups`, `SessionsByState`, `SlowOperation`, `SlowOperationSourceState`,
     `StoreSize` — exactly the core list of §3.3, nothing more from `./shared`.
2. `src/server/index.spec.ts`: the expected sorted runtime list is the 16 names now exported
   (`BYMAX_DATABASE_EVENTS`, `BYMAX_DATABASE_OPTIONS`, `DATABASE_ACQUIRE_OUTCOMES`,
   `DATABASE_ADAPTER_CONTRACT_VERSION`, `DATABASE_ADMIN_READ_NAMES`,
   `DATABASE_ADMIN_READ_OUTCOMES`, `DATABASE_ENGINES`, `DATABASE_ERROR_CODES`,
   `DATABASE_ERROR_MESSAGES`, `DATABASE_EVENT_NAMES`, `DATABASE_OUTAGE_REASONS`,
   `DATABASE_POOL_EVENT_NAMES`, `DEFAULT_DATABASE_CONNECTION`, `DatabaseException`,
   `MAX_DATABASE_CONNECTIONS`, `validatePoolOptions`); a comment-free test name says the list is
   the published surface. Add one assertion that the core's `DATABASE_ENGINES` deep-equals the one
   from `@bymax-one/nest-database/shared`.
3. `src/testing/index.ts`: `export { createFakeAdapter } from './fake-adapter'` and
   `export type { FakeAdapterOptions } from './fake-adapter'` (roadmap G4: the type lives beside the
   factory; the entry exports the names §3.3 lists). `src/testing/index.spec.ts`: runtime list
   `['createFakeAdapter']`.
4. `test/types/core-exports.types.ts` and `test/types/testing-exports.types.ts`: import every type
   name by package specifier and use each in an alias.

Constraints:
- No internal helper is exported (`DATABASE_ERROR_STATUS`, `DatabaseExceptionDetails`,
  `DATABASE_EXCEPTION_DETAIL_KEYS` stay internal).
- The core imports `./shared` relatively (as §3.3 shows); `./testing` imports the core by
  specifier, and the build keeps it external.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, no suppression comments.

Verification:
- `pnpm test src/server/index.spec.ts src/testing/index.spec.ts` — expected: pass
- `pnpm test:types` — expected: 0 errors
- `pnpm build && pnpm check:exports && pnpm size && pnpm check:core-driver-free` — expected: pass;
  `grep -c "@bymax-one/nest-database" dist/testing/index.mjs` is at least 1
- `pnpm mutation` (incremental, covering the files of phase 2) — expected: 100% mutation score
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 2.6 to ✅ Done in `docs/tasks/phase-02-core-contract-errors-and-fake-adapter.md` (its
   block and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P2 row in `docs/plans/nest-database-plan.md` (status ✅ when all six tasks are done,
   `6/6`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 2.6 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(2.6)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 2.1 ✅ 2026-12-12 — DatabaseException, its fixed messages and statuses, and the details allowlist

- 2.2 ✅ 2026-12-12 — Tokens, limits, module option, event and classifier types, with a type test of the async factory

- 2.3 ✅ 2026-12-12 — The adapter contract of the specification, its supporting types and a type test pinning every member

- 2.4 ✅ 2026-12-12 — validatePoolOptions: defaults, bounds, min against max and unsupported options, never printing a value

- 2.5 ✅ 2026-12-12 — createFakeAdapter: scriptable in-memory adapter with the lifecycle, bounds and capability gate of the contract

- 2.6 ✅ 2026-12-12 — Core and testing export lists pinned by runtime and type tests; the testing bundle keeps the core external

<!-- entries will be added as tasks complete -->
