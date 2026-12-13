# Phase 14 — postgres-adapter-and-providers

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 4 / 4 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-13
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P14
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

Phases P4 and P11–P13 are merged. The core registers connections, opens them while its providers
are constructed, pings at boot, translates outages and closes in reverse order; `DatabaseService`
resolves handles. Under `src/postgres/` every building block of the adapter exists on its own: the
options and their validation, the `pg` double, the instrumented pool subclass that times every
acquisition, the outage classifier, the read envelope executor, every statement of §11 and every
reader and section function, and the two statement gates over all of them.

This phase assembles those parts into `postgresAdapter(options)`, a complete
`IDatabaseAdapter<Pool>` that loads `pg` only when it opens, and adds the typed providers through
which an application injects the `pg.Pool`. It completes the `./postgres` entry and proves the
adapter inside `BymaxDatabaseModule` on the double. No real server is used before P15.

---

## Rules-of-phase

1. `pg` is loaded when `open` runs, never at module load.
2. `close` never rejects and absorbs a pool the application already ended.
3. The library never sets `rejectUnauthorized: false`.
4. Every constructor and factory dependency is injected by explicit token; no `Scope.REQUEST`.
5. The core is imported by package specifier (`@bymax-one/nest-database`), never relatively.

---

## Reference docs

- `docs/technical_specification.md` §2.3, §2.4, §3.3, §6.1, §6.2, §6.3, §6.6, §6.7, §7.1, §7.2,
  §7.4, §7.5, §7.6, §7.7, §12.2, §14.5, §14.7, §14.9, §19.2
- `docs/plans/nest-database-plan.md` § Global conventions, § Readings (G14, G20, G49, G50)
- `CLAUDE.md` § Critical Rules 1, 4, 5 and 6
- `/bymax-workflow:standards` skill

---

## Task index

| ID   | Task                                                                           | Status  | Priority | Size | Depends on |
| ---- | ------------------------------------------------------------------------------ | ------- | -------- | ---- | ---------- |
| 14.1 | Implement `postgresAdapter`: lifecycle, handle, ping, describe, close          | ✅ Done | P0       | L    | 13.4, 4.4  |
| 14.2 | Declare the capabilities and assemble the reader                               | ✅ Done | P0       | S    | 14.1       |
| 14.3 | Implement the pool providers                                                   | ✅ Done | P0       | M    | 14.2       |
| 14.4 | Complete the `./postgres` entry and integrate it with the module on the double | ✅ Done | P0       | S    | 14.3       |

---

## Tasks

### Task 14.1 — Implement `postgresAdapter`: lifecycle, handle, ping, describe, close

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 13.4, 4.4
- **Owns**: `postgresAdapter`, `sql:PING`

#### Description

Write the factory of §7.1 and the adapter object it returns: the four lifecycle states of §6.6, the
lazy load of `pg` with `database.driver_missing`, the two pools of §2.4 built from the instrumented
subclass, the pool listeners, `handle`, the ping of §7.6, `poolSnapshot`, `describe` (§14.7),
`classifyError` and an idempotent, never-rejecting `close` with a deadline.

#### Acceptance criteria

- [x] `postgresAdapter(options)` validates and resolves its options (task 11.1) and opens nothing;
      importing `src/postgres/postgres-adapter.ts` does not load `pg`; `open` loads it and a missing
      driver rejects with `database.driver_missing`, `details.engine: 'postgres'`.
- [x] Every row of the state table of §6.6 holds: `handle`, `ping` and reader calls reject with
      `database.not_ready` (`reason: 'not_open'` before `open`, `'closed'` once `close` began);
      `poolSnapshot` is zeros (every figure `0`, `limit` included) before `open` and after
      `closed`, live in between; the adapter is single-use.
- [x] `handle()` returns the same `pg.Pool` object on every call, and that object is the application
      pool the adapter built and disposes (AC-19).
