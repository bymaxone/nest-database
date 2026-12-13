# Phase 10 — observability

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 5 / 5 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-13
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P10
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

The core is complete: `BymaxDatabaseModule` registers connections, and `DatabaseService` exposes
`ping`, `poolSnapshot`, `tallySnapshot`, `observeAcquisitions` and `engineOf`, all exercised on the
fake adapter of `@bymax-one/nest-database/testing`. The tally already counts acquisitions, pool
events, admin reads and admin cache hits for every member of every closed set (§5.4). Nothing yet
publishes those figures, and `src/observability/index.ts` exports nothing.

This phase fills `./observability`: a readiness indicator and a metrics contributor written against
the two contracts of `@bymax-one/nest-core` `^1.8.0`, collectors of `@prometheus-io/client`
`^0.16.1`, the metric name constants and `DATABASE_LOG_EVENTS`. It is the only subpath that loads
either package. A scrape performs no I/O. No real database is touched; the end-to-end scrape is
proved in P15.

---

## Rules-of-phase

1. Every label value is a member of a closed set: a registered connection name, an engine from
   `engineOf`, a pool name, and the sets of §5.4. No host, database name, user, statement, section id
   or error message is ever a label.
2. No collector is registered on a global default registry; only on the registry the contributor
   contract hands over.
3. The consumed APIs of `@bymax-one/nest-core` and `@prometheus-io/client` are read from their
   shipped typings (task 10.1), never written from memory.
4. `@bymax-one/nest-core` and `@prometheus-io/client` are imported only under `src/observability/`
   (`pnpm check:core-driver-free` enforces it). The core is imported by package specifier.
5. A scrape reads only `poolSnapshot()` and `tallySnapshot()`; no statement, no ping, no timer.

---

## Reference docs

- `docs/technical_specification.md` §9, §9.1, §9.2, §9.3, §5.2, §5.3, §5.4, §12.2, §18.3, §19.2,
  §25.3 (U18)
- `docs/plans/nest-database-plan.md` § P10, § Readings (G3, G40, G41, G42)
- `CLAUDE.md` § Critical Rules 4, 5 and 6
- `AGENTS.md` § 5 Testing Strategy
- `/bymax-workflow:standards` skill

---

## Task index

| ID   | Task                                                                | Status  | Priority | Size | Depends on |
| ---- | ------------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 10.1 | Verify the consumed nest-core and `@prometheus-io/client` contracts | ✅ Done | P0       | S    | 4.4        |
| 10.2 | Implement `DatabaseHealthIndicator`                                 | ✅ Done | P0       | M    | 10.1       |
| 10.3 | Implement the gauges and counters of `DatabasePoolMetrics`          | ✅ Done | P0       | L    | 10.2       |
| 10.4 | Implement the acquisition histogram                                 | ✅ Done | P0       | M    | 10.3       |
| 10.5 | Publish `DATABASE_LOG_EVENTS` and the `./observability` entry       | ✅ Done | P1       | S    | 10.4       |

---

## Tasks

### Task 10.1 — Verify the consumed nest-core and `@prometheus-io/client` contracts

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 4.4
- **Owns**: no public name (the verified contract notes and the dev dependencies)

#### Description

Install `@bymax-one/nest-core@^1.8.0` and `@prometheus-io/client@^0.16.1` as dev dependencies, read
their shipped typings, and record the exact members the observability subpath will consume, so no
later task writes an API from memory. Confirm the unit-test runner can load both packages.

#### Acceptance criteria

- [x] `@bymax-one/nest-core` `^1.8.0` and `@prometheus-io/client` `^0.16.1` are dev dependencies;
      `peerDependencies` and `peerDependenciesMeta` are unchanged (§19.2).
- [x] The installed typings of `@prometheus-io/client` 0.16.1 are read and the members the design
      relies on are confirmed or refuted one by one: `Registry`, `Gauge` and `Counter` with label
      names as a type argument, a `collect` function on a gauge and a counter, `registers`, `reset`,
      `inc` with a value, and a `Histogram` that accepts observations only (U18).
- [x] The installed typings of `@bymax-one/nest-core` 1.8.0 are read and the exact names and shapes
      of `IHealthIndicator`, `@BymaxHealthIndicator()`, `IMetricsContributor`,
      `@BymaxMetricsContributor()`, `MetricsRegistry` and the health result type are recorded, and
      `MetricsRegistry` is confirmed to be the `Registry` of `@prometheus-io/client`.
