# Phase 4 — database-service-and-module

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 4 / 4 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-12
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P4
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

Phases 0 to 3 are merged. The repository builds six subpath entries under every gate of
`pnpm verify`. `./shared` exports the closed sets, the error-code catalog and the read-model types.
The core holds `DatabaseException` with its messages and statuses, the tokens and limits of §4.4,
the module option and event types, the adapter contract, `validatePoolOptions`, and the fake
adapter exported from `./testing`. Phase 3 added `validateOptions` with the resolved defaults, the
event hook wrapper that absorbs a faulty hook, the tally and the adapter observer, and the
connection registry that opens every connection's pools in declaration order, pings at boot and
closes in reverse order within the deadline. None of it is reachable by an application yet: there
is no module class and no service.

This phase delivers what an application touches: the outage rule of §8.2, `DatabaseService` with
every method of §5.2, and `BymaxDatabaseModule` with `forRoot` and `forRootAsync`. When it is
done, an application registers one to eight connections on the fake adapter, injects
`DatabaseService`, obtains a handle, pings, reads pool figures and the tally, translates outages
with `guard`, and shuts down after its HTTP server. The global interceptor arrives in phase 5.

---

## Rules-of-phase

1. Explicit `@Inject(TOKEN)` on every constructor parameter and every factory `inject` entry
   (§4.4); no `Scope.REQUEST` anywhere (§8.5, `CLAUDE.md` rule 6).
2. A non-outage error leaves the library by identity: never wrapped, copied or re-created (§8.4).
3. `DatabaseService` exposes no query method (§5.1).
4. No unit test opens a socket; the core is tested on the fake adapter of `./testing` (§18.2).
5. The core never names an engine, a driver or a server error code (§6.5, `CLAUDE.md` rule 4).

### Phase-local reading

- **R4-a — a classifier answer outside the closed set.** §8.2 step 3 treats a classifier that
  throws as answering "no" and says nothing of one that returns a value outside its
  declared type. Such an answer is also treated as "no", so that `details.reason` and the
  event's `reason` stay members of `DATABASE_OUTAGE_REASONS` ("both from closed sets", §8.2; §6.2,
  §12.1). The rule covers the connection's `outageClassifiers` and the adapter's `classifyError`
  alike. Applied by 4.1.

---

## Reference docs

- `docs/technical_specification.md` §2.3, §2.5, §4.2, §4.3, §4.4, §4.5, §5, §8.2, §8.4, §8.5,
  §9.3, §12.1, §12.2, §14.5, §14.9, §18.2
- `docs/plans/nest-database-plan.md` § Global conventions, § Readings (G14, G30, G32, G33, G34, G35, G36)
- `docs/tasks/README.md` § Ownership register
- `CLAUDE.md` § Critical Rules 3, 4, 6
- `/bymax-workflow:standards` skill

---

## Task index

| ID  | Task                                                                   | Status  | Priority | Size | Depends on |
| --- | ---------------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 4.1 | Implement outage classification and translation                        | ✅ Done | P0       | M    | 3.4        |
| 4.2 | Implement `DatabaseService`                                            | ✅ Done | P0       | L    | 4.1        |
| 4.3 | Implement `BymaxDatabaseModule`                                        | ✅ Done | P0       | L    | 4.2        |
| 4.4 | Complete the core entry and integrate the module with the fake adapter | ✅ Done | P0       | S    | 4.3        |

---

## Tasks

### Task 4.1 — Implement outage classification and translation

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 3.4
- **Owns**: `event:unavailable`

#### Description

Implement the rule of §8.2 once, as internal functions of `src/server/outage/`: the cause-chain
walk (at most 8 links, cycle-safe), the per-link question to the connection's
`outageClassifiers` and then the adapter's `classifyError`, the attribution across connections
used by `translateOutage`, and the emission of the `unavailable` event each time a new outage
exception is built.

#### Acceptance criteria

- [x] A `DatabaseException` with the code `database.unavailable` is returned as is, by identity;
      any other `DatabaseException` yields `null` (§8.2 step 1).
- [x] The walk visits `error`, then `error.cause`, at most 8 links in total, and stops at a value
      already visited; a cycle of two objects terminates (§8.2 step 2).
