# Phase 16 — e2e-admin-reads

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 6 / 6 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-13
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P16
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

Every subpath is built and unit-tested: the core, `./shared`, `./testing` with the conformance kit,
`./admin` with its read pipeline, text rules and cache, `./observability`, and `./postgres` with
its reader, constant check, sections and providers. Phase 15 added the end-to-end harness: the
PostgreSQL 15 and 19 images pinned by digest in one place, a Testcontainers-based harness under
`test/e2e/`, the conformance loop on both versions, and the outage, lifecycle and translation
suites. `pnpm test:e2e` runs in CI.

This phase proves the admin surface against real servers: every read against known data, every
unavailable state of §14.1 and §14.2, the admin-access checks role by role, the operation-text and
client-address rules, the cache, the budgets, the time limit, the read-only guarantee and the
injection refusal, and finally the reads through PgBouncer in transaction mode. It also settles
the unconfirmed facts U1, U2, U7, U8, U9, U14, U15, U16, U19, U20, U21, U22, U24, U25 and U26 of
§25.3; each finding is encoded as an assertion and written in the pull request description.

---

## Rules-of-phase

1. Each finding about an unconfirmed fact is recorded in the pull request, and the test asserts
   what the server actually did, so the assertion itself is the durable record.
2. No test relaxes a bound to pass: a failure is a defect of the library or a wrong fact, never a
   reason to widen a limit.
3. The suite measures and reports the share of withheld operation texts (§23.1, R11).
4. Every image is pinned by digest in the one place phase 15 created; a new image (PgBouncer) is
   pinned there too.
5. Containers are stopped even when a test fails; suites run one at a time (`--runInBand`).
6. The library's source changes only to fix a defect a test exposes, with a unit test that fails
   without the fix.

---

## Reference docs

- `docs/technical_specification.md` §10.2–§10.8, §11, §13.4, §13.5, §14.1, §14.2, §14.3, §14.8,
  §14.10, §14.11, §14.12, §17, §18.4, §23.1, §25.3, §26
- `docs/plans/nest-database-plan.md` § Facts not confirmed in official documentation, § Readings
  (G13, G17, G18, G20, G21, G57, G58)
- `test/e2e/` — the harness, the pinned images and the container helpers of phase 15
- `CLAUDE.md` § Critical Rules 5 and 8
- `/bymax-workflow:standards` skill

---

## Task index

| ID   | Task                                                                                | Status  | Priority | Size | Depends on |
| ---- | ----------------------------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 16.1 | Prove the admin reads against known data                                            | ✅ Done | P0       | L    | 15.5, 9.3  |
| 16.2 | Prove the source and privilege states of §14.1 and §14.2                            | ✅ Done | P0       | M    | 16.1       |
| 16.3 | Prove the admin-access checks role by role                                          | ✅ Done | P0       | L    | 16.1       |
| 16.4 | Prove the operation-text rules and the client-address bounds                        | ✅ Done | P0       | L    | 16.1       |
| 16.5 | Prove the cache, injection refusal, budgets, time limit and the read-only guarantee | ✅ Done | P0       | L    | 16.1       |
| 16.6 | Prove the admin reads through PgBouncer in transaction mode                         | ✅ Done | P1       | M    | 16.5       |

---

## Tasks

### Task 16.1 — Prove the admin reads against known data

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 15.5, 9.3
- **Owns**: no public name (the known-data admin suite and the shared admin fixture)

#### Description

Seed a PostgreSQL 15 and a PostgreSQL 19 container with data whose figures the test knows, run
every common read, every section and the server-version read through `DatabaseAdminService`, and
assert each figure against the server's own answer. Settle U7, U9, U24 (the slow-operation
statement's part) and U26, the facts these reads depend on.

#### Acceptance criteria

- [x] On both versions, `getStoreSize` returns the database's name and a `totalBytes` equal to
      `pg_database_size(current_database())` read by the test's superuser connection; `dataBytes`
      and `indexBytes` are `null` (§11.2).
- [x] `listDatasets` returns the seeded tables with `totalBytes`, `dataBytes` and `indexBytes` equal
      to the server's size functions, `kind: 'table'`, the same order on two consecutive reads, and
      `isTruncated` set only when more tables exist than `limit`; the dataset read reports
      `isScanTruncated: false` (§11.3, §18.4, AC-31).
- [x] `getSessionsByState` reports a held open transaction under `idle_in_transaction`, a blocked
      session in `waitingOnLock`, the admin read's own session as `active`, and `limit` equal to
      `max_connections` (§11.4).
- [x] `listSlowOperations` reports a statement run a known number of times with exactly that
      `calls`, on a container started with `pg_stat_statements` preloaded (§11.5), with
      `hasHiddenOperations: false` for the monitoring role of §17.1.
- [x] Each section of §11.6 returns the shape stated there against known data (dead rows after a
      known delete for `postgres.vacuum`, a rollback counted by `postgres.database_activity`,
      `isInRecovery: false` and the version for `postgres.server`), and no section carries a host,
      an address, a path or a role name.
- [x] U7: every function and clause listed in U7 (`quote_ident`, `left`, `host`, `FILTER`,
      `pg_namespace.nspname`, `current_setting('max_connections')` read by a role with no
      privilege, `ALTER ROLE … CONNECTION LIMIT`) runs on 15 and 19 inside these reads or the
      fixture, and the test fails if any of them errors.
- [x] U9: the suite creates a partitioned table with two partitions and a materialized view, and
      asserts what `listDatasets` reports for each on 15 and on 19; the observed behaviour is
      written in the pull request description for the README (task 18.1).
- [x] `describeConfig().serverVersion` equals `postgres.server.version` and the container's
      `SHOW server_version`, read as the monitoring role of §17.1 and as a role without
      `pg_monitor`, on 15 and 19 (§18.4, AC-30); this settles U26.
- [x] U24: the slow-operation statement of §11.5 (its `LEFT JOIN … ON true` with `ORDER BY … LIMIT`
      over the joined rows) runs on 15 and 19 for each sort key, and the test fails if it errors.

#### Files to create / modify

- ✚ `test/e2e/admin/admin-fixture.ts` — boots a Nest application with `BymaxDatabaseModule`,
  `BymaxDatabaseAdminModule` and a `postgresAdapter` against a given container, creates the
  monitoring role of §17.1, seeds known data, and exposes a superuser `pg.Client` for the test's
  own assertions
- ✚ `test/e2e/admin/admin-known-data.e2e-spec.ts`

#### Agent prompt (EN)

