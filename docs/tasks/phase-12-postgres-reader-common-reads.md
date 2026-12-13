# Phase 12 — postgres-reader-common-reads

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 4 / 4 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-13
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P12
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

The PostgreSQL adapter's foundation exists: `src/postgres/postgres-options.ts` resolves the
application and admin `pg` pool configurations, `src/postgres/instrumented-pool.ts` times every
acquisition, `src/postgres/postgres-outage.ts` classifies the errors of §8.3, and
`test/doubles/pg.double.ts` stands in for `pg.Pool` and its client in every unit test, recording
each statement text and its bind values. `pnpm check:sql-static` and `pnpm check:admin-readonly`
run in `pnpm verify`, and `src/postgres/sql/` does not exist yet. The conformance kit of
`./testing` holds the admin budget and admin read cases this reader must later pass.

This phase writes the reader's common reads except slow operations: the read envelope of §11.1
that bounds every admin read in rows, time and connections, the exact conversion of 64-bit
figures, and the statements and mappings of store size, datasets, sessions and admin access (§11.2
to §11.4, §11.7). Each read is a function over the admin pool and a `DatabaseReadContext`; the
adapter that assembles them, checks its lifecycle state and exposes `admin()` is task 14.2.

---

## Rules-of-phase

1. Every statement is a module-level constant in `src/postgres/sql/`, copied from §11 and asserted
   by text in a unit test; every caller value is a bind parameter; a sort key selects among
   constants.
2. `pg_stat_activity.query` is never selected.
3. A figure the server did not report is `null`, never `0`; a 64-bit figure is converted exactly
   or the read fails.
4. Every read runs on the admin pool inside the read envelope, never on the application pool.
5. Both statement gates pass on every new constant; no literal is added to their allowlist in this
   phase.

---

## Reference docs

- `docs/technical_specification.md` §6.4, §6.5, §6.7, §10.5, §10.7, §11, §11.1, §11.2, §11.3,
  §11.4, §11.6 (`PostgresAdminRole`), §11.7, §12.2, §14.2, §14.3, §14.4, §14.6, §14.8, §17.1,
  §18.2, §23.1 (R6, R14), §25.3 (U7, U10, U11, U14, U15, U16, U24, U25)
- `docs/plans/nest-database-plan.md` § P12, § Readings (G17, G18, G20, G21, G44, G45)
- `CLAUDE.md` § Critical Rules 5
- `/bymax-workflow:standards` skill

---

## Task index

| ID   | Task                                       | Status  | Priority | Size | Depends on |
| ---- | ------------------------------------------ | ------- | -------- | ---- | ---------- |
| 12.1 | Implement the read envelope executor       | ✅ Done | P0       | L    | 11.4, 6.5  |
| 12.2 | Implement the store size and dataset reads | ✅ Done | P0       | M    | 12.1       |
| 12.3 | Implement the session reads                | ✅ Done | P0       | M    | 12.1       |
| 12.4 | Implement the admin-access read            | ✅ Done | P0       | L    | 12.1       |

---

## Tasks

### Task 12.1 — Implement the read envelope executor

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 11.4, 6.5
- **Owns**: `sql:READ_ENVELOPE_BEGIN`, `sql:READ_ENVELOPE_SET_LIMITS`, `sql:READ_ENVELOPE_COMMIT`,
  `sql:READ_ENVELOPE_ROLLBACK`

#### Description

Write the four envelope statements of §11.1 and the executor that runs one admin read on one
connection of the admin pool inside a read-only transaction with transaction-local limits, bounds
the wait for a connection, honours the read's signal, rolls back or destroys the connection on any
failure, and translates the server's time limits. Add the exact 64-bit conversion of §6.5.

#### Acceptance criteria

- [x] `READ_ENVELOPE_BEGIN`, `READ_ENVELOPE_SET_LIMITS`, `READ_ENVELOPE_COMMIT` and
      `READ_ENVELOPE_ROLLBACK` equal the statements of §11.1 and are asserted by text; the double
      records exactly BEGIN, SET_LIMITS, the read, COMMIT for a successful read (AC-32).
- [x] The limits are bound as `$1` = `timeoutMs`, `$2` = the smaller of `timeoutMs` and 1000, `$3` =
      `timeoutMs` plus 5000 (G20), each as text, through `set_config(…, true)`; nothing is set at
      session level.
- [x] SQLSTATE `57014` and `55P03` raised inside the envelope reject with `DatabaseException`
      `database.read_timeout`, the driver error on `cause` (AC-35, G18, G21).
