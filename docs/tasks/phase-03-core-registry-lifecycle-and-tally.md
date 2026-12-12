# Phase 3 — core-registry-lifecycle-and-tally

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 4 / 4 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-12
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P3
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

Phase 2 published the core's typed foundation: `DatabaseException` and its messages, the tokens and
limits of §4.4, the option and event types, the adapter contract of §6, `validatePoolOptions`, and
`createFakeAdapter` in `./testing`. The core entry exports those names; there is no module, no
service and no behaviour that drives an adapter yet.

This phase writes the machinery `DatabaseService` and `BymaxDatabaseModule` sit on (phase 4):
module option validation (§4.6), the event-hook wrapper (§9.3), the per-connection tally and the
observer handed to each adapter (§5.3, §5.4), and the connection registry that opens every
connection in declaration order, pings at boot and closes in reverse order within the deadline
(§2.3, §6.6, §14.9). Everything here is internal: nothing is added to an entry's export list. Every
test runs on `createFakeAdapter`.

---

## Rules-of-phase

1. No unit test opens a socket; the fake adapter is the only adapter used (§18.2).
2. The registry never names an engine and never imports a driver.
3. A boot-ping failure follows roadmap reading G14: an outage stops the boot with
   `database.unavailable` naming the connection; any other failure stops it with the original
   error, unchanged.
4. No option value, host or server message appears in `details` or an event payload other than the
   raw `error` (§4.6, §9.3).
5. Every member of every closed set is present in the tally from zero; an open value never reaches
   it (§5.3).

---

## Reference docs

- `docs/technical_specification.md` §2.3, §2.5, §4.1, §4.3, §4.6, §5.3, §5.4, §6.2, §6.6, §9.3,
  §12.1, §14.5, §14.9, §18.2
- `docs/plans/nest-database-plan.md` § Global conventions, § Readings (G7, G14, G25, G26, G27, G28, G29, G30, G32)
- `CLAUDE.md` § Critical Rules 3, 4, 5 and 6
- `/bymax-workflow:standards` skill

---

## Task index

| ID  | Task                                                | Status  | Priority | Size | Depends on |
| --- | --------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 3.1 | Validate and resolve the module options             | ✅ Done | P0       | M    | 2.6        |
| 3.2 | Wrap the event hook so a faulty hook is absorbed    | ✅ Done | P0       | S    | 3.1        |
| 3.3 | Implement the tally and the adapter observer        | ✅ Done | P0       | M    | 3.2        |
| 3.4 | Implement the connection registry and its lifecycle | ✅ Done | P0       | L    | 3.3        |

---

## Tasks

### Task 3.1 — Validate and resolve the module options

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 2.6
- **Owns**: `opt:module.connections`, `opt:module.connections[].name`, `opt:module.connections[].adapter`, `opt:module.connections[].isLazy`, `opt:module.connections[].isRequiredForReadiness`, `opt:module.connections[].outageClassifiers`, `opt:module.shutdownTimeoutMs`, `opt:module.events.onEvent`, `opt:module.isOutageTranslationEnabled`

#### Description

Implement `validateOptions` of §4.6 and the resolution of defaults of §4.3: every rule refused with
its code and the option path in `details`, never the value, and a frozen resolved form that the
registry and the service read. `isGlobal` is the module's (task 4.3) and is not read here.

#### Acceptance criteria

- [x] Every rule of §4.6 throws `DatabaseException` with its code: `database.invalid_options` for
      the connection list, names, adapter members, a shared adapter instance,
      `shutdownTimeoutMs`, `outageClassifiers` and `isOutageTranslationEnabled`;
      `database.adapter_incompatible` for another `contractVersion`, with `expected`, `received`
      and `engine` in `details` (AC-08, AC-09).
- [x] `details` carries `option` (the path, for example `connections[1].name`) and `rule` (a fixed
      sentence); a test plants a sentinel value in each refused field and asserts it appears in no
      part of the exception (AC-08).