- [x] A spec file under `src/observability/` imports each confirmed member and type-checks a
      minimal use of it, so a typing change fails `pnpm typecheck`; Jest loads both packages
      (configuration adjusted if an ECMAScript-only package needs it).
- [x] The pull request description carries the confirmed member list with the file each was read
      from; any member the specification names that does not exist stops the task and is reported.

#### Files to create / modify

- ✎ `package.json` — dev dependencies `@bymax-one/nest-core`, `@prometheus-io/client`
- ✎ `pnpm-lock.yaml`
- ✚ `src/observability/consumed-contracts.spec.ts`
- ✎ `jest.config.ts` — only if an ECMAScript-only package must be transformed to load under Jest

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 10 (observability) — Task 10.1 of 5 (FIRST of this phase)

PRECONDITIONS
- Phases 0 to 9 are merged: the core entry exports `BymaxDatabaseModule` and `DatabaseService`
  with `ping`, `poolSnapshot`, `tallySnapshot`, `observeAcquisitions` and `engineOf`.
- `src/observability/index.ts` exists and exports nothing.
- `pnpm verify` passes on `main`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §9 "Observability (`./observability`)" (opening paragraph),
  §9.2 "Metrics — `DatabasePoolMetrics`", §19.2 "`peerDependencies`", §25.3 "Facts Not Confirmed
  in Official Documentation" (row U18)
- `CLAUDE.md` § Critical Rules 1 and 4

TASK
Install the two observability packages as dev dependencies, read their shipped typings, confirm
every member this subpath will consume, and lock that confirmation into a type-checked spec file.

DELIVERABLES

1. `package.json` and `pnpm-lock.yaml`: add `@bymax-one/nest-core@^1.8.0` and
   `@prometheus-io/client@^0.16.1` to `devDependencies` with `pnpm add -D`. Do not touch the
   peer declarations; they already equal §19.2.

2. Reading (no file): open the installed declaration files under
   `node_modules/@prometheus-io/client/` and `node_modules/@bymax-one/nest-core/` (follow the
   `exports` map of each `package.json` to the declaration entry). Record, for the pull request:
   - `@prometheus-io/client`: how `Registry`, `Gauge`, `Counter` and `Histogram` are constructed
     (option names: `name`, `help`, label names, `registers`, `buckets`, `collect`), how label
     names are passed as a type argument (§9.2: collectors declared bare accept no label), whether
     `Gauge.set` and `Counter.inc` take a label object and a value, whether `collect` may be
     synchronous, whether `Histogram` has `observe` only, and which member, if any, creates a
     labelled series at zero without an observation (for example a `labels(...)` child or a
     `zero(...)` method). Also how `Registry.metrics()` renders text, for tests.
   - `@bymax-one/nest-core`: the exact export names and signatures of `IHealthIndicator`,
     `BymaxHealthIndicator`, `IMetricsContributor`, `BymaxMetricsContributor`, `MetricsRegistry`,
     the health-check result type (its status values and its `details` field), the argument the
     aggregator passes to a check (including the `AbortSignal`), and the method the metrics module
     calls on a contributor (§9.2 names it `registerMetrics`). Confirm `MetricsRegistry` is
     `@prometheus-io/client`'s `Registry` (§19.2 says 1.8.0 is the first release where it is).
   If any member §9 relies on does not exist under the stated name, STOP and report the exact
   difference; do not adapt the design.

3. `src/observability/consumed-contracts.spec.ts`: one `describe` per package. Arrange a minimal
   object typed with each confirmed interface (a health indicator literal satisfying
   `IHealthIndicator`, a contributor literal satisfying `IMetricsContributor`), construct a
   `Registry`, a labelled `Gauge` and `Counter` registered on it (not on a default registry) and a
   labelled `Histogram`, and Assert that `registry.metrics()` renders their names. These tests exist
   so that a typing change in either package fails `pnpm typecheck` and `pnpm test`.

4. `jest.config.ts`: both packages may be published as ECMAScript modules only (§19.2 says so of
   `@bymax-one/nest-core`). If Jest cannot load one, add the smallest configuration that makes it
   load (for example a `transformIgnorePatterns` exception with the TypeScript transformer), and
   state the reason in a timeless comment. Do not change any coverage threshold.

Constraints:
- No runtime dependency; `"dependencies"` stays `{}`.
- Files outside `src/observability/` must not import either package (`pnpm check:core-driver-free`).
- No `any`; narrow `unknown`. English only; timeless comments. Follow /bymax-workflow:standards: TS
  strict, JSDoc on every export, English comments only, no suppression comments.