- [x] Any other failure is rethrown by identity after `ROLLBACK`, whatever its SQLSTATE class, so a
      recovery-conflict cancellation reaches the service as a non-outage error (U10, G17).
- [x] No connection free within `timeoutMs` rejects with `database.admin_busy`, and a connection
      that arrives later is returned to the pool; an abort while waiting rejects with the signal's
      reason.
- [x] On a failed `ROLLBACK`, an abort or the executor's own deadline, the connection is released
      with the destroy flag; no timer is left pending after any outcome.
- [x] The exact conversion turns a decimal text into a `number`, rejects a value above
      `Number.MAX_SAFE_INTEGER` or a non-integer text with `database.admin_read_failed`, and never
      rounds.

#### Files to create / modify

- ✚ `src/postgres/sql/read-envelope.sql.ts`
- ✚ `src/postgres/sql/read-envelope.sql.spec.ts`
- ✚ `src/postgres/read-envelope.ts`
- ✚ `src/postgres/read-envelope.spec.ts`
- ✚ `src/postgres/postgres-numbers.ts`
- ✚ `src/postgres/postgres-numbers.spec.ts`

#### Agent prompt (EN)

```
You are a senior PostgreSQL and Node.js engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 12 (postgres-reader-common-reads) — Task 12.1 of 4 (FIRST of this phase)

PRECONDITIONS
- Phase 11 is merged: `pg` and `@types/pg` are dev dependencies; `test/doubles/pg.double.ts`
  doubles `pg.Pool` and its client (scripted connect outcomes, per-statement results or errors, a
  log of `{ text, values }` and of releases with their destroy flag);
  `pnpm check:sql-static` and `pnpm check:admin-readonly` run in `pnpm verify`.
- Phase 6 is merged: `./testing` exports `ADAPTER_CONFORMANCE_CASES`, whose admin budget cases
  describe the behaviour this executor provides.
- `DatabaseException`, `DATABASE_ERROR_CODES` and `DatabaseReadContext` are exported from
  `@bymax-one/nest-database`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.4 "`IDatabaseAdminReader`" (first paragraph), §6.5 "The
  Common Read Model" (the **Numbers** paragraph), §7.2 "`PostgresAdapterOptions`" (the paragraph on
  the admin pool), §10.5 "What the Service Adds on Top of the Adapter" (steps 2 and 7), §11 "PostgreSQL
  Admin Reads — the Exact SQL" (opening paragraphs), §11.1 "The Read Envelope", §14.4 "Pool
  Exhausted" (the admin rows), §14.6 "Read Replicas" (last bullet), §14.8 "A Pooler in Transaction
  Mode (PgBouncer)" (first two rows), §14.10 "Input and Concurrency"
- `docs/plans/nest-database-plan.md` § Readings, rows G17, G18, G20, G21

TASK
Write the envelope statements, the executor every admin read runs through, and the exact integer
conversion every read uses.

DELIVERABLES

1. `src/postgres/sql/read-envelope.sql.ts` — four exported module-level constants, each with JSDoc
   citing §11.1, copied from §11.1 with the layout of the specification and without the trailing
   semicolon (a statement terminator, not part of the statement; apply the same choice to every
   constant of `src/postgres/sql/`):
   `READ_ENVELOPE_BEGIN` (`BEGIN TRANSACTION READ ONLY`), `READ_ENVELOPE_SET_LIMITS` (the
   three-`set_config` `SELECT`), `READ_ENVELOPE_COMMIT` (`COMMIT`), `READ_ENVELOPE_ROLLBACK`
   (`ROLLBACK`). Plain string literals or substitution-free template literals only.
   `read-envelope.sql.spec.ts` asserts each constant equals the expected text literally.

2. `src/postgres/postgres-numbers.ts`:
   - `parseExactInteger(value: unknown): number` — accepts a string matching `^[0-9]+$` (the
     driver returns `::text` casts as strings), converts through `BigInt`, and throws
     `new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)` with no `details` (the value
     is never echoed) when the value is not such a string or exceeds `Number.MAX_SAFE_INTEGER`
     (§6.5: never a rounded figure).
   - `parseExactIntegerOrNull(value: unknown): number | null` — `null` for `null`, otherwise as
     above.
   - Tests: `'0'`, `'9007199254740991'` (accepted), `'9007199254740992'` (refused), `'-1'`,
     `'1.5'`, `''`, `' 1'`, a number, `null` for each variant.

3. `src/postgres/read-envelope.ts`:
   - `ENVELOPE_DEADLINE_GRACE_MS = 5000` — the largest `deadlineGraceMs` the admin options allow
     (§10.2). JSDoc states why it is a constant of the adapter (G20).
   - `runInReadEnvelope<T>(pool: Pool, context: DatabaseReadContext, read: (client: PoolClient) =>
     Promise<T>): Promise<T>` (types from `pg`, `import type` only). Behaviour, in order:
     1. A `context.signal` already aborted rejects with `signal.reason` before anything is sent.
     2. Acquire with `pool.connect()` raced against a timer of `context.timeoutMs` and the signal.
        The timer rejects with `new DatabaseException(DATABASE_ERROR_CODES.ADMIN_BUSY)`; the signal
        rejects with `signal.reason`. A client that arrives after either is released normally
        (`release()`), never kept (§7.2).
     3. Arm the executor's own deadline at `timeoutMs + ENVELOPE_DEADLINE_GRACE_MS`, and listen to
        the signal. Either ends the read: the client is released with the destroy flag
        (`release(true)`), and the read rejects with `database.read_timeout` (deadline) or
        `signal.reason` (abort). The pending driver promise is given a handler so it never becomes
        an unhandled rejection.
     4. Send `READ_ENVELOPE_BEGIN`, then `READ_ENVELOPE_SET_LIMITS` with values
        `[String(timeoutMs), String(Math.min(timeoutMs, 1000)), String(timeoutMs +
        ENVELOPE_DEADLINE_GRACE_MS)]`, then `await read(client)`, then `READ_ENVELOPE_COMMIT`, then
        `release()`. Three round trips and the read; never one multi-statement string (§11.1).
     5. On any error before COMMIT completed: send `READ_ENVELOPE_ROLLBACK`; on success `release()`,
        on failure `release(true)`. Then map the original error: SQLSTATE `57014` (the envelope's
        `statement_timeout`) and `55P03` (its `lock_timeout`, G21) become
        `new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT, undefined, undefined, { cause })`
        (G18); a `DatabaseException` passes through; anything else is rethrown by identity — the
        service turns an outage into `database.unavailable` and the rest into
        `database.admin_read_failed`, whatever the SQLSTATE class (G17, U10).
     6. Every timer and listener is removed on every path.
   - `sqlStateOf(error: unknown): string | null` — reads a string `code` safely (a throwing getter
     yields `null`); exported for the read functions, which map `42501` to `not_available`.
   - The executor receives the admin pool only; it has no way to reach the application pool. The
     adapter's lifecycle check (`database.not_ready` outside `open`) is done by the caller in task
     14.2.

4. `src/postgres/read-envelope.spec.ts` (on the double, with Jest fake timers): the exact statement
   sequence and bind values for `timeoutMs` 30000 and 500; a successful read returns its value and
   releases normally; an error in the read sends ROLLBACK and rethrows by identity; a failing
   ROLLBACK destroys the connection; `57014` and `55P03` become `database.read_timeout` with
   `cause`; a `40001` error is rethrown unchanged (U10); a connect that never resolves within
   `timeoutMs` gives `database.admin_busy` and the late client is released without destroy; an
   abort before, while waiting, and during the read; the executor deadline destroys the connection;
   `jest.getTimerCount()` is 0 after every case; no statement is ever sent at session level (no
   text starts with `SET`).

Constraints:
- `pnpm check:sql-static` and `pnpm check:admin-readonly` must pass with the new constants and with
  no change to their allowlists.
- `import type` only from `pg`. No logger, no environment read.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres/read-envelope.spec.ts src/postgres/postgres-numbers.spec.ts src/postgres/sql`
  — expected: passes