- [x] Each bound is tested on both sides: 0, 1, 8 and 9 connections; a 32- and a 33-character name;
      `shutdownTimeoutMs` 99, 100, 2147483647, 2147483648 and a fraction.
- [x] One unnamed connection resolves to `default`; two connections that resolve to the same name
      are refused.
- [x] The resolved options are frozen, with the defaults of §4.3 applied (`isLazy: false`,
      `isRequiredForReadiness: true`, `outageClassifiers: []`, `shutdownTimeoutMs: 5000`,
      `isOutageTranslationEnabled: true`).
- [x] `isLazy`, `isRequiredForReadiness` and `events.onEvent` of the wrong type are refused (a
      reading recorded in the prompt).

#### Files to create / modify

- ✚ `src/server/config/default-options.ts`
- ✚ `src/server/config/resolved-options.ts`
- ✚ `src/server/config/validate-options.ts`
- ✚ `src/server/config/validate-options.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 3 (core-registry-lifecycle-and-tally) — Task 3.1 of 4 (FIRST of this phase)

PRECONDITIONS
- Phase 2 is ✅ Done: `DatabaseException`, `DatabaseExceptionDetails`, the constants of §4.4, the
  option types and the adapter contract exist under `src/server/`; `createFakeAdapter` is exported
  from `@bymax-one/nest-database/testing`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §2.5 "Multiple Named Connections", §4.1
  "`BymaxDatabaseModuleOptions` interface", §4.3 "Options table with defaults", §4.6 "Validation at
  Initialization", §6.1 "`IDatabaseAdapter`" (the member list), §12.1 "`DatabaseException`" (the
  details allowlist), §18.2 "Unit Tests" (each rule on both sides of its bound)
- `docs/plans/nest-database-plan.md` § Readings, row G7

TASK
Implement `validateOptions(options)` returning a frozen `ResolvedDatabaseModuleOptions`, refusing
every rule of §4.6 with its code and an option path, never a value.

DELIVERABLES

1. `src/server/config/default-options.ts`: frozen module-level defaults of §4.3 —
   `isLazy: false`, `isRequiredForReadiness: true`, `shutdownTimeoutMs: 5000`,
   `isOutageTranslationEnabled: true` — and the bounds of `shutdownTimeoutMs` (100 to
   2147483647) and the name pattern `^[a-z][a-z0-9_]{0,31}$` as constants.
2. `src/server/config/resolved-options.ts` (internal types): `ResolvedDatabaseConnection`
   (`name`, `adapter: IDatabaseAdapter`, `isLazy`, `isRequiredForReadiness`,
   `outageClassifiers: readonly DatabaseOutageClassifier[]`) and `ResolvedDatabaseModuleOptions`
   (`connections: readonly ResolvedDatabaseConnection[]`, `shutdownTimeoutMs`,
   `events: IDatabaseEvents`, `isOutageTranslationEnabled`). All `readonly`, JSDoc on every member.
3. `src/server/config/validate-options.ts`: `validateOptions(options: unknown):
   ResolvedDatabaseModuleOptions`. Rules, checked in this order, first failure throws:
   - `options` is not a plain object → `invalid_options`, option `options`.
   - `connections` missing, not an array, empty, or longer than `MAX_DATABASE_CONNECTIONS` →
     `invalid_options`, option `connections`.
   - For each connection `i`, in order: not a plain object → `connections[i]`; `name` given and not a
     string matching the pattern → `connections[i].name`; `adapter` missing, not an object, or
     missing any member of `IDatabaseAdapter` (`engine` a string, `contractVersion` a number, and
     the functions `describe`, `open`, `handle`, `ping`, `poolSnapshot`, `classifyError`,
     `describeCapabilities`, `admin`, `close`) → `connections[i].adapter`; `contractVersion !==
     DATABASE_ADAPTER_CONTRACT_VERSION` → `database.adapter_incompatible` with `{ option:
     'connections[i].adapter', engine, expected: DATABASE_ADAPTER_CONTRACT_VERSION, received }`;
     the same adapter object already used by an earlier connection → `connections[i].adapter`
     (an adapter owns its pools); `isLazy` or `isRequiredForReadiness` given and not a boolean →
     its path; `outageClassifiers` given and not an array → `connections[i].outageClassifiers`; an
     entry that is not a function → `connections[i].outageClassifiers[j]`.
   - Name resolution: an omitted name resolves to `DEFAULT_DATABASE_CONNECTION`; a resolved name
     already taken → `connections[i].name` with rule "must be unique".
   - `shutdownTimeoutMs` given and not an integer from 100 to 2147483647 → `shutdownTimeoutMs`.
   - `events` given and not a plain object, or `events.onEvent` given and not a function →
     `events.onEvent`.
   - `isOutageTranslationEnabled` given and not a boolean → `isOutageTranslationEnabled`.
   - `isGlobal` is not read: the module consumes it before the factory resolves (§4.1, §4.2).
   Each refusal is `new DatabaseException(code, { option, rule } satisfies
   DatabaseExceptionDetails)`; rules are fixed sentences ("must match ^[a-z][a-z0-9_]{0,31}$",
   "must be an integer from 100 to 2147483647", "must be one to 8 connections", …) and never
   contain the given value. `received` is the adapter's `contractVersion` only when it is a number.
   Return a deeply frozen resolved object; the adapter objects themselves are not frozen.
   Readings this task records (the specification lists no rule for them; the release audit lists
   them for the owner): a non-boolean `isLazy` or `isRequiredForReadiness` and a non-function
   `events.onEvent` are refused like `isOutageTranslationEnabled`, because accepting the string
   `'false'` as truthy would invert the operator's intent.
4. `src/server/config/validate-options.spec.ts`: one `it` per rule and per side of every bound, the
   §4.6 table as a parametrised table, built on `createFakeAdapter()` adapters (and a fake with
   `contractVersion: 2` for the incompatibility case). For each refused field, plant a sentinel
   string or number (for example `'postgres://user:s3cret@db.internal/app'` as a `name`) and assert
   it appears in neither `message`, `JSON.stringify(details)` nor `JSON.stringify(getResponse())`.
   Assert the resolved defaults, the `default` name, the declaration order kept, and that the result
   is frozen.

Constraints:
- Never coerce a value; never read a property of `options` more than once (a getter could answer
  differently the second time).
- Zero `any`: narrow `unknown` with type guards.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, no suppression comments.

Verification:
- `pnpm test src/server/config` — expected: all pass at 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 3.1 to ✅ Done in `docs/tasks/phase-03-core-registry-lifecycle-and-tally.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P3 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 3.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(3.1)`, without attribution trailers.
```