```
You are a senior database and test engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Testcontainers,
pg ^8.23.0, PostgreSQL 15 and 19 images pinned by digest.

CURRENT PHASE: 16 (e2e-admin-reads) — Task 16.1 of 6 (FIRST of this phase)

PRECONDITIONS
- Phases 0–15 are merged: every subpath is implemented and unit-tested; `pnpm test:e2e` runs the
  conformance, lifecycle, outage and translation suites against PostgreSQL 15 and 19.
- Under `test/e2e/` phase 15 left the image digests (one module), the container helpers and the
  PostgreSQL conformance harness. List `test/e2e/` and read those files first; reuse them and never
  pin an image a second time.
- Docker is running (`docker info` succeeds).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.4 "`IDatabaseAdminReader`" (`readDatasets`,
  `readServerVersion`), §6.5 "The Common Read Model" (`RawDatasets`), §10.3
  "`DatabaseAdminService`", §10.4 "Result Shapes" (with "The server version"), §11.1 "The Read
  Envelope", §11.2 "Store Size", §11.3 "Datasets", §11.4 "Sessions", §11.5 "Slow Operations"
  (Step 2 and Step 3 only), §11.6 "Engine-specific Sections", §11.8 "Server Version", §17.1 "The
  Monitoring Role", §17.2 "`pg_stat_statements`", §18.4 "End-to-end Proof" (Admin reads row),
  §23.2 "Known Limitations" (L2, L3, L9), §25.3 "Facts Not Confirmed in Official Documentation"
  (U7, U9, U24, U26)
- `test/e2e/` (the phase 15 harness and image module)

TASK
Build the admin end-to-end fixture the rest of the phase reuses, and prove every common read and
every PostgreSQL section against data whose figures the test knows, on PostgreSQL 15 and 19.

DELIVERABLES

1. `test/e2e/admin/admin-fixture.ts`:
   - `startAdminServer(version: 15 | 19, options?: { preload?: boolean; settings?: Record<string, string> })`
     starts the pinned image (with `-c shared_preload_libraries=pg_stat_statements` when `preload`
     is true, and `-c key=value` for each setting), and returns the container plus a superuser
     `pg.Client` for the test's own facts.
   - `createMonitoringRole(client, name)` runs the five statements of §17.1 verbatim (a generated
     password, `CONNECT`, `pg_monitor`, `default_transaction_read_only = on`,
     `CONNECTION LIMIT 5`). This exercises `ALTER ROLE … CONNECTION LIMIT` (U7).
   - `createPlainRole(client, name)` creates a login role with a generated password and `CONNECT`
     on the database, and no `pg_monitor`, for the reads that must hold without it.
   - `bootAdminApp(container, adminOptions?)` builds a Nest testing module with
     `BymaxDatabaseModule.forRoot({ connections: [{ adapter: postgresAdapter({ connectionString,
     admin: { connectionString: <monitoring role> } }) }] })` and
     `BymaxDatabaseAdminModule.forRoot(adminOptions)`, initialises it, and returns the
     `DatabaseAdminService` and a `close()` that shuts the application down.
   - Every helper stops what it started in an `afterAll`, even when a test fails.
2. `test/e2e/admin/admin-known-data.e2e-spec.ts`, one `describe` per version (15 and 19), with
   these tests (Arrange–Act–Assert, one behaviour each):
   - Store size: `store` equals `current_database()`; `totalBytes` equals the superuser's
     `pg_database_size(current_database())` read just before (allow no tolerance unless the test
     proves the server wrote between the two reads; if it does, read both inside a quiet window);
     `dataBytes` and `indexBytes` are `null`.
   - Datasets: seed three tables of different sizes (fixed row counts, one with an index), run
     `ANALYZE`, then assert every figure against `pg_total_relation_size`, `pg_table_size`,
     `pg_indexes_size` and `n_live_tup` read by the superuser; order by `total_bytes` and by
     `record_estimate`; two consecutive reads return the same order; `limit: 2` on three tables
     sets `isTruncated: true` and returns two items, and `limit: 100` sets `isTruncated: false`.
     The adapter's own dataset read, called through `DatabaseService.adapter(name).admin()
     .readDatasets` with the same two limits, resolves `isScanTruncated: false` both times.
   - Server version: `describeConfig({ shouldBypassCache: true })` returns a `serverVersion` equal
     to `getEngineSection(POSTGRES_SECTIONS.server)`'s `version` and to the string the superuser
     reads with `SHOW server_version`, unchanged (not parsed); the same holds on an application
     whose admin pool uses a role from `createPlainRole` (no `pg_monitor`). This is the proof of
     U26: a failure under either role means the fact is false, and it is raised to the owner,
     never relaxed.
   - Sessions: hold one transaction open (`BEGIN; SELECT 1;` on a second client, not committed) and
     one session blocked on a row lock held by a third client; assert `idle_in_transaction >= 1`,
     `waitingOnLock >= 1`, at least one `active` (the read's own session), `byState` lists every
     member of `capabilities.sessionStates` with zeros included, and `limit` equals
     `current_setting('max_connections')` as a number. Release the clients afterwards.
   - Slow operations (preloaded container): `SELECT pg_stat_statements_reset()` as superuser, run a
     marked parameterised statement exactly 7 times through the application pool, then assert one
     item has `calls: 7`, `totalTimeMs > 0`, `meanTimeMs` equal to `totalTimeMs / calls`, and a
     `text` that contains `$1` and not the bound value; `since` is an ISO 8601 string,
     `evictions` a number and `hasHiddenOperations` `false` (the monitoring role holds
     `pg_monitor`). Read once per sort key (`total_time`, `mean_time`, `calls`) so the three step 2
     statements run on the version (U24).
   - Sections: `postgres.vacuum` after deleting a known number of rows (with autovacuum disabled on
     that table) reports `deadEstimate` equal to that number and a `deadRatio` computed as §11.6
     states; `postgres.buffer_cache` reports `hitRatio` computed from its two counters or `null`
     when both are zero; `postgres.database_activity` reports `rollbacks` increased by one after a
     rolled-back transaction; `postgres.server` reports `isInRecovery: false`, a `versionNumber`
     whose major is the container's, and an `adminRole` with eight members.
   - No secret or host in sections: serialise every section result and assert it contains neither
     the container's host, the mapped port, the monitoring role's name, nor its password.
   - U9: create a partitioned table with two partitions and a materialized view, `ANALYZE`, read
     `listDatasets({ limit: 100 })`, and assert the exact set of names that appear. Write the
     assertion from what the server does on each version (run it once, observe, then encode); the
     JSDoc of the test states the observed behaviour so task 18.1 can copy it into the README.
3. A short block in the pull request description: the U7 and U24 items exercised and where, the
   U9 result per version, and the U26 result per version and role.

Constraints:
- The library is used only through its public subpaths (`@bymax-one/nest-database`,
  `…/admin`, `…/postgres`); the superuser client is the test's own and is never handed to the
  library.
- No test relaxes a bound or retries until green; a flaky figure means the test reads at the wrong
  moment, which is fixed by ordering, never by tolerance.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm test:e2e -- test/e2e/admin/admin-known-data.e2e-spec.ts` — expected: passes on 15 and 19
