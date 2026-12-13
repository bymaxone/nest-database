# Phase 11 — postgres-options-pools-and-classifier

> **Status**: 🔄 In Progress &nbsp;·&nbsp; **Progress**: 4 / 4 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-13
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P11
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

The core is complete and tested on the fake adapter: `validatePoolOptions`, `DatabaseException`,
`DATABASE_ERROR_CODES`, the contract types (`IDatabaseAdapter`, `IDatabaseAdapterObserver`,
`DatabaseReadContext`, `DatabasePoolFigures`) and the closed sets are exported from
`@bymax-one/nest-database`. `src/postgres/index.ts` exists and exports nothing; `pg` is not yet a
dev dependency.

This phase lays the PostgreSQL adapter's foundation without touching a server: the adapter's
options and their validation (§7.2, §7.3), the mapping of the neutral pool budget onto `pg`, the
URL helper, a hand-written double of the two `pg` classes the adapter touches, the `pg.Pool`
subclass that times every acquisition (§7.5), the outage classifier of §8.3, and the two statement
gates of §10.7 and §18.1 that every SQL constant of the next phases must pass. The factory, the
statements and the readers come in P12 to P14.

---

## Rules-of-phase

1. `pg` is imported only under `src/postgres/`, and in this phase only as a type: the driver is
   loaded at `open`, never at module load (§7.1).
2. A driver message is matched by equality, never by substring (§8.3).
3. No private driver field is read: counts come from `totalCount`, `idleCount`, `waitingCount`
   (§6.7 rule 10, §15.2).
4. A driver fact used in code is confirmed in the installed driver's source or typings and cited in
   the pull request (U3, U4).
5. An option value never appears in an error's `details` or message; `details.option` names the
   path.

---

## Reference docs

- `docs/technical_specification.md` §4.1, §6.2, §6.7, §7.1, §7.2, §7.3, §7.5, §8.2, §8.3, §10.7,
  §11, §11.1, §11.3, §11.5, §12.1, §12.2, §13.2, §14.7, §15.2, §18.1, §18.2, §23.1 (R4, R5), §25.3
  (U3, U4)
- `docs/plans/nest-database-plan.md` § P11, § Readings (G19, G43)
- `CLAUDE.md` § Critical Rules 3, 4 and 5
- `/bymax-workflow:standards` skill

---

## Task index

| ID   | Task                                                                             | Status  | Priority | Size | Depends on |
| ---- | -------------------------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 11.1 | Implement the adapter options, their validation and `parsePoolParametersFromUrl` | ✅ Done | P0       | M    | 2.6        |
| 11.2 | Write the `pg` double and the instrumented pool                                  | ✅ Done | P0       | L    | 11.1       |
| 11.3 | Implement the PostgreSQL outage classifier                                       | ✅ Done | P0       | M    | 11.1       |
| 11.4 | Write the `check:sql-static` and `check:admin-readonly` gates                    | ✅ Done | P0       | M    | 11.2       |

---

## Tasks

### Task 11.1 — Implement the adapter options, their validation and `parsePoolParametersFromUrl`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 2.6
- **Owns**: `PostgresAdapterOptions`, `PostgresAdminOptions`, `parsePoolParametersFromUrl`,
  `opt:postgres.connectionString`, `opt:postgres.host`, `opt:postgres.port`, `opt:postgres.user`,
  `opt:postgres.password`, `opt:postgres.database`, `opt:postgres.ssl`,
  `opt:postgres.applicationName`, `opt:postgres.pool`, `opt:postgres.maxUses`,
  `opt:postgres.keepAlive`, `opt:postgres.keepAliveInitialDelayMs`,
  `opt:postgres.statementTimeoutMs`, `opt:postgres.lockTimeoutMs`,
  `opt:postgres.idleInTransactionSessionTimeoutMs`, `opt:postgres.queryTimeoutMs`,
  `opt:postgres.admin`, `opt:postgres.admin.connectionString`, `opt:postgres.admin.user`,
  `opt:postgres.admin.password`, `opt:postgres.admin.maxConnections`

#### Description

Define `PostgresAdapterOptions` and `PostgresAdminOptions` exactly as §7.2, validate them as §7.3
states, resolve them into the two `pg` pool configurations (application and admin) with the mapping
table of §7.2, and implement `parsePoolParametersFromUrl`.

#### Acceptance criteria

- [x] Both interfaces are copied from §7.2 with their JSDoc; `pg` and `@types/pg` are dev
      dependencies and `pg` is imported as a type only.
- [x] Every rule of §7.3 throws `DatabaseException` `database.invalid_options` with
      `details.option` naming the path and `details.rule` a fixed sentence, and never the value;
      each rule has a test on each side of its bound, and `acquireTimeoutMs: 0` is refused (AC-18).