- `pnpm check:sql-static && pnpm check:admin-readonly` — expected: exit 0, four statements checked
- `pnpm exec stryker run --mutate "src/postgres/{read-envelope,postgres-numbers}.ts"` — expected:
  100%
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 12.1 to ✅ Done in `docs/tasks/phase-12-postgres-reader-common-reads.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P12 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 12.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(12.1)`, without attribution trailers.
```

---

### Task 12.2 — Implement the store size and dataset reads

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 12.1
- **Owns**: `sql:STORE_SIZE`, `sql:DATASETS_BY_TOTAL_BYTES`, `sql:DATASETS_BY_RECORD_ESTIMATE`

#### Description

Write the statements of §11.2 and §11.3 and the two read functions that run them in the envelope
and map their rows onto `StoreSize` and `RawDatasets`, choosing the dataset statement by sort key.

#### Acceptance criteria

- [x] `STORE_SIZE`, `DATASETS_BY_TOTAL_BYTES` and `DATASETS_BY_RECORD_ESTIMATE` equal the statements
      of §11.2 and §11.3 and are asserted by text (AC-32).
- [x] `readStoreSize` resolves `ok` with `store`, `totalBytes` converted exactly, and `dataBytes`
      and `indexBytes` `null` (PostgreSQL reports no split for a database).
- [x] `readDatasets` selects the statement by `sortBy` from `DATASET_STATEMENTS`, a frozen map
      exported from `src/postgres/sql/datasets.sql.ts` whose two values are the two constants, and
      passes the element access `DATASET_STATEMENTS[params.sortBy]` directly to the query call:
      form (c) of `check:sql-static` (task 11.4), so no string is assembled and the gate passes
      unchanged. It binds `$1` = `limit + 1`, and resolves `RawDatasets`: at most `limit + 1`
      items, each with `kind: 'table'` and every figure converted exactly, and
      `isScanTruncated: false`, because the statement ranks every table and the adapter sets no
      ceiling on the tables examined (§11.3, AC-31).
- [x] SQLSTATE `42501` resolves `not_available` / `insufficient_privilege` with `remedy: null`;
      every other failure propagates from the executor.
- [x] A figure above `Number.MAX_SAFE_INTEGER` rejects with `database.admin_read_failed`.

#### Files to create / modify

- ✚ `src/postgres/sql/store-size.sql.ts`, `src/postgres/sql/datasets.sql.ts`
- ✚ `src/postgres/sql/store-size.sql.spec.ts`, `src/postgres/sql/datasets.sql.spec.ts`
- ✚ `src/postgres/reads/store-size.read.ts`, `src/postgres/reads/datasets.read.ts`
- ✚ `src/postgres/reads/store-size.read.spec.ts`, `src/postgres/reads/datasets.read.spec.ts`

#### Agent prompt (EN)

```
You are a senior PostgreSQL and Node.js engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 12 (postgres-reader-common-reads) — Task 12.2 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 12.1 is ✅ Done: `src/postgres/read-envelope.ts` exports `runInReadEnvelope` and
  `sqlStateOf`; `src/postgres/postgres-numbers.ts` exports `parseExactInteger` and
  `parseExactIntegerOrNull`; `src/postgres/sql/read-envelope.sql.ts` holds the envelope constants
  (layout of the specification, no trailing semicolon).