- `docker ps -a --filter "label=org.testcontainers=true"` after the run — expected: nothing left
  running
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 16.1 to ✅ Done in `docs/tasks/phase-16-e2e-admin-reads.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P16 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 16.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(16.1)`, without attribution trailers.
```

---

### Task 16.2 — Prove the source and privilege states of §14.1 and §14.2

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 16.1
- **Owns**: no public name (the unavailable-states admin suite)

#### Description

Produce each case of §14.1 (the slow-operation source absent, not loaded, unreadable, hidden from
the role, empty) and of §14.2 (insufficient privilege) against a real server, assert the outcome,
the reason, the remedy code and `hasHiddenOperations`, and prove that wiring the admin module and
calling `describeConfig()` never fail because of the server's state.

#### Acceptance criteria

- [x] Each row of §14.1 produces its stated outcome on 15 and 19: `source_not_installed` with
      `postgres.create_extension`, `source_not_loaded` with `postgres.preload_library`; for a role
      without `pg_read_all_stats`, `insufficient_privilege` with `postgres.grant_pg_monitor` when
      none of its own statements reaches `minCalls` and another role's are recorded, `ok` with its
      own statements and `hasHiddenOperations: true` when some rank, and
      `hasHiddenOperations: false` when no other role's statement is recorded (the fixture resets as
      the reading role itself, because the reset call is recorded after the reset under the role
      that ran it); `ok` with no items and
      `hasHiddenOperations: false` under `pg_stat_statements.track = none` and below `minCalls`
      with nothing hidden (AC-33, AC-43).
- [x] Each row of §14.2 produces its stated outcome, including a role that cannot connect being
      reported as `database.admin_read_failed` and never `database.unavailable` (AC-33).
- [x] A role without `pg_monitor`, while a second role holds an open session on the database, counts
      that session under `unknown` and in `total`, and not in `byClient`; with `pg_monitor` the same
      session is counted under its own state (AC-42).
- [x] The admin module wires and the application boots in every state above, and with the database
      stopped (AC-27).
- [x] `describeConfig()` reports `slowOperationSource` for each state and, with the database
      stopped, resolves with `isReachable: false` and `serverVersion: null` instead of rejecting,
      and is not stored (AC-29, AC-30, roadmap G13).
- [x] U1: for a role without `pg_read_all_stats`, the extension shows another role's entries with
      a `NULL` `queryid` and the text `<insufficient privilege>`; the read counts them as hidden and
      lists none of them; what the view shows that role is recorded in the pull request.
- [x] U25: for a role without `pg_read_all_stats`, another role's row of `pg_stat_activity` has
      `state`, `wait_event_type`, `client_addr` and `backend_type` `NULL` and `datname` set; the
      observed columns are recorded in the pull request.
- [x] U2: the extension created without the preload makes the view raise SQLSTATE `55000`, mapped
      to `source_not_loaded`; the SQLSTATE and message observed are recorded.
- [x] U8: the suite reads `SHOW compute_query_id` on the default container, asserts query
      identifiers are recorded (`queryid IS NOT NULL` rows exist after a statement runs), and
      records the setting's value.

#### Files to create / modify

- ✚ `test/e2e/admin/admin-unavailable.e2e-spec.ts`

#### Agent prompt (EN)

```
You are a senior database and test engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Testcontainers,
pg ^8.23.0, PostgreSQL 15 and 19 images pinned by digest.

CURRENT PHASE: 16 (e2e-admin-reads) — Task 16.2 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Task 16.1 is ✅ Done: `test/e2e/admin/admin-fixture.ts` starts a pinned container (optionally
  preloaded, optionally with `-c` settings), creates the §17.1 monitoring role and boots a Nest
  application with the core, admin and PostgreSQL modules.
- Docker is running.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §10.1 "`BymaxDatabaseAdminModule`", §10.4 "Result Shapes"
  (`DatabaseAdminConfig`), §11.5 "Slow Operations" (Step 1, the failure mapping and the
  `track = none` paragraph, the Hidden entries bullets), §11.4 "Sessions" (Rows the role may not
  inspect), §14.1 "The Source of Slow Operations is Absent", §14.2 "Insufficient Privilege",
  §17.1 "The Monitoring Role", §17.2 "`pg_stat_statements`", §17.4 "Remedy Codes", §18.4
  "End-to-end Proof" (Privilege row), §25.3 "Facts Not Confirmed in Official Documentation" (U1,
  U2, U8, U25)
- `docs/plans/nest-database-plan.md` § Readings, rows G13, G17 and G58
- `test/e2e/admin/admin-fixture.ts`

TASK
Produce every state of §14.1 and §14.2 against a real server and assert the outcome the
specification states, with the remedy code, and prove that no server state fails the wiring or
`describeConfig()`.

DELIVERABLES