- [x] The pool budget is validated by the core's `validatePoolOptions`, not re-implemented.
- [x] The application configuration maps the neutral budget onto `pg` as the table of §7.2 states
      (`maxLifetimeMs` rounded up to whole seconds); the admin configuration has
      `max: admin.maxConnections`, `min: 0`, `idleTimeoutMillis: 10000`,
      `connectionTimeoutMillis: 30000` and `application_name` `<applicationName>:admin` or
      `nest-database:admin`.
- [x] `isTlsEnabled` follows §14.7 and `hasDedicatedAdminCredentials` is true exactly when the
      admin pool has credentials of its own.
- [x] `parsePoolParametersFromUrl` maps `connection_limit`, `pool_timeout`, `pool_min` and
      `pool_idle_timeout`, accepts only a run of decimal digits within the bounds of §4.1 after
      converting the two timeouts from seconds (G19), ignores anything else, and never throws.

#### Files to create / modify

- ✚ `src/postgres/postgres-options.ts`
- ✚ `src/postgres/postgres-options.spec.ts`
- ✎ `package.json` — dev dependencies `pg@^8.23.0`, `@types/pg`
- ✎ `pnpm-lock.yaml`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 11 (postgres-options-pools-and-classifier) — Task 11.1 of 4 (FIRST of this phase)

PRECONDITIONS
- Phases 0 to 10 are merged. `@bymax-one/nest-database` exports `DatabaseException`,
  `DATABASE_ERROR_CODES`, `validatePoolOptions`, `DatabasePoolOptions` and
  `ResolvedDatabasePoolOptions`.
- `src/postgres/index.ts` exists and exports nothing. `pg` is not installed.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §4.1 "`BymaxDatabaseModuleOptions` interface" (the
  `DatabasePoolOptions` bounds), §7.1 "Factory", §7.2 "`PostgresAdapterOptions`", §7.3
  "Validation", §12.1 "`DatabaseException`" (the `details` allowlist), §14.7 "TLS", §14.8 "A Pooler
  in Transaction Mode (PgBouncer)" (the startup-parameter row)
- `docs/plans/nest-database-plan.md` § Readings, row G19
- The JSDoc of `validatePoolOptions` in `src/server/config/validate-pool-options.ts`

TASK
Write the PostgreSQL adapter's option types, their validation, their resolution into two `pg` pool
configurations, and the URL helper. Open nothing; load no driver.

DELIVERABLES

1. `package.json`, `pnpm-lock.yaml`: `pnpm add -D pg@^8.23.0 @types/pg`. Read the installed
   `@types/pg` (and `pg`'s own `lib/defaults.js`, `lib/connection-parameters.js` and
   `node_modules/pg-pool/index.js`) to confirm the exact configuration keys used below; cite the
   file of each in the pull request.