---

### Task 3.2 — Wrap the event hook so a faulty hook is absorbed

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 3.1
- **Owns**: `event:hook_failed`

#### Description

Implement the one path through which the core calls `events.onEvent`: synchronous, absorbing a
throw, reporting the failure as `hook_failed` on the hook's next call (§9.3), freezing every payload,
and leaving a returned promise to the host.

#### Acceptance criteria

- [x] `emit(event, data)` calls `onEvent(event, frozenData)` synchronously; without a hook it does
      nothing.
- [x] A throw is absorbed: `emit` never throws, and what the caller was doing continues.
- [x] After a throw, the next `emit` first delivers `hook_failed`, then the event itself: the
      report always arrives on the hook's next call (§9.3). The data of `hook_failed` carries
      `connection` and `engine` and nothing else, neither the thrown value nor the failed event's
      name (§9.3, roadmap G26): those of the event whose delivery threw, or, when that event
      carried none, those of the event the report precedes; when neither carries them, the report
      carries neither and its data is empty.
- [x] A run of throwing calls is reported once; reporting starts again only after a call that
      returned normally, so a hook that always throws cannot loop.
- [x] A hook that returns a rejected promise is not awaited and its rejection is not caught
      (§9.3).

#### Files to create / modify

- ✚ `src/server/connection/database-event-hook.ts`
- ✚ `src/server/connection/database-event-hook.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 3 (core-registry-lifecycle-and-tally) — Task 3.2 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 3.1 is ✅ Done: `ResolvedDatabaseModuleOptions.events` holds the validated hook.
- `IDatabaseEvents` and `DatabaseEventName` exist (phases 1 and 2).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §9.3 "Events — `IDatabaseEvents`" (the hook, its data keys,
  the absorbed-throw rule and "What `error` may contain"), §2.3 "Connection Lifecycle" (step 5),
  §8.2 "The Rule" (the `unavailable` that names no connection)
- `docs/plans/nest-database-plan.md` § Readings, row G26

TASK
Implement the internal event hook wrapper every core component emits through, so that a faulty hook
never changes what a pool or a request does.

DELIVERABLES

1. `src/server/connection/database-event-hook.ts`:
   - `interface DatabaseEventHook { emit(event: DatabaseEventName, data: Readonly<Record<string,
     unknown>>): void }` and `createDatabaseEventHook(events: IDatabaseEvents):
     DatabaseEventHook`.
   - `emit` copies `data` into a new frozen object and calls `events.onEvent` synchronously inside
     `try`/`catch`. The hook's return value is ignored: a returned promise is neither awaited nor
     given a rejection handler (§9.3 leaves that rejection to the host).
   - Failure reporting (§9.3 "reports the first failure as a `hook_failed` event on the hook's next
     call"): the wrapper keeps one pending failure, holding the `connection` and `engine` of the
     event whose delivery threw (absent when that event carried none). A throw while no report is
     pending and the previous call succeeded records it. On the next `emit`, the pending failure is
     cleared and delivered first as `hook_failed` with data `{ connection, engine }`, then the
     current event is delivered. When the failed event carried no `connection` and `engine` (only
     an `unavailable` the interceptor raised for an error several connections recognised, §8.2),
     the report takes those of the event it precedes; when that event carries none either, the
     report carries neither key (its data is an empty frozen object) and is still delivered on that
     call, because §9.3 reports the failure on the hook's next call. A throw while
     delivering `hook_failed` or during a run of failures is absorbed and not recorded again; a call
     that returns normally ends the run. This keeps a hook that always throws from producing a
     report per call. (§9.3 gives `connection` and `engine` to every event but that `unavailable`
     and names `error` only for `idle_error` and `unavailable`, so `hook_failed` carries neither the
     thrown value nor any key §9.3 does not list: roadmap reading G26, which the release audit lists
     for the owner.)
   - JSDoc on the file and on each export, including that the payload's `error`, present on
     `idle_error` and `unavailable` only, may name a host and must never be forwarded to a client.
2. `src/server/connection/database-event-hook.spec.ts` (fake hook functions, no timers):
   - no hook: `emit` is a no-op and returns `undefined`;
   - the hook receives the event and a frozen copy (mutating the caller's object afterwards does
     not change what the hook received; the received object is frozen);
   - a throwing hook: `emit` does not throw; the next `emit` delivers `hook_failed` with exactly
     the keys `connection` and `engine` of the event whose delivery threw, before the event; the
     thrown value appears nowhere in the payload;
   - a throw on an event without `connection` and `engine`: the report takes those of the next
     event; when the next event has none either, the report is still delivered before it, with
     no key at all;
   - a hook that always throws: over five calls, exactly one `hook_failed` is attempted;
   - throw, success, throw: two `hook_failed` reports;
   - a hook returning `Promise.reject(x)`: `emit` returns normally, and the test attaches its own
     handler to show the rejection reached the host untouched.

Constraints:
- Synchronous only; no queue, no timer, no `setImmediate`.
- No logger and no `console` call.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, no suppression comments.

Verification:
- `pnpm test src/server/connection/database-event-hook.spec.ts` — expected: all pass, 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 3.2 to ✅ Done in `docs/tasks/phase-03-core-registry-lifecycle-and-tally.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P3 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 3.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(3.2)`, without attribution trailers.
```

