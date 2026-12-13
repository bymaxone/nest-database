# Phase 15 — e2e-postgres-conformance-and-core

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 5 / 5 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-13
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P15
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

Phases P5, P10 and P14 are merged. The library is complete on the unit level: the core module and
`DatabaseService`, the global outage interceptor, `./observability` with the readiness indicator and
the pool metrics, the conformance kit with the fake adapter, and the PostgreSQL adapter with its
providers, all tested against the fake adapter or the hand-written `pg` double, with no socket
opened. `jest.e2e.config.ts` exists (roots `test/e2e`, `*.e2e-spec.ts`, `--runInBand`) and still
carries `passWithNoTests`, because no end-to-end suite exists yet.

This phase is the first contact with a real server. It pins PostgreSQL 15 and 19 container images
by digest, writes the PostgreSQL harness of the conformance kit, runs every conformance case on both
versions, checks the `pg` double against the real driver, and proves for real the pool lifecycle,
the module, acquisition timing, every outage reason a container can produce and the automatic
translation, readiness and metrics through the real `@bymax-one/nest-core` modules. Each fact the
specification lists as unconfirmed and that this phase can establish is recorded with its evidence.
The admin end-to-end suites are P16. Docker is required from here on.

---

## Rules-of-phase

1. Every image is pinned by digest in one place.
2. One suite at a time; containers are stopped even when a test fails.
3. A fact the suite establishes is written in the pull request with its evidence.
4. No test relaxes a bound, a timeout or an assertion to pass; a failure that shows a defect of the
   library is fixed in `src/` with a unit test that reproduces it.
5. A setup step the test performs on the server (a role, a table, a stopped process) is the test's
   own, done through a separate superuser client, never through the library.

---

## Reference docs

- `docs/technical_specification.md` §2.3, §7.4, §7.5, §8.3, §8.5, §9, §9.1, §9.2, §14.4, §14.5,
  §14.6, §14.9, §14.13, §16.2, §17.1, §17.2, §18.2, §18.4, §19.2, §19.3, §23.1, §25.3, §26
- `docs/plans/nest-database-plan.md` § Readings (G5, G6, G14, G17, G21, G51), § Facts not confirmed
- `CLAUDE.md` § Critical Rules 8
- `/bymax-workflow:standards` skill

---

## Task index

| ID   | Task                                                                       | Status  | Priority | Size | Depends on      |
| ---- | -------------------------------------------------------------------------- | ------- | -------- | ---- | --------------- |
| 15.1 | Pin the containers by digest and write the PostgreSQL harness              | ✅ Done | P0       | L    | 14.4, 5.3, 10.5 |
| 15.2 | Run the conformance kit on PostgreSQL 15 and 19 and check the double       | ✅ Done | P0       | M    | 15.1            |
| 15.3 | Prove the pool lifecycle, the module and acquisition timing                | ✅ Done | P0       | M    | 15.1            |
| 15.4 | Produce every outage reason for real and match the driver messages         | ✅ Done | P0       | L    | 15.1            |
| 15.5 | Prove the translation through nest-core's envelope, readiness and a scrape | ✅ Done | P0       | M    | 15.4            |

---

## Tasks

### Task 15.1 — Pin the containers by digest and write the PostgreSQL harness

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 14.4, 5.3, 10.5
- **Owns**: no public name (the pinned images, the container helpers, the PostgreSQL conformance harness and the end-to-end CI job)

#### Description

Add Testcontainers, pin the PostgreSQL 15 and 19 images by digest in one file, write the container
helpers (preloaded `pg_stat_statements`, the monitoring role of §17.1, a stop and start that keeps
the address) and the `AdapterConformanceHarness<Pool>` implementation, make the end-to-end Jest
configuration strict, and run `pnpm test:e2e` in CI.

#### Acceptance criteria

- [x] `test/e2e/support/images.ts` is the only place an image reference appears; each reference is
      `postgres:<tag>@sha256:<digest>`, resolved from the registry, with the command that resolved it
      in a comment; the digests and the resolution output are in the pull request.
- [x] `testcontainers` is a dev dependency; `passWithNoTests` is gone from `jest.e2e.config.ts`.
- [x] The container helper starts a server with `shared_preload_libraries = 'pg_stat_statements'`,
      creates the extension, creates the role of §17.1 with a generated password, and exposes a stop
      and start that keep the same host and port.
- [x] `createPostgresHarness` implements every member of `AdapterConformanceHarness<Pool>` (§16.2),
      and `secrets` lists every password, the connection string and the host it configured.
- [x] A smoke suite starts each image, runs `SELECT version()` through `postgresAdapter`, stops and
      starts the server, pings again on the same adapter, and stops the container in `afterAll` even
      when a test failed.
- [x] `.github/workflows/ci.yml` has an `e2e` job running `pnpm test:e2e` that the `CI passed` job
      depends on.

#### Files to create / modify