- [x] `ping` sends `SELECT 1` (`sql:PING`, asserted by text) on a client from `pool.connect`, races
      it against `timeoutMs` and the signal, releases the client on success, releases it with the
      destroy flag on the deadline or an abort, and releases at once a client that arrives late; the
      timeout rejection classifies as `timeout` (G49) (AC-32).
- [x] Pool events map `connect` → `connection_opened`, `remove` → `connection_closed`, `error` →
      `idle_error` for both pools; an idle-client error never becomes an unhandled `error` event
      (AC-22).
- [x] `describe()` carries no host, port, user, password, connection string or TLS key;
      `isTlsEnabled` follows §14.7; `driver.version` is `null` before `open`, and after `open` the
      installed driver's version read through `createRequire`, or `null` when the driver's exports
      hide its `package.json` (G50).
- [x] `close({ deadlineMs })` ends both pools, destroys what is still checked out at the deadline
      and reports the count, returns the first promise on a second call, resolves on an adapter
      never opened, absorbs a pool the application already ended, and never rejects.

#### Files to create / modify

- ✚ `src/postgres/postgres-adapter.ts`, `src/postgres/postgres-adapter.spec.ts`
- ✚ `src/postgres/sql/ping.sql.ts`
- ✚ `src/postgres/load-driver.ts`, `src/postgres/load-driver.spec.ts`
- ✎ `src/postgres/instrumented-pool.ts` (only to add checkout tracking and an idempotent `end` if
  task 11.2 did not)