---

### Task 3.3 — Implement the tally and the adapter observer

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 3.2
- **Owns**: `event:connection_opened`, `event:connection_closed`, `event:idle_error`

#### Description

Implement the per-connection tally of §5.4 (acquisitions and pool events of both pools, admin reads
by read and outcome, admin cache hits), the acquisition-listener set behind
`observeAcquisitions`, and the `IDatabaseAdapterObserver` handed to each adapter, which records
into the tally, notifies listeners and emits the three pool events through the hook.

#### Acceptance criteria

- [x] A new tally's snapshot holds every member of every closed set at zero: both pools ×
      `DATABASE_ACQUIRE_OUTCOMES` (`count` and `totalMs`) and `DATABASE_POOL_EVENT_NAMES`, and
      `DATABASE_ADMIN_READ_NAMES` × `DATABASE_ADMIN_READ_OUTCOMES`, plus `adminCacheHits` per read
      (AC-17).
- [x] `snapshot()` returns a new deeply frozen object each call, never updated afterwards (§5.3).
- [x] An admin read with `isCached: true` adds to `adminCacheHits` only; with `false` it adds to
      `adminReads[read][outcome]` only (§5.3).
- [x] A pool, outcome, event, read or admin outcome outside its closed set, or a duration that is
      negative, `NaN` or infinite, is refused and changes nothing (AC-17).