2. `src/postgres/postgres-options.ts`:
   - `PostgresAdapterOptions` and `PostgresAdminOptions` copied from §7.2 with every JSDoc line,
     importing `ConnectionOptions as TlsConnectionOptions` from `node:tls` as a type and
     `DatabasePoolOptions` as a type from `@bymax-one/nest-database`.
   - `validatePostgresOptions(options: PostgresAdapterOptions): void` — throws
     `new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, { option, rule })` when:
     neither `connectionString` nor `host` is given (`option: 'connectionString'`);
     `connectionString` does not parse as a URL with scheme `postgres:` or `postgresql:` (parse
     with the WHATWG `URL`; `details` says `connectionString` is invalid and never repeats it);
     `admin.connectionString` fails the same rule (`option: 'admin.connectionString'`);
     a `pool` field fails `validatePoolOptions` (call the core function and let its exception
     carry the path; prefix `pool.` if its signature takes a path prefix); `pool.acquireTimeoutMs`
     is `0`; any of `keepAliveInitialDelayMs`, `statementTimeoutMs`, `lockTimeoutMs`,
     `idleInTransactionSessionTimeoutMs`, `queryTimeoutMs` is negative, not an integer, or above
     2147483647; `admin.maxConnections` is not an integer from 1 to 5; `maxUses` is not an integer
     from 1; `admin.user` is given without `admin.password` or the reverse while no
     `admin.connectionString` is given. `port`, `ssl` and `password` shapes are left to the driver.
     Each rule's sentence is a module constant; no message interpolates a value.
   - `resolvePostgresOptions(options)` (calls `validatePostgresOptions` first) returning a frozen
     `ResolvedPostgresOptions` with:
     - `pool: ResolvedDatabasePoolOptions` — the library defaults of §4.1 applied
       (max 10, min 0, acquireTimeoutMs 10000, idleTimeoutMs 10000, maxLifetimeMs 0).
     - `application: PoolConfig` (type from `pg`): identity (`connectionString` or `host`, `port`,
       `user`, `password`, `database`), `ssl` only when given, `application_name` only when given,
       `max`, `min`, `connectionTimeoutMillis` from `acquireTimeoutMs`, `idleTimeoutMillis`,
       `maxLifetimeSeconds` = `Math.ceil(maxLifetimeMs / 1000)`, `maxUses` only when given,
       `keepAlive` (default true), `keepAliveInitialDelayMillis` (default 10000), and the
       server-side and client-side timeouts (`statement_timeout`, `lock_timeout`,
       `idle_in_transaction_session_timeout`, `query_timeout`) only when given.
     - `admin: PoolConfig`: `max: admin.maxConnections ?? 2`, `min: 0`, `idleTimeoutMillis: 10000`,
       `connectionTimeoutMillis: 30000`, `application_name` = `${applicationName}:admin` or
       `nest-database:admin`, the same `ssl`, `keepAlive` and `keepAliveInitialDelayMillis` as the
       application pool, none of the application pool's statement or query timeouts (the read
       envelope sets its own, §11.1). Credentials: when `admin.connectionString` is given it
       replaces the connection's identity; otherwise the connection's identity with `admin.user` and
       `admin.password` overriding when given.
     - `adminMaxConnections`, `hasDedicatedAdminCredentials` (true when `admin.connectionString` or
       `admin.user` is given), `isTlsEnabled` (`true` for `ssl: true` or an object, `false` for
       `false`, `null` when absent — §14.7), and `applicationName` (or `null`).
     `ResolvedPostgresOptions` is internal (not exported from the entry).
   - `parsePoolParametersFromUrl(connectionString: string): DatabasePoolOptions` — exported, with
     JSDoc copied from §7.2 plus the units (G19). Parse with `URL`; an unparseable string returns
     `{}`. For each of `connection_limit` → `max` (1 to 1000), `pool_min` → `min` (0 to 1000),
     `pool_timeout` → `acquireTimeoutMs` (seconds × 1000, then 100 to 2147483647),
     `pool_idle_timeout` → `idleTimeoutMs` (seconds × 1000, then 0 to 2147483647): accept the
     value only when it matches `^[0-9]+$` and the converted number is within the bound; ignore
     anything else silently. Never throw and never echo the URL.

3. `src/postgres/postgres-options.spec.ts`: one test on each side of every bound of §7.3; a test that
   the thrown exception's `details` and message contain neither a planted sentinel password nor a
   sentinel host nor the connection string; the full mapping table of §7.2 including
   `maxLifetimeMs: 1` → `maxLifetimeSeconds: 1` and `0` → `0`; both admin credential routes and the
   default application name; `isTlsEnabled` for true, false, an object and absent; every
   `parsePoolParametersFromUrl` case (each parameter accepted, a sign, a decimal point, an empty
   value, a value out of bounds, an unknown parameter, an unparseable URL, a URL with no query).

Constraints:
- `import type` only from `pg`; the module must load without `pg` installed.
- `details` keys from the allowlist of §12.1 only (`option`, `rule`).
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres/postgres-options.spec.ts` — expected: passes
- `pnpm exec stryker run --mutate src/postgres/postgres-options.ts` — expected: 100%
- `pnpm verify` — expected: every step passes, `check:core-driver-free` included

Completion Protocol (after the agent reports done):
1. Set task 11.1 to ✅ Done in `docs/tasks/phase-11-postgres-options-pools-and-classifier.md` (its
   block and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P11 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 11.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(11.1)`, without attribution trailers.