Verification:
- `pnpm test src/observability/consumed-contracts.spec.ts` — expected: passes
- `pnpm typecheck` — expected: 0 errors
- `pnpm verify` — expected: every step passes, including `check:core-driver-free`

Completion Protocol (after the agent reports done):
1. Set task 10.1 to ✅ Done in `docs/tasks/phase-10-observability.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P10 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 10.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(10.1)`, without attribution trailers.
```

---

### Task 10.2 — Implement `DatabaseHealthIndicator`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 10.1
- **Owns**: `DatabaseHealthIndicator`, `DATABASE_HEALTH_INDICATOR_NAME`

#### Description

Write the readiness indicator of §9.1: it pings the application pool of every connection that is
required for readiness, in parallel, with a 2000 ms limit each and the aggregator's signal, and
reports `up` or `down` with a per-connection status map and closed-set reasons, never a message.

#### Acceptance criteria

- [x] `DATABASE_HEALTH_INDICATOR_NAME` is `'database'` and is the indicator's `name`.
- [x] The class is marked with `@BymaxHealthIndicator()`, implements `IHealthIndicator`, is a
      singleton with no request-scoped dependency, and injects `DatabaseService` and
      `BYMAX_DATABASE_OPTIONS` with explicit `@Inject(...)`.
- [x] Every connection with `isRequiredForReadiness` absent or `true` is pinged through
      `DatabaseService.ping({ connection, timeoutMs: 2000, signal })`, in parallel; the status is
      `up` when all answered and `down` when any failed or timed out (AC-23).
- [x] A connection with `isRequiredForReadiness: false` is pinged and reported in `details` and
      never decides the status.
- [x] `details` is `{ connections: { [name]: 'up' | 'down' } }` plus, when a connection is down, a
      `reasons` map whose values are members of `DATABASE_OUTAGE_REASONS` or `'unknown'`; no error
      message, host, stack or `cause` appears anywhere in the result (AC-23).
- [x] The check writes nothing and never rejects; an aborted aggregator signal ends every pending
      ping.
- [x] Unit tests drive the indicator through a Nest testing module with `BymaxDatabaseModule` on
      `createFakeAdapter` connections: all up, one required down by outage, one required down by a
      non-outage error (`'unknown'`), one optional down (status still `up`), a ping that exceeds
      2000 ms on a fake clock, and an aborted signal.

#### Files to create / modify

- ✚ `src/observability/database-health-indicator.ts`
- ✚ `src/observability/database-health-indicator.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 10 (observability) — Task 10.2 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 10.1 is ✅ Done: both observability packages are dev dependencies and the pull request of
  10.1 (and `src/observability/consumed-contracts.spec.ts`) records the exact shapes of
  `IHealthIndicator`, `@BymaxHealthIndicator()` and the health result type.
- `DatabaseService.ping` rejects with `DatabaseException` `database.unavailable` whose
  `details.reason` is a member of `DATABASE_OUTAGE_REASONS` when the database is unreachable or the
  ping exceeds `timeoutMs`; any other failure leaves it unchanged.
- `createFakeAdapter` (from `@bymax-one/nest-database/testing`) can script a ping to resolve,
  reject or hang.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §9 "Observability (`./observability`)", §9.1 "Readiness —
  `DatabaseHealthIndicator`", §4.1 "`BymaxDatabaseModuleOptions` interface" (the
  `isRequiredForReadiness` field), §4.4 "Injection Tokens", §5.3 "Critical Signatures" (`ping`),
  §6.2 "Supporting Types" (`DATABASE_OUTAGE_REASONS`), §14.4 "Pool Exhausted" (last two rows)
- `src/observability/consumed-contracts.spec.ts` — the confirmed nest-core shapes

TASK
Implement `DatabaseHealthIndicator` and `DATABASE_HEALTH_INDICATOR_NAME` exactly as §9.1 states.

DELIVERABLES