- ✎ `src/postgres/postgres-outage.ts` (one added recognition: the adapter's own ping timeout)

#### Agent prompt (EN)

```
You are a senior Node.js and NestJS library engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0.

CURRENT PHASE: 14 (postgres-adapter-and-providers) — Task 14.1 of 4 (FIRST of this phase)

PRECONDITIONS
- Phases P4 and P11–P13 are merged; `pnpm verify` passes.
- In `src/postgres/`: `postgres-options.ts` (validation and resolution of
  `PostgresAdapterOptions`, the mapping onto `pg` pool options, the admin pool's options),
  `instrumented-pool.ts` (the `pg.Pool` subclass that times `connect` for both call forms and
  reports to an observer; built from the `Pool` class passed to it, so it can be created after `pg`
  is loaded), `postgres-outage.ts` (the classifier of §8.3), the `pg` double of task 11.2, the read
  envelope executor and every reader and section function.
- The core exports `DatabaseException`, `DATABASE_ERROR_CODES`, `DATABASE_ADAPTER_CONTRACT_VERSION`
  and the contract types from `@bymax-one/nest-database`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.1 "`IDatabaseAdapter`", §6.2 "Supporting Types",
  §6.6 "Lifecycle", §6.7 "What an Adapter May Not Do", §7.1 "Factory", §7.2
  "`PostgresAdapterOptions`" (the mapping table and the admin pool paragraph), §7.4 "The Handle and
  its Providers" (the last paragraph), §7.5 "Measuring Acquisition", §7.6 "Ping", §2.4 "Two Pools
  per Connection", §14.5 "Failover, Restart and Network Loss", §14.7 "TLS", §14.9 "Shutdown",
  §12.2 "Code Table" (`driver_missing`, `not_ready`)
- `docs/plans/nest-database-plan.md` § Readings: G14, G49 and G50

TASK
Assemble the PostgreSQL adapter object: lazy driver load, two instrumented pools, lifecycle states,
handle, ping, pool figures, description, classification and close. The capabilities and the reader
are wired by task 14.2; this task leaves `describeCapabilities` and `admin` to it (stub them only
if the type requires, and replace them there).

DELIVERABLES

1. `src/postgres/load-driver.ts`: `loadPg(): Promise<PgModule>` performs `await import('pg')`
   (the only place `pg` is loaded at run time; type imports from `pg` elsewhere are erased). A
   failure whose code is `ERR_MODULE_NOT_FOUND` or `MODULE_NOT_FOUND` for the specifier `pg` rejects
   with `new DatabaseException(DATABASE_ERROR_CODES.DRIVER_MISSING, { engine: 'postgres' },
   undefined, { cause })`; any other failure propagates unchanged. Also resolve the driver's
   version from the installed driver's `package.json` through a documented Node.js resolution path
   (`node:module` `createRequire`); read the installed `pg` 8.23 `exports` map first, and when it
   does not expose `./package.json`, report `version: null` rather than reading a private path
   (roadmap reading G50: the specification names the field, not its source). Handle the ESM
   default-export shape of `pg` (read it from the installed package). `load-driver.spec.ts` covers
   the missing driver, another failure and the version with `jest.mock`.

2. `src/postgres/sql/ping.sql.ts`: `PING = 'SELECT 1'` with JSDoc, in the convention of the other
   constants; asserted by text in the adapter's spec.

3. `src/postgres/postgres-adapter.ts`: `export function postgresAdapter(options:
   PostgresAdapterOptions): IDatabaseAdapter<Pool>` with the JSDoc of §7.1. The returned object:
   - `engine: 'postgres'`, `contractVersion: DATABASE_ADAPTER_CONTRACT_VERSION`.
   - State machine `created → open → closing → closed` (§6.6). `open(context)` is called once: it
     loads `pg`, builds the application pool (resolved neutral budget mapped as in §7.2, `maxUses`,
     keep-alive, the server-side timeouts as startup options, `queryTimeoutMs`, `applicationName`)
     and the admin pool (`max: admin.maxConnections`, `min: 0`, `idleTimeoutMillis: 10000`,
     `connectionTimeoutMillis: 30000`, `application_name` = `applicationName + ':admin'` or
     `nest-database:admin`, the admin credentials or the connection's own), both from the
     instrumented subclass with `context.observer`, and attaches the listeners: `connect` →
     `observer.event({ pool, event: 'connection_opened' })`, `remove` → `connection_closed`,
     `error` → `idle_error` with the error (never rethrown, so a restart never raises an unhandled
     `error`). It opens no socket. `ssl` is passed as given; never add `rejectUnauthorized: false`.
   - `handle()`: the application pool, same object every call; `DatabaseException(NOT_READY,
     { reason: 'not_open' })` in `created`, `{ reason: 'closed' }` in `closing` and `closed`.
   - `ping(context)`: in `open` only (else `not_ready` as above). `pool.connect()`, then `PING` on
     the client, raced against `context.timeoutMs` and `context.signal`. Success → `release()`.
     Deadline or abort → reject with an adapter-owned `PostgresPingTimeoutError` (internal class)
     and `release(true)` the client if it arrived, or release it with the destroy flag as soon as it
     arrives. Connect or query failure → reject with the driver's own error, the client released
     with the destroy flag when it exists. Nothing is read from the result. The ping timeout must
     classify: add to `postgres-outage.ts` one recognition, `error instanceof PostgresPingTimeoutError`
     → `'timeout'`, with a test (§5.3 promises `database.unavailable` for a ping that times out; §7.6
     says "a timeout error" without naming one — roadmap reading G49).
   - `poolSnapshot()`: zeros in `created` and `closed`, every figure of both pools `0`, `limit`
     included (§6.6);
     live in `open` and `closing` from the public counters (§7.5 figure table: `limit` = resolved
     `max`, `open` = `totalCount`, `idle` = `idleCount`, `inUse` = `totalCount - idleCount`,
     `waiting` = `waitingCount`), for both pools. Read the exact shape of
     `Omit<DatabasePoolSnapshot, 'connection'>` from `@bymax-one/nest-database`.
   - `classifyError`: the classifier of `postgres-outage.ts`; never throws.
   - `describe()`: `{ engine, driver: { name: 'pg', version }, pool: <resolved neutral options>,
     adminMaxConnections, hasDedicatedAdminCredentials, isTlsEnabled }`; `isTlsEnabled` is `true`
     for `ssl: true` or an object, `false` for `false`, `null` when absent (§14.7);
     `hasDedicatedAdminCredentials` is `true` when `admin.connectionString` or `admin.user` was
     given. Callable in every state; never throws.
   - `close({ deadlineMs })`: the first call stores and returns its promise; later calls return the
     same promise. In `created`, resolve `{ isGraceful: true, destroyedConnections: 0 }` and move to
     `closed`. Otherwise move to `closing`, end both pools, and when `deadlineMs` elapses first,
     destroy every client still checked out (count them) and resolve
     `{ isGraceful: false, destroyedConnections: n }`; then `closed`. Never reject: an `end` that
     rejects because the application already ended the pool is absorbed (§7.4, §14.9). To count and
     destroy checked-out clients without a private driver field, the instrumented subclass tracks
     the clients its `connect` handed out until they are released or end, and overrides the
     documented `end` method so a second call returns the first promise; add both there, with
     tests, if task 11.2 did not. Destroy a client through its documented API (read the installed
     `pg` documentation and source for the method; never a private field).
   - The reader (`admin()`) and `describeCapabilities()` are completed by task 14.2.

4. `src/postgres/postgres-adapter.spec.ts` on the `pg` double (mock `pg` with the double): factory
   validates and opens nothing; `pg` not loaded until `open`; `driver_missing`; every row of the
   §6.6 table; same handle object; pool options of both pools as passed to the double; listeners
   and observer calls; ping success, connect failure, query failure, deadline, abort, late client;
   `describe()` in each state and each `ssl` form with a sentinel password, connection string,
   host and TLS key that must appear nowhere in its JSON; close in each state, close twice, close
   past the deadline with one held client, close after the application ended the pool.

Constraints:
- No logger, no environment read, no private driver field (§6.7).
- `pg` is imported at run time only in `load-driver.ts`; type-only imports elsewhere.
- Every rejection is a `DatabaseException` from the catalog or the driver's own error; no new code.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres` — expected: all pass, coverage 100% on the touched files
- `pnpm build && pnpm check:core-driver-free` — expected: pass (the core entries still load without
  `pg`)
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 14.1 to ✅ Done in `docs/tasks/phase-14-postgres-adapter-and-providers.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P14 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 14.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(14.1)`, without attribution trailers.
```

---

### Task 14.2 — Declare the capabilities and assemble the reader

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 14.1
- **Owns**: no public name (the capabilities object of §7.7 and the assembled `IDatabaseAdminReader`)

#### Description

Give the adapter its static capabilities exactly as the table of §7.7 states them and one reader
object implementing every member of `IDatabaseAdminReader` on the admin pool, routing
`readSection` to the four section readers.

#### Acceptance criteria

- [x] `describeCapabilities()` returns the frozen value of §7.7 field by field, the same object on
      every call and in every state, with `sections` equal to the four descriptors of task 13.3.
- [x] `admin()` returns the same reader object on every call; each member delegates to the function
      of tasks 12.1–13.3 with the admin pool and the read context, and rejects with
      `database.not_ready` outside the `open` state.
- [x] `readSection` dispatches on the four ids; an id outside them (which the service has already
      refused) rejects with `database.admin_read_failed` and never reaches a statement.
- [x] No reader member touches the application pool: a test holds every application connection of
      the double and every read still resolves.

#### Files to create / modify

- ✚ `src/postgres/postgres-capabilities.ts`, `src/postgres/postgres-capabilities.spec.ts`
- ✚ `src/postgres/postgres-admin-reader.ts` (assemble the reader object),
  `src/postgres/postgres-admin-reader.spec.ts`
- ✎ `src/postgres/postgres-adapter.ts`, `src/postgres/postgres-adapter.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0.

CURRENT PHASE: 14 (postgres-adapter-and-providers) — Task 14.2 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 14.1 is ✅ Done: `postgresAdapter` exists in `src/postgres/postgres-adapter.ts` with its
  lifecycle, handle, ping, describe and close.
- The reader functions exist under `src/postgres/reads/`: `readStoreSize`,
  `readDatasets`, `readSessions`, `readAdminAccess` (tasks 12.2–12.4), `readSlowOperationSource`,
  `readSlowOperations` (task 13.2), and `readServerVersion` and the four section readers
  `readVacuumSection`, `readBufferCacheSection`, `readDatabaseActivitySection` and
  `readServerSection` (task 13.3); `POSTGRES_SECTION_DESCRIPTORS` is in
  `src/postgres/sections/section-keys.ts`. No file assembles them yet: this task creates
  `src/postgres/postgres-admin-reader.ts`. Locate them with
  `grep -rn "export .*function read\|POSTGRES_SECTION_DESCRIPTORS" src/postgres`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.3 "Capabilities", §6.4 "`IDatabaseAdminReader`",
  §6.7 "What an Adapter May Not Do" (rules 3, 5 and 7), §7.7 "Capabilities", §10.6
  "Engine-specific Sections" (bullets), §2.4 "Two Pools per Connection"

TASK
Declare the static PostgreSQL capabilities and wire one `IDatabaseAdminReader` object into the
adapter.

DELIVERABLES

1. `src/postgres/postgres-capabilities.ts`: `POSTGRES_CAPABILITIES: DatabaseCapabilities`, deeply
   frozen, exactly §7.7: `engine: 'postgres'`; `contractVersion:
   DATABASE_ADAPTER_CONTRACT_VERSION`; `commonReads` all five `true`; `datasetKinds: ['table']`;
   `datasetNamespaceKind: 'schema'`; `datasetFigures` `dataBytes`, `indexBytes`, `recordEstimate`
   all `true`; `datasetSortKeys: ['total_bytes', 'record_estimate']`; `sessionStates: ['active',
   'idle', 'idle_in_transaction', 'other', 'unknown']`; `hasSessionClients: true`;
   `slowOperations: { source: 'pg_stat_statements', isAggregated: true, sortKeys: ['total_time',
   'mean_time', 'calls'], hasRecordCount: true, needsServerSetup: true }`; `sections:
   POSTGRES_SECTION_DESCRIPTORS`. Internal to `./postgres`. Its spec asserts every field and that
   the object is frozen at every depth.

2. The reader object (in `src/postgres/postgres-admin-reader.ts`): a factory
   `createPostgresAdminReader(getAdminPool, assertOpen)` returning an object with the eight members
   of §6.4, each first asserting the `open` state (`database.not_ready` with the reason of §6.6),
   then delegating with the admin pool and the context. `readSection(sectionId, params, context)`
   switches on the four ids of `POSTGRES_SECTIONS`; any other id rejects with
   `new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)` without a statement and without
   echoing the id in a message. A non-list section ignores `params.limit` (the service refuses a
   `limit` on it before the call, roadmap reading G12).

3. `src/postgres/postgres-adapter.ts`: `describeCapabilities()` returns `POSTGRES_CAPABILITIES`
   (callable in any state, never throws); `admin()` returns the one reader object created with the
   adapter. Spec additions: same capabilities object before `open` and after `close`; same reader
   object on every call; each reader member before `open`, while open (delegation, admin pool
   passed) and after `close`; every read resolves while every application connection of the
   double is held; `readSection` with an unknown id sends no statement.

Constraints:
- Capabilities are static: no connection, no server state (§6.3).
- Reader members use the admin pool only (§6.7 rule 5).
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres` — expected: all pass
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 14.2 to ✅ Done in `docs/tasks/phase-14-postgres-adapter-and-providers.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P14 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 14.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(14.2)`, without attribution trailers.
```

---

### Task 14.3 — Implement the pool providers

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 14.2
- **Owns**: `getPostgresPoolToken`, `providePostgresPool`, `InjectPostgresPool`, `Pool`, `PoolClient`

#### Description

Write the three helpers of §7.4 that make a connection's `pg.Pool` injectable by a typed token,
resolved through `DatabaseService.handle(name)` after verifying the connection's engine, and
re-export the `Pool` and `PoolClient` types of `pg`.

#### Acceptance criteria

- [x] `getPostgresPoolToken(name?)` returns one `Symbol` per name (default `'default'`), the same
      symbol on every call, never a string and never a `Symbol.for` registry entry.
- [x] `providePostgresPool(name?)` is a `FactoryProvider<Pool>` with `provide` equal to that token
      and `inject: [DatabaseService]` by explicit token; it resolves `DatabaseService.handle(name)`
      and returns the adapter's own pool object (AC-19).
- [x] Against a connection whose engine is not `postgres` the provider fails the boot with
      `database.invalid_options`; against an unknown name it fails with
      `database.connection_not_found`; neither error carries a host, a URL or a credential.
- [x] `InjectPostgresPool(name?)` equals `Inject(getPostgresPoolToken(name))` and injects the same
      object in a Nest test module.
- [x] `Pool` and `PoolClient` are re-exported as types from `pg` only (no runtime import).

#### Files to create / modify

- ✚ `src/postgres/providers.ts`, `src/postgres/providers.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0.

CURRENT PHASE: 14 (postgres-adapter-and-providers) — Task 14.3 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Tasks 14.1 and 14.2 are ✅ Done: `postgresAdapter` is a complete `IDatabaseAdapter<Pool>`.
- `@bymax-one/nest-database` exports `BymaxDatabaseModule`, `DatabaseService` (with `handle`,
  `engineOf`), `DatabaseException` and `DATABASE_ERROR_CODES`; `@bymax-one/nest-database/testing`
  exports `createFakeAdapter`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §7.4 "The Handle and its Providers", §5.3 "Critical
  Signatures" (`handle`, `engineOf`), §2.3 "Connection Lifecycle" (step 2), §2.5 "Multiple Named
  Connections", §12.1 "`DatabaseException`" (the details allowlist), §24.2 "Handing the Pool to an
  ORM"
- `CLAUDE.md` § Critical Rules 6

TASK
Implement `getPostgresPoolToken`, `providePostgresPool` and `InjectPostgresPool` in
`src/postgres/providers.ts` and re-export the `pg` types `Pool` and `PoolClient`.

DELIVERABLES

1. `src/postgres/providers.ts` (JSDoc on each export, copied from §7.4 and completed):
   - A module-level `Map<string, symbol>`; `getPostgresPoolToken(name = 'default')` returns the
     stored symbol or creates, once, a `Symbol` whose description is
     `BYMAX_DATABASE_POSTGRES_POOL:<name>`. The name is
     not validated here (the registry already validated registered names); an unregistered name
     fails when the provider resolves.
   - `providePostgresPool(name = 'default'): FactoryProvider<Pool>` returning
     `{ provide: getPostgresPoolToken(name), inject: [DatabaseService], useFactory }` where
     `useFactory(database: DatabaseService)` checks `database.engineOf(name)` (which throws
     `database.connection_not_found` for an unknown name) and, when it is not `'postgres'`, throws
     `new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, { connection: name, engine })`;
     otherwise returns `database.handle<Pool>(name)`.
   - `InjectPostgresPool(name?)`: `return Inject(getPostgresPoolToken(name))`.
   - `export type { Pool, PoolClient } from 'pg'`.
   - `DatabaseService` is imported from `@bymax-one/nest-database` by package specifier.
2. `src/postgres/providers.spec.ts`:
   - Token identity per name, default name, two names give two symbols, the symbol is not
     `Symbol.for`.
   - In `Test.createTestingModule` with `BymaxDatabaseModule.forRoot` over `createFakeAdapter`
     configured as engine `postgres` with a sentinel handle object: a class with
     `@InjectPostgresPool()` receives that exact object; with two connections the named token
     receives its own object.
   - A fake adapter of another engine: compiling the module rejects with
     `database.invalid_options`, `details` `{ connection, engine }` only.
   - An unknown name: compiling rejects with `database.connection_not_found`.

Constraints:
- Explicit `inject` token; no `Scope.REQUEST`; no string token.
- `pg` appears in this file in a type-only export.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres/providers.spec.ts` — expected: all pass
- `pnpm build && pnpm check:core-driver-free` — expected: pass
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 14.3 to ✅ Done in `docs/tasks/phase-14-postgres-adapter-and-providers.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P14 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 14.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(14.3)`, without attribution trailers.
```

---

### Task 14.4 — Complete the `./postgres` entry and integrate it with the module on the double

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 14.3
- **Owns**: no public name (the `./postgres` export list, its type tests and the module integration test)

#### Description

Make `src/postgres/index.ts` export exactly the PostgreSQL list of §3.3, prove the list at run time
and at the type level, and run the adapter inside `BymaxDatabaseModule` on the `pg` double from boot
ping to shutdown.

#### Acceptance criteria

- [x] `src/postgres/index.ts` exports exactly `postgresAdapter`, `parsePoolParametersFromUrl`,
      `getPostgresPoolToken`, `InjectPostgresPool`, `providePostgresPool`, `POSTGRES_SECTIONS` and
      the types `PostgresAdapterOptions`, `PostgresAdminOptions`, `PostgresAdminRole`,
      `PostgresBufferCacheSection`, `PostgresDatabaseActivitySection`, `PostgresServerSection`,
      `PostgresVacuumEntry`, `PostgresVacuumSection`, `Pool`, `PoolClient`, each with JSDoc (AC-05).
- [x] `src/postgres/index.spec.ts` asserts the runtime export list equals the six runtime names;
      `test/types/postgres.typetest.ts` asserts each type export and that
      `admin.getEngineSection(POSTGRES_SECTIONS.vacuum, …)` is typed
      `AdminReadEnvelope<PostgresVacuumSection>` (AC-05).
- [x] An integration test on the double boots `BymaxDatabaseModule.forRoot` with `postgresAdapter`,
      pings at `OnModuleInit`, injects the pool through `providePostgresPool`, reads the pool
      snapshot and the tally, and closes the pools at `OnApplicationShutdown`.
- [x] `pnpm build`, `pnpm check:exports`, `pnpm size` and `pnpm check:core-driver-free` pass, and
      `pnpm mutation` on the files of this phase reaches 100% before the phase pull request.

#### Files to create / modify

- ✎ `src/postgres/index.ts`, `src/postgres/index.spec.ts`
- ✚ `test/types/postgres.typetest.ts`
- ✚ `src/postgres/postgres-module.integration.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0.