```

---

### Task 11.2 — Write the `pg` double and the instrumented pool

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 11.1
- **Owns**: no public name (the `pg` test double and the instrumented `pg.Pool` subclass)

#### Description

Write a hand-written double of `pg.Pool` and its client that every PostgreSQL unit test uses, and
the `pg.Pool` subclass of §7.5 that times every acquisition in the promise form, the callback form
and through `pool.query`, maps pool events onto the observer, and reads pool figures from the
driver's public counters.

#### Acceptance criteria

- [x] The double models the members the adapter uses — `connect` in both forms, `query` obtaining
      its client through `this.connect`, `end`, the events `connect`, `remove` and `error`, the
      getters `totalCount`, `idleCount`, `waitingCount`, and a client with `query` and
      `release(destroy?)` — and records every statement text and bind values sent.
- [x] The installed `pg-pool` source is read to confirm that `query` calls `this.connect` and that
      `connect` accepts a callback; the file and lines are cited in the pull request (U4).
- [x] The subclass is built from the `Pool` class handed to it (the driver is loaded at `open`),
      overrides `connect` only, adds no public member, and reports `acquired`, `timeout` (the
      message `timeout exceeded when trying to connect`, matched by equality) or `error` with a
      duration in milliseconds, for the promise form, the callback form and `pool.query`, on the
      double (AC-20).
- [x] Pool events map `connect` → `connection_opened`, `remove` → `connection_closed`, `error` →
      `idle_error` with the error; an `error` listener is always attached so an idle failure is
      never an unhandled event.
- [x] `readPoolFigures` returns `limit` from the resolved `max`, `open` = `totalCount`, `idle` =
      `idleCount`, `inUse` = `totalCount - idleCount`, `waiting` = `waitingCount`, and
      `open === inUse + idle` holds.

#### Files to create / modify

- ✚ `test/doubles/pg.double.ts`
- ✚ `test/doubles/pg.double.spec.ts`
- ✚ `src/postgres/driver-messages.ts`
- ✚ `src/postgres/instrumented-pool.ts`
- ✚ `src/postgres/instrumented-pool.spec.ts`
- ✎ `jest.config.ts` — add `test/doubles` to the unit roots if the double's own spec is not
  collected

#### Agent prompt (EN)

```
You are a senior Node.js driver-integration engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 11 (postgres-options-pools-and-classifier) — Task 11.2 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 11.1 is ✅ Done: `pg` and `@types/pg` are dev dependencies; `src/postgres/postgres-options.ts`
  resolves the application and admin `PoolConfig`.
- `IDatabaseAdapterObserver`, `DatabasePoolName` and `DatabasePoolFigures` are exported as types
  from `@bymax-one/nest-database`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.2 "Supporting Types" (`IDatabaseAdapterObserver`), §5.4
  "Shapes" (`DatabasePoolFigures` and the identity under it), §7.1 "Factory", §7.5 "Measuring
  Acquisition", §15.2 "Pool Figures and Acquire Timing", §18.2 "Unit Tests" (the bullet on the
  double), §23.1 "Risks" (R5), §25.3 "Facts Not Confirmed in Official Documentation" (U4)
- `node_modules/pg-pool/index.js` and the `Pool` and `PoolClient` declarations in `@types/pg`

TASK
Write the `pg` double that every PostgreSQL unit test uses and the instrumented pool subclass that
measures acquisition and reports pool events, both checked against the installed driver source.

DELIVERABLES

1. `test/doubles/pg.double.ts` — a deterministic, hand-written double of the two `pg` classes the
   adapter touches. It mirrors the installed driver's public behaviour (read in `pg-pool`'s
   source; cite file and line in the pull request):
   - `class PoolDouble extends EventEmitter` with `constructor(config)`, `options` holding the
     config, `connect()` returning a promise and `connect(callback)` calling
     `callback(err, client, release)` as `pg-pool` does, `query(text, values?)` that obtains its
     client through `this.connect()` and releases it (as `pg-pool` does — U4), `end()` idempotent
     and later `connect` rejecting with the driver's closed message, and the getters `totalCount`,
     `idleCount`, `waitingCount`.
   - `class ClientDouble` with `query(text, values?)` and `release(destroy?)`, where a truthy
     argument destroys the client instead of returning it.
   - A script API for tests: queue a connect outcome (a client, an error, the wait-timeout error, a
     delay), queue a per-statement result or error (by statement text), emit `connect`, `remove`
     and idle `error`, and read a log of every `{ text, values }` sent and every release with its
     destroy flag. No socket, no real timer beyond what a test advances with fake timers.
   - Type it against `@types/pg` (`Pool`, `PoolClient`) where the shapes overlap so a drift fails
     type-checking; `test/doubles/pg.double.spec.ts` covers the double's own script API. Task 15.2
     checks the double against the real driver.

2. `src/postgres/driver-messages.ts` — module constants for the driver's exact messages, each with
   JSDoc citing the `pg` or `pg-pool` source file it was read from and saying it is not a
   documented API (§23.1, R4). This task adds
   `POOL_CONNECT_TIMEOUT_MESSAGE = 'timeout exceeded when trying to connect'`; task 11.3 adds the
   rest.