1. `src/observability/database-health-indicator.ts`:
   - File-header JSDoc stating that the indicator probes the application pool on purpose (§2.4,
     decision D25) and that `details` is served verbatim by the aggregator, so it carries only
     names and closed-set words.
   - `export const DATABASE_HEALTH_INDICATOR_NAME = 'database'` with JSDoc.
   - `@BymaxHealthIndicator() @Injectable() export class DatabaseHealthIndicator implements
     IHealthIndicator` (use the exact names confirmed in 10.1). Constructor parameters:
     `@Inject(DatabaseService) private readonly database: DatabaseService` and
     `@Inject(BYMAX_DATABASE_OPTIONS) private readonly options: BymaxDatabaseModuleOptions`, both
     imported from `@bymax-one/nest-database` (the package specifier, never a relative path).
     `DatabaseService` has no member that exposes `isRequiredForReadiness`, so the indicator reads
     it from the module options: for each entry of `options.connections`, the name is `name ??
     DEFAULT_DATABASE_CONNECTION` and the flag is `isRequiredForReadiness ?? true` (§4.3).
   - The check method (its exact name and argument from 10.1) runs `Promise.allSettled` over every
     connection, calling `this.database.ping({ connection: name, timeoutMs: 2000, signal })` where
     `signal` is the aggregator's. Use a module constant `READINESS_PING_TIMEOUT_MS = 2000`.
   - Reason of a down connection: when the rejection is a `DatabaseException` whose `code` is
     `DATABASE_ERROR_CODES.UNAVAILABLE` and whose `details.reason` is a member of
     `DATABASE_OUTAGE_REASONS`, that member; otherwise `'unknown'`. Narrow `unknown` with type
     guards; read nothing else from the error.
   - Status `up` when every required connection fulfilled; `down` otherwise. `details`:
     `{ connections: { [name]: 'up' | 'down' } }`, plus `reasons: { [name]: reason }` only when at
     least one connection is down. Build both as fresh plain objects.
   - The method never rejects: wrap the whole body so an unexpected throw yields `down` with
     `'unknown'` for the affected connection, never an exception with a message.
   - JSDoc on the class, the constant and every public member.

2. `src/observability/database-health-indicator.spec.ts` (Arrange–Act–Assert, one behaviour per
   test, every `it` naming the scenario): build a Nest testing module importing
   `BymaxDatabaseModule.forRoot` with two or three `createFakeAdapter` connections and providing
   `DatabaseHealthIndicator`. Cases: all up; a required connection down with an outage (reason
   copied); a required connection down with a non-outage error (`'unknown'`); an optional
   connection down while the required ones are up (status `up`, the optional one listed `down`);
   a hanging ping that passes 2000 ms under Jest fake timers (`down`, with the reason
   `DatabaseService.ping` gives a ping that exceeded `timeoutMs`); an aborted
   aggregator signal; and a serialisation test that `JSON.stringify(result)` contains no error
   message, no sentinel host planted in the fake adapter's description and no `stack`.

Constraints:
- `@Inject(TOKEN)` on every constructor parameter; no `Scope.REQUEST`; the build emits no
  decorator metadata.
- Never put an error message, a host, a stack or a driver code into the result.
- Import the core by package specifier; `@bymax-one/nest-core` only under `src/observability/`.
- 100% coverage of the new file; Stryker kills every mutant of it.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/observability/database-health-indicator.spec.ts` — expected: passes
- `pnpm exec stryker run --mutate src/observability/database-health-indicator.ts` — expected: 100%
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 10.2 to ✅ Done in `docs/tasks/phase-10-observability.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P10 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 10.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(10.2)`, without attribution trailers.
```

---

### Task 10.3 — Implement the gauges and counters of `DatabasePoolMetrics`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 10.2
- **Owns**: `DatabasePoolMetrics`, `DATABASE_POOL_CONNECTIONS_METRIC`,
  `DATABASE_POOL_WAITING_METRIC`, `DATABASE_POOL_LIMIT_METRIC`, `DATABASE_POOL_EVENTS_METRIC`,
  `DATABASE_ADMIN_READS_METRIC`, `DATABASE_ADMIN_CACHE_HITS_METRIC`,
  `bymax_database_pool_connections`, `bymax_database_pool_waiting`, `bymax_database_pool_limit`,
  `bymax_database_pool_events_total`, `bymax_database_admin_reads_total`,
  `bymax_database_admin_cache_hits_total`

#### Description

Write the metrics contributor of §9.2 with its three gauges and three counters, registered on the
registry the contributor contract hands over, set in `collect` from `poolSnapshot()` and
`tallySnapshot()`, with a sample for every label combination from the first scrape.

#### Acceptance criteria

- [x] The six name constants equal the metric names of §9.2 and the class registers each metric
      with that name, type and label set on the handed-over registry, never on a default registry
      (AC-24, AC-25).
- [x] The gauges are set in their `collect` function from `DatabaseService.poolSnapshot(name)`:
      `pool_connections` by `state` `in_use` / `idle`, `pool_waiting` only when `waiting` is not
      `null`, `pool_limit` from `limit`, for both pools of every connection.
- [x] The counters are brought to the tally's value in `collect` (`application.events`,
      `admin.events`, `adminReads`, `adminCacheHits`), so they are exact from the first scrape
      however late the contributor was registered.