- [x] The observer never throws, even for a hostile observation object (a throwing getter, a
      Proxy); a refused observation is dropped.
- [x] `observer.event` emits `connection_opened`, `connection_closed` and `idle_error` with
      `{ connection, engine, pool }`, plus the raw `error` for `idle_error` only, and counts them.
- [x] Acquisition listeners receive a frozen `DatabaseAcquireObservation` synchronously; a listener
      that throws is absorbed; the remover is idempotent.

#### Files to create / modify

- ✚ `src/server/tally/closed-set.ts`, `src/server/tally/closed-set.spec.ts`
- ✚ `src/server/tally/connection-tally.ts`, `src/server/tally/connection-tally.spec.ts`
- ✚ `src/server/tally/acquisition-listeners.ts`, `src/server/tally/acquisition-listeners.spec.ts`
- ✚ `src/server/tally/adapter-observer.ts`, `src/server/tally/adapter-observer.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 3 (core-registry-lifecycle-and-tally) — Task 3.3 of 4 (MIDDLE of this phase)

PRECONDITIONS
- Task 3.2 is ✅ Done: `createDatabaseEventHook` exists in
  `src/server/connection/database-event-hook.ts`.
- `./shared` exports the tally closed sets and `DatabaseTallySnapshot`,
  `DatabaseAcquireObservation`, `DatabaseAdminReadObservation`; the core defines
  `IDatabaseAdapterObserver`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §5.3 "Critical Signatures" (`tallySnapshot`,
  `recordAdminRead`, `observeAcquisitions`), §5.4 "Shapes" (the tally sets and shapes, and the
  paragraph after them), §6.2 "Supporting Types" (`IDatabaseAdapterObserver`), §9.3 "Events —
  `IDatabaseEvents`" (the data keys), §2.3 "Connection Lifecycle" (step 5), §14.5 "Failover,
  Restart and Network Loss" (the first row)

TASK
Implement the tally that `./observability` publishes and `./admin` feeds, and the observer every
adapter reports into, so that only members of closed sets ever reach a count.

DELIVERABLES

1. `src/server/tally/closed-set.ts`: `isMemberOf<T extends string>(set: readonly T[], value:
   unknown): value is T` and `isFiniteNonNegative(value: unknown): value is number`. Tested on
   members, non-members, non-strings, `NaN`, `-0`, `Infinity`.
2. `src/server/tally/connection-tally.ts`: `class ConnectionTally` (internal) built with
   `connection` and `engine`:
   - `recordAcquisition(pool, durationMs, outcome): boolean` — adds 1 to `count` and `durationMs` to
     `totalMs` of `[pool].acquisitions[outcome]`;
   - `recordPoolEvent(pool, event): boolean`;
   - `recordAdminRead(read, outcome, isCached): boolean` — `isCached: true` adds to
     `adminCacheHits[read]` only; otherwise to `adminReads[read][outcome]`;
   - each returns `false` and changes nothing when any argument is outside its closed set or the
     duration is not finite and non-negative, or `isCached` is not a boolean;
   - `snapshot(): DatabaseTallySnapshot` — a new, deeply frozen copy every call, built by iterating
     the closed sets so every member is present, zero included.
   Counts are plain numbers; nothing else is stored (no error, no text, no address — §5.4).
3. `src/server/tally/acquisition-listeners.ts`: `class AcquisitionListeners` (internal) with
   `add(listener): () => void` (the remover is idempotent) and `notify(observation)` that calls each
   listener synchronously with the same frozen observation, each call inside `try`/`catch`.
   `DatabaseService.observeAcquisitions` exposes it in phase 4.
4. `src/server/tally/adapter-observer.ts`: `createAdapterObserver({ connection, engine, tally,
   listeners, hook }): IDatabaseAdapterObserver`:
   - `acquire(observation)`: reads `pool`, `durationMs` and `outcome` once each inside
     `try`/`catch`; if `tally.recordAcquisition(...)` accepts them, notifies the listeners with
     `{ connection, engine, pool, durationMs, outcome }`; otherwise drops the observation.
   - `event(observation)`: reads `pool`, `event` and `error` once each; if the tally accepts it,
     emits through the hook the same event name with `{ connection, engine, pool }`, adding
     `error` only for `idle_error` (the original value, by identity). It never rethrows the error
     (§2.3 step 5).
   - Both methods never throw, for any input (the contract says "Never throws").
5. Specs: one `it` per behaviour above. Include: a full zero snapshot compared against a snapshot
   built by iterating the shared sets; two snapshots are different objects and the first is
   unchanged by a later record; each refused value (`'replica'` as a pool, `'slow'` as an outcome,
   `-1`, `NaN`, `Infinity`, `'1'` as a duration, `'true'` as `isCached`); a Proxy observation that
   throws on every trap; `idle_error` emitted with the error by identity while `connection_opened`
   carries no `error` key; a throwing listener does not stop the next one.

Constraints:
- The tally is never reset and holds integers and summed durations only.
- No timer, no I/O, no logger.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, no suppression comments.

Verification:
- `pnpm test src/server/tally` — expected: all pass at 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 3.3 to ✅ Done in `docs/tasks/phase-03-core-registry-lifecycle-and-tally.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P3 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 3.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(3.3)`, without attribution trailers.
```