- `pnpm check:sql-static` (task 11.4) accepts, as the first argument of a query call, an imported
  statement constant (form a), a call of the audited completion (form b, empty until task 13.2),
  or an element access on a frozen map exported from `src/postgres/sql/` whose every value is such
  a constant (form c).
- `test/doubles/pg.double.ts` scripts per-statement results and logs every statement and value.
- `StoreSize`, `DatasetStats`, `AdminReadOutcome` and `DatabaseReadContext` are exported as types
  from `@bymax-one/nest-database`; `DatasetSortKey` and `RawDatasets` only from
  `@bymax-one/nest-database/shared` (§3.3).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.4 "`IDatabaseAdminReader`" (`readStoreSize`, `readDatasets`,
  `AdminReadOutcome`), §6.5 "The Common Read Model" (`StoreSize`, `DatasetStats`, `RawDatasets`,
  **Numbers**, **Estimates**), §11.2 "Store Size", §11.3 "Datasets", §14.2 "Insufficient Privilege"

TASK
Write the store-size and dataset statements and the two read functions that run them inside the
read envelope.

DELIVERABLES

1. `src/postgres/sql/store-size.sql.ts` — `STORE_SIZE`, the statement of §11.2.
   `src/postgres/sql/datasets.sql.ts` — `DATASETS_BY_TOTAL_BYTES` and
   `DATASETS_BY_RECORD_ESTIMATE`, the two statements of §11.3, and
   `export const DATASET_STATEMENTS: Readonly<Record<DatasetSortKey, string>> = Object.freeze({
   total_bytes: DATASETS_BY_TOTAL_BYTES, record_estimate: DATASETS_BY_RECORD_ESTIMATE })`, the
   shape form (c) of `check:sql-static` verifies (every value an identifier of a constant of this
   directory). Each constant carries JSDoc citing its section and copies the
   text with the specification's layout, without the trailing semicolon. Spec files assert each
   text literally and that the map has exactly the two keys.

2. `src/postgres/reads/store-size.read.ts` — `readStoreSize(pool: Pool, context:
   DatabaseReadContext): Promise<AdminReadOutcome<StoreSize>>`: runs `STORE_SIZE` with no value
   through `runInReadEnvelope`; maps the single row to `{ store, totalBytes:
   parseExactInteger(total_bytes), dataBytes: null, indexBytes: null }`.