3. `src/postgres/instrumented-pool.ts`:
   - `createInstrumentedPoolClass(PoolClass: typeof Pool): new (config: PoolConfig, probe:
     AcquireProbe) => Pool` — returns a subclass of the given class (the real `pg.Pool` is loaded
     at `open`, never imported at module load: `import type` only). `AcquireProbe` is internal:
     `{ pool: DatabasePoolName; observer: IDatabaseAdapterObserver; now: () => number }`.
   - The subclass overrides `connect` only. Promise form: record `now()`, call `super.connect()`,
     report `{ pool, durationMs, outcome: 'acquired' }` on resolve; on reject report `timeout` when
     the error's `message` equals `POOL_CONNECT_TIMEOUT_MESSAGE` and `error` otherwise, then
     rethrow the same error by identity. Callback form: wrap the callback and report the same way
     before calling it with the original arguments. It adds no other behaviour and no public
     member. `pool.query` is measured because the driver's `query` calls `this.connect` (U4).
   - `attachPoolEvents(pool, pool name, observer)`: `connect` → `connection_opened`, `remove` →
     `connection_closed`, `error` → `idle_error` with `error`. Always attaching an `error` listener
     is what keeps an idle-client failure from becoming an unhandled event (§14.5).
   - `readPoolFigures(pool, limit): DatabasePoolFigures` from the public getters only, `inUse`
     derived as `totalCount - idleCount`; `limit` is the resolved `max`.
   - `now` defaults to `performance.now` (global, no import needed) and is injectable for tests.
   - The observer contract says it never throws; still, a probe failure must not change the
     outcome a caller sees.

4. `src/postgres/instrumented-pool.spec.ts` — on the double: each outcome in the promise form, the
   callback form and through `pool.query`, with durations from an injected clock; the original
   error rethrown by identity; a message that contains the timeout text but is not equal to it is
   `error`; each event mapping; an idle `error` emitted with no other listener does not throw;
   the figures and the identity `open === inUse + idle`; the subclass exposes no own property
   beyond `connect`.

Constraints:
- `import type` only from `pg` in `src/`; no private driver field (`_clients`, `_idle`,
  `expiredCount` is not used either).
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres/instrumented-pool.spec.ts test/doubles` — expected: passes
- `pnpm exec stryker run --mutate "src/postgres/{instrumented-pool,driver-messages}.ts"` —
  expected: 100%
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 11.2 to ✅ Done in `docs/tasks/phase-11-postgres-options-pools-and-classifier.md` (its
   block and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P11 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 11.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(11.2)`, without attribution trailers.
```

---

### Task 11.3 — Implement the PostgreSQL outage classifier

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 11.1
- **Owns**: no public name (the classifier the adapter returns from `classifyError`)

#### Description

Implement the classifier of §8.3 for one error value: socket codes, SQLSTATE codes and the driver's
exact messages map to a member of `DATABASE_OUTAGE_REASONS`; the excluded codes and anything
unrecognised return `null`; the function never throws for any input.

#### Acceptance criteria

- [x] Every row of the table of §8.3 classifies as stated, each with a match test and a near-miss
      test (a message that contains the text but is not equal to it, a code one character off)
      (AC-21).
- [x] `57014`, `28000`, `28P01`, `3D000`, `42501`, `53100`, `53200` and an unknown code return
      `null` (AC-21).
- [x] Every message constant is found verbatim in the installed `pg` or `pg-pool` source and the
      file of each is cited in the pull request (U3).
- [x] The function never throws for `null`, `undefined`, a primitive, a frozen object, a `Proxy`
      whose traps throw, and an object with a throwing `code` or `message` getter.
- [x] It examines one value only; walking `cause` is the core's job (§8.2).

#### Files to create / modify

- ✎ `src/postgres/driver-messages.ts`
- ✚ `src/postgres/postgres-outage.ts`
- ✚ `src/postgres/postgres-outage.spec.ts`

#### Agent prompt (EN)

```
You are a senior Node.js driver-integration engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 11 (postgres-options-pools-and-classifier) — Task 11.3 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 11.1 is ✅ Done: `pg` is a dev dependency. Task 11.2 created
  `src/postgres/driver-messages.ts` with `POOL_CONNECT_TIMEOUT_MESSAGE` (if 11.2 is not merged yet,
  create the file with that constant as 11.2 describes it).
- `DatabaseOutageReason` and `DATABASE_OUTAGE_REASONS` are exported from `@bymax-one/nest-database`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.1 "`IDatabaseAdapter`" (`classifyError`), §6.2 "Supporting
  Types" (`DATABASE_OUTAGE_REASONS` and the paragraph after it), §8.2 "The Rule", §8.3 "What the
  PostgreSQL Adapter Classifies", §18.2 "Unit Tests" (the classifier bullet), §23.1 "Risks" (R4),
  §25.3 "Facts Not Confirmed in Official Documentation" (U3)

TASK
Write `classifyPostgresError(error: unknown): DatabaseOutageReason | null`, the function the
adapter returns from `classifyError`, matching exactly the table of §8.3.

DELIVERABLES

1. `src/postgres/driver-messages.ts` — add one constant per driver message of §8.3, each with JSDoc
   naming the source file it was found in (search the installed `node_modules/pg/lib` and
   `node_modules/pg-pool` for the exact string; if one is not found verbatim, STOP and report it):
   `'Connection terminated due to connection timeout'`, `'timeout expired'`,
   `'Connection terminated unexpectedly'`, `'Connection terminated'`,
   `'Client has encountered a connection error and is not queryable'`,
   `'Cannot use a pool after calling end on the pool'`,
   `'Client was closed and is not queryable'`. `POOL_CONNECT_TIMEOUT_MESSAGE` already holds
   `'timeout exceeded when trying to connect'`.