---

### Task 3.4 — Implement the connection registry and its lifecycle

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 3.3
- **Owns**: `event:pool_opened`, `event:ready`, `event:closing`, `event:closed`, `event:shutdown_timeout`

#### Description

Implement the registry the module provides asynchronously (§2.3): one entry per resolved connection
with its adapter, tally and observer; `openConnections` in declaration order; the boot ping of every
connection that is not lazy (`verifyConnectionsAtBoot`); `closeConnections` in reverse order within
`shutdownTimeoutMs`, never rejecting; and the lookup by name with the `default` rule of §2.5.

#### Acceptance criteria

- [x] `openConnections(registry)` calls each adapter's `open({ connectionName, observer })` once,
      in declaration order, and emits `pool_opened` with `{ connection, engine }` after each.
- [x] If an adapter's `open` rejects, the connections already opened are closed in reverse order
      and the original error is rethrown by identity (for example `database.driver_missing`).
- [x] `verifyConnectionsAtBoot(registry, { ping, translate })` pings every connection with
      `isLazy: false` in declaration order, skips lazy ones, emits `ready` after each success, and
      on a failure throws `translate(error, name)` when it returns an exception, else the original
      error by identity (roadmap G14).
- [x] `closeConnections(registry)` closes in reverse declaration order with the remaining share of
      `shutdownTimeoutMs`, emits `closing` before and `closed` after each connection, emits
      `shutdown_timeout` with `destroyedConnections` when a close was not graceful, never rejects,
      and returns the same promise on a second call (AC-10).