3. `src/postgres/reads/datasets.read.ts` — `readDatasets(pool, params: { limit: number; sortBy:
   DatasetSortKey }, context): Promise<AdminReadOutcome<RawDatasets>>`: `limit` is already
   validated by the service; runs `DATASET_STATEMENTS[params.sortBy]` with `[params.limit + 1]`,
   the element access written directly as the query call's first argument (form c; a local
   variable holding the element fails the gate);
   maps each row to `{ namespace, name, kind: 'table', totalBytes, dataBytes, indexBytes,
   recordEstimate }` with `parseExactInteger` for `total_bytes` and `parseExactIntegerOrNull` for
   the other three; keeps the server's order; resolves `{ status: 'ok', data: { items,
   isScanTruncated: false } }` with at most `limit + 1` items. `isScanTruncated` is always `false`:
   each statement ranks every user table the role may read and cuts only by its `LIMIT`, so
   `isTruncated` comes from the extra row alone; a statement that times out rejects and never
   returns a partial ranking (§11.3).

4. Both functions: catch the rejection of `runInReadEnvelope`; when `sqlStateOf(error) ===
   '42501'` resolve `{ status: 'not_available', reason: 'insufficient_privilege', remedy: null }`
   (§14.2, last row); otherwise rethrow by identity. `remedy` is `null` because the remedy codes of
   §17.4 name steps for the slow-operation source only, and the adapter names no remedy it has not
   been given (§6.4: `null` when the adapter names none).

5. Spec files `src/postgres/reads/store-size.read.spec.ts` and
   `src/postgres/reads/datasets.read.spec.ts` (on the double): the exact statement and bind values
   sent inside the envelope; each sort key selects its constant; the row mapping including a
   `NULL` figure becoming `null`; `limit + 1` rows returned unchanged; `isScanTruncated` is
   `false` with fewer than `limit + 1` rows and with `limit + 1` rows (§18.2); a figure of
   `'9007199254740992'` rejects with `database.admin_read_failed`; `42501` resolves
   `not_available`; a `57014` becomes `database.read_timeout` through the envelope; an outage
   error is rethrown by identity.

Constraints:
- No string assembly: the sort key only selects a constant. No `count(*)` over a dataset.
- Both statement gates pass without changing them or their allowlists: the dataset map is form (c)
  of task 11.4.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres/reads src/postgres/sql` — expected: passes
- `pnpm check:sql-static && pnpm check:admin-readonly` — expected: exit 0
- `pnpm exec stryker run --mutate "src/postgres/{reads,sql}/{store-size,datasets}*.ts"` —
  expected: 100%
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 12.2 to ✅ Done in `docs/tasks/phase-12-postgres-reader-common-reads.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P12 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 12.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(12.2)`, without attribution trailers.
```

---

### Task 12.3 — Implement the session reads

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 12.1
- **Owns**: `sql:SESSIONS_BY_STATE`, `sql:SESSION_LIMIT`, `sql:SESSIONS_BY_CLIENT`

#### Description

Write the three statements of §11.4 and the read that runs them in one envelope and returns
`RawSessions`: counts by neutral state with the mapping table of §11.4, the rows the role may not
inspect kept under `unknown`, the server's ceiling, sessions waiting on a lock, and raw client
addresses bounded by `clientAddressLimit + 1`.

#### Acceptance criteria

- [x] `SESSIONS_BY_STATE`, `SESSION_LIMIT` and `SESSIONS_BY_CLIENT` equal the statements of §11.4,
      are asserted by text, and none selects `pg_stat_activity.query` (AC-32).
- [x] Every value of the mapping table of §11.4 maps as stated; `starting` and any value not listed
      map to `other`, and `disabled` and `NULL` to `unknown`; the mapping does not depend on the
      server version (U11).
- [x] `byState` holds one entry per member of `SESSION_STATES`, zero included; `total` and
      `waitingOnLock` are the sums of the rows; `limit` is `max_connections` converted exactly.
- [x] `SESSIONS_BY_STATE` keeps the rows whose `backend_type` is `NULL`
      (`(a.backend_type = 'client backend' OR a.backend_type IS NULL)`), so a row the role may not
      inspect is counted under `unknown` (its `state` is `NULL`) and in `total`, and not in
      `waitingOnLock`; `SESSIONS_BY_CLIENT` keeps the plain comparison with `'client backend'`
      (U25) (AC-42).
- [x] With `clientAddressLimit: 0` the by-client statement is not sent and `byClient` is `null`;
      otherwise `$1` is `clientAddressLimit + 1` and at most that many raw addresses are returned,
      in the server's order (AC-46).
- [x] The three statements run in one envelope, on one admin connection; `42501` resolves
      `not_available` / `insufficient_privilege` with `remedy: null`.

#### Files to create / modify

- ✚ `src/postgres/sql/sessions.sql.ts`, `src/postgres/sql/sessions.sql.spec.ts`
- ✚ `src/postgres/reads/sessions.read.ts`, `src/postgres/reads/sessions.read.spec.ts`

#### Agent prompt (EN)

```
You are a senior PostgreSQL and Node.js engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 12 (postgres-reader-common-reads) — Task 12.3 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 12.1 is ✅ Done: `runInReadEnvelope`, `sqlStateOf`, `parseExactInteger` and
  `parseExactIntegerOrNull` exist under `src/postgres/`; statement constants use the
  specification's layout without the trailing semicolon.