- ✚ `test/e2e/support/images.ts`
- ✚ `test/e2e/support/postgres-container.ts`
- ✚ `test/e2e/support/postgres-harness.ts`
- ✚ `test/e2e/support/admin-client.ts` (a superuser `pg.Client` for test setup)
- ✚ `test/e2e/postgres-smoke.e2e-spec.ts`
- ✎ `jest.e2e.config.ts`, `package.json` (dev dependency `testcontainers`),
  `.github/workflows/ci.yml`

#### Agent prompt (EN)

```
You are a senior test-infrastructure engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0; Testcontainers and Docker for end-to-end suites.

CURRENT PHASE: 15 (e2e-postgres-conformance-and-core) — Task 15.1 of 5 (FIRST of this phase)

PRECONDITIONS
- Phases P0–P14 are merged; `pnpm verify` passes.
- `docker info` succeeds on the machine; the CI runners provide Docker.
- `jest.e2e.config.ts` exists with roots `test/e2e`, `testMatch` `**/*.e2e-spec.ts` and
  `passWithNoTests: true`; `pnpm test:e2e` runs it with `--runInBand`.
- `@bymax-one/nest-database/postgres` exports `postgresAdapter`; `@bymax-one/nest-database/testing`
  exports `ADAPTER_CONFORMANCE_CASES` and the type `AdapterConformanceHarness`.
- `pg` and `@types/pg` are dev dependencies (added with the adapter).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §16.2 "The Conformance Kit (`./testing`)" (the harness
  interface and the case table), §17.1 "The Monitoring Role", §17.2 "`pg_stat_statements`",
  §18.4 "End-to-end Proof", §19.3 "Compatibility Matrix" (PostgreSQL rows)
- The Testcontainers for Node.js documentation (GenericContainer, wait strategies, networks,
  exposed and fixed ports, stopping, the resource reaper) — read it; do not write its API from
  memory.

TASK
Make real PostgreSQL servers available to the end-to-end suites, pinned by digest, and implement the
conformance harness on top of them.

DELIVERABLES

1. Pin the images. Resolve the current digests with
   `docker buildx imagetools inspect postgres:15 --format '{{json .Manifest}}'` and the same for
   `postgres:19` (or the registry's manifest API), choosing the multi-architecture index digest.
   If `postgres:19` is not published, STOP and report: the supported range is the owner's decision
   (§19.3) and no other version is substituted.
   `test/e2e/support/images.ts` exports `POSTGRES_IMAGES` as a frozen record
   `{ 15: 'postgres:15.<minor>@sha256:<digest>', 19: 'postgres:19.<minor>@sha256:<digest>' }`
   with JSDoc and one comment naming the command that resolves a digest. Later phases add their
   images (the pooler) to this same file.
2. `test/e2e/support/postgres-container.ts`: `startPostgres(major: 15 | 19, options?)` returning
   `{ host, port, database, superuser: { user, password }, monitor: { user, password },
   connectionString(role), stopServer(), startServer(), close() }`:
   - command arguments `-c shared_preload_libraries=pg_stat_statements` plus any extra `-c`
     settings a suite asks for (later suites need `max_connections`, `log_statement`);
   - after start, as the superuser: `CREATE EXTENSION IF NOT EXISTS pg_stat_statements`, then the
     role of §17.1 under the name `app_monitor` (generated password, `GRANT CONNECT`,
     `GRANT pg_monitor`, `default_transaction_read_only = on`, `CONNECTION LIMIT 5`);
   - passwords are generated per run (`node:crypto` `randomBytes`), never constants;
   - `stopServer()` / `startServer()` must keep the same host and port, because a conformance case
     pings the same adapter after the restart: bind a fixed host port chosen free at start, or stop
     and start the PostgreSQL process inside the container — choose from the Testcontainers
     documentation and record the choice in a comment;
   - `close()` stops and removes the container; every suite calls it in `afterAll` inside a
     `try/finally` so a failing test still stops it.
3. `test/e2e/support/admin-client.ts`: a helper that opens a superuser `pg.Client`, runs a setup
   statement and closes it, for the test's own server setup (roles, tables, terminations). The
   library is never used for setup.
4. `test/e2e/support/postgres-harness.ts`: `createPostgresHarness(server): AdapterConformanceHarness<Pool>`:
   - `createAdapter(overrides)`: `postgresAdapter({ host, port, user, password, database,
     pool: { max: overrides?.poolMax ?? 10, acquireTimeoutMs: overrides?.acquireTimeoutMs ?? 10000 } })`,
     with no other neutral pool option, so `pool.unsupported-option-refused` sees the library's
     defaults for `min`, `idleTimeoutMs` and `maxLifetimeMs` (roadmap G5);
   - `createAdapterWithReadOnlyAdmin()`: the same with `admin: { user: 'app_monitor', password }`;
   - `createUnreachableAdapter()`: host `127.0.0.1` and a port where nothing listens (listen on
     port `0` with `node:net`, read the port, close the server);
   - `holdConnection(adapter)`: `adapter.handle().connect()`; the returned function releases it;
   - `seedDataset(records)`: through the superuser client, create a table with a generated name,
     insert `records` rows, and make the statistics visible (read in the PostgreSQL documentation
     how `n_live_tup` is flushed, for example `pg_stat_force_next_flush()` or `ANALYZE`); return the
     name;
   - `runRecordedOperation(adapter, marker)`: `adapter.handle().query('SELECT $1::text AS marker',
     [marker])`, so the marker is a bound parameter;
   - `runOperationWithInlineConstant(adapter, marker)`: a statement with the marker written inline
     as a string constant; the marker is generated alphanumeric, so writing it inline is safe;
   - `stopServer()`: `server.stopServer()` and return `server.startServer` (which waits until the
     server accepts connections);
   - `secrets`: every password configured (superuser, application, monitor), the connection
     strings, and the host string the adapters were given.
5. `test/e2e/postgres-smoke.e2e-spec.ts`: for each major, start, open an adapter with a context
   whose observer records calls, `ping`, run `SELECT version()` through `handle()`, stop and start
   the server, `ping` again on the same adapter, `close`, and stop the container.
6. `jest.e2e.config.ts`: remove `passWithNoTests`; keep `--runInBand` in the script; set a test
   timeout large enough for image pulls (per suite `beforeAll` timeout).
7. `.github/workflows/ci.yml`: add an `e2e` job (Node.js 26, pnpm through Corepack,
   `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test:e2e`) and add it to the `needs` of
   `CI passed`. Pin any new action by commit SHA.

Constraints:
- The digest lives only in `images.ts`; no other file names an image.
- No secret is a literal in the repository; every password is generated per run.
- The harness never writes through the library; its own setup uses the superuser client.
- Follow /bymax-workflow:standards: TS strict, English comments only, timeless, no suppression
  comments.

Verification:
- `docker info` — expected: the daemon answers
- `pnpm test:e2e` — expected: the smoke suite passes on 15 and 19
- `docker ps --filter "ancestor=postgres"` after the run — expected: no container left
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 15.1 to ✅ Done in `docs/tasks/phase-15-e2e-postgres-conformance-and-core.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P15 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 15.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(15.1)`, without attribution trailers.
```

---

### Task 15.2 — Run the conformance kit on PostgreSQL 15 and 19 and check the double

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 15.1
- **Owns**: no public name (the conformance suite and the double-against-driver parity suite)

#### Description

Loop `ADAPTER_CONFORMANCE_CASES` over the PostgreSQL harness on both pinned majors, and prove that
the hand-written `pg` double behaves like the real driver for every behaviour the unit tests rely on.

#### Acceptance criteria

- [x] `test/e2e/postgres-conformance.e2e-spec.ts` runs every case of `ADAPTER_CONFORMANCE_CASES`, in
      order, on PostgreSQL 15 and on PostgreSQL 19, images pinned by digest; no case is skipped or
      filtered, including the cases the fake adapter cannot run (AC-55).
- [x] A shared table of parity scenarios is run against the real `pg` driver in the end-to-end suite
      and against the double in a unit test, with the same expected results: constructor options,
      `totalCount`, `idleCount` and `waitingCount`, the `connect`, `acquire`, `remove` and `error`
      events, `connect` in its promise and callback forms, `release` with the destroy flag, `end`
      twice, and the wait-timeout error message.
- [x] The parity suite proves that `pool.query` obtains its client through `connect` on the real
      driver (U4).
- [x] A case that fails because of the adapter is fixed in `src/postgres/` with a unit test; a case
      that fails because of the kit is reported, never edited to pass.

#### Files to create / modify

- ✚ `test/e2e/postgres-conformance.e2e-spec.ts`
- ✚ `test/e2e/support/pg-parity-scenarios.ts`
- ✚ `test/e2e/pg-double-parity.e2e-spec.ts`
- ✚ `test/doubles/pg-double-parity.spec.ts` (the same scenarios run on the double, beside it)

#### Agent prompt (EN)

```
You are a senior TypeScript and PostgreSQL engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0; Testcontainers and Docker for end-to-end suites.

CURRENT PHASE: 15 (e2e-postgres-conformance-and-core) — Task 15.2 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 15.1 is ✅ Done: `test/e2e/support/` holds `images.ts`, `postgres-container.ts`,
  `admin-client.ts` and `postgres-harness.ts`; `pnpm test:e2e` runs in CI.
- The hand-written double of `pg.Pool` and `pg.Client` (task 11.2) is `test/doubles/pg.double.ts`,
  and `test/doubles` is a root of the unit run.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §16.2 "The Conformance Kit (`./testing`)", §18.2 "Unit Tests"
  (the bullet on the double), §18.4 "End-to-end Proof" (Conformance row), §7.5 "Measuring
  Acquisition", §23.1 "Risks" (R4, R5), §25.3 "Facts Not Confirmed in Official Documentation" (U3,
  U4, U5)
- `docs/plans/nest-database-plan.md` § Readings: G5, G6

TASK
Run the whole conformance kit against real servers and make the double provably faithful to the
driver it stands in for.

DELIVERABLES

1. `test/e2e/postgres-conformance.e2e-spec.ts`: `describe.each([15, 19])` over the majors; in
   `beforeAll` start the container and build the harness; in `afterAll` close it inside
   `try/finally`; then the loop of §16.2:
   `for (const conformanceCase of ADAPTER_CONFORMANCE_CASES) it(conformanceCase.title, () =>
   conformanceCase.run(harness))`. Each case gets a fresh adapter from the harness (the kit's
   contract); close every adapter a case leaves open. Nothing is skipped, filtered or wrapped in a
   retry.
2. `test/e2e/support/pg-parity-scenarios.ts`: scenarios parameterised by a `Pool` class and a
   connection config, each returning a plain observation (numbers, event names in order, error
   messages, booleans), covering: the counters at rest, while holding a client and after release;
   the events fired by `connect`, a first checkout, a release, a `release(true)`, and an idle
   client's error; `connect()` promise form and `connect(callback)` form; `pool.query` calling the
   pool's own `connect` (observed through a subclass that overrides `connect`, the same mechanism
   the instrumented pool uses: U4); the error of a checkout that waits past
   `connectionTimeoutMillis` with every client held (its exact message, U3); `end()` called twice.
3. `test/e2e/pg-double-parity.e2e-spec.ts` runs every scenario on the real `pg.Pool` against the
   PostgreSQL 19 container and asserts the expected observation;
   `test/doubles/pg-double-parity.spec.ts` runs the same scenarios on the double (it needs no
   server: the double scripts its connections) and asserts the same expected observations. A
   scenario the double cannot express is a defect of the double: extend it.
4. Record in the pull request: the list of case ids that ran on each major, any adapter defect
   found and its fix, and the observed facts behind U3 (the wait-timeout message) and U4.

Constraints:
- No case of the kit is edited in this task; a disagreement between the kit and §16.2 is reported.
- No sleep-based waiting where an event or a poll with a deadline can be used.
- Follow /bymax-workflow:standards: TS strict, English comments only, timeless, no suppression
  comments.

Verification:
- `pnpm test:e2e` — expected: every conformance case passes on 15 and 19; the parity suite passes
- `pnpm test test/doubles/pg-double-parity.spec.ts` — expected: passes without Docker
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 15.2 to ✅ Done in `docs/tasks/phase-15-e2e-postgres-conformance-and-core.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P15 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 15.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(15.2)`, without attribution trailers.
```

---

### Task 15.3 — Prove the pool lifecycle, the module and acquisition timing

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 15.1
- **Owns**: no public name (the module, pool-lifecycle and acquisition end-to-end suites)

#### Description

Against a real server, prove the registration forms of the module with one to eight connections,
`isLazy` and the boot failures, the injected `pg.Pool` and its disposal after the HTTP server, the
reverse close order within the deadline, and the timing of every acquisition form.

#### Acceptance criteria

- [x] `forRoot` and `forRootAsync` with `useFactory`, `useClass` and `useExisting` each register one
      connection, two named connections, and eight connections on the real adapter (AC-07).
- [x] A connection that is not lazy and whose server is down fails the boot with
      `database.unavailable` naming the connection and no host; with `isLazy: true` the boot
      succeeds and the first use fails with `database.unavailable`; a wrong password fails the boot
      with the original error, not `database.unavailable` (roadmap reading G14).
- [x] The pool injected through `providePostgresPool` is the adapter's `pg.Pool`; a query through it
      works; the suite's adapters set `applicationName` to a name generated per run (§7.2 leaves it
      unset by default), a session with that name and one with `<name>:admin` are visible while
      the application runs, and after `app.close()` the server shows none (AC-19).
- [x] With an HTTP application, a request in flight when `app.close()` is called completes; pools
      close after the HTTP server, in reverse declaration order (observed through `events.onEvent`),
      within `shutdownTimeoutMs`; a connection held past the deadline is destroyed and
      `shutdown_timeout` reports the count (AC-10).
- [x] The promise form, the callback form and `pool.query` each produce one `acquire` observation
      with a finite, non-negative duration and outcome `acquired`; a checkout refused at
      `acquireTimeoutMs` produces `timeout`; the tally and an `observeAcquisitions` listener agree
      (AC-20, U4).

#### Files to create / modify

- ✚ `test/e2e/module.e2e-spec.ts`
- ✚ `test/e2e/pool-lifecycle.e2e-spec.ts`
- ✚ `test/e2e/acquisition.e2e-spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS and PostgreSQL engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0; Testcontainers and Docker for end-to-end suites.

CURRENT PHASE: 15 (e2e-postgres-conformance-and-core) — Task 15.3 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 15.1 is ✅ Done: the container helpers, the superuser client and the harness exist under
  `test/e2e/support/`.
- `@bymax-one/nest-database` exports `BymaxDatabaseModule`, `DatabaseService`;
  `@bymax-one/nest-database/postgres` exports `postgresAdapter`, `providePostgresPool`,
  `InjectPostgresPool`. `@nestjs/testing` and `@nestjs/platform-express` are dev dependencies.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §2.3 "Connection Lifecycle", §2.5 "Multiple Named
  Connections", §4.2 "`BymaxDatabaseModuleAsyncOptions` interface", §7.4 "The Handle and its
  Providers", §7.5 "Measuring Acquisition", §14.5 "Failover, Restart and Network Loss" (the boot
  rows), §14.9 "Shutdown", §18.4 "End-to-end Proof" (Pool lifecycle and Module rows), §23.1
  "Risks" (R5)
- `docs/plans/nest-database-plan.md` § Readings: G14

TASK
Prove, against a real PostgreSQL 19 container (pinned in `test/e2e/support/images.ts`), the module's
registration and boot behaviour, the pool lifecycle around the HTTP server, and acquisition timing.

DELIVERABLES

1. `test/e2e/module.e2e-spec.ts`:
   - `forRoot` with one unnamed connection (`default`), with two named connections and with eight
     (`MAX_DATABASE_CONNECTIONS`), each a separate `postgresAdapter` to the same container; each
     connection answers `DatabaseService.ping({ connection })`.
   - `forRootAsync` with `useFactory` (injecting a config provider by explicit token), `useClass`
     and `useExisting`; each boots and pings.
   - Server stopped (`server.stopServer()`): a non-lazy connection fails `Test.createTestingModule(…)
     .compile()` / `app.init()` with `database.unavailable`, `details.connection` set and no host in
     the message or details; with `isLazy: true` the boot succeeds and the first
     `DatabaseService.ping` rejects with `database.unavailable`; start the server again afterwards.
   - A wrong password: the boot fails with the driver's authentication error unchanged (identity
     of the error class and SQLSTATE `28P01` on it), never `database.unavailable`.
2. `test/e2e/pool-lifecycle.e2e-spec.ts`:
   - A provider using `@InjectPostgresPool()` receives the same object as
     `DatabaseService.handle()`, and `SELECT 1` through it works.
   - The adapters of this suite set `applicationName` to a name generated per run (for example
     `e2e_` followed by random hexadecimal characters): §7.2 leaves `applicationName` unset by
     default, so the application pool's sessions carry no name of the library's, and the admin
     pool's default `nest-database:admin` cannot tell this run's sessions from another's. With that
     name `N`, a superuser query on `pg_stat_activity` with
     `WHERE application_name IN ($1, $1 || ':admin')` and `$1 = N` first returns a row for each
     of the two names while the application runs (after a ping and one admin-pool read, for example
     `DatabaseService.adapter().admin().readServerVersion(context)`, so the filter is proved to
     match), and returns no row after `app.close()`; the adapter's `close` was called once.
   - An HTTP application (`@nestjs/platform-express`) with a route running `SELECT pg_sleep(0.5)`:
     start a request, call `app.close()`, and assert the request completes with 200 and the pools
     closed after it (the `closing` event follows the response).
   - Two connections: the `closing`/`closed` events arrive in reverse declaration order.
   - A client held by the test past `shutdownTimeoutMs`: shutdown resolves, `shutdown_timeout`
     reports `destroyedConnections: 1`, and the server shows the session gone.
3. `test/e2e/acquisition.e2e-spec.ts`: an observer (through the module's tally and an
   `observeAcquisitions` listener) records one `acquired` observation for `pool.connect()`, one for
   `pool.connect(callback)` and one for `pool.query(…)` (U4: `pool.query` goes through `connect`;
   R5); each duration is finite and non-negative; with `pool.max: 1` and the only client held, a
   checkout with `acquireTimeoutMs: 200` is refused, observed as `timeout`, and the error classifies
   as `pool_exhausted`.
4. Record in the pull request: the observed acquisition durations, the boot errors observed, and
   the U4 evidence.

Constraints:
- Every module in a test is closed in `afterEach`/`afterAll`; the container is stopped in
  `afterAll` inside `try/finally`.
- Setup and inspection of the server use the superuser client, never the library.
- Follow /bymax-workflow:standards: TS strict, English comments only, timeless, no suppression
  comments.

Verification:
- `pnpm test:e2e -- module pool-lifecycle acquisition` — expected: all pass
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 15.3 to ✅ Done in `docs/tasks/phase-15-e2e-postgres-conformance-and-core.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P15 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 15.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(15.3)`, without attribution trailers.
```

---

### Task 15.4 — Produce every outage reason for real and match the driver messages

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 15.1
- **Owns**: no public name (the outage end-to-end suite and the standby helper)

#### Description

Produce, against real containers, every reason of §8.3 that a container can produce — stop, restart,
pause, `max_connections` reached, a terminated backend, a standby refusing a write — check each
driver message constant against the real driver, prove the deliberately unclassified codes stay
`null`, and record the SQLSTATE a standby raises for a recovery conflict.

#### Acceptance criteria

- [x] Each reason is produced and classified by the adapter as §8.3 states: `unreachable`
      (`ECONNREFUSED`, `ENOTFOUND`), `timeout` (a paused server), `pool_exhausted`,
      `connection_lost`, `server_unavailable` (`57P01`; `57P03` when the startup window can be hit),
      `too_many_connections` (`53300`), `read_only` (`25006` from a standby), `closed` (AC-21).
- [x] Each message constant of §8.3 is produced by the real driver and matched by equality, or the
      pull request names the driver source line read and why no container scenario produces it
      (U3).
- [x] `57014`, `28P01`, `3D000`, `42501` and a syntax error `42601` produced for real classify as
      `null` (AC-21).
- [x] A server restart with idle connections raises no unhandled error, reports `idle_error`, and a
      ping succeeds afterwards on the same adapter without reopening it (AC-22).
- [x] A read cancelled on the standby by a recovery conflict is recorded with its real SQLSTATE in
      the pull request, and the admin reader's rejection is neither an outage nor a timeout, so the
      service reports `database.admin_read_failed` (U10, roadmap reading G17).

#### Files to create / modify

- ✚ `test/e2e/outage.e2e-spec.ts`
- ✚ `test/e2e/support/postgres-standby.ts`
- ✎ `test/e2e/support/postgres-container.ts` (pause and unpause, extra settings, a network for the
  standby)

#### Agent prompt (EN)

```
You are a senior PostgreSQL reliability engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0; Testcontainers and Docker for end-to-end suites.

CURRENT PHASE: 15 (e2e-postgres-conformance-and-core) — Task 15.4 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 15.1 is ✅ Done: container helpers with stop and start, the superuser client and the pinned
  images exist under `test/e2e/support/`.
- The adapter's classifier lives in `src/postgres/postgres-outage.ts`; its message constants are the
  ones of §8.3.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §8.3 "What the PostgreSQL Adapter Classifies", §8.2 "The Rule",
  §14.4 "Pool Exhausted", §14.5 "Failover, Restart and Network Loss", §14.6 "Read Replicas",
  §18.4 "End-to-end Proof" (Outage row), §23.1 "Risks" (R4), §25.3 "Facts Not Confirmed in
  Official Documentation" (U3, U10)
- The PostgreSQL documentation on streaming replication and hot standby (`pg_basebackup -R`,
  `standby.signal`, `max_standby_streaming_delay`, `hot_standby_feedback`) — read it; do not set
  it up from memory.
- The installed `pg` and `pg-pool` sources (`node_modules/pg/lib`, `node_modules/pg-pool/index.js`)
  for the exact path that raises each message of §8.3.

TASK
Make every outage reason happen against a real server, confirm the classifier on the real errors,
and settle U3 and U10 with evidence.

DELIVERABLES

1. `test/e2e/support/postgres-container.ts`: add `pause()` / `unpause()` (through the container
   runtime API Testcontainers exposes, read from its documentation), extra `-c` settings (for
   `max_connections`), and an optional Docker network so a standby can reach the primary.
2. `test/e2e/support/postgres-standby.ts`: `startStandby(primary)` — a second container of the same
   pinned image that takes a base backup of the primary with `pg_basebackup -R` (a replication role
   created on the primary by the superuser client, `pg_hba` allowing it on the network) and starts
   as a hot standby; waits until `pg_is_in_recovery()` is true and replication caught up; `close()`.
3. `test/e2e/outage.e2e-spec.ts`, one `describe` per reason; each scenario obtains the real error,
   asserts `adapter.classifyError(error)` and `DatabaseService.toUnavailable(error)?.details` (reason
   and connection; no host anywhere in the exception's message or details):
   - `unreachable`: a closed port (`ECONNREFUSED`) and host `nonexistent.invalid` (`ENOTFOUND`, or
     `EAI_AGAIN` where the resolver answers so; record which).
   - `timeout`: pause the container, then `connect` with a short `acquireTimeoutMs`; unpause.
   - `pool_exhausted`: `pool.max: 1`, the only client held, a second checkout.
   - `connection_lost`: a query running while the server is stopped; a backend killed by the
     superuser with `pg_terminate_backend` while idle and then used.
   - `server_unavailable`: `57P01` from `pg_terminate_backend` on a running query, and `57P03` by
     connecting during startup if the window can be hit reliably (otherwise record that).
   - `too_many_connections`: a container started with a small `max_connections`; open clients until
     the server refuses with `53300`.
   - `read_only`: a write through an adapter pointed at the standby fails with `25006`.
   - `closed`: `pool.query` after `pool.end()`; a query on a client after `client.end()`.
   - Not classified, each produced for real and asserted `null`: `57014` (`SET statement_timeout`
     then `pg_sleep`), `28P01` (wrong password), `3D000` (unknown database), `42501` (a role without
     privilege selecting from a table), `42601` (a syntax error).
   - Idle errors: connect three clients, release them, restart the server; assert no
     `uncaughtException` or `unhandledRejection` (process listeners installed for the test and
     removed after), `idle_error` reported through `events.onEvent` and the tally, and `ping`
     succeeding afterwards on the same adapter.
4. Driver messages (U3, R4): for each message constant of §8.3 — `Connection terminated due to
   connection timeout`, `timeout expired`, `timeout exceeded when trying to connect`,
   `Connection terminated unexpectedly`, `Connection terminated`, `Client has encountered a
   connection error and is not queryable`, `Cannot use a pool after calling end on the pool`,
   `Client was closed and is not queryable` — assert that a scenario above produced an error whose
   `message` equals it exactly. For a message no container scenario can produce, add no fake: write
   in the pull request the file and line of the installed driver that raises it.
5. Recovery conflict (U10): on the standby, start a long read inside a repeatable-read transaction
   while the primary deletes the rows it reads and vacuums them, with the standby configured so
   that it cancels the read rather than wait; record the SQLSTATE and message class in the pull
   request; run one admin read of the adapter's reader against the standby in the same condition
   and assert that `classifyError` returns `null` and that the error is not `57014`/`55P03`, so the
   admin service maps it to `database.admin_read_failed` (G17).
6. A defect found in the classifier is fixed in `src/postgres/postgres-outage.ts` with a unit test
   (a match and a near miss), never by loosening equality to a substring.

Constraints:
- Exact message equality only; no substring match anywhere.
- Each scenario restores the server (unpause, start) in `finally`.
- Follow /bymax-workflow:standards: TS strict, English comments only, timeless, no suppression
  comments.

Verification:
- `pnpm test:e2e -- outage` — expected: all pass
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 15.4 to ✅ Done in `docs/tasks/phase-15-e2e-postgres-conformance-and-core.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P15 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 15.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(15.4)`, without attribution trailers.
```

---

### Task 15.5 — Prove the translation through nest-core's envelope, readiness and a scrape

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 15.4
- **Owns**: no public name (the automatic-translation and observability end-to-end suites)

#### Description

Build a real NestJS HTTP application with the envelope filter, the unexpected-error sink, the health
module and the metrics module of `@bymax-one/nest-core`, and prove against a real server that a route
with no `guard` answers 503 `database.unavailable` inside the envelope, that the NestJS execution
order the interceptor relies on holds (U17), that readiness goes `down` without a message, and that
a scrape shows all seven metrics.

#### Acceptance criteria

- [x] With the server stopped, a route with no `guard` answers 503, the body carries the code
      `database.unavailable` once inside nest-core's envelope and no `details`, and the
      unexpected-error sink receives the exception with the driver's error on `cause` (AC-15).
- [x] Every case of §14.13 that needs a server behaves as stated: `ECONNREFUSED` → 503; wrapped in
      `guard` → the same answer and one `unavailable` event; a route's own `HttpException` with an
      outage `cause` untouched; `42601` untouched (500); two connections on one engine → no
      `details.connection` on the exception; one connection → it names it; an `Observable` that
      errors with an outage → translated (AC-14).
- [x] A guard's database lookup that fails with an outage is not translated by the interceptor and
      is translated when the guard uses `guard`; a controller in a module that does not import
      `BymaxDatabaseModule` is still translated (U17).
- [x] `DatabaseHealthIndicator` is discovered by nest-core's health module: `up` with the server
      running, `down` when it is stopped, `details` with `connections` and `reasons` only, no
      message, host or stack (AC-23).
- [x] A scrape through nest-core's metrics module shows the seven metrics of §9.2 with their names,
      types, label names and histogram buckets, a sample for every label combination from the first
      scrape, all on the registry nest-core handed over and none on the client's default registry
      (AC-24, AC-25).
- [x] `pnpm mutation` on the source files this phase changed reaches 100% before the phase pull
      request.

#### Files to create / modify

- ✚ `test/e2e/support/nest-core-app.ts`
- ✚ `test/e2e/outage-translation.e2e-spec.ts`
- ✚ `test/e2e/observability.e2e-spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS platform engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1;
Testcontainers and Docker for end-to-end suites.

CURRENT PHASE: 15 (e2e-postgres-conformance-and-core) — Task 15.5 of 5 (LAST of this phase)

PRECONDITIONS
- Tasks 15.1–15.4 are ✅ Done.
- `@bymax-one/nest-core@^1.8.0` and `@prometheus-io/client@^0.16.1` are dev dependencies (added by
  phase P10, whose first task verified their typings); `@bymax-one/nest-database/observability`
  exports `DatabaseHealthIndicator`, `DatabasePoolMetrics` and the metric name constants.
- The core binds `DatabaseOutageInterceptor` under `APP_INTERCEPTOR` unless
  `isOutageTranslationEnabled` is `false`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §8.5 "Automatic Translation — `DatabaseOutageInterceptor`",
  §14.13 "Automatic Outage Translation", §9 "Observability (`./observability`)" (introduction),
  §9.1 "Readiness — `DatabaseHealthIndicator`", §9.2 "Metrics — `DatabasePoolMetrics`",
  §18.4 "End-to-end Proof" (Automatic translation and Observability rows), §25.3 "Facts Not
  Confirmed in Official Documentation" (U17, U18)
- The README and shipped typings of `@bymax-one/nest-core` 1.8 for its envelope filter, its
  unexpected-error sink, its health module and its metrics module (how each is registered and how
  a test observes the sink); read them, do not write their API from memory.

TASK
Prove the automatic outage translation through the family's real error envelope, the NestJS
execution order it depends on, and the readiness and metrics contributions through the real
`@bymax-one/nest-core` modules, all against a real PostgreSQL container.

DELIVERABLES

1. `test/e2e/support/nest-core-app.ts`: `createNestCoreApp(options)` builds and starts an HTTP
   application (`@nestjs/platform-express`) importing nest-core's error-envelope, health and
   metrics modules as its documentation prescribes, `BymaxDatabaseModule.forRoot` with one or two
   `postgresAdapter` connections to the container, a spy on the unexpected-error sink, and these
   controllers: `GET /query` (a query through the injected pool, no `guard`); `GET /guarded` (the
   same through `DatabaseService.guard`); `GET /own-http-exception` (throws an `HttpException` whose
   `cause` is a driver outage error it obtained); `GET /syntax` (a statement with a syntax error);
   `GET /observable` (returns an `Observable` that errors with the driver's error); `GET /second`
   (a query on the second connection); a route behind a guard that queries the pool, in two
   variants, with and without `guard`; a controller declared in a module that does not import
   `BymaxDatabaseModule`.
2. `test/e2e/outage-translation.e2e-spec.ts` (server stopped with `server.stopServer()` where the
   case needs it, restarted in `finally`):
   - `/query` → 503, the body's code (where nest-core's envelope puts it) is `database.unavailable`
     and appears once, there is no `details`, no host and no driver message in the body; the sink
     spy received one exception whose `cause` is the driver's error (AC-15).
   - `/guarded` → the same answer; `events.onEvent` saw one `unavailable`, not two.
   - `/own-http-exception` → its own status and body, untouched.
   - `/syntax` → 500 through the envelope, the error not translated.
   - Two connections on one engine, `/second` failing → 503 and the exception (from the sink) has
     no `details.connection`; with one connection it names it.
   - `/observable` → 503.
   - A successful `/query` with the server running → 200, body unchanged.
   - The guard variant without `guard` → not `database.unavailable` (the guard runs before the
     interceptor); with `guard` → 503 `database.unavailable` (U17).
   - The controller of the module that does not import `BymaxDatabaseModule` → 503 (a provider
     under `APP_INTERCEPTOR` applies to every handler, U17).
   - `isOutageTranslationEnabled: false` → `/query` is not translated; `/guarded` still is.
3. `test/e2e/observability.e2e-spec.ts`:
   - Readiness through nest-core's health endpoint: `up` with the server running; after
     `stopServer()`, `down` within the indicator's 2000 ms timeout, `details.connections` and
     `details.reasons` only, and no message, host or stack in the serialized details (AC-23).
   - A scrape through nest-core's metrics endpoint, on the first request after boot: each of the
     seven metric names of §9.2 with its `TYPE`, its label names, the twelve histogram buckets
     `0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10`, and one sample for every
     label combination (connections × engine × both pools × each closed set), with label values
     only from closed sets (AC-25).
   - The registry the contributor received is nest-core's, and the client's default registry holds
     none of the seven metrics (AC-24).
   - After `n` queries through the injected pool, the histogram's count for the application pool
     with outcome `acquired` has grown by at least `n` (each `pool.query` is one timed
     acquisition, §7.5; a readiness ping in between adds its own).
     This application registers no admin module, so it makes no admin read: the admin-read and
     cache-hit counters are asserted here only as present at zero for every combination, as
     above.
4. Record in the pull request the U17 evidence (the observed order and the cross-module binding).
5. Before opening the phase pull request, run `pnpm mutation` (incremental) on every source file
   the phase changed, and kill every surviving mutant with a unit test.

Constraints:
- The library ships no exception filter; the test uses nest-core's.
- Nothing is mocked inside the request path except the sink spy; the database is real.
- Follow /bymax-workflow:standards: TS strict, English comments only, timeless, no suppression
  comments.

Verification:
- `pnpm test:e2e` — expected: every suite of the phase passes
- `pnpm mutation` — expected: 100% on the source files this phase changed
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 15.5 to ✅ Done in `docs/tasks/phase-15-e2e-postgres-conformance-and-core.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P15 row in `docs/plans/nest-database-plan.md` (status ✅ when all five tasks are done,
   `5/5`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 15.5 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(15.5)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 15.1 ✅ 2026-12-13 — the two images are pinned by digest in one file, the container helpers, the PostgreSQL conformance harness, the smoke suite and the end-to-end CI job

- 15.2 ✅ 2026-12-13 — the conformance kit runs on PostgreSQL 15 and 19 (38 cases each, none skipped) and the pg double is held to the real driver by ten shared scenarios

- 15.3 ✅ 2026-12-13 — the module's four registration forms with one, two and eight connections, the boot failures, the injected pool, the shutdown order around the HTTP server and the acquisition timing, all against a real server

- 15.4 ✅ 2026-12-13 — every outage reason of the PostgreSQL adapter produced against real PostgreSQL 15 and 19 servers, the eight driver messages matched by equality, the deliberately unclassified codes proven null, idle errors and mid-read drops survived, and the recovery conflict recorded as SQLSTATE 40001 (admin_read_failed)

- 15.5 ✅ 2026-12-13 — the automatic outage translation through nest-core's envelope against a real server (the sink, guard, observable, two-connection and cross-module cases), readiness down without a message, and a scrape of the seven metrics on nest-core's registry

<!-- entries will be added as tasks complete -->