1. `test/e2e/admin/admin-unavailable.e2e-spec.ts`, run on 15 and 19, with one test per row:
   - **Not created**: default container, no `CREATE EXTENSION`. The application boots;
     `listSlowOperations()` resolves `status: 'not_available'`, `reason: 'source_not_installed'`,
     `remedy: 'postgres.create_extension'`; `getStoreSize()`, `listDatasets()` and
     `getSessionsByState()` still resolve `ok`; `describeConfig().slowOperationSource.state` is
     `source_not_installed`.
   - **Created, not preloaded** (U2): `CREATE EXTENSION pg_stat_statements` as superuser on a
     container started without the preload. Assert `source_not_loaded` with
     `postgres.preload_library`. Separately, as superuser, select from the view and assert the
     error's `code` is `55000`; record its message in the pull request (do not assert the message
     text: it is not part of the library's contract).
   - **Loaded, role lacks `pg_read_all_stats`** (U1, AC-43): on a preloaded container, create a
     second application role and an admin role with `CONNECT` only (no `pg_monitor`). As
     superuser, reset the statistics (`SELECT pg_stat_statements_reset()`); then let the second
     role run a marked statement `n` times. Read as the admin role (the library's own admin reads
     are recorded under that role too, so they rank like any statement of the role):
     - only hidden: with `minCalls` above every count of the admin role's own statements, the read
       resolves `not_available` / `insufficient_privilege` / `postgres.grant_pg_monitor`;
     - mixed: with `minCalls: 1`, the read resolves `ok` with the admin role's own statements, no
       item of the second role, and `hasHiddenOperations: true`;
     - with `pg_monitor` granted to the admin role, the read resolves `ok`, the second role's
       statement is ranked and `hasHiddenOperations` is `false`;
     - nothing hidden: the reset is itself a statement the extension records, after the reset
       and under the role that ran it (the example session of the PostgreSQL documentation of
       `pg_stat_statements` lists `SELECT pg_stat_statements_reset(0,0,0)` with `calls` 1 right
       after a full reset). A reset run by the superuser is therefore a hidden entry for a role
       without `pg_read_all_stats`, and this case cannot use one. Instead, as superuser,
       `GRANT EXECUTE` on the reset function to the admin role (read its signature on each version
       with `\df pg_stat_statements_reset`: it gained a parameter in a later major), then reset
       on a dedicated client logged in as the admin role, and let no other role send a statement
       until the read (no ping, no readiness probe and no superuser statement in between). Read
       as that role without `pg_monitor`: `hasHiddenOperations: false`. On the same client,
       `SELECT count(*) FROM pg_stat_statements WHERE queryid IS NULL` must also be `0`, so the
       fixture is proved, not assumed. Then, as superuser, run `SELECT pg_stat_statements_reset()`
       and read again as the admin role: the superuser's recorded reset is now a hidden entry and
       the read reports `hasHiddenOperations: true` (or `not_available` /
       `insufficient_privilege` when none of the admin role's statements reaches `minCalls`), which
       accounts for that entry explicitly.
     As the admin role without `pg_monitor`, select `queryid` and `query` of the second role's
     entries directly from the view and record what the extension shows (a `NULL` `queryid` and
     the text `<insufficient privilege>` expected by §25.3, U1).
   - **The view not readable** (SQLSTATE `42501`): `REVOKE SELECT ON <schema>.pg_stat_statements
     FROM PUBLIC` (and on `pg_stat_statements_info`) as superuser; the admin role without
     `pg_monitor` gets `not_available` / `insufficient_privilege`.
   - **`pg_stat_statements.track = none`**: a preloaded container started with that setting;
     the read resolves `ok` with `items: []` and `hasHiddenOperations: false`.
   - **Below `minCalls`**: a statement run 3 times and `listSlowOperations({ minCalls: 4 })` on a
     freshly reset view, read by the monitoring role, resolves `ok` with no item for it and
     `hasHiddenOperations: false`.
   - **§14.2, sessions without `pg_read_all_stats`** (U25, AC-42): a second role holds an open
     session on the database (from the test process, so it has an address). Read as an admin role
     without `pg_monitor`: that session is counted under `unknown` and in `total`, is not in
     `waitingOnLock`, and it is counted in no `byClient` group (a group of the same address counts
     only the sessions the admin role can see). Grant `pg_monitor` and read again: the same session
     is counted under its own state. As the role without `pg_monitor`, select `datname`, `state`,
     `wait_event_type`, `client_addr` and `backend_type` of that session from
     `pg_stat_activity` and record what the server shows.
   - **§14.2, a role that cannot connect**: `REVOKE CONNECT ON DATABASE <db> FROM PUBLIC` and use
     an admin role without `CONNECT`; every server read rejects with
     `DatabaseException` code `database.admin_read_failed`; assert it is not
     `database.unavailable` (an authentication or permission failure is not an outage, decision
     D13). `describeConfig()` still resolves.
   - **§14.2, tables a role may not read**: grant the admin role nothing on a schema holding a
     table, read `listDatasets`, and assert what the server shows; assert `isTruncated` depends
     only on `limit` (the PostgreSQL reader cuts no scan and reports `isScanTruncated: false`,
     §11.3, §14.2). Record the observed visibility in the pull request (roadmap G58).
   - **§14.2, `42501` on a common read**: `REVOKE SELECT ON pg_catalog.pg_stat_activity FROM PUBLIC`
     as superuser and read sessions as a role without `pg_monitor`: `not_available` /
     `insufficient_privilege`.
   - **Wiring never fails** (AC-27): boot the application with the admin module while the
     container is stopped (the connection `isLazy: true` so the core boots); the admin module
     registers.
   - **`describeConfig()` when down** (AC-29, AC-30): with the container stopped,
     `describeConfig()` resolves `isReachable: false`, `slowOperationSource: null`,
     `serverVersion: null`, `adminAccess: null`, and is not
     stored by the cache (a second call after restarting the server reads it live).
   - **U8**: on the default container, `SHOW compute_query_id` is recorded, and after a statement
     runs `SELECT count(*) FROM pg_stat_statements WHERE queryid IS NOT NULL` is positive.
2. In the pull request description: U1, U2, U8 and U25 findings per version, and the §14.2 table
   visibility finding.

Constraints:
- Every privilege change is made by the test's superuser client, never by the library; the
  library only reads.
- Assert codes, reasons and remedy strings exactly as §14.1, §14.2 and §17.4 state them.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm test:e2e -- test/e2e/admin/admin-unavailable.e2e-spec.ts` — expected: passes on 15 and 19
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 16.2 to ✅ Done in `docs/tasks/phase-16-e2e-admin-reads.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P16 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 16.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(16.2)`, without attribution trailers.
```

---

### Task 16.3 — Prove the admin-access checks role by role

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 16.1
- **Owns**: no public name (the admin-access suite)

#### Description

Create one role per condition of §11.7 and prove that each reports its member `true` and
`canWrite: true`, that the §17.1 monitoring role reports every member `false`, and that a catalog
filled past `POSTGRES_PRIVILEGE_SCAN_LIMIT` with empty schemas reports `null`. Settle U14, U15,
U16 and U24.

#### Acceptance criteria

- [x] On 15 and 19, each of the nine roles of the §18.4 "Admin access" row (a superuser,
      `CREATEROLE`, `CREATEDB`, a member of `pg_write_all_data`, a member of
      `pg_write_server_files`, `CREATE` on the database, `CREATE` on a schema, `INSERT` on one
      table, `UPDATE` on one column) reports its `PostgresAdminRole` member `true` in
      `postgres.server` and `canWrite: true` in `describeConfig().adminAccess` (AC-47); every role
      but the superuser reports `false` for the members it was not granted, except `canWriteTable`
      of the `pg_write_all_data` member, which is recorded and not asserted (whether
      `has_table_privilege` reports that role's implicit table access is not stated by the
      documentation).
- [x] The role of §17.1 reports every member `false`, `isSuperuser: false` and `canWrite: false`
      (AC-47).
- [x] With more than 10000 empty, ungranted schemas, the monitoring role reports
      `canCreateInSchema: null` and `canWrite: null`, never `false` (AC-47).
- [x] U15: a `CREATE` on a schema granted to `PUBLIC`, a table privilege held through membership
      of a role that holds it, and ownership of a table each answer `true`; a superuser answers
      `true` for every privilege-function check.
- [x] U16: `pg_write_server_files` and `pg_execute_server_program` exist on 15 and 19, so neither
      check is `null` on a supported version.
- [x] U24: statements A, B and C (`bool_or`, `coalesce`, `count(*)` over a subquery with
      `ORDER BY … LIMIT`, `current_database()::text`) run on 15 and 19 without error.
- [x] U14: a table dropped concurrently with repeated admin-access reads never produces a wrong
      answer: each read either resolves with the correct members or leaves `adminAccess` `null`;
      the observed behaviour is recorded.

#### Files to create / modify

- ✚ `test/e2e/admin/admin-access.e2e-spec.ts`

#### Agent prompt (EN)

```
You are a senior database security engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Testcontainers,
pg ^8.23.0, PostgreSQL 15 and 19 images pinned by digest.

CURRENT PHASE: 16 (e2e-admin-reads) — Task 16.3 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Task 16.1 is ✅ Done: `test/e2e/admin/admin-fixture.ts` starts pinned containers, creates the
  §17.1 role and boots the application with a chosen admin connection string.
- `DatabaseAdminService.describeConfig()` returns `adminAccess`, and `getEngineSection(
  POSTGRES_SECTIONS.server)` returns `adminRole` with eight members.
- Docker is running.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.5 "The Common Read Model" (`AdminAccess`), §11.6
  "Engine-specific Sections" (`postgres.server`, `PostgresAdminRole`), §11.7 "Admin Access",
  §13.3 "The Dedicated Monitoring Role", §17.1 "The Monitoring Role", §18.4 "End-to-end Proof"
  (Admin access row), §23.2 "Known Limitations" (L13), §25.3 "Facts Not Confirmed in Official
  Documentation" (U14, U15, U16, U24)
- `test/e2e/admin/admin-fixture.ts`

TASK
Prove, role by role on PostgreSQL 15 and 19, that each condition of §11.7 is detected, that a
monitoring role set up as §17.1 says is reported harmless, and that a cut scan answers `null`.

DELIVERABLES

1. `test/e2e/admin/admin-access.e2e-spec.ts`, one `describe` per version. A table-driven test with
   one row per condition. For each row: the superuser creates a fresh `LOGIN` role, grants exactly
   what the row names, boots the application with that role as the admin account, and asserts
   both `describeConfig().adminAccess` and the `postgres.server` section's `adminRole`:

   | Role setup (superuser runs it)                                   | Member expected `true` |
   | ---------------------------------------------------------------- | ---------------------- |
   | `CREATE ROLE r LOGIN SUPERUSER`                                  | `isSuperuser`          |
   | `CREATE ROLE r LOGIN CREATEROLE`                                 | `canCreateRole`        |
   | `CREATE ROLE r LOGIN CREATEDB`                                   | `canCreateDatabase`    |
   | `GRANT pg_write_all_data TO r`                                   | `canWriteAllData`      |
   | `GRANT pg_write_server_files TO r`                               | `canWriteServerFiles`  |
   | `GRANT CREATE ON DATABASE <db> TO r`                             | `canCreateInDatabase`  |
   | `CREATE SCHEMA s; GRANT CREATE ON SCHEMA s TO r`                 | `canCreateInSchema`    |
   | `CREATE TABLE s.t(...); GRANT INSERT ON s.t TO r`                | `canWriteTable`        |
   | `GRANT UPDATE (col) ON s.t TO r`                                 | `canWriteTable`        |

   For every row `canWrite` is `true`. For every row other than the superuser and the
   `pg_write_all_data` member, the members the row does not grant are `false`. For the
   `pg_write_all_data` row, assert `canWriteAllData: true` and every member other than
   `canWriteTable` `false`, and record `canWriteTable` in the pull request without asserting it:
   the PostgreSQL documentation of predefined roles says that role writes "as if having `INSERT`,
   `UPDATE`, and `DELETE` rights" on tables, and does not say whether `has_table_privilege` reports
   that implicit access, so whether statement C answers `true` for it is not confirmed. Give each
   role `CONNECT` and `pg_monitor` so the reads themselves succeed, and assert that `pg_monitor`
   alone sets no member.
2. The §17.1 role (created by `createMonitoringRole`): every member `false`,
   `adminAccess` equal to `{ isSuperuser: false, canWrite: false }`.
3. Cut scan: the superuser creates 10001 empty schemas with no grant (one `DO` block looping
   `CREATE SCHEMA`), then the §17.1 role reports `canCreateInSchema: null`, `canWrite: null`;
   `canWriteTable` stays `false` because the table scan was not cut. Remove the schemas after the
   test (or use a dedicated container) so later tests are not slowed.
4. U15, one test each: `GRANT CREATE ON SCHEMA s TO PUBLIC` answers `canCreateInSchema: true` for
   a role granted nothing directly; a role that is a member of a role holding `INSERT` on a table
   answers `canWriteTable: true`; a role that owns a table answers `canWriteTable: true`. For the
   superuser row, also assert `canCreateInDatabase`, `canCreateInSchema` and `canWriteTable` are
   `true` (the inquiry functions answer `true` for a superuser).
5. U16: as superuser, assert `pg_write_server_files` and `pg_execute_server_program` exist in
   `pg_roles` on both versions, and that `canWriteServerFiles` is never `null` for the §17.1 role.
6. U24: the tests above already run statements A, B and C on both versions; add one assertion that
   none of the admin-access reads of this file rejected, so a failure of any of these constructs
   fails the suite by name.
7. U14 (best effort): run 50 `describeConfig({ shouldBypassCache: true })` calls while a second
   client creates and drops a table granted to the admin role in a loop. Assert each result is
   either the correct `adminAccess` or `null`, never a wrong `false`. Record in the pull request
   whether any read failed and with which SQLSTATE.
8. Pull request description: U14, U15, U16 and U24 findings per version.

Constraints:
- Roles and grants are made by the test's superuser client only; the library never grants.
- Each role is dropped (`DROP OWNED BY r; DROP ROLE r`) after its test.
- `canWrite: false` is not a proof (§23.2, L13): do not add assertions about sequences, views or
  functions.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm test:e2e -- test/e2e/admin/admin-access.e2e-spec.ts` — expected: passes on 15 and 19
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 16.3 to ✅ Done in `docs/tasks/phase-16-e2e-admin-reads.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P16 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 16.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(16.3)`, without attribution trailers.
```

---

### Task 16.4 — Prove the operation-text rules and the client-address bounds

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 16.1
- **Owns**: no public name (the operation-text and client-address suite)

#### Description

Run real statements whose recorded text the test knows, on 15 and 19, and prove the four rules of
§13.4 against what the server actually records; measure the share of withheld texts on a fixed
workload; and prove the two client-address bounds of §13.5 with sessions from several distinct
addresses.

#### Acceptance criteria

- [x] A statement with a bound parameter is returned with its placeholder on both versions; a
      statement with an inline constant never shows the constant: its item carries a placeholder,
      or `text: null` with `possible_literal`, and keeps its figures (AC-40, AC-41).
- [x] On 15, a recorded utility statement with a constant (`ALTER ROLE … PASSWORD '…'` and one
      without a sensitive word) is withheld as `possible_literal` (AC-41).
- [x] On 19, a list of constants of varying length is returned with the marker `/*, ... */`
      (AC-40).
- [x] A statement whose recorded text keeps a type modifier (`numeric(10, 2)`) is withheld as
      `possible_literal` with its figures, on both versions (AC-44).
- [x] A statement on a table whose name contains a built-in pattern, and one containing an
      additional pattern in another letter case, are withheld as `sensitive_pattern` with their
      figures (AC-37).
- [x] With a lowered `clientAddressLimit`, sessions from more distinct addresses than the limit
      give `hasExactCounts: false`; from fewer, `true`, and each masked group's `count` equals the
      sessions opened from it (AC-46). The helpers sit on two networks with fixed subnets in
      different /24s, so at least two masked groups exist and `clientLimit: 1` truncates
      deterministically.
- [x] U19: whether the representative text keeps a statement's comment is recorded; the text is
      withheld either way.
- [x] U20: whether `TRUE`, `FALSE` and `NULL` are replaced is recorded; the item is returned or
      withheld consistently with §11.5 either way.
- [x] U21: on 15, a plannable statement with inline constants is judged by the constant check like
      on 19 (no version branch), and its constant never appears.
- [x] U22: the share of texts withheld on the fixed workload of this task is computed per version,
      printed by the test and written in the pull request (§23.1, R11).

#### Files to create / modify

- ✚ `test/e2e/admin/admin-operation-text.e2e-spec.ts`
- ✚ `test/e2e/admin/admin-client-addresses.e2e-spec.ts`
- ✚ `test/e2e/admin/workload.ts` — the fixed workload of representative statements

#### Agent prompt (EN)

```
You are a senior database security engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Testcontainers,
pg ^8.23.0, PostgreSQL 15 and 19 images pinned by digest.

CURRENT PHASE: 16 (e2e-admin-reads) — Task 16.4 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Task 16.1 is ✅ Done: `test/e2e/admin/admin-fixture.ts` starts pinned containers (preloaded on
  request) and boots the application with chosen admin options.
- `hasPostgresConstant` and `listSlowOperations` are implemented and unit-tested; the service caps
  text and applies sensitive patterns; sessions are masked and grouped.
- Docker is running.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.5 "The Common Read Model" (`SlowOperation`,
  `SessionClientGroups`), §10.2 "Options and Bounds", §11.4 "Sessions" (by client),
  §11.5 "Slow Operations" (the constant check and Truncation), §13.4 "Statement Text",
  §13.5 "Client Address Masking", §14.11 "Operation Text", §18.4 "End-to-end Proof"
  (Operation text and Client addresses rows), §23.1 "Risks" (R11),
  §25.3 "Facts Not Confirmed in Official Documentation" (U19, U20, U21, U22)
- `test/e2e/admin/admin-fixture.ts`

TASK
Prove the operation-text rules on what PostgreSQL 15 and 19 really record, measure the share of
withheld texts, and prove the client-address bounds with sessions from distinct addresses.

DELIVERABLES

1. `test/e2e/admin/workload.ts`: an exported, frozen list of representative statements an
   application and an ORM send, each with its parameters: parameterised selects, inserts, updates
   and joins; an `IN` list written inline with 3 and with 7 constants; `ORDER BY 1`; an inline
   `LIMIT 10`; a statement with a leading tag comment; a statement on a table named
   `password_resets`; a utility statement with a constant (`CREATE TABLE … DEFAULT 42`); a
   statement using `TRUE`, `FALSE` and `IS NULL`; a parameterised statement with a cast carrying a
   type modifier (`$1::numeric(10, 2)`). The JSDoc states that the list is fixed so the
   measured share is comparable between runs.
2. `test/e2e/admin/admin-operation-text.e2e-spec.ts`, preloaded containers, one `describe` per
   version, `pg_stat_statements_reset()` before each test, the statement run through the
   application pool, then `listSlowOperations({ limit: 100, minCalls: 1 })`. Locate each item by
   comparing `id` with the `queryid` the superuser reads for the statement. Tests:
   - Bound parameter: `SELECT id FROM orders WHERE id = $1` with a marker value; the item's
     `text` contains `$1` and does not contain the marker.
   - Inline constant: a statement with the marker written inline; no item's `text` contains the
     marker; the item has a placeholder in its place, or `text: null` with
     `textWithheldReason: 'possible_literal'`; `calls`, `totalTimeMs`, `meanTimeMs` and `records`
     are present (AC-41).
   - Version 15 utility statements (15 only, `track_utility` on by default):
     `ALTER ROLE <role> PASSWORD '<marker>'` and `CREATE TABLE t_<n> (id int DEFAULT 42)`. The
     superuser confirms the constant is in the view's `query`; the library returns `text: null`,
     `possible_literal` for both (rule 3 decides before rule 4, §14.11).
   - List marker (19 only): `SELECT * FROM t WHERE id IN (1, 2, 3)` and with seven values; the item
     is returned with `IN ($1 /*, ... */)` (AC-40).
   - Type modifier (AC-44): `SELECT id FROM orders WHERE total = $1::numeric(10, 2)`; the superuser
     reads the recorded `query` and records whether it keeps `numeric(10, 2)`; when it does, the
     library's item is `text: null` / `possible_literal` with `calls`, `totalTimeMs`, `meanTimeMs`
     and `records` present (§14.11); either way no returned text holds a digit outside an
     identifier or a parameter symbol.
   - Sensitive patterns (AC-37): a parameterised statement on `password_resets` → `text: null`,
     `sensitive_pattern`, figures kept; with `additionalSensitivePatterns: ['iban']`, a statement on
     a table named `customer_IBAN` → `sensitive_pattern`.
   - Cap: `statementTextMaxLength: 50` and a clean parameterised statement longer than 50 units,
     whose text the cap cuts in neither a `$`, a parameter symbol nor the list marker → returned,
     at most 50 units, `isTextTruncated: true`; the same statement cut right after a parameter
     symbol → `text: null`, `possible_literal` (§11.5, Truncation); a statement whose only inline
     constant lies beyond the cap → returned cut, `isTextTruncated: true`, with no constant in what
     is returned.
   - U19: `SELECT /* note */ id FROM orders WHERE id = $1`; the superuser reads the recorded
     `query`; assert the library's item is `text: null` / `possible_literal` when the comment was
     kept and returned when it was dropped, and record which happened.
   - U20: `SELECT id FROM orders WHERE flag = TRUE AND deleted_at IS NULL`; record whether the
     server replaced `TRUE` and `NULL`; assert the item's verdict matches `hasPostgresConstant`
     applied by the test to the recorded text.
   - U21 (15): a plannable statement with an inline numeric constant; its constant never appears
     in any returned text.
   - U22: run every statement of `workload.ts` (each 3 times), read the list, and compute
     `withheld / total` for this workload; print it with `process.stdout.write` labelled by
     version and assert it is a number in `[0, 1]` and that every withheld item kept its figures.
3. `test/e2e/admin/admin-client-addresses.e2e-spec.ts` (one version suffices for the address
   logic; run it on 19). The masked groups must be known in advance, so the test does not rely on
   the address its own process arrives from (through the mapped port it is a gateway address the
   platform chooses, which may share a /24 with the helpers and merge into their group). Create
   two Docker networks with fixed IPv4 subnets in different /24s (for example `10.201.1.0/24` and
   `10.201.2.0/24`; through the Testcontainers network API when it accepts an address-management
   configuration, otherwise through the Docker API its client exposes: read its documentation and
   record the choice in a comment), attach the database container to both, and start three helper
   containers (the same pinned PostgreSQL image, used only for its `psql` client, each holding
   `SELECT pg_sleep(60)` sessions to the database's address on its own network): helpers A1 and A2
   on the first network, helper B on the second. Their sessions mask to exactly two groups,
   `10.201.1.x` (A1 and A2 merged: masking precedes grouping, §13.5) and `10.201.2.x`. Open more
   sessions from A1 and A2 together than the application and admin pools of the test process can
   hold (`pool.max + admin.maxConnections + 1`), and fewer, but at least two, from B, so the
   order of the groups is known whatever address the test process has. A session over a local
   socket has no `client_addr` and forms no group (§11.4), so it cannot serve as the second group.
   - `clientAddressLimit: 1` (with `clientLimit: 10`): at least three distinct raw addresses
     exist, so `hasExactCounts: false` (AC-46).
   - `clientAddressLimit: 10`: `hasExactCounts: true`; the group `10.201.1.x` counts the sessions
     of A1 and A2 together and `10.201.2.x` those of B, exactly as opened (AC-46). A group from the
     test process's own address may also be present; no count is asserted for it.
   - `clientLimit: 1`: at least two groups exist, so `isTruncated: true` and the one group returned
     is `10.201.1.x`, the largest.
   - Every `address` in the result ends in `.x` or is `x`; no full address appears anywhere in the
     serialised result.
4. Pull request description: U19, U20, U21 and type-modifier findings and the U22 share per
   version.

Constraints:
- The statements of the workload are the test's; the library is only read through
  `DatabaseAdminService`.
- Never assert that a text was returned where the specification allows withholding: the check
  errs toward withholding, and the assertion accepts either outcome only where this prompt says so.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm test:e2e -- test/e2e/admin/admin-operation-text.e2e-spec.ts` — expected: passes on 15
  and 19, prints the withheld share per version
- `pnpm test:e2e -- test/e2e/admin/admin-client-addresses.e2e-spec.ts` — expected: passes
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 16.4 to ✅ Done in `docs/tasks/phase-16-e2e-admin-reads.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P16 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 16.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(16.4)`, without attribution trailers.
```

---

### Task 16.5 — Prove the cache, injection refusal, budgets, time limit and the read-only guarantee

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 16.1
- **Owns**: no public name (the admin guarantees suite)

#### Description

With statement logging on, prove that the statements the server runs are exactly the constants of
§11, that the cache saves server reads, that hostile parameters never reach the server, that the
two pools keep their budgets apart, that the server's time limits end a slow read as
`database.read_timeout`, and that the whole admin API works under a role that cannot write while a
planted write is refused with `25006`.

#### Acceptance criteria

- [x] With `log_statement = 'all'`, every statement the admin pool sends during a full pass of the
      admin API equals one of the constants of §11 (or the audited `{schema}` completion), compared
      by text (AC-32).
- [x] Two identical reads within `cacheTtlMs` produce one statement in the server's log; a read
      after the lifetime produces a second; `shouldBypassCache: true` produces one more (AC-49).
- [x] A quote, a backslash, a newline, a NUL, `'; DROP TABLE x; --` and a 10,000-character string
      passed through every parameter are refused by validation, and none appears in the server's
      log; a unique additional sensitive pattern never appears in a statement, a bind parameter or
      the log (AC-39).
- [x] With every application connection held, every supported read still answers; with the admin
      pool held, the application's queries are unaffected (AC-34).
- [x] A read made slow on purpose is cancelled by the server at `readTimeoutMs` with SQLSTATE
      `57014` and reported as `database.read_timeout`; a read blocked on a lock past the
      envelope's `lock_timeout` is reported as `database.read_timeout` too (roadmap G18, G21)
      (AC-35).
- [x] The whole admin API passes under the role of §17.1 with `default_transaction_read_only` and
      no write privilege, and a writing statement sent through the read envelope by the test is
      refused by the server with `25006` (AC-52).

#### Files to create / modify

- ✚ `test/e2e/admin/admin-guarantees.e2e-spec.ts`
- ✚ `test/e2e/admin/server-log.ts` — reads the container's log and extracts the statements the
  server ran

#### Agent prompt (EN)

```
You are a senior database security engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Testcontainers,
pg ^8.23.0, PostgreSQL 15 and 19 images pinned by digest.

CURRENT PHASE: 16 (e2e-admin-reads) — Task 16.5 of 6 (MIDDLE of this phase)

PRECONDITIONS
- Task 16.1 is ✅ Done: `test/e2e/admin/admin-fixture.ts` starts pinned containers with chosen
  `-c` settings, creates the §17.1 role and boots the application.
- The statement constants live in `src/postgres/sql/`; the read-envelope executor lives in
  `src/postgres/` (find it by its use of `READ_ENVELOPE_BEGIN`).
- The phase 15 harness exposes a way to hold application connections (the conformance harness's
  `holdConnection`).
- Docker is running.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §2.4 "Two Pools per Connection", §10.2 "Options and Bounds"
  (How one read is bounded), §10.3 "`DatabaseAdminService`" (parameter table), §10.7 "Read-only
  Guarantee", §10.8 "Result Cache", §11.1 "The Read Envelope", §11.5 "Slow Operations" (Step 1:
  the audited completion), §13.4 "Statement Text" (sensitive patterns), §14.4 "Pool Exhausted",
  §14.10 "Input and Concurrency", §14.12 "The Result Cache", §18.4 "End-to-end Proof" (Cache,
  Read-only role, Write refusal, Time limit, Budget and Injection rows)
- `docs/plans/nest-database-plan.md` § Readings, rows G18, G20, G21 and G57
- `test/e2e/admin/admin-fixture.ts`, `src/postgres/sql/`

TASK
Prove, against real PostgreSQL 15 and 19 with statement logging on, that the admin surface sends
only its constants, saves reads through its cache, never lets a hostile parameter or a pattern
reach the server, keeps the two pools' budgets apart, ends slow reads at the server's time limit,
and cannot write.

DELIVERABLES

1. `test/e2e/admin/server-log.ts`: `readServerStatements(container, since)` reads the container's
   log (Testcontainers log stream), keeps the lines the server writes for `log_statement = 'all'`
   for the admin role's sessions (start the container with `log_line_prefix` including the user
   name, so the admin role's lines can be told from the superuser's), and returns the statement
   texts in order. A second function returns every raw log line since a mark, for the "appears
   nowhere" assertions.
2. `test/e2e/admin/admin-guarantees.e2e-spec.ts`, preloaded containers started with
   `log_statement=all`, one `describe` per version:
   - **Exactly the constants of §11** (AC-32): import every exported constant of
     `src/postgres/sql/` (the test may import internal modules by path), build the set of allowed
     texts (the `{schema}` constants completed with the server's quoted schema, which the test reads
     as superuser), run every public method of `DatabaseAdminService` and every section once, then
     assert each logged admin statement, whitespace-normalised, is a member of the set.
   - **Cache** (AC-49): with `cacheTtlMs: 2000`, two `getStoreSize()` calls in a row produce one
     `STORE_SIZE` statement in the log and the second result has `isCached: true` and the first
     result's `readAt`; after waiting past the lifetime a third call produces a second statement;
     `shouldBypassCache: true` produces another and replaces the entry.
   - **Injection** (AC-39): for each hostile value (`'`, `\`, `\n`, `\u0000`,
     `'; DROP TABLE x; --`, a 10,000-character string) and each parameter of every read
     (`connection`, `limit`, `sortBy`, `minCalls`, `shouldBypassCache`, a section id through
     `resolveEngineSection`, and an extra property), assert the call rejects with the code of
     §10.3 (`database.invalid_query`, `database.connection_not_found` or
     `database.unknown_section`) and, after the whole loop, that no hostile value appears in any
     raw log line. Then boot with `additionalSensitivePatterns: ['zq_sentinel_pattern']`, run every
     read, and assert the pattern appears in no log line.
   - **Budget** (AC-34): hold every application connection (`pool.max` of them) and assert every
     supported read resolves; then hold every admin connection with long reads (or by checking out
     through the admin pool in a test-only way the harness provides) and assert an application
     query through the injected `pg.Pool` resolves.
   - **Time limit, `57014`** (AC-35, roadmap G57): make the dataset read slow by catalog size —
     create enough tables (measure; the size functions run for every user table, §23.2 L3) that
     `listDatasets` takes clearly longer than `readTimeoutMs: 100` — and assert the rejection is a
     `DatabaseException` with `database.read_timeout`; read the server log to confirm the server
     cancelled the statement (the cancellation line) rather than the client deadline firing.
   - **Time limit, `lock_timeout`** (roadmap G21, G57): with `readTimeoutMs: 2000` (so
     `lock_timeout` is 1000 ms, §11.1), a superuser session holds `ACCESS EXCLUSIVE` on a seeded
     table while `listDatasets` runs; assert `database.read_timeout`. Before writing this test,
     confirm from the PostgreSQL documentation or source that the size functions take a lock on the
     relation; if they do not, block the read through another documented lock path and say which in
     the pull request.
   - **Read-only role** (AC-52): boot with the §17.1 role as the admin account and run the whole
     admin API: every supported read resolves `ok`.
   - **Write refusal** (AC-52): call the read-envelope executor directly (internal import) on the
     admin pool with a test-only `INSERT` statement; assert the server error's `code` is `25006`
     and that the connection was returned in a clean state (the next read succeeds).
3. Pull request description: the measured table count used for the `57014` test, and the lock
   path used for the `lock_timeout` test.

Constraints:
- The test passes a writing statement to the envelope only from test code; no source file gains a
  writing statement, and `pnpm check:admin-readonly` still passes.
- Do not lower a bound below the minimum of §10.2 to make a test fast.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm test:e2e -- test/e2e/admin/admin-guarantees.e2e-spec.ts` — expected: passes on 15 and 19
- `pnpm check:admin-readonly && pnpm check:sql-static` — expected: pass
- `pnpm verify` — expected: passes

Completion Protocol (after the agent reports done):
1. Set task 16.5 to ✅ Done in `docs/tasks/phase-16-e2e-admin-reads.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P16 row in `docs/plans/nest-database-plan.md` (status, `N/6`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 16.5 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(16.5)`, without attribution trailers.
```

---

### Task 16.6 — Prove the admin reads through PgBouncer in transaction mode

- **Status**: ✅ Done
- **Priority**: P1
- **Size**: M
- **Depends on**: 16.5
- **Owns**: no public name (the pooler suite and the pinned PgBouncer image)

#### Description

Put PgBouncer in transaction pooling mode between the library and PostgreSQL, and prove that every
admin read works through it, that the read envelope's transaction-local settings hold, and that
the sessions read describes the pooler's server connections, as §14.8 states.

#### Acceptance criteria

- [x] A PgBouncer image is pinned by digest in the same module as the PostgreSQL images, with the
      image's source and the documentation of every configuration key used cited in the pull
      request.
- [x] Through PgBouncer in transaction mode, every common read and every section resolves `ok` (or
      `not_available` with its reason) exactly as it does directly, on PostgreSQL 19.
- [x] Concurrent admin reads through the pooler each see their own transaction-local
      `statement_timeout`: two admin applications on the same pooler and monitoring role, one with
      `readTimeoutMs: 100` and one with the default (`readTimeoutMs` is a module option, §10.2),
      run the same slow `listDatasets` at once on one shared server connection; the first times
      out and the second completes.
- [x] The sessions read through the pooler reports the pooler's server connections, and
      `byClient` holds the pooler's masked address, as §14.8 states.
- [x] The behaviour of `statementTimeoutMs` sent as a startup parameter through the pooler is
      observed and recorded in the pull request for the README (task 18.1).

#### Files to create / modify

- ✚ `test/e2e/admin/admin-pooler.e2e-spec.ts`
- ✎ the image-pinning module of phase 15 under `test/e2e/` — the PgBouncer image and digest

#### Agent prompt (EN)

```
You are a senior database infrastructure engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Testcontainers,
pg ^8.23.0, PostgreSQL 15 and 19 images pinned by digest.

CURRENT PHASE: 16 (e2e-admin-reads) — Task 16.6 of 6 (LAST of this phase)

PRECONDITIONS
- Tasks 16.1–16.5 are ✅ Done: the admin fixture and every admin end-to-end suite pass.
- Docker is running.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §11.1 "The Read Envelope", §11.4 "Sessions",
  §14.8 "A Pooler in Transaction Mode (PgBouncer)", §18.4 "End-to-end Proof" (Pooler row),
  §19.3 "Compatibility Matrix" (PgBouncer row), §23.2 "Known Limitations" (L7)
- PgBouncer's own documentation of the configuration keys you use (`pool_mode`, authentication,
  `ignore_startup_parameters`, `max_prepared_statements`) — read it, do not configure from memory
- `test/e2e/admin/admin-fixture.ts` and the image-pinning module under `test/e2e/`

TASK
Run the admin API through PgBouncer in transaction pooling mode on PostgreSQL 19 and prove that it
behaves as §14.8 states.

DELIVERABLES

1. The image-pinning module: add a PgBouncer image pinned by digest (`name@sha256:…`). Choose an
   image whose configuration is documented; obtain the digest with
   `docker buildx imagetools inspect <image>:<tag>`; cite the image's source in a comment.
2. `test/e2e/admin/admin-pooler.e2e-spec.ts`:
   - Start PostgreSQL 19 (preloaded) and PgBouncer on one Docker network, PgBouncer configured with
     `pool_mode = transaction`, a small `default_pool_size`, and credentials for the application
     role and the §17.1 monitoring role. Boot the application with both connection strings
     pointing at PgBouncer.
   - Every common read and every section through the pooler: same `status` as the direct reads of
     task 16.1 on the same data.
   - Transaction-local settings: `readTimeoutMs` is an option of the admin module (§10.2), not a
     read parameter, so two reads with different time limits need two admin applications. Boot a
     second application, A, beside the main one, B, both through the same PgBouncer with the same
     monitoring role, A with `readTimeoutMs: 100` (the minimum of §10.2) and B with the default
     `2000`, and give that role's PgBouncer pool `default_pool_size = 1`, so the two reads'
     transactions run one after the other on the same server connection. Size the catalog with
     the technique of task 16.5 so that `listDatasets` takes clearly more than 100 ms and clearly
     less than 2000 ms (measure it directly first). Start `listDatasets` on A and, once its statement shows in `pg_stat_activity`, on B, without
     awaiting A;
     assert A's rejects with `database.read_timeout` and B's resolves `ok`, which shows A's
     time limit did not leak into B's transaction on the shared server connection. Close both
     applications.
   - Sessions: `getSessionsByState()` counts the pooler's server connections; `byClient` has the
     pooler's address masked (its container address on the network, masked to `x.y.z.x`).
   - Startup parameters: boot a second application whose `postgresAdapter` sets
     `statementTimeoutMs`, run one query through the injected pool, and record whether PgBouncer
     refused the startup parameter, ignored it, or passed it on. Assert what happened, and write
     it in the pull request for the README.
3. Pull request description: the image, its digest, the configuration keys used with links to
   their documentation, and the startup-parameter finding.

Constraints:
- The library has no pooler option and gains none (§14.8); any difference from the direct reads is
  either a library defect to fix (with a unit test) or a documented limitation for the README.
- English, timeless comments. Follow /bymax-workflow:standards: TS strict, no `any`, no
  suppression comments.

Verification:
- `pnpm test:e2e -- test/e2e/admin/admin-pooler.e2e-spec.ts` — expected: passes
- `pnpm test:e2e` — expected: every end-to-end suite passes
- `pnpm verify` — expected: passes
- `pnpm mutation` on the files the phase touched — expected: score 100%

Completion Protocol (after the agent reports done):
1. Set task 16.6 to ✅ Done in `docs/tasks/phase-16-e2e-admin-reads.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/6 tasks`).
4. Update the P16 row in `docs/plans/nest-database-plan.md` (status ✅ when all six tasks are
   done, `6/6`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 16.6 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(16.6)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 16.1 ✅ 2026-12-13 — the admin fixture and the known-data suite: every common read, section and server-version read against the server's own figures on 15 and 19, with U7, U9, U24 and U26 settled

- 16.2 ✅ 2026-12-13 — the unavailable-states suite: each case of 14.1 and 14.2 against real servers on 15 and 19, U1, U2, U8 and U25 settled, and a refused connection reported as admin_read_failed

- 16.3 ✅ 2026-12-13 — the admin-access suite: one role per condition of 11.7 reports its member true, the guide's monitoring role reads harmless, a cut scan reads null, with U14, U15, U16 and U24 settled

- 16.4 ✅ 2026-12-13 — the operation-text and client-address suites: what each major records and returns for bound, inline, sensitive, capped and listed statements, the measured share of withheld texts (U22), and masked address groups from two Docker networks

- 16.5 ✅ 2026-12-13 — the guarantees suite: only the constants of 11 reach the server, the cache saves reads, hostile parameters are refused before the server, the pools keep their budgets, 57014 and 55P03 end slow reads as read_timeout, and the planted write is refused with 25006

- 16.6 ✅ 2026-12-13 — the pooler suite: every read through PgBouncer in transaction mode answers as it does directly, two applications with different limits share one server connection, the sessions read shows the pooler's masked address, and the startup-parameter behaviour is recorded

<!-- entries will be added as tasks complete -->