- `AdminReadOutcome` is exported as a type from `@bymax-one/nest-database`; `RawSessions`,
  `SessionState` and `SESSION_STATES` only from `@bymax-one/nest-database/shared` (§3.3).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.4 "`IDatabaseAdminReader`" (`readSessions`), §6.5 "The
  Common Read Model" (`SESSION_STATES`, `RawSessions`), §11.4 "Sessions", §13.5 "Client Address
  Masking" (first paragraph only: masking is the service's), §14.2 "Insufficient Privilege",
  §14.3 "PostgreSQL Version Differences" (the `starting` bullet), §14.8 "A Pooler in Transaction
  Mode (PgBouncer)" (the sessions row), §25.3 "Facts Not Confirmed in Official Documentation" (U11,
  U25)

TASK
Write the session statements and the read that returns `RawSessions` from them.

DELIVERABLES

1. `src/postgres/sql/sessions.sql.ts` — `SESSIONS_BY_STATE`, `SESSION_LIMIT` and
   `SESSIONS_BY_CLIENT`, copied from §11.4 with JSDoc citing it. `SESSIONS_BY_STATE` filters with
   `AND (a.backend_type = 'client backend' OR a.backend_type IS NULL)`: for a row the role may not
   inspect the server sets `backend_type` to `NULL`, so a plain comparison would drop it (U25). Its
   JSDoc states that such a row (another role's session, or a server process of this database the
   role cannot tell from one) counts under `unknown` and in `total`. `sessions.sql.spec.ts` asserts each
   text literally and that none contains a selection of the `query` column of `pg_stat_activity`
   (the column holds literal values, §11.4).

2. `src/postgres/reads/sessions.read.ts`:
   - `toSessionState(state: string | null): SessionState` with a frozen table:
     `active`, `fastpath function call` → `active`; `idle` → `idle`; `idle in transaction`,
     `idle in transaction (aborted)` → `idle_in_transaction`; `disabled` and `null` → `unknown`;
     `starting` and every other value → `other`. JSDoc: a value added by a future version maps to
     `other`, so the mapping does not depend on the server version (U11).
   - `readSessions(pool, params: { clientAddressLimit: number }, context):
     Promise<AdminReadOutcome<RawSessions>>` — one `runInReadEnvelope` call, in which, on the same
     client: `SESSIONS_BY_STATE` (no value); `SESSION_LIMIT` (no value); and, only when
     `clientAddressLimit > 0`, `SESSIONS_BY_CLIENT` with `[clientAddressLimit + 1]`.
   - Result: `byState` = one `{ state, count }` per member of `SESSION_STATES`, in that order,
     summing the rows that map to it (several server states map to one neutral state; the `NULL`
     state of a row the role may not inspect maps to `unknown`); `total` = the sum of every row's
     `sessions`, those rows included; `waitingOnLock` = the sum of `waiting_on_lock`; `limit` =
     `parseExactIntegerOrNull(session_limit)`; `byClient` = `null` when the statement was skipped,
     otherwise each row as `{ address, count }` in the server's order, at most
     `clientAddressLimit + 1` of them. Addresses stay raw: the service masks them (§13.5).
   - `42501` → `{ status: 'not_available', reason: 'insufficient_privilege', remedy: null }`;
     anything else rethrown by identity.

3. `src/postgres/reads/sessions.read.spec.ts` (on the double): the mapping table, one row per
   server value plus an unknown value and `null`; a row whose state is `NULL` counts under `unknown`
   and in `total` (§18.2); two server states summed into one neutral state;
   every neutral state present at zero; `total` and `waitingOnLock`; the statements and bind values
   sent, in order, on one client; `clientAddressLimit: 0` sends two statements and returns
   `byClient: null`; `clientAddressLimit: 3` binds `4` and returns the four rows; a row count over
   the safe range rejects with `database.admin_read_failed`; `42501` resolves `not_available`.