- [x] A scrape performs no I/O: a test proves no adapter method other than `poolSnapshot` is
      called and no timer is armed during `registry.metrics()` (AC-26).
- [x] Every label value is a member of a closed set; a sample exists for every combination of
      connection, pool, state, event, read and outcome from the first scrape (AC-25, AC-59).
- [x] The class is marked with `@BymaxMetricsContributor()`, is a singleton, and injects
      `DatabaseService` with an explicit `@Inject(DatabaseService)`.

#### Files to create / modify

- ✚ `src/observability/constants.ts`
- ✚ `src/observability/constants.spec.ts`
- ✚ `src/observability/database-pool-metrics.ts`
- ✚ `src/observability/database-pool-metrics.spec.ts`

#### Agent prompt (EN)

```
You are a senior observability engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 10 (observability) — Task 10.3 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Tasks 10.1 and 10.2 are ✅ Done. `src/observability/consumed-contracts.spec.ts` records the exact
  `@prometheus-io/client` constructor options, label typing, `collect`, `set` and `inc` signatures
  and the `IMetricsContributor` / `@BymaxMetricsContributor()` / `MetricsRegistry` shapes.
- `DatabaseService.poolSnapshot(name)` and `tallySnapshot(name)` return frozen snapshots in which
  every member of every closed set is present, zero included (§5.4).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §9 "Observability (`./observability`)", §9.2 "Metrics —
  `DatabasePoolMetrics`", §5.2 "Method Table", §5.4 "Shapes", §15.2 "Pool Figures and Acquire
  Timing" (the consequence on `waiting`), §13.2 "Threats and Mitigations" (T13)
- `src/observability/consumed-contracts.spec.ts`

TASK
Implement the metric name constants and `DatabasePoolMetrics` with its three gauges and three
counters; the histogram is task 10.4.

DELIVERABLES

1. `src/observability/constants.ts`: the six exported constants, each with JSDoc stating the
   metric's meaning, type and labels, and that the name is a public contract (§9.2):
   `DATABASE_POOL_CONNECTIONS_METRIC = 'bymax_database_pool_connections'`,
   `DATABASE_POOL_WAITING_METRIC = 'bymax_database_pool_waiting'`,
   `DATABASE_POOL_LIMIT_METRIC = 'bymax_database_pool_limit'`,
   `DATABASE_POOL_EVENTS_METRIC = 'bymax_database_pool_events_total'`,
   `DATABASE_ADMIN_READS_METRIC = 'bymax_database_admin_reads_total'`,
   `DATABASE_ADMIN_CACHE_HITS_METRIC = 'bymax_database_admin_cache_hits_total'`.
   Declare them `as const`. Tasks 10.4 and 10.5 add the remaining constants to this file.
   `src/observability/constants.spec.ts` asserts each value literally.

2. `src/observability/database-pool-metrics.ts`:
   - `@BymaxMetricsContributor() @Injectable() export class DatabasePoolMetrics implements
     IMetricsContributor` (names as confirmed in 10.1), constructor
     `@Inject(DatabaseService) private readonly database: DatabaseService` with `DatabaseService`
     imported from `@bymax-one/nest-database`.
   - In the registration method the contract calls (§9.2 names it `registerMetrics`), construct on
     the given registry, with `registers: [registry]` (or the confirmed equivalent) and label names
     as a type argument:
     - Gauge `bymax_database_pool_connections`, labels `connection`, `engine`, `pool`, `state`.
     - Gauge `bymax_database_pool_waiting`, labels `connection`, `engine`, `pool`.
     - Gauge `bymax_database_pool_limit`, labels `connection`, `engine`, `pool`.
     - Counter `bymax_database_pool_events_total`, labels `connection`, `engine`, `pool`, `event`.
     - Counter `bymax_database_admin_reads_total`, labels `connection`, `engine`, `read`,
       `outcome`.
     - Counter `bymax_database_admin_cache_hits_total`, labels `connection`, `engine`, `read`.
     Each `help` string is a fixed English sentence from the Meaning column of §9.2.
   - Gauges: their `collect` iterates `database.connectionNames()`, reads `poolSnapshot(name)` once,
     and sets, for `pool` in `application` and `admin`: `state: 'in_use'` from `inUse`,
     `state: 'idle'` from `idle`, the limit from `limit`, and `waiting` only when it is a number. A
     `waiting` of `null` sets no sample and removes a stale one if the client allows it (§15.2:
     the gauge is absent when the driver cannot report it). The `engine` label comes from the
     snapshot's `engine`.
   - Counters: a counter can only increase, so keep, per series, the last value published and, in
     `collect`, `inc` by the difference between `tallySnapshot(name)` and that value (`inc` with a
     value, confirmed in 10.1). Sources (decision D37): `tallySnapshot().application.events` and
     `.admin.events` for pool events; `adminReads[read][outcome]` for admin reads;
     `adminCacheHits[read]` for cache hits. Iterate the closed sets `DATABASE_POOL_EVENT_NAMES`,
     `DATABASE_ADMIN_READ_NAMES`, `DATABASE_ADMIN_READ_OUTCOMES` from `@bymax-one/nest-database`,
     never the keys of a received object, so a label value can only come from a closed set.
   - Every combination: because every closed-set member is present in the tally from zero and every
     counter is visited at every scrape (an `inc` of 0 creates the series where the client needs
     it, or the confirmed zero-initialising member is used), the first scrape shows every series.
     Rule: the only exception is `pool_waiting` for a pool whose `waiting` is `null`.
   - A scrape reads only the two synchronous snapshots: no `await`, no ping, no timer, no adapter
     call.
   - JSDoc on the class and on every public member.

3. `src/observability/database-pool-metrics.spec.ts`: a Nest testing module with
   `BymaxDatabaseModule` on two fake connections (one whose fake reports `waiting: null`), the
   contributor instantiated, `registerMetrics` called with a fresh registry, and
   `registry.metrics()` parsed. Cases: every series of every combination present on the first
   scrape with value 0; gauges follow a changed fake snapshot on the next scrape; a counter equals
   the tally after events, admin reads (`recordAdminRead`) and cache hits recorded before
   registration (late registration) and after it; two scrapes without change do not double-count;
   no `pool_waiting` sample for the `null` pool; nothing registered on the client's default
   registry; a spy proves the fake adapter's `ping` and reader methods are not called and Jest
   reports no pending timer after a scrape; every label value in the output is a member of a
   closed set or a registered connection name.

Constraints:
- Never register on a global default registry; never use a label outside the closed sets.
- `@Inject(DatabaseService)` explicit; no `Scope.REQUEST`; core imported by package specifier.
- 100% coverage and 100% mutation score for the new files.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/observability` — expected: passes
- `pnpm exec stryker run --mutate "src/observability/{constants,database-pool-metrics}.ts"` —
  expected: 100%
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 10.3 to ✅ Done in `docs/tasks/phase-10-observability.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P10 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 10.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(10.3)`, without attribution trailers.
```

---

### Task 10.4 — Implement the acquisition histogram

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 10.3
- **Owns**: `DATABASE_POOL_ACQUIRE_DURATION_METRIC`, `bymax_database_pool_acquire_duration_seconds`

#### Description

Add the histogram of §9.2 to `DatabasePoolMetrics`: registered with the fixed buckets, fed one
observation per acquisition through `DatabaseService.observeAcquisitions`, in seconds, with the
listener removed at application shutdown.

#### Acceptance criteria

- [x] `DATABASE_POOL_ACQUIRE_DURATION_METRIC` is
      `'bymax_database_pool_acquire_duration_seconds'`; the histogram has labels `connection`,
      `engine`, `pool`, `outcome` and the twelve buckets of §9.2, from 0.001 to 10 seconds
      (AC-25).
- [x] The listener is registered with `observeAcquisitions` when the contract calls
      `registerMetrics`, observes `durationMs / 1000` once per acquisition with the observation's
      labels, and is removed at `OnApplicationShutdown`; removing twice is harmless.
- [x] Acquisitions that ended before registration are not in the histogram (they are in the
      tally), and the test says so.
- [x] Every combination of connection, pool and outcome exists from the first scrape through the
      zero-initialising member confirmed in 10.1 (AC-25).
- [x] A listener error is absorbed by the core (§5.3); the histogram never throws into an
      acquisition.

#### Files to create / modify

- ✎ `src/observability/constants.ts`
- ✎ `src/observability/constants.spec.ts`
- ✎ `src/observability/database-pool-metrics.ts`
- ✎ `src/observability/database-pool-metrics.spec.ts`

#### Agent prompt (EN)

```
You are a senior observability engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 10 (observability) — Task 10.4 of 5 (MIDDLE of this phase)