CURRENT PHASE: 14 (postgres-adapter-and-providers) — Task 14.4 of 4 (LAST of this phase)

PRECONDITIONS
- Tasks 14.1–14.3 are ✅ Done.
- `src/postgres/index.ts` and `src/postgres/index.spec.ts` exist from the scaffold (an empty export
  list); `tsconfig.typetest.json` compiles `test/types/**/*.ts`.
- `src/postgres/sections/index.ts` exports `POSTGRES_SECTIONS` and the section types (task 13.3);
  `src/postgres/postgres-options.ts` exports `parsePoolParametersFromUrl` and the option types.
- `@bymax-one/nest-database/admin` exports `DatabaseAdminService` and `AdminReadEnvelope` (phase
  P8, an ancestor of this phase through P13); the type test imports them from there.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.3 "Public API" (the PostgreSQL block), §10.6
  "Engine-specific Sections" (the typed example), §2.3 "Connection Lifecycle", §18.1 "Gates"
  (Documentation, `check:exports`, `size`, `check:core-driver-free`), §26 "Acceptance Criteria"
  (Package and surface)

TASK
Publish the `./postgres` entry exactly as §3.3 lists it and prove the adapter end to end inside the
core module on the `pg` double.

DELIVERABLES

1. `src/postgres/index.ts`: the export block of §3.3 for PostgreSQL, verbatim in substance
   (`postgresAdapter` from `./postgres-adapter`, `parsePoolParametersFromUrl` and the two option
   types from `./postgres-options`, the three provider helpers from `./providers`,
   `POSTGRES_SECTIONS` and the six section types from `./sections`, `Pool` and `PoolClient` as types
   from `pg`). Nothing else: no internal helper, statement, capability or remedy constant.