- [x] An adapter whose `close` rejects or never settles is awaited to the deadline plus grace; the
      core reports `shutdown_timeout` for it with `destroyedConnections: null` (the count is
      unknown).
- [x] `resolve(name?)` returns the entry; an omitted name means `default`; an unknown name throws
      `database.connection_not_found` with no caller-supplied value in `details`; `state` reports
      `created`, `open`, `closing` or `closed`.
- [x] Every test uses `createFakeAdapter` and Jest fake timers; no timer is left pending.

#### Files to create / modify

- ✚ `src/server/connection/connection-registry.ts`,
  `src/server/connection/connection-registry.spec.ts`
- ✚ `src/server/connection/connection-lifecycle.ts`,
  `src/server/connection/connection-lifecycle.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup.

CURRENT PHASE: 3 (core-registry-lifecycle-and-tally) — Task 3.4 of 4 (LAST of this phase)

PRECONDITIONS
- Tasks 3.1–3.3 are ✅ Done: `validateOptions` and `ResolvedDatabaseModuleOptions`,
  `createDatabaseEventHook`, `ConnectionTally`, `AcquisitionListeners` and
  `createAdapterObserver` exist under `src/server/`.
- `createFakeAdapter` (with `open`, `close`, `onOpen` scripts) is available from
  `@bymax-one/nest-database/testing`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §2.3 "Connection Lifecycle", §2.5 "Multiple Named
  Connections", §6.1 "`IDatabaseAdapter`" (`open`, `close`), §6.6 "Lifecycle", §9.3 "Events —
  `IDatabaseEvents`" (event names and data keys), §14.5 "Failover, Restart and Network Loss" (the
  boot rows), §14.9 "Shutdown"
- `docs/plans/nest-database-plan.md` § Readings, row G14

TASK
Implement the connection registry and the three lifecycle operations — open, verify at boot,
close — that the module calls at provider construction, `OnModuleInit` and
`OnApplicationShutdown` (wired in phase 4).

DELIVERABLES

1. `src/server/connection/connection-registry.ts`: `class ConnectionRegistry` (internal), built from
   `ResolvedDatabaseModuleOptions` and a `DatabaseEventHook`:
   - one frozen entry per connection, in declaration order: `name`, `adapter`, `engine`
     (`adapter.engine`, read once), `isLazy`, `isRequiredForReadiness`, `outageClassifiers`,
     `tally` (a `ConnectionTally`), `observer` (from `createAdapterObserver`, sharing one
     `AcquisitionListeners` instance across connections, exposed as `acquisitionListeners`);
   - `names(): readonly string[]` in declaration order; `has(name: string): boolean`;
   - `resolve(name?: string)`: an omitted name means `DEFAULT_DATABASE_CONNECTION`; an unknown name
     throws `database.connection_not_found` with no `details` (the caller's string is not a
     registered name and §12.1 allows only registered names under `connection`);
   - `state`: `'created' | 'open' | 'closing' | 'closed'`, readable by the service for
     `database.not_ready` (`reason: 'not_open'` before `open`, `'closed'` from `close` on).
2. `src/server/connection/connection-lifecycle.ts`, three functions over a registry:
   - `openConnections(registry)`: for each entry in order, `await adapter.open({ connectionName:
     name, observer })`, then emit `pool_opened` with `{ connection, engine }`. On a rejection at
     entry `k`, close entries `k-1 … 0` (the same close routine below, with the full
     `shutdownTimeoutMs`), set the state to `closed`, and rethrow the original error by identity.
     On success the state becomes `open`.
   - `verifyConnectionsAtBoot(registry, { ping, translate })` with `ping: (name: string) =>
     Promise<void>` and `translate: (error: unknown, name: string) => DatabaseException | null`:
     for each entry with `isLazy: false`, in order, `await ping(name)`; on success emit `ready` with
     `{ connection, engine }`; on failure throw `translate(error, name) ?? error` and ping no
     further connection. Phase 4 passes `DatabaseService.ping` and `DatabaseService.toUnavailable`;
     the outage exception names the connection and never its host (§2.3 step 3, roadmap G14).
   - `closeConnections(registry)`: memoised (a second call returns the first promise); never
     rejects. Sets the state to `closing`, computes one deadline `now + shutdownTimeoutMs` and one
     hard limit, that deadline plus a fixed grace constant (1000 ms, a named module constant), then
     for each entry in reverse order: emit `closing` with `{ connection, engine }`; call
     `adapter.close({ deadlineMs: remaining })` with `remaining = max(0, deadline - now)`; wait for
     it no longer than `max(0, hardLimit - now)`, so the grace is spent once for the whole shutdown
     and never once per connection, treating a rejection or a timeout as "not settled"; when the result has `isGraceful: false`
     emit `shutdown_timeout` with `{ connection, engine, destroyedConnections }`; when the close did
     not settle, emit `shutdown_timeout` with `destroyedConnections: null`; then emit `closed` with
     `{ connection, engine }`. Every timer it starts is cleared. The state ends `closed`.
     Every event carries `connection` and `engine`, as §9.3 requires of every event but an
     unattributed `unavailable`, so `closing` and `closed` are emitted per connection.
3. Specs (Jest fake timers, `createFakeAdapter` only):
   - open order with three connections (record the order of `open` calls); `pool_opened` events in
     that order; `open` failure on the second rethrows by identity and closes the first;
   - boot: two eager and one lazy connection — two pings, two `ready` events; a failing ping whose
     `translate` returns an exception throws that exception; one whose `translate` returns `null`
     throws the original error by identity and pings nothing after it;
   - close: reverse order; `remaining` shrinks across connections; a fake close returning
     `{ isGraceful: false, destroyedConnections: 3 }` yields `shutdown_timeout` with `3`; a close
     that rejects and one that never settles each yield `destroyedConnections: null` and the overall
     promise resolves within `shutdownTimeoutMs + 1000`; three connections whose closes never
     settle still resolve within `shutdownTimeoutMs + 1000`, each reported with
     `destroyedConnections: null`; a second `closeConnections` returns the
     same promise; no pending timer at the end (`jest.getTimerCount() === 0`);
   - registry: `resolve()` with one unnamed connection returns `default`; unknown name throws
     `database.connection_not_found` without `details`; state transitions.

Constraints:
- The registry names no engine and imports no driver.
- Shutdown never rejects and never waits past `shutdownTimeoutMs` plus the grace constant.
- English only, timeless comments. Follow /bymax-workflow:standards: TS strict, JSDoc on every
  export, no suppression comments.

Verification:
- `pnpm test src/server/connection` — expected: all pass at 100% coverage
- `pnpm mutation` (incremental, covering `src/server/config`, `src/server/connection` and
  `src/server/tally`) — expected: 100% mutation score
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 3.4 to ✅ Done in `docs/tasks/phase-03-core-registry-lifecycle-and-tally.md` (its block
   and its Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P3 row in `docs/plans/nest-database-plan.md` (status ✅ when all four tasks are done,
   `4/4`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 3.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(3.4)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 3.1 ✅ 2026-12-12 — validateOptions refuses every rule of the option table with its code and path, never a value, and returns frozen resolved options with the defaults applied
- 3.2 ✅ 2026-12-12 — the event hook wrapper delivers a frozen copy synchronously, absorbs a throw and reports it once per run as hook_failed on the next call with the failed event's connection and engine only
- 3.3 ✅ 2026-12-12 — the per-connection tally holds every closed-set member from zero and refuses open values, the listeners absorb a throwing listener, and the adapter observer never throws and emits the pool events through the hook
- 3.4 ✅ 2026-12-12 — the connection registry opens adapters in declaration order, verifies eager connections at boot with the translated or original error, and closes in reverse order within one deadline plus one grace, never rejecting