PRECONDITIONS
- Task 10.3 is ✅ Done: `DatabasePoolMetrics` registers three gauges and three counters on the
  handed-over registry; `src/observability/constants.ts` holds six metric constants.
- `DatabaseService.observeAcquisitions(listener)` calls the listener synchronously once per
  acquisition that ends after registration and returns an idempotent remover (§5.3).
- `createFakeAdapter` can report acquisitions through its observer.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §9.2 "Metrics — `DatabasePoolMetrics`" (the histogram row, the
  buckets, and the two paragraphs after the source table), §5.3 "Critical Signatures"
  (`observeAcquisitions`), §5.4 "Shapes" (`DatabaseAcquireObservation`)
- `src/observability/consumed-contracts.spec.ts` (the `Histogram` shape confirmed in 10.1)

TASK
Add the acquisition-duration histogram to `DatabasePoolMetrics`, fed by `observeAcquisitions`.

DELIVERABLES

1. `src/observability/constants.ts`: add `DATABASE_POOL_ACQUIRE_DURATION_METRIC =
   'bymax_database_pool_acquire_duration_seconds'` with JSDoc; assert it in `constants.spec.ts`.

2. `src/observability/database-pool-metrics.ts`:
   - A module constant `ACQUIRE_DURATION_BUCKETS_SECONDS` = `[0.001, 0.005, 0.01, 0.025, 0.05,
     0.1, 0.25, 0.5, 1, 2.5, 5, 10]`, frozen; its JSDoc says the top bucket equals the default
     `acquireTimeoutMs`.
   - In `registerMetrics`, construct the `Histogram` on the given registry with labels
     `connection`, `engine`, `pool`, `outcome` as a type argument and those buckets. For every
     connection, both pools and every member of `DATABASE_ACQUIRE_OUTCOMES`, create the labelled
     series at zero with the member 10.1 confirmed (if 10.1 found none, stop and report). Then
     `this.stopObserving = this.database.observeAcquisitions((o) => histogram.observe({
     connection: o.connection, engine: o.engine, pool: o.pool, outcome: o.outcome },
     o.durationMs / 1000))`.
   - Implement `OnApplicationShutdown`: call the remover if set. A second registration replaces
     the first listener after removing it.
   - The histogram is the one metric not set from totals: the client's `Histogram` accepts
     observations only (U18). Its JSDoc says acquisitions ending before registration (the boot
     ping) are counted in the tally and not in the histogram.