2. `src/postgres/index.spec.ts`: the expected runtime list is `getPostgresPoolToken`,
   `InjectPostgresPool`, `parsePoolParametersFromUrl`, `postgresAdapter`, `POSTGRES_SECTIONS`,
   `providePostgresPool`; importing the entry does not load `pg` (assert with a `jest.mock` factory
   that records whether it ran).
3. `test/types/postgres.typetest.ts`: compile-time assertions that each type export exists with the
   shape of §7.2 and §11.6, that `postgresAdapter` returns `IDatabaseAdapter<Pool>`, and that
   `DatabaseAdminService.getEngineSection(POSTGRES_SECTIONS.vacuum, { limit: 20 })` resolves
   `AdminReadEnvelope<PostgresVacuumSection>` (and likewise for the other three keys).
4. `src/postgres/postgres-module.integration.spec.ts`: with `pg` mocked by the double,
   `Test.createTestingModule` imports `BymaxDatabaseModule.forRoot({ connections: [{ adapter:
   postgresAdapter({ host: 'db.invalid', password: 'sentinel', … }) }] })` and a provider list with
   `providePostgresPool()`; assert the boot ping ran on the application pool, the injected object is
   the adapter's pool, `DatabaseService.poolSnapshot()` and `tallySnapshot()` reflect the double's
   counters and the observer's events, and `app.close()` ends both pools once. A second case
   registers two named connections and asserts reverse close order.