Constraints:
- `pg_stat_activity.query` is never selected; no address is masked or dropped here.
- Both statement gates pass without changing their allowlists.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres/reads/sessions.read.spec.ts src/postgres/sql/sessions.sql.spec.ts` —
  expected: passes
- `pnpm check:sql-static && pnpm check:admin-readonly` — expected: exit 0
- `pnpm exec stryker run --mutate "src/postgres/{reads,sql}/sessions*.ts"` — expected: 100%
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 12.3 to ✅ Done in `docs/tasks/phase-12-postgres-reader-common-reads.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P12 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 12.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(12.3)`, without attribution trailers.
```

---

### Task 12.4 — Implement the admin-access read

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 12.1
- **Owns**: `sql:ADMIN_ACCESS_ROLE`, `sql:ADMIN_ACCESS_SCHEMAS`, `sql:ADMIN_ACCESS_TABLES`,
  `PostgresAdminRole`

#### Description

Write statements A, B and C of §11.7, the `PostgresAdminRole` type of §11.6, the fold of each
answer through the scan table, and the read that turns the eight checks into the neutral
`AdminAccess`. The query of the three statements is reusable inside another envelope, because the
`postgres.server` section reports the same checks one by one.

#### Acceptance criteria

- [x] `ADMIN_ACCESS_ROLE`, `ADMIN_ACCESS_SCHEMAS` and `ADMIN_ACCESS_TABLES` equal statements A, B
      and C of §11.7, are asserted by text, and select no role name (AC-32).
- [x] `PostgresAdminRole` is copied from §11.6 with its JSDoc; statements B and C bind `$1` =
      `POSTGRES_PRIVILEGE_SCAN_LIMIT + 1` (10001), and the scan limit is an internal constant.
- [x] Every combination of the scan table of §11.7 folds as stated (`examined` at most or above the
      limit, aggregate `true` or `false`), and a statement-A row with no row or a `NULL` gives
      `null` for its members (AC-47).
- [x] A check whose predefined roles the server lacks yields `null`, never `false` (U16).
- [x] `canWrite` is `true` with one `true` among `null`s, `false` only when all eight members are
      `false`, and `null` otherwise; `isSuperuser` is `rolsuper` or `null` (AC-47).
- [x] A rejected statement fails the whole read (no partial answer), so `describeConfig` leaves
      `adminAccess` `null` (U14); `42501` resolves `not_available` / `insufficient_privilege` with
      `remedy: null`.

#### Files to create / modify

- ✚ `src/postgres/sql/admin-access.sql.ts`, `src/postgres/sql/admin-access.sql.spec.ts`
- ✚ `src/postgres/sections/postgres-admin-role.ts`
- ✚ `src/postgres/reads/admin-access.read.ts`, `src/postgres/reads/admin-access.read.spec.ts`

#### Agent prompt (EN)