2. `src/postgres/postgres-outage.ts`:
   - Frozen lookup tables, each a module constant with JSDoc: socket codes →
     `ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH`, `ENOTFOUND`, `EAI_AGAIN` → `unreachable`;
     `ETIMEDOUT` → `timeout`; `ECONNRESET`, `EPIPE` → `connection_lost`. SQLSTATE codes →
     `08000`, `08001`, `08003`, `08004`, `08006`, `08007`, `08P01` → `connection_lost`; `57P01`,
     `57P02`, `57P03` → `server_unavailable`; `53300` → `too_many_connections`; `25006` →
     `read_only`. Messages → the two timeout messages → `timeout`; the pool wait-timeout message →
     `pool_exhausted`; the three connection messages → `connection_lost`; the two closed messages
     → `closed`. Use `Map`s so a lookup is by equality; never `includes`, `startsWith` or a
     regular expression.
   - `classifyPostgresError(error: unknown)`: return `null` unless `error` is a non-null object;
     read `code` and `message` inside one `try` (a `Proxy` or a throwing getter yields `null`);
     only a `string` value is looked up; the code tables are consulted before the message table.
     Never throws; examines this one value, never `cause`.
   - JSDoc on the function listing what is deliberately not classified (§8.3: `57014`, `28000`,
     `28P01`, `3D000`, `42501`, `53100`, `53200`, anything unrecognised) and why.

3. `src/postgres/postgres-outage.spec.ts` — a table-driven test with one row per code and per
   message (match), one near-miss row each (the message with a suffix, a prefix, a different case;
   a code with one character changed, the code as a number), the excluded codes, a code that is a
   class-`08` member not listed, and the hostile inputs: `null`, `undefined`, `42`, `'ECONNRESET'`
   as a bare string, a frozen object, a `Proxy` whose `get` trap throws, an object whose `message`
   getter throws, and an error whose `cause` is classifiable (returns `null`).

Constraints:
- Equality matching only. No import of `pg` at runtime.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres/postgres-outage.spec.ts` — expected: passes
- `pnpm exec stryker run --mutate "src/postgres/{postgres-outage,driver-messages}.ts"` —
  expected: 100%
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 11.3 to ✅ Done in `docs/tasks/phase-11-postgres-options-pools-and-classifier.md` (its
   block and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P11 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 11.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(11.3)`, without attribution trailers.
```

---

### Task 11.4 — Write the `check:sql-static` and `check:admin-readonly` gates

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 11.2
- **Owns**: no public name (the `check:sql-static` and `check:admin-readonly` gates)

#### Description

Write the two statement gates of §10.7 and §18.1 before the first statement exists: every string a
driver query call receives in `src/postgres/` is a module-level constant, named directly or selected
by a sort key from a frozen map of such constants (§11.3, §13.2 T1: "sort keys select among
constants"), or the one audited completion of §11.5 applied to such a constant; and every
statement constant begins with a read-only keyword, contains no
writing or signalling keyword outside its literals, and holds only allowlisted literals. Both run
in `pnpm verify` and fail on planted violations.

#### Acceptance criteria

- [x] `pnpm check:sql-static` fails when a `.query(...)` call under `src/postgres/` (specs excluded)
      receives anything other than (a) an identifier bound to a module-level string constant of
      `src/postgres/sql/`, (b) a call of the audited completion function whose first argument is
      itself of form (a) or (c), or (c) an element access on a frozen map exported from
      `src/postgres/sql/` whose every value the gate verifies statically to be a form (a)
      constant; it fails on a template literal with a substitution, a concatenation, a parameter,
      a property access, a local variable holding a map element and a configuration object
      (AC-51).
- [x] Form (c) fails for a map that is not frozen, that is declared outside `src/postgres/sql/`, or
      that holds a value other than a form (a) constant (a template literal with a substitution, a
      call, a spread, a computed or non-constant identifier), each proved by a planted fixture.
- [x] `pnpm check:admin-readonly` fails when a statement constant of `src/postgres/sql/` does not
      begin with `SELECT`, `WITH`, `BEGIN TRANSACTION READ ONLY`, `COMMIT` or `ROLLBACK`; contains,
      after removing single-quoted literals, any denylisted keyword or function of §10.7 (a `WITH`
      statement is checked whole, so a data-modifying common table expression fails); calls
      `set_config` with a third argument other than `true`; or holds a literal outside the gate's
      closed list (AC-51).
- [x] The literal list holds exactly the literals of the statements of §11.1, §11.4 and §11.7;
      tasks 13.2 and 13.3 add the literals of their own statements, and task 13.4 audits the full
      list against §11.
- [x] The audited completion is one named entry in the gate (empty until task 13.2 writes the
      function and sets the entry); a constant carrying `{schema}` is checked with its placeholder
      in place.
- [x] Each rule has a planted-violation fixture that fails and a clean fixture that passes; both
      gates are appended to `pnpm verify` and pass on the repository.

#### Files to create / modify

- ✚ `scripts/check-sql-static.mjs`
- ✚ `scripts/check-admin-readonly.mjs`
- ✚ `scripts/__tests__/check-sql-static.spec.ts`
- ✚ `scripts/__tests__/check-admin-readonly.spec.ts`
- ✚ `scripts/__fixtures__/sql-static/` and `scripts/__fixtures__/admin-readonly/` — clean and
  violating fixture trees (real files, no placeholder)
- ✎ `package.json` — scripts `check:sql-static`, `check:admin-readonly`, and both appended to
  `verify`
- ✎ `CLAUDE.md` — § Verification lists the two new gates

#### Agent prompt (EN)

```
You are a senior build and security-tooling engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 11 (postgres-options-pools-and-classifier) — Task 11.4 of 4 (LAST of this phase)