5. Before opening the phase pull request, run `pnpm mutation` (incremental) on the files this phase
   touched and kill every surviving mutant with a test.

Constraints:
- Nothing beyond §3.3 is exported; every export carries JSDoc.
- The integration test opens no socket.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres && pnpm test:types` — expected: all pass
- `pnpm build && pnpm check:exports && pnpm size && pnpm check:core-driver-free` — expected: pass
- `pnpm mutation` — expected: 100% on the files of this phase
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 14.4 to ✅ Done in `docs/tasks/phase-14-postgres-adapter-and-providers.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P14 row in `docs/plans/nest-database-plan.md` (status ✅ when all four tasks are done,
   `4/4`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 14.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(14.4)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 14.1 ✅ 2026-12-13 — postgresAdapter: lazy driver load, two instrumented pools, handle, ping of SELECT 1 with an adapter-owned timeout, describe without secrets and an idempotent close that destroys what is held at the deadline; the pool double now waits for held clients at end

- 14.2 ✅ 2026-12-13 — the frozen capabilities of section 7.7 and the reader that delegates each member to its read on the admin pool and dispatches the four sections

- 14.3 ✅ 2026-12-13 — getPostgresPoolToken, providePostgresPool and InjectPostgresPool resolve the adapter's own pool through DatabaseService and refuse a connection of another engine

- 14.4 ✅ 2026-12-13 — the entry exports the six runtime names and the pool and section types; the adapter boots inside BymaxDatabaseModule on the double, pings at init, injects its pool and closes both pools in reverse order

<!-- entries will be added as tasks complete -->