- [x] For each link the connection's classifiers are asked in order, then the adapter's
      `classifyError`; a classifier that throws is treated as answering "no" (§8.2 step 3). A
      classifier that returns a value outside `DATABASE_OUTAGE_REASONS` is also treated as "no",
      so that `details.reason` and the event's `reason` stay members of the closed set (§6.2,
      §12.1); this second rule is the phase-local reading R4-a, not a step of §8.2.
- [x] The built exception is
      `new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, { connection, reason }, undefined, { cause: error })`
      and its `cause` is the original value by identity (§8.2 step 4).
- [x] Across connections, one recognising connection is named in `details.connection`; with
      several, the reason is the first found in declaration order and `details.connection` is
      absent (§8.2).
- [x] Building a new outage exception emits `unavailable` exactly once with `connection` and
      `engine` (absent when unattributed), `reason` and `error`; returning an existing exception
      emits nothing; deciding without building emits nothing (§8.5, §9.3).
- [x] The boot ping of the registry uses this rule: a boot failure that classifies stops the boot
      with `database.unavailable` naming the connection; any other failure is rethrown unchanged
      (roadmap reading G14).

#### Files to create / modify

- ✚ `src/server/outage/cause-chain.ts`, `src/server/outage/cause-chain.spec.ts`
- ✎ `src/server/outage/classify.ts` — the walk and the translation beside the
  `DatabaseOutageClassifier` type
- ✚ `src/server/outage/classify.spec.ts`
- ✎ the connection registry of task 3.4 (under `src/server/connection/`) — its boot ping calls
  this rule

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 4 (database-service-and-module) — Task 4.1 of 4 (FIRST of this phase)

PRECONDITIONS
- Phases 0 to 3 are merged and `pnpm verify` passes.
- `src/server/errors/` holds `DatabaseException` and the re-exported `DATABASE_ERROR_CODES`.
- `DatabaseOutageClassifier` exists (task 2.2); §3.3 exports it from `src/server/outage/classify.ts`.
  Find it with `grep -rn "DatabaseOutageClassifier" src/server`.
- The connection registry (task 3.4), the resolved options (task 3.1) and the event hook wrapper
  (task 3.2) exist. Locate them with `grep -rln "pool_opened\|hook_failed" src/server`. Read them
  before writing code: this task calls the hook wrapper to emit and the registry to enumerate
  connections in declaration order.
- The fake adapter is importable from `@bymax-one/nest-database/testing`; read
  `src/testing/fake-adapter.ts` for how its classifier is scripted.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §8.2 "The Rule", §8.4 "What It Does Not Do", §8.5
  "Automatic Translation — `DatabaseOutageInterceptor`" (the paragraph after the table, on the
  `unavailable` event), §9.3 "Events — `IDatabaseEvents`", §12.1 "`DatabaseException`", §2.3
  "Connection Lifecycle" (step 3), §6.1 "`IDatabaseAdapter`" (`classifyError`), §6.2 "Supporting
  Types" (`DATABASE_OUTAGE_REASONS`)
- `docs/plans/nest-database-plan.md` § Readings, row G14
- `docs/tasks/phase-04-database-service-and-module.md` § Phase-local reading (R4-a)

TASK
Implement the outage rule of §8.2 as internal, engine-neutral functions that `DatabaseService`
(task 4.2) and the interceptor (task 5.1) call, emit `unavailable` once per newly built outage
exception, and make the registry's boot ping use the same rule.

DELIVERABLES

1. `src/server/outage/cause-chain.ts`: `walkCauseChain(error: unknown): readonly unknown[]` — the
   value and its `cause` links, at most 8 values, stopping at a value already visited (identity,
   tracked with a `Set`). Reading `cause` must never throw out of the function: a throwing getter
   or a Proxy trap ends the walk at the last value read. Non-objects end the walk after themselves.
   A named constant `MAX_CAUSE_CHAIN_LINKS = 8` (internal, not exported from the entry).