PRECONDITIONS
- Tasks 11.1 to 11.3 are ✅ Done. `src/postgres/` holds options, the instrumented pool and the
  classifier; no statement constant exists yet and `src/postgres/sql/` does not exist.
- `pnpm verify` chains the gates of phase 0 (`scripts/check-*.mjs` with tests under
  `scripts/__tests__/`, fixtures under `scripts/__fixtures__/`).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §10.7 "Read-only Guarantee", §11 "PostgreSQL Admin Reads — the
  Exact SQL" (opening paragraphs), §11.1 "The Read Envelope", §11.4 "Sessions", §11.5 "Slow
  Operations" (Step 1 and the first paragraph of Step 2), §11.3 "Datasets" (the first sentence:
  one constant per sort key), §11.7 "Admin Access" (statements A, B, C), §13.2 "Threats and
  Mitigations" (row T1), §18.1 "Gates" (`check:sql-static` and `check:admin-readonly` rows)
- `scripts/check-core-driver-free.mjs` (the structure every gate follows)

TASK
Implement the two statement gates, prove each rule with planted violations, and add both to
`pnpm verify`, so every statement written from the next phase on is checked from its first commit.

DELIVERABLES

1. `scripts/check-sql-static.mjs` — uses the TypeScript compiler API (`typescript` is a dev
   dependency) to parse every `.ts` file under `src/postgres/` except `*.spec.ts`. For every call
   expression whose callee is a property access named `query`, the first argument must be one of
   three forms:
   (a) an identifier that resolves, through its import, to a `const` declared at module level in a
   file under `src/postgres/sql/` and initialised with a string literal or a template literal with
   no substitution;
   (b) a call of the audited completion function named by the gate's single constant
   `AUDITED_COMPLETION = { file, name }`, whose first argument is itself of form (a) or (c) (§10.7:
   "the one audited completion of such a constant"). That constant is empty in this task (no
   completion exists) and task 13.2 sets it to the function it writes; while empty, rule (b)
   accepts nothing;
   (c) an element access `MAP[key]` whose `MAP` is an identifier that resolves, through its import,
   to a `const` declared at module level in a file under `src/postgres/sql/`, exported, and
   initialised with `Object.freeze({ … })` of an object literal (a type annotation or `as const`
   is allowed) whose every property is a plain or shorthand property whose value is an identifier
   the gate resolves to a form (a) constant. The gate verifies the map's values statically; the key
   expression is not inspected, because a sort key selects among constants and never reaches the
   text (§11.3, §13.2 T1). A map that is not frozen, declared elsewhere, or holding any other
   value (a literal with a substitution, a call, a spread, a computed property, a method or
   accessor, an identifier that is not a form (a) constant) makes every access to it fail.
   Everything else fails: a template literal with a substitution, a concatenation, a function
   parameter, a property access, a `let`, a local `const` (a map element read into a variable
   first included), a configuration object (`{ text, values }`) and a spread. Export the scanner;
   the CLI prints each violation with file, line and rule and exits non-zero.