3. `src/observability/database-pool-metrics.spec.ts`: cases — every `connection × pool × outcome`
   series present with count 0 on the first scrape; an acquisition of 7 ms lands in the `0.01`
   bucket with sum `0.007`; a timeout and an error observation carry their outcome; an
   acquisition reported before `registerMetrics` is absent from the histogram and present in the
   tally; after `onApplicationShutdown` a new acquisition is not observed; calling shutdown twice
   does not throw.

Constraints:
- Durations are converted from milliseconds to seconds exactly once.
- Labels come from the observation, whose fields are closed sets; nothing else is a label.
- 100% coverage and 100% mutation score for the touched files.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/observability` — expected: passes
- `pnpm exec stryker run --mutate "src/observability/{constants,database-pool-metrics}.ts"` —
  expected: 100%
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 10.4 to ✅ Done in `docs/tasks/phase-10-observability.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P10 row in `docs/plans/nest-database-plan.md` (status, `N/5`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 10.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(10.4)`, without attribution trailers.
```

---

### Task 10.5 — Publish `DATABASE_LOG_EVENTS` and the `./observability` entry

- **Status**: ✅ Done
- **Priority**: P1
- **Size**: S
- **Depends on**: 10.4
- **Owns**: `DATABASE_LOG_EVENTS`

#### Description

Add the table of stable log codes of §9.3 (roadmap reading G3), export the complete
`./observability` surface of §3.3 from its entry, and extend the entry's export-surface test.

#### Acceptance criteria

- [x] `DATABASE_LOG_EVENTS` is a frozen `Readonly<Record<DatabaseEventName, string>>` with one code
      per member of `DATABASE_EVENT_NAMES`, each `DATABASE_` followed by the event name in upper
      snake case (`DATABASE_POOL_OPENED` … `DATABASE_HOOK_FAILED`) (G3).
- [x] A test proves the record's keys equal `DATABASE_EVENT_NAMES` and its values are unique.
- [x] `src/observability/index.ts` exports exactly the names §3.3 lists for `./observability`, with
      JSDoc on each, and `src/observability/index.spec.ts` asserts the runtime export list equals
      them, no more (AC-05).
- [x] `pnpm build`, `pnpm check:exports`, `pnpm size` and `pnpm check:core-driver-free` pass; the
      built `./observability` entry does not bundle the core.
- [x] `pnpm mutation` on the files of this phase reports 100% before the phase's pull request.

#### Files to create / modify

- ✎ `src/observability/constants.ts`
- ✎ `src/observability/constants.spec.ts`
- ✎ `src/observability/index.ts`
- ✎ `src/observability/index.spec.ts`

#### Agent prompt (EN)

````
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 10 (observability) — Task 10.5 of 5 (LAST of this phase)

PRECONDITIONS
- Tasks 10.1 to 10.4 are ✅ Done: `DatabaseHealthIndicator`, `DatabasePoolMetrics` (gauges,
  counters, histogram) and seven metric constants exist under `src/observability/`.
- `src/observability/index.spec.ts` asserts the entry's runtime export list (empty so far).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §9.3 "Events — `IDatabaseEvents`", §3.3 "Public API" (the
  Observability block), §18.1 "Gates" (Documentation row)