2. `src/server/outage/classify.ts` (keep the existing `DatabaseOutageClassifier` type and its JSDoc):
   - `findOutageReason(error, classifiers, adapter): DatabaseOutageReason | null` — for each link of
     the walk, ask `classifiers` in order, then `adapter.classifyError(link)`. A classifier that
     throws, or returns anything that is not a member of `DATABASE_OUTAGE_REASONS` (including
     `undefined`), answers "no" (the second half is reading R4-a). The adapter's `classifyError`
     is guarded the same way, although the contract forbids it to throw (§6.7 rule 7).
   - `toUnavailableException(error, connection, emit)`: step 1 of §8.2 (a `DatabaseException`
     returns itself when its code is `database.unavailable`, else `null`), else steps 2 to 5. When
     a reason is found, return `buildUnavailable(reason, error, connection, emit)`.
   - `buildUnavailable(reason, error, connection, emit)`: build
     `new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, { connection: name, reason }, undefined, { cause: error })`,
     emit `unavailable` once with `{ connection: name, engine, reason, error }`, and return the
     exception. It asks no classifier: it is for a caller that already knows the reason, such as
     the service's own ping deadline (task 4.2), whose error no adapter recognises.
   - `translateAcrossConnections(error, connections, emit)`: step 1, then steps 2 to 5 for each
     registered connection in declaration order; collect the connections that found a reason. One
     → the exception names it. Several → the first reason found, `details` is `{ reason }` only,
     and the event carries `reason` and `error` without `connection` and `engine` (§9.3: "absent
     only from an `unavailable` the interceptor raised for an error several connections
     recognised"). None → `null`. This function never throws.
   - The `emit` parameter is the event hook wrapper of task 3.2; never call `events.onEvent`
     directly.
   - Emission rule (one event per translation, §8.5): an event is emitted when, and only when, a
     new outage exception is built. Returning an existing `database.unavailable` exception emits
     nothing, which is why `guard` followed by the interceptor emits once.
   File-header JSDoc; JSDoc on every function. No engine name, driver name or server code anywhere.

3. The registry of task 3.4: its boot ping (step 3 of §2.3) must decide with
   `toUnavailableException`. An error that classifies stops the boot with the built exception
   (naming the connection, never a host); any other error is rethrown unchanged, by identity
   (reading G14). If task 3.4 carried a provisional walk of its own, delete it so one rule exists,
   and keep its tests green by pointing them at this module.

4. Tests, Arrange–Act–Assert, one behaviour per `it`, on the fake adapter and plain stubs:
   - `cause-chain.spec.ts`: a single value; a chain of 3; a chain of 10 cut at 8; a two-object
     cycle; a self-cycle; a `cause` getter that throws; a Proxy whose every trap throws; `null`,
     `undefined`, a string and a number.
   - `classify.spec.ts`: each step of §8.2 on each side; classifier order (a classifier answering
     first wins over the adapter); a throwing classifier; a classifier returning `'nope'`,
     `undefined` and `null`; a reason found on the 8th link and not on the 9th; the exact
     exception (`code`, `details`, `getStatus()` 503, `cause` by identity); attribution with zero,
     one and two recognising connections; event counts (1 when built, 0 when passed through, 0 when
     nothing found) and event payloads; the boot-ping behaviour of G14 for an outage and for a
     non-outage error (identity).

Constraints:
- Never put a message, a host or any part of the original error into `details` (§12.1).
- Engine-neutral: no `pg`, no SQLSTATE, no socket code in this code or its tests other than as an
  opaque value a fake classifier recognises.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/server/outage` — expected: all pass, 100% coverage of the touched files
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 4.1 to ✅ Done in `docs/tasks/phase-04-database-service-and-module.md` (its block and
   its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P4 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 4.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(4.1)`, without attribution trailers.
```

---

### Task 4.2 — Implement `DatabaseService`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 4.1
- **Owns**: `DatabaseService`, `DatabaseService.connectionNames`, `DatabaseService.hasConnection`, `DatabaseService.engineOf`, `DatabaseService.handle`, `DatabaseService.adapter`, `DatabaseService.ping`, `DatabaseService.isHealthy`, `DatabaseService.poolSnapshot`, `DatabaseService.isUnavailableError`, `DatabaseService.toUnavailable`, `DatabaseService.guard`, `DatabaseService.translateOutage`, `DatabaseService.tallySnapshot`, `DatabaseService.recordAdminRead`, `DatabaseService.observeAcquisitions`, `opt:ping.connection`, `opt:ping.timeoutMs`, `opt:ping.signal`

#### Description

Implement the single core service the application injects, with every method of §5.2 and the
signatures, defaults and errors of §5.3, on top of the registry, the tally and the outage rule.

#### Acceptance criteria

- [x] Every method of §5.2 exists with the signature, JSDoc and errors of §5.3 (AC-11).
- [x] An omitted name resolves to `default`; an unknown name, or an omitted name when no
      connection is named `default`, throws `database.connection_not_found` (§2.5).
- [x] `handle()` throws `database.not_ready` with `reason: 'not_open'` before the connection opened
      and `reason: 'closed'` after shutdown began (§6.6, §14.9).
- [x] `ping` refuses a `timeoutMs` outside 100 to 60000 with `database.invalid_query`, defaults to
      2000, rejects an outage with `database.unavailable` carrying the driver's error on `cause`, and
      clears its deadline timer on every path; `isHealthy` resolves `false` where `ping` rejects and
      still throws on a bad argument.
- [x] `guard` calls `work` exactly once, returns what it resolved, translates an outage, and
      rethrows any other error unchanged, by identity (AC-12).
- [x] `translateOutage` follows §8.2 across connections and never throws.
- [x] `tallySnapshot` is frozen, complete from zero and not updated after it is returned;
      `recordAdminRead` refuses a `read` or `outcome` outside its closed set with
      `database.invalid_query` and an unknown connection with `database.connection_not_found`; an
      observation with `isCached: true` adds to `adminCacheHits` only; `observeAcquisitions`
      absorbs a throwing listener and its remover is idempotent (AC-17).
- [x] The service has no method that runs a query (§5.1).

#### Files to create / modify

- ✚ `src/server/services/database.service.ts`
- ✚ `src/server/services/database.service.spec.ts`
- ✎ `src/server/tally/` — only if the tally of task 3.3 has no listener fan-out for
  `observeAcquisitions`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 4 (database-service-and-module) — Task 4.2 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 4.1 is ✅ Done: `src/server/outage/classify.ts` exports `toUnavailableException`,
  `buildUnavailable`, `translateAcrossConnections` and `findOutageReason`; the registry's boot ping uses them.
- The registry (task 3.4, `src/server/connection/`), the tally and observer (task 3.3,
  `src/server/tally/`), the resolved options (task 3.1, `src/server/config/`) and the event hook
  wrapper (task 3.2) exist. Read each before writing code; find their internal injection tokens
  with `grep -rn "Symbol(" src/server`.
- The fake adapter is importable from `@bymax-one/nest-database/testing`; read
  `src/testing/fake-adapter.ts` for its options.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §5.1 "Responsibility", §5.2 "Method Table", §5.3 "Critical
  Signatures", §5.4 "Shapes", §2.5 "Multiple Named Connections", §6.6 "Lifecycle", §8.2 "The
  Rule", §9.3 "Events — `IDatabaseEvents`", §12.1 "`DatabaseException`", §12.2 "Code Table",
  §14.9 "Shutdown"
- `docs/plans/nest-database-plan.md` § Readings, row G14

TASK
Implement `DatabaseService`: name resolution, handle, adapter, ping and isHealthy, pool snapshot,
the four outage methods, the tally snapshot, admin-read recording and acquisition listeners,
exactly as §5.2 and §5.3 state.

DELIVERABLES

1. `src/server/services/database.service.ts`: `@Injectable()` class whose constructor takes the
   registry, the tally and the hook wrapper by their internal Symbol tokens with an explicit
   `@Inject(TOKEN)` on each parameter (the build emits no decorator metadata). Copy the JSDoc of
   §5.3 onto each method and add a class-level JSDoc from §5.1. Methods:
   - `connectionNames()`: a frozen array in declaration order. `hasConnection(name)`: never throws,
     also for a non-string.
   - Name resolution (private): an omitted name is `DEFAULT_DATABASE_CONNECTION`; an unknown name
     throws `DatabaseException(CONNECTION_NOT_FOUND)`. Its `details` carry no name: §12.1 allows
     `details.connection` only for a registered name, and the unknown value is caller input.
   - `engineOf(name?)`, `adapter(name?)`: from the registry.
   - `handle<THandle = unknown>(name?)`: `database.not_ready` with `details.reason: 'not_open'` before
     the connection opened and `'closed'` after shutdown began (read the registry state; do not rely
     only on the adapter); otherwise `adapter.handle()`.
   - `ping(options?)`: validate `options` first — an unknown property, a non-string `connection`, a
     `timeoutMs` that is not an integer from 100 to 60000 (default 2000) or a `signal` that is not
     an `AbortSignal` throw `DatabaseException(INVALID_QUERY, { parameter })` synchronously into the
     returned promise; the bound is that of §5.3 and the integer rule follows every other duration of
     the library (§4.6). Then: a caller signal already aborted rejects with `signal.reason` without
     calling the adapter. Otherwise build one `AbortController`, combine it with the caller's signal,
     start a `setTimeout(timeoutMs)` that aborts it, and call
     `adapter.ping({ timeoutMs, signal })`. Outcomes: resolve → resolve; the caller aborted → reject
     with the caller's `signal.reason`; the deadline passed first → reject with
     `buildUnavailable('timeout', new DOMException('…', 'TimeoutError'), connection, emit)` (one
     `unavailable` event), built directly and never through the classifiers: the deadline is the
     service's own, and neither the adapter nor a connection's classifiers recognise that error; the adapter rejected → `toUnavailableException`:
     an outage rejects with the built exception, a `DatabaseException` (for example
     `database.not_ready`) passes through by identity, any other error passes through by identity
     (an authentication failure is not an outage, D13). Clear the timer and remove listeners in a
     `finally` on every path.
   - `isHealthy(options?)`: the same validation (a bad argument still throws); every other failure
     resolves `false`.
   - `poolSnapshot(name?)`: `{ connection: name, ...adapter.poolSnapshot() }`, synchronous.
   - `isUnavailableError(error, name?)`: `findOutageReason(...) !== null` or a `database.unavailable`
     exception; emits nothing.
   - `toUnavailable(error, name?)`: `toUnavailableException` for that connection.
   - `guard<T>(work, name?)`: resolve the name before calling `work` (an unknown name throws
     without running the work); call `work` exactly once; on rejection, return the built outage
     exception or rethrow the original value by identity.
   - `translateOutage(error)`: `translateAcrossConnections`; wrap it so that nothing it calls can
     make it throw.
   - `tallySnapshot(name?)`: a deep-frozen copy from the tally of task 3.3, with every member of
     every closed set present, zero included; mutating the tally afterwards does not change a
     snapshot already returned.
   - `recordAdminRead(observation)`: the connection must be registered
     (`database.connection_not_found`); `read` must be a member of `DATABASE_ADMIN_READ_NAMES` and
     `outcome` of `DATABASE_ADMIN_READ_OUTCOMES`, and `isCached` a boolean, else
     `DatabaseException(INVALID_QUERY, { parameter: 'read' | 'outcome' | 'isCached' })` and the
     tally is untouched. `isCached: true` adds one to `adminCacheHits[read]` and to nothing else.
   - `observeAcquisitions(listener)`: register on the tally's or the observer's listener set;
     each acquisition that ends after registration calls the listener synchronously with a
     `DatabaseAcquireObservation`; a throwing listener is absorbed and the others still run; the
     returned remover is idempotent. If task 3.3 provides no listener set, add one in
     `src/server/tally/` with its tests.

2. `src/server/services/database.service.spec.ts`: build the service through
   `Test.createTestingModule` with the registry providers of task 3.4 and fake adapters from
   `@bymax-one/nest-database/testing`. One behaviour per `it`, covering: every method on the
   default and a named connection; every error code each method may throw; the not-ready states of
   §6.6 before open and after shutdown began; `ping` on each side of 100 and 60000, a non-integer,
   an unknown property, a pre-aborted signal (adapter not called), a caller abort mid-ping, the
   deadline on a fake adapter whose `classifyError` answers `null` for every error (Jest fake
   timers; `database.unavailable` with `reason: 'timeout'`, one event; assert
   `jest.getTimerCount()` is 0 afterwards), an outage
   rejection (code, `cause` identity, one event), a `database.not_ready` and a non-outage
   rejection (identity); `isHealthy` on each path; `guard` resolving, failing with an outage,
   failing with a non-outage (identity, `toBe`), the unknown name (work not called), work called
   once; `translateOutage` with zero, one and two recognising connections and with a throwing
   classifier; `tallySnapshot` frozen and stable; `recordAdminRead` for each closed-set violation
   (tally unchanged) and for `isCached` true and false; `observeAcquisitions` with a throwing
   listener and a double removal.

Constraints:
- `DatabaseService` exposes no query method and holds no SQL or engine knowledge.
- No `Scope.REQUEST`; explicit `@Inject(TOKEN)` everywhere.
- No `details` key outside the allowlist of §12.1; no option value, host or message in `details`.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/server/services` — expected: all pass, 100% coverage of the service
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 4.2 to ✅ Done in `docs/tasks/phase-04-database-service-and-module.md` (its block and
   its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P4 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 4.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(4.2)`, without attribution trailers.
```

---

### Task 4.3 — Implement `BymaxDatabaseModule`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 4.2
- **Owns**: `BymaxDatabaseModule`, `opt:module.isGlobal`

#### Description

Build the dynamic module on `ConfigurableModuleBuilder` with `forRoot` and `forRootAsync`
(factory, class, existing), `isGlobal` through `setExtras` (default `true`), validation at
registration, the providers of the registry, `DatabaseService` and the two tokens, and the
`OnModuleInit` and `OnApplicationShutdown` hooks of §2.3.

#### Acceptance criteria

- [x] `forRoot` and `forRootAsync` with `useFactory`, `useClass` and `useExisting` each register
      one and eight connections on the fake adapter; nine are refused with
      `database.invalid_options` (AC-07).
- [x] `forRoot` validates when it is called, before any provider exists; `forRootAsync` validates
      when the factory resolves, before any adapter's `open` runs (§2.3 step 1).
- [x] The module is global by default; `isGlobal: false` makes `DatabaseService` invisible to a
      module that does not import it; for `forRootAsync` the flag is read at the call site (§4.1,
      §4.2).
- [x] Pools open while providers are constructed, in declaration order; the boot ping runs at
      `OnModuleInit` for every connection without `isLazy`; pools close at
      `OnApplicationShutdown`, after the HTTP server has stopped, in reverse order, within
      `shutdownTimeoutMs` (AC-10).
- [x] `DatabaseService`, `BYMAX_DATABASE_OPTIONS` and `BYMAX_DATABASE_EVENTS` are exported by the
      module; every provider uses explicit tokens and none is request-scoped.

#### Files to create / modify

- ✚ `src/server/bymax-database.module-definition.ts`
- ✚ `src/server/bymax-database.module.ts`
- ✚ `src/server/bymax-database.module.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 4 (database-service-and-module) — Task 4.3 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 4.2 is ✅ Done: `src/server/services/database.service.ts`.
- `validateOptions` and the resolved options (task 3.1, `src/server/config/`), the registry
  provider with its `boot` and `shutdown` operations (task 3.4, `src/server/connection/`), the
  tally (task 3.3) and the hook wrapper (task 3.2) exist. Read them first.
- `BYMAX_DATABASE_OPTIONS`, `BYMAX_DATABASE_EVENTS` and the option types exist (task 2.2).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §2.3 "Connection Lifecycle", §2.5 "Multiple Named
  Connections", §4.1 "`BymaxDatabaseModuleOptions` interface", §4.2
  "`BymaxDatabaseModuleAsyncOptions` interface", §4.3 "Options table with defaults", §4.4
  "Injection Tokens", §4.5 "Registration Example", §4.6 "Validation at Initialization", §14.9
  "Shutdown"
- The installed typings of `ConfigurableModuleBuilder` in
  `node_modules/@nestjs/common/module-utils/` — read them; do not write the builder's API from
  memory (factory method name, `setExtras` signature, `optionsInjectionToken`, how extras are
  omitted from the options provider)

TASK
Implement `BymaxDatabaseModule` with `ConfigurableModuleBuilder`: `forRoot` and `forRootAsync`,
global by default through `setExtras`, validation at the moment §2.3 names, the core providers and
exports, and the boot and shutdown hooks.

DELIVERABLES

1. `src/server/bymax-database.module-definition.ts`: the builder for
   `BymaxDatabaseModuleOptions` with `optionsInjectionToken: BYMAX_DATABASE_OPTIONS`, class method
   name `forRoot`, and `setExtras({ isGlobal: true }, (definition, extras) => ({ ...definition, global: extras.isGlobal }))`
   (§4.2: `isGlobal` maps to `DynamicModule.global` through `setExtras`, never `@Global()`).
   Export the generated base class and the async-options type for internal use.

2. `src/server/bymax-database.module.ts`: `BymaxDatabaseModule` extends the generated class.
   - `static override forRoot(options)`: call `validateOptions(options)` first, so a malformed
     registration fails where it is written (§4.6), then delegate.
   - `static override forRootAsync(options)`: delegate; the registry's provider factory, which
     depends on `BYMAX_DATABASE_OPTIONS`, validates the resolved options before any `open` runs.
   - Providers: the resolved-options provider, `{ provide: BYMAX_DATABASE_EVENTS, useFactory: (o) => o.events ?? {}, inject: [BYMAX_DATABASE_OPTIONS] }`
     (resolved options if task 3.1 exposes them), the registry's asynchronous provider, the tally,
     the hook wrapper and `DatabaseService`. Every `inject` lists Symbol tokens or classes
     explicitly.
   - Exports: `DatabaseService`, `BYMAX_DATABASE_OPTIONS`, `BYMAX_DATABASE_EVENTS`.
   - Lifecycle: implement `OnModuleInit` (the registry's boot ping for every connection without
     `isLazy`, declaration order) and `OnApplicationShutdown` (the registry's shutdown: reverse
     declaration order, `deadlineMs` from `shutdownTimeoutMs`, never rejects). Inject the registry
     with an explicit `@Inject(TOKEN)` in the module's constructor. Never use `OnModuleDestroy`
     (§2.3: Nest runs it before the HTTP server closes).
   - Class-level JSDoc with the registration example of §4.5 adapted to the fake adapter; JSDoc on
     both static methods stating the validation moment and `isGlobal`.
   - The `APP_INTERCEPTOR` binding is not part of this task; leave no placeholder for it.

3. `src/server/bymax-database.module.spec.ts` (fake adapter from `@bymax-one/nest-database/testing`):
   - `forRoot` with one unnamed connection (named `default`), with eight named connections, and
     nine (refused synchronously, `database.invalid_options`, no adapter opened).
   - `forRootAsync` with `useFactory` (and `inject`), `useClass` (a class implementing the
     builder's factory interface) and `useExisting`; each with one and eight connections; a factory
     resolving invalid options fails the module's initialisation with `database.invalid_options`
     and opens no adapter.
   - Global by default: a sibling module injects `DatabaseService` without importing; with
     `isGlobal: false` it cannot; for `forRootAsync({ isGlobal: false, ... })` likewise.
   - Order: adapters' `open` calls in declaration order during `compile()`; boot pings at
     `app.init()`, skipped for `isLazy`; `close` calls in reverse order at `app.close()`.
   - After the HTTP server: create the application with `NestFactory`/`Test` plus the Express
     platform, `listen(0)`, record when the server emits `close` and when each fake `close` runs,
     and assert every `close` ran after the server closed (AC-10).
   - Shutdown deadline: a fake whose close exceeds `shutdownTimeoutMs` makes shutdown resolve and
     report `shutdown_timeout` with the destroyed count; `app.close()` never rejects.
   - A boot ping that fails with an outage fails `app.init()` with `database.unavailable` naming
     the connection; a non-outage failure fails it with the original error by identity (G14).

Constraints:
- No `Scope.REQUEST`; explicit `@Inject(TOKEN)` on every constructor parameter.
- No environment read; options arrive only through `forRoot` and `forRootAsync`.
- No unit test opens a database socket (the HTTP listener of the shutdown-order test is local and
  carries no database traffic).
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/server/bymax-database.module.spec.ts` — expected: all pass
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 4.3 to ✅ Done in `docs/tasks/phase-04-database-service-and-module.md` (its block and
   its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P4 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 4.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(4.3)`, without attribution trailers.
```

---

### Task 4.4 — Complete the core entry and integrate the module with the fake adapter

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 4.3
- **Owns**: no public name (the core entry's export list and the consumer-style integration test)

#### Description

Export `BymaxDatabaseModule` and `DatabaseService` from the core entry, assert the entry's runtime
export list against §3.3, and prove the module from a consumer's point of view: imports by package
specifier only, the fake adapter, the usage of §5.5.

#### Acceptance criteria

- [x] `src/server/index.ts` exports everything §3.3 lists for the core except
      `DatabaseOutageInterceptor`, which task 5.1 adds, and nothing else (AC-05).
- [x] `src/server/index.spec.ts` asserts the exact runtime export list, sorted, and that every
      exported symbol, value or type, has a JSDoc comment on its declaration.
- [x] A consumer-style test imports only `@bymax-one/nest-database` and
      `@bymax-one/nest-database/testing`, registers two connections, injects `DatabaseService`,
      reads a handle, pings, translates an outage with `guard`, and shuts down cleanly.
- [x] `pnpm build && pnpm check:exports && pnpm size && pnpm check:core-driver-free` pass with the
      new exports.
- [x] `pnpm mutation` reports 100% on the files of this phase.

#### Files to create / modify

- ✎ `src/server/index.ts`
- ✎ `src/server/index.spec.ts`
- ✚ `src/server/database.integration.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 4 (database-service-and-module) — Task 4.4 of 4 (LAST of this phase)

PRECONDITIONS
- Tasks 4.1 to 4.3 are ✅ Done: the outage rule, `DatabaseService`, `BymaxDatabaseModule`.
- `src/server/index.ts` already exports what task 2.6 published (errors, constants,
  `validatePoolOptions`, option, event and contract types, the shared re-exports), and
  `src/server/index.spec.ts` asserts that list.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.3 "Public API" (the core block), §5.5 "Usage Example",
  §18.1 "Gates" (Documentation row), §26 "Acceptance Criteria" (Package and surface)
- `src/server/index.ts` and `src/server/index.spec.ts`

TASK
Complete the core entry with the module and the service, assert its export surface against §3.3,
and prove the whole core from a consumer's point of view on the fake adapter.

DELIVERABLES

1. `src/server/index.ts`: add `export { BymaxDatabaseModule } from './bymax-database.module'` and
   `export { DatabaseService } from './services/database.service'`, in the order of §3.3. Every
   other line of the §3.3 core block must already be present; add any that is missing, except
   `DatabaseOutageInterceptor` (task 5.1 adds it with the class). Types use `export type`.

2. `src/server/index.spec.ts`: the expected runtime export list becomes every value export of the
   §3.3 core block except `DatabaseOutageInterceptor`; assert `Object.keys(module).sort()` equals
   it. Add a test that uses the TypeScript compiler API (`typescript` is already a dev dependency)
   on `src/server/index.ts` to resolve every exported symbol, value and type alike, to its
   declaration and assert that the declaration has a JSDoc comment. The test runs on source, so it
   needs no build.

3. `src/server/database.integration.spec.ts`: imports only from `@bymax-one/nest-database` and
   `@bymax-one/nest-database/testing` (the Jest mapper resolves them to `src/`). Arrange a
   NestJS testing module with `BymaxDatabaseModule.forRootAsync` and two fake connections
   (`default` and `replica`), and an application provider shaped like the repository of §5.5 that
   injects `DatabaseService` with `@Inject(DatabaseService)` and obtains the fake handle. Prove, one
   behaviour per test: the handle is the fake's own object on each connection; `ping` on both;
   `poolSnapshot` names its connection; `guard` turns a scripted outage into
   `database.unavailable` with the original error on `cause`; a non-outage error leaves `guard` by
   identity; `tallySnapshot` reflects the fake's reported acquisitions; `app.close()` closes
   `replica` then `default`.

4. Run `pnpm mutation --mutate "src/server/**/*.ts"` (incremental) and kill every surviving mutant
   of the files this phase touched with a test; a mutant no test can kill carries the inline reason
   `pnpm check:mutants` verifies.

Constraints:
- Nothing beyond §3.3 is exported; internal tokens, the registry and the tally stay internal.
- The integration test never imports a relative path from `src/server`.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/server/index.spec.ts src/server/database.integration.spec.ts` — expected: pass
- `pnpm verify` — expected: every step passes
- `pnpm mutation --mutate "src/server/**/*.ts"` — expected: mutation score 100%

Completion Protocol (after the agent reports done):
1. Set task 4.4 to ✅ Done in `docs/tasks/phase-04-database-service-and-module.md` (its block and
   its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P4 row in `docs/plans/nest-database-plan.md` (status ✅ when all four tasks are done,
   `4/4`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 4.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(4.4)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 4.1 ✅ 2026-12-12 — Outage rule: cause-chain walk, classifier questions, translation across connections, boot ping on the same rule.
- 4.2 ✅ 2026-12-12 — DatabaseService with name resolution, handle, ping with its own deadline, outage methods, tally snapshot, admin-read recording and acquisition listeners.
- 4.3 ✅ 2026-12-12 — BymaxDatabaseModule on ConfigurableModuleBuilder: forRoot and forRootAsync (factory, class, existing), isGlobal through setExtras, option validation before any adapter opens, boot ping at OnModuleInit and reverse close at OnApplicationShutdown.
- 4.4 ✅ 2026-12-12 — Core entry exports the module and the service; export surface and JSDoc asserted; consumer-style integration test on the fake adapter.