2. `scripts/check-admin-readonly.mjs` — collects every module-level string constant of
   `src/postgres/sql/**/*.ts` (specs excluded) and fails when one:
   - does not begin, after leading whitespace, with `SELECT`, `WITH`, `BEGIN TRANSACTION READ ONLY`,
     `COMMIT` or `ROLLBACK` (case-insensitive); a `WITH` statement is checked whole by the rules
     below, so a data-modifying common table expression fails;
   - after its single-quoted literals are removed, contains as a whole word (case-insensitive) any
     of `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `VACUUM`, `ANALYZE`, `REINDEX`, `ALTER`,
     `CREATE`, `DROP`, `GRANT`, `REVOKE`, `COPY`, `CALL`, `DO`, `pg_stat_statements_reset`,
     `pg_stat_reset`, `pg_cancel_backend`, `pg_terminate_backend`, `pg_reload_conf`;
   - calls `set_config` with a third argument other than `true`;
   - holds a single-quoted literal that is not in the gate's closed list `ALLOWED_LITERALS`. In this
     task the list is exactly the literals of §11.1, §11.4 and §11.7:
     `'statement_timeout'`, `'lock_timeout'`, `'idle_in_transaction_session_timeout'`, `'Lock'`,
     `'client backend'`, `'max_connections'`, `'USAGE'`, `'pg_write_all_data'`,
     `'pg_write_server_files'`, `'pg_execute_server_program'`, `'CREATE'`,
     `'information_schema'`, `'pg_'`, `'r'`, `'p'`, `'DELETE, TRUNCATE'`, `'INSERT, UPDATE'`.
     A privilege name inside an allowed literal is an argument of a function that only answers a
     question; the same word outside a literal fails (§10.7). Tasks 13.2 and 13.3 add the literals
     of their own statements (`'pg_stat_statements'` of §11.5; `'server_version'` and
     `'server_version_num'` of §11.6 and §11.8), and task 13.4 audits the full list against §11.
   - A constant carrying the `{schema}` placeholder of §11.5 is checked with the placeholder in
     place.
   With no file under `src/postgres/sql/` the gate passes and says it checked zero statements.

3. `scripts/__tests__/check-sql-static.spec.ts` and `scripts/__tests__/check-admin-readonly.spec.ts`
   with fixture trees under `scripts/__fixtures__/sql-static/` and
   `scripts/__fixtures__/admin-readonly/`: one violating fixture per rule (expecting the rule and
   the file), a clean fixture with constants shaped like §11.1 and §11.7 (expecting none), a clean
   form (c) fixture (a frozen map of two constants under the fixture's `sql/` directory, accessed
   with a parameter as key: passes) and violating form (c) fixtures (a map holding a template
   literal with a substitution, a call, a spread, a computed property or an identifier that is not
   a constant, a map that is not frozen, a map declared outside `sql/`, a map
   element read into a local variable first: each fails), a
   fixture where `CREATE` appears inside an allowed literal (passes) and outside one (fails), a
   read-only `WITH … SELECT` fixture (passes), a `WITH` fixture whose common table expression is
   `DELETE … RETURNING` (fails), and a `set_config(..., false)` fixture (fails). Fixtures are not under `src/`, so the gates never scan
   them in the real run.

4. `package.json`: `check:sql-static` (`node scripts/check-sql-static.mjs`) and
   `check:admin-readonly` (`node scripts/check-admin-readonly.mjs`), both appended to `verify`
   after `check:core-driver-free`. `CLAUDE.md` § Verification lists them; change nothing else
   there.

Constraints:
- The gates parse code; a regular expression over file text alone is not enough for
  `check:sql-static`.
- No allowlist entry other than `ALLOWED_LITERALS` and `AUDITED_COMPLETION`; form (c) is a
  structural rule checked on every map, never a list of accepted map names.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every export,
  English comments only, no suppression comments.

Verification:
- `pnpm check:sql-static && pnpm check:admin-readonly` — expected: exit 0 on the repository
- `pnpm test scripts/__tests__/check-sql-static.spec.ts scripts/__tests__/check-admin-readonly.spec.ts`
  — expected: passes
- Temporarily add to `src/postgres/instrumented-pool.ts` a `query` call whose argument is a
  template literal with a substitution, run `pnpm check:sql-static`, expect failure, revert
- `pnpm mutation` — expected: 100% on every file of this phase before the pull request
- `pnpm verify` — expected: every step passes, both new gates included

Completion Protocol (after the agent reports done):
1. Set task 11.4 to ✅ Done in `docs/tasks/phase-11-postgres-options-pools-and-classifier.md` (its
   block and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P11 row in `docs/plans/nest-database-plan.md` (status ✅ when all four tasks are
   done, `4/4`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 11.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(11.4)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 11.1 ✅ 2026-12-13 — adapter options, validation, pg pool resolution and parsePoolParametersFromUrl
- 11.2 ✅ 2026-12-13 — pg double, instrumented pool timing every acquisition, pool events and figures
- 11.3 ✅ 2026-12-13 — outage classifier matching socket codes, SQLSTATE codes and exact driver messages
- 11.4 ✅ 2026-12-13 — Added the static-SQL and read-only gates with planted-violation fixtures, wired both into verify and documented them