- `docs/plans/nest-database-plan.md` § Readings, row G3

TASK
Define `DATABASE_LOG_EVENTS`, publish the `./observability` entry, and close the phase.

DELIVERABLES

1. `src/observability/constants.ts`: add

   ```ts
   export const DATABASE_LOG_EVENTS: Readonly<Record<DatabaseEventName, string>> = Object.freeze({
     pool_opened: 'DATABASE_POOL_OPENED',
     // one entry per member of DATABASE_EVENT_NAMES, in its order
     hook_failed: 'DATABASE_HOOK_FAILED'
   })
   ```

   with JSDoc saying the library embeds no logger and an application logs each event as one object
   through its own logger, using these stable codes (§9.3); the JSDoc also says the raw `error` of
   an event may name a host and must not be forwarded to a client. `DatabaseEventName` is imported
   as a type from `@bymax-one/nest-database`. The specification enumerates four codes and an
   ellipsis; the rule `DATABASE_` + upper-snake event name produces those four exactly (G3).
   `constants.spec.ts`: the keys equal `DATABASE_EVENT_NAMES` in order; every value matches the
   rule; values are unique; the record is frozen.

2. `src/observability/index.ts`: export exactly, per §3.3 — `DatabaseHealthIndicator`,
   `DATABASE_HEALTH_INDICATOR_NAME`, `DatabasePoolMetrics`, `DATABASE_ADMIN_CACHE_HITS_METRIC`,
   `DATABASE_ADMIN_READS_METRIC`, `DATABASE_LOG_EVENTS`, `DATABASE_POOL_ACQUIRE_DURATION_METRIC`,
   `DATABASE_POOL_CONNECTIONS_METRIC`, `DATABASE_POOL_EVENTS_METRIC`, `DATABASE_POOL_LIMIT_METRIC`,
   `DATABASE_POOL_WAITING_METRIC`. Keep the file-header JSDoc.

3. `src/observability/index.spec.ts`: the expected runtime export list is exactly those eleven
   names, sorted.

4. Close the phase: run `pnpm mutation` (incremental) and confirm 100% on every file under
   `src/observability/`; run `pnpm build` and confirm `dist/observability/index.mjs` imports
   `@bymax-one/nest-database` instead of containing the core.

Constraints:
- Nothing beyond §3.3 is exported from the entry.
- English only; timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, English comments only, no suppression comments.

Verification:
- `pnpm test src/observability` — expected: passes
- `pnpm mutation` — expected: 100% mutation score
- `pnpm verify` — expected: every step passes, including `check:exports` and `size`

Completion Protocol (after the agent reports done):
1. Set task 10.5 to ✅ Done in `docs/tasks/phase-10-observability.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/5 tasks`).
4. Update the P10 row in `docs/plans/nest-database-plan.md` (status ✅ when all five tasks are
   done, `5/5`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 10.5 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(10.5)`, without attribution trailers.
````

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 10.1 ✅ 2026-12-13 — Both observability packages are dev dependencies and every consumed nest-core and prometheus-client member is locked into a type-checked contract spec.
- 10.2 ✅ 2026-12-13 — DatabaseHealthIndicator pings every connection in parallel with a 2000 ms limit and reports up or down with closed-set reasons only.
- 10.3 ✅ 2026-12-13 — DatabasePoolMetrics registers three gauges and three counters on the handed-over registry, exact from the first scrape, with the six public metric name constants.
- 10.4 ✅ 2026-12-13 — The acquisition histogram is registered with the twelve fixed buckets, fed by observeAcquisitions in seconds and removed at application shutdown.
- 10.5 ✅ 2026-12-13 — DATABASE_LOG_EVENTS is published with one stable code per event and the ./observability entry exports exactly the eleven names of the public API.