```
You are a senior PostgreSQL security engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 12 (postgres-reader-common-reads) — Task 12.4 of 4 (LAST of this phase)

PRECONDITIONS
- Task 12.1 is ✅ Done: `runInReadEnvelope`, `sqlStateOf`, `parseExactInteger` exist; statement
  constants use the specification's layout without the trailing semicolon. Tasks 12.2 and 12.3
  follow the same pattern under `src/postgres/reads/`.
- `pnpm check:admin-readonly` already allowlists every literal of §11.7 (`'USAGE'`,
  `'pg_write_all_data'`, `'pg_write_server_files'`, `'pg_execute_server_program'`, `'CREATE'`,
  `'information_schema'`, `'pg_'`, `'r'`, `'p'`, `'DELETE, TRUNCATE'`, `'INSERT, UPDATE'`).
- `AdminAccess` and `AdminReadOutcome` are exported as types from `@bymax-one/nest-database`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.4 "`IDatabaseAdminReader`" (`readAdminAccess`), §6.5 "The
  Common Read Model" (`AdminAccess`), §11.6 "Engine-specific Sections" (the `PostgresAdminRole`
  interface and the paragraph before it), §11.7 "Admin Access" (all of it), §17.1 "The Monitoring
  Role", §18.2 "Unit Tests" (the `PostgresAdminRole` bullet), §23.1 "Risks" (R14), §25.3 "Facts Not
  Confirmed in Official Documentation" (U14, U15, U16, U24)

TASK
Write the three admin-access statements, the `PostgresAdminRole` type, the fold of the checks, and
the read that returns `AdminAccess`.

DELIVERABLES

1. `src/postgres/sql/admin-access.sql.ts` — `ADMIN_ACCESS_ROLE` (statement A),
   `ADMIN_ACCESS_SCHEMAS` (statement B) and `ADMIN_ACCESS_TABLES` (statement C), copied from §11.7
   with JSDoc citing it and decision D33. `admin-access.sql.spec.ts` asserts each text literally
   and that no statement selects `rolname` into its output.

2. `src/postgres/sections/postgres-admin-role.ts` — `PostgresAdminRole`, copied from §11.6 with
   every JSDoc line. The `./postgres` entry exports it later through `src/postgres/sections/`
   (§3.3); this task does not touch `src/postgres/index.ts`.

3. `src/postgres/reads/admin-access.read.ts`:
   - `POSTGRES_PRIVILEGE_SCAN_LIMIT = 10000` (internal; a constant of the adapter, not an option),
     with JSDoc citing §11.7.
   - `foldScan(examined: number, aggregate: boolean | null): boolean | null` implementing the scan
     table: aggregate `true` → `true`; `false` with `examined <= limit` → `false`; `false` with
     `examined > limit` → `null`; `null` → `null`.
   - `queryAdminRole(client: PoolClient): Promise<PostgresAdminRole>` — runs, on a client already
     inside an envelope, statement A (no value), statement B and statement C (each with
     `[POSTGRES_PRIVILEGE_SCAN_LIMIT + 1]`), and folds: from A, `isSuperuser`, `canCreateRole`,
     `canCreateDatabase`, `canWriteAllData`, `canWriteServerFiles`, `canCreateInDatabase`, read from the
     row's fields as statement A aliases them (`is_superuser`, `can_create_role`,
     `can_create_database`, `can_write_all_data`, `can_write_server_files`,
     `can_create_in_database`), never from a catalog column name such as `rolsuper` (a
     missing row or a non-boolean value → `null`; a missing predefined role yields `NULL` from the
     server and therefore `null`, U16); from B, `canCreateInSchema` = `foldScan(examined,
     can_create)`; from C, `canWriteTable` = `foldScan(examined, can_write)`, with `examined`
     converted by `parseExactInteger`. Exported for the `postgres.server` section, which reports
     the same answers (§11.6).
   - `toAdminAccess(role: PostgresAdminRole): AdminAccess` — `isSuperuser` from the role;
     `canWrite` `true` when any of the eight members is `true`, `false` when all eight are `false`,
     `null` otherwise.
   - `readAdminAccess(pool, context): Promise<AdminReadOutcome<AdminAccess>>` — one
     `runInReadEnvelope` running `queryAdminRole`, then `toAdminAccess`. A rejection of any of the
     three statements fails the whole read (no partial answer, U14). `42501` →
     `{ status: 'not_available', reason: 'insufficient_privilege', remedy: null }` (§11.7, Failure
     mapping; the remedy codes of §17.4 name slow-operation steps only); `57014` reaches the caller
     as `database.read_timeout` through the envelope; anything else is rethrown by identity.

4. `src/postgres/reads/admin-access.read.spec.ts` (on the double): the three statements and their
   bind values, in order, inside one envelope; `foldScan` over the four rows of the scan table plus
   `null`; statement A with no row; with `NULL` for `can_write_all_data` and for
   `can_write_server_files` (U16); `canWrite` `true` with exactly one `true` among `null`s, `false`
   with all eight `false`, `null` with seven `false` and one `null`; the profile of §17.1 (all
   `false`) gives `{ isSuperuser: false, canWrite: false }`; a failure of statement C rejects the
   read; `42501` resolves `not_available`; an `examined` above the safe range rejects with
   `database.admin_read_failed`.

5. Close the phase: run `pnpm mutation` (incremental) and confirm 100% on every file this phase
   created.

Constraints:
- No statement selects a role name; nothing grants, revokes or sets anything (§6.7 rule 13).
- Both statement gates pass without changing their allowlists.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres` — expected: passes
- `pnpm check:sql-static && pnpm check:admin-readonly` — expected: exit 0
- `pnpm mutation` — expected: 100% mutation score
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 12.4 to ✅ Done in `docs/tasks/phase-12-postgres-reader-common-reads.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P12 row in `docs/plans/nest-database-plan.md` (status ✅ when all four tasks are
   done, `4/4`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 12.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(12.4)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 12.1 ✅ 2026-12-13 — the read envelope executor, its four statements and the exact 64-bit conversion
- 12.2 ✅ 2026-12-13 — the store size and dataset reads with their three statements, selected by sort key from a frozen map
- 12.3 ✅ 2026-12-13 — the session reads with their three statements, the state mapping table and the rows the role may not inspect kept under unknown
- 12.4 ✅ 2026-12-13 — the admin-access read with statements A, B and C, PostgresAdminRole, the scan-table fold and the three-valued canWrite
