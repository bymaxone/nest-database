# Phase 9 — admin-result-cache

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 3 / 3 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-12
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P9
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

P7 and P8 left `./admin` complete except for reuse: every call of `getStoreSize`, `listDatasets`,
`getSessionsByState`, `listSlowOperations`, `getEngineSection` and the live members of
`describeConfig` reaches the server through the single method `AdminReadRunner.run`
(`src/admin/services/admin-read-runner.ts`), which already receives a `cacheKey` built after
validation and defaults (`null` for the live reads of `describeConfig`, which §10.8 stores only
together, as one entry), and the caller's `shouldBypassCache`, and ignores both. Every envelope says
`isCached: false`. The client deadline is built by `createReadDeadline`
(`src/admin/utils/deadline.ts`), whose timer is cleared when the read settles.

This phase builds the result cache of §10.8 (decision D31): a bounded, in-process store of finished
results that expire after `cacheTtlMs`, sharing of identical reads in flight with correct abort
semantics, `shouldBypassCache`, the cache-hit marking and counting, and emptying at application
shutdown. It changes no public signature.

---

## Rules-of-phase

1. The cache starts no timer: an expired entry is dropped when it is next looked up (§10.8).
2. A rejection of any kind is never stored, and neither is a `describeConfig()` result with
   `isReachable: false` or whose admin-access or server-version read was rejected (§10.8).
3. A stored value is deeply frozen and shared; each caller receives an envelope of its own with its
   own `isCached` (§10.8).
4. What is stored is the finished result (after truncation, the cap, both withholding rules and
   address masking), never what the adapter returned (§10.5 step 8).
5. `signal` and `shouldBypassCache` are never part of a key (§10.8).

### Phase-local reading

- **R9-a — counting a joined read that rejects.** A caller that joined a read in flight sent no
  statement, so it is recorded with `isCached: true` whatever the shared read's outcome (§5.3: an
  observation with `isCached: true` is one where no statement reached the server). The initiator
  alone carries the outcome into `adminReads`. Applied by 9.2.
- **R9-b — which rejected live read keeps a `describeConfig` result out of the cache.** §10.8 says
  "a rejection of any kind is never stored" and names the admin-access and server-version reads as
  the cases for `describeConfig`; task 9.3 says the entry is kept "only when" neither of those two
  was rejected. A rejected slow-operation-source read is the same kind of moment-bound failure
  (an outage, a timeout, a busy pool), and keeping its `null` member for `cacheTtlMs` would replay
  it. The entry is therefore stored only when `isReachable` is `true` and none of the live reads
  that were made rejected. A source that resolves `not_available`, and a server version that
  resolves `null`, are finished results and are stored. Applied by 9.3.

---

## Reference docs

- `docs/technical_specification.md` §5.3, §5.4, §9.2, §10.2, §10.4, §10.5, §10.8, §13.2, §14.12,
  §18.2
- `docs/plans/nest-database-plan.md` § Global conventions
- `docs/tasks/phase-07-admin-module-and-common-reads.md` § Phase-local readings (R7-b, R7-c, R7-f)
- `src/admin/services/admin-read-runner.ts`, `src/admin/services/database-admin.service.ts`
- `/bymax-workflow:standards` skill

---

## Task index

| ID  | Task                                                           | Status  | Priority | Size | Depends on |
| --- | -------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 9.1 | Implement the bounded cache store                              | ✅ Done | P0       | M    | 8.4        |
| 9.2 | Share reads in flight and honour aborts and bypass             | ✅ Done | P0       | M    | 9.1        |
| 9.3 | Wire the cache into every server read and empty it at shutdown | ✅ Done | P0       | M    | 9.2        |

---

## Tasks

### Task 9.1 — Implement the bounded cache store

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 8.4
- **Owns**: no public name (the internal cache store, its key builder and deep freeze)

#### Description

Write the store of §10.8: entries keyed by the validated read, valid for `cacheTtlMs` counted from
`readAt`, at most `MAX_ADMIN_CACHE_ENTRIES` for all connections together with the oldest `readAt`
dropped first, values deeply frozen, no timer.

#### Acceptance criteria

- [x] An entry is returned while `now − readAt < cacheTtlMs` and dropped at the first lookup at or
      past it; the store starts no timer (`jest.getTimerCount()` stays `0`) (AC-49).
- [x] Storing the 129th distinct entry drops the entry with the oldest `readAt` (AC-49).
- [x] `cacheTtlMs: 0` stores nothing (AC-49).
- [x] A stored value is deeply frozen: mutating any nested member of a returned value throws in
      strict mode (AC-49).
- [x] The key builder gives one key for `listDatasets()` and `listDatasets({ limit: 20 })` with
      `defaultLimit: 20` (the key is built after defaults), two for `limit` 20 and 21, and two for the
      same read on two connections (AC-49).
- [x] `clear()` empties the store.

#### Files to create / modify

- ✚ `src/admin/cache/admin-read-cache.ts`, `src/admin/cache/admin-read-cache.spec.ts`
- ✚ `src/admin/cache/admin-read-key.ts`, `src/admin/cache/admin-read-key.spec.ts`
- ✚ `src/admin/cache/deep-freeze.ts`, `src/admin/cache/deep-freeze.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 9 (admin-result-cache) — Task 9.1 of 3 (FIRST of this phase)

PRECONDITIONS
- Phases 7 and 8 are merged: `./admin` is complete except for the cache; `MAX_ADMIN_CACHE_ENTRIES`
  (128) is exported from `src/admin/bymax-database-admin.constants.ts`; the resolved options carry
  `cacheTtlMs` (0 to 60000, default 5000).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §10.2 "Options and Bounds" (`cacheTtlMs`, the Memory row),
  §10.4 "Result Shapes" (`readAt`, `durationMs`, `isCached`), §10.8 "Result Cache" (the table and
  "What the cache cannot hold"), §14.12 "The Result Cache", §18.2 "Unit Tests" (the cache bullet)
- `docs/tasks/phase-09-admin-result-cache.md` § Rules-of-phase

TASK
Implement the in-memory store of §10.8 with its key builder and deep freeze, as pure classes and
functions tested against a fake clock.

DELIVERABLES

1. `src/admin/cache/admin-read-key.ts` — `adminReadKey(parts: readonly (string | number | null)[]):
   string`: a stable, collision-free serialisation (`JSON.stringify(parts)`); the parts are the
   connection name, the read, the section id for a section, and every parameter after validation
   and defaults, in a fixed order per read. JSDoc states that `signal` and `shouldBypassCache` are
   never parts.
2. `src/admin/cache/deep-freeze.ts` — `deepFreeze<T>(value: T): Readonly<T>`: freezes plain
   objects and arrays recursively (iterative or recursive with a depth bound well above the deepest
   result shape), leaves primitives alone, returns the same reference.
3. `src/admin/cache/admin-read-cache.ts` — `class AdminReadCache<TValue>` with a constructor
   `{ ttlMs: number; maxEntries: number; now: () => number }` and:
   - `get(key): { value: TValue; readAtMs: number; durationMs: number } | undefined` — returns the
     entry while `now() - readAtMs < ttlMs`; at or past it deletes the entry and returns
     `undefined`.
   - `set(key, { value, readAtMs, durationMs })` — no-op when `ttlMs === 0`; deep-freezes `value`;
     replaces an existing entry under the same key; when the store would exceed `maxEntries`,
     deletes the entry with the oldest `readAtMs` (ties: the one inserted first).
   - `clear()`, and `size` for tests.
   No `setTimeout`, no `setInterval`, no background sweep. Holds nothing but the entries.
4. Tests with Jest modern fake timers (`jest.useFakeTimers()`; `now: () => Date.now()`):
   - `admin-read-cache.spec.ts`: hit before the lifetime, miss at exactly `ttlMs` and after; the
     expired entry is gone from `size` after the miss; `ttlMs: 0` never stores; the 129th entry
     evicts the oldest `readAtMs`, not the least recently read; replacement under the same key does
     not evict another; the stored value is frozen deeply (nested array and object); `clear()`;
     `jest.getTimerCount()` is `0` after every test.
   - `admin-read-key.spec.ts`: equal parts → equal keys; parts differing in one member → different
     keys; `['a', 'b']` and `['a,b']` differ.
   - `deep-freeze.spec.ts`: nested objects and arrays frozen; primitives returned unchanged; the
     same reference returned.

Constraints:
- No dependency, no timer, no global state; one store instance per service instance.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/admin/cache` — expected: all pass, 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 9.1 to ✅ Done in `docs/tasks/phase-09-admin-result-cache.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/3 tasks`).
4. Update the P9 row in `docs/plans/nest-database-plan.md` (status, `N/3`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 9.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(9.1)`, without attribution trailers.
```

---

### Task 9.2 — Share reads in flight and honour aborts and bypass

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 9.1
- **Owns**: no public name (the internal in-flight read registry and the cache-aware read flow)

#### Description

Write the flow that decides, for one validated read, whether to answer from the store, join an
identical read in flight, or start a server read; that lets a caller abort without cancelling a
read others still wait on; and that stores only what §10.8 allows.

#### Acceptance criteria

- [x] Two identical reads at the same instant cause one server read; the joiner receives the same
      result with `isCached: true`, the initiator `isCached: false` (AC-49).
- [x] A caller whose signal is already aborted is rejected before the lookup; a caller that aborts
      while waiting on a shared read is rejected with its abort and leaves it; the server read is
      cancelled when its last waiter has left, and otherwise finishes and is stored (AC-49).
- [x] `ok` and `not_available` results are stored; `not_supported` is never stored; a rejection of
      any kind is never stored, and the next identical read goes to the server (AC-49).
- [x] `shouldBypassCache: true` skips the lookup, starts a server read or joins one in flight, and
      replaces the entry on success; when it rejects, the existing entry stays until its own time is
      up (AC-49).
- [x] `cacheTtlMs: 0` stores nothing and shares nothing: every call is its own server read with
      `isCached: false` (AC-49).
- [x] A hit and a join are each recorded once with `isCached: true` (R9-a); a server read is
      recorded once with `isCached: false`.

#### Files to create / modify

- ✚ `src/admin/cache/in-flight-reads.ts`, `src/admin/cache/in-flight-reads.spec.ts`
- ✚ `src/admin/cache/cached-read.ts`, `src/admin/cache/cached-read.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript concurrency engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 9 (admin-result-cache) — Task 9.2 of 3 (MIDDLE of this phase)

PRECONDITIONS
- Task 9.1 is ✅ Done: `AdminReadCache`, `adminReadKey` and `deepFreeze` exist under
  `src/admin/cache/`.
- `src/admin/utils/deadline.ts` builds the client deadline (an `AbortController` and a cleared
  timer) and `src/admin/services/admin-read-runner.ts` runs one server read.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §5.3 "Critical Signatures" (`recordAdminRead`), §10.4
  "Result Shapes" (`isCached`), §10.5 "What the Service Adds on Top of the Adapter" (steps 2 and
  8), §10.8 "Result Cache" (the table, "Signals" and "Counting"), §14.10 "Input and Concurrency"
  (the signal rows), §14.12 "The Result Cache"
- `docs/tasks/phase-09-admin-result-cache.md` § Rules-of-phase and § Phase-local reading (R9-a)
- `src/admin/services/admin-read-runner.ts`, `src/admin/utils/deadline.ts`

TASK
Implement the cache-aware read flow: lookup, join or start, abort handling for shared reads,
bypass, and the storing rules, as a unit independent of NestJS.

DELIVERABLES

1. `src/admin/cache/in-flight-reads.ts` — `class InFlightReads<TResult>`: a `Map` from key to
   `{ promise: Promise<TResult>; controller: AbortController; waiters: number }`.
   - `join(key)` returns the entry and increments `waiters`, or `undefined`.
   - `start(key, run: (signal: AbortSignal) => Promise<TResult>, onResolved: (value: TResult) =>
     void)` registers an entry with `waiters: 1` and a fresh `AbortController` whose signal is
     passed to `run`. A read is current while the map holds its entry for the key: from `start`
     until it settles or its last waiter leaves, whichever comes first. The registry owns what
     happens when `run` settles, in one synchronous step, so no caller has to order it:
     - `run` resolved and the read is current → call `onResolved(value)`, then remove the entry;
     - `run` rejected and the read is current → remove the entry; `onResolved` is not called;
     - the read is no longer current (cancelled, or another read of the key was started since) →
       neither `onResolved` nor any removal: the map is left as it is.
     `entry.promise`, the promise the waiters race, is the one that settles after that step, so
     a waiter that sees the result sees a registry without the entry and whatever `onResolved`
     did. `onResolved` is synchronous and must not throw.
   - `leave(key, entry)` decrements `waiters` and, when it reaches `0` before the read settled,
     removes the entry from the map at once (if the map still holds that same entry) and aborts
     `controller` so the server read is cancelled (§10.8, the paragraph on signals). A cancelled
     read is therefore never joined: the next caller of the key starts a fresh one.
2. `src/admin/cache/cached-read.ts` — `cachedRead<TResult>(request, deps)` where `request` carries
   `key`, `callerSignal`, `shouldBypassCache`, `isStorable(result): boolean` and
   `serverRead(sharedSignal): Promise<{ result: TResult; readAtMs: number; durationMs: number }>`,
   and `deps` the `AdminReadCache`, the `InFlightReads`, `ttlMs` and a `record(isCached, outcome)`
   callback. Behaviour, in order:
   (a) `callerSignal?.aborted` → reject with its reason (recorded by the caller of this function
   as `error`, R7-b);
   (b) `ttlMs === 0` → run `serverRead` with the caller's signal directly; `isCached: false`;
   nothing stored, nothing shared;
   (c) not bypassing and `cache.get(key)` hits → return the stored value, `isCached: true`, its
   `readAtMs` and `durationMs`;
   (d) an identical read is in flight → join it (`isCached: true` for this caller), whether or not
   bypassing;
   (e) otherwise start one with `InFlightReads.start`; this caller is the initiator
   (`isCached: false`). The store belongs to the shared read, not to a waiter: it is the
   `onResolved` given to `start`, which does `cache.set(key, …)` when `isStorable(result)` holds
   (replacing any entry, which is how bypass replaces one). The registry calls it only for a read
   that is still current, so a read whose last waiter left never writes the cache, even when it
   resolves despite the abort: a later read of the key may already have stored a newer result.
   The initiator leaving while a joiner remains does not prevent the store. When the read
   rejects, nothing is stored and any existing entry stays. Because the store and the removal are
   one step, a call that follows a resolved read finds the cache entry and never a gap in which
   neither the cache nor the registry holds the key.
   Each waiter (initiator or joiner) races the shared promise against its own caller signal: on
   the caller's abort it calls `leave`, removes its listener and rejects with the caller's reason;
   on settle it removes its listener. The shared read keeps its own deadline (the runner builds it
   from the shared signal) and so finishes within it when other waiters remain.
   `record` is called exactly once per caller: the initiator with the read's outcome and
   `isCached: false`, a hit or a joiner with `isCached: true` (R9-a).
   The value every caller receives is the same deeply frozen object; each builds its own envelope.
3. `src/admin/cache/in-flight-reads.spec.ts` and `src/admin/cache/cached-read.spec.ts`, against
   Jest modern fake timers and a scripted `serverRead` (a deferred promise you resolve or reject by
   hand), one `it` per behaviour:
   - same key twice within the lifetime → one `serverRead`; second `isCached: true` with the first
     `readAtMs` and `durationMs`;
   - after the lifetime → a new `serverRead`, `isCached: false`;
   - two concurrent calls → one `serverRead`; joiner `isCached: true`;
   - a rejection → nothing stored; the next call reaches `serverRead`;
   - `shouldBypassCache` with a valid entry → a new `serverRead`, the entry replaced on success; on
     rejection the rejection is returned and the old entry still hits;
   - `isStorable` false (as for `not_supported` or an unreachable `describeConfig`) → not stored;
   - `ttlMs: 0` → every call reaches `serverRead`, `isCached: false`, no sharing;
   - an already-aborted caller → rejected before `cache.get` is consulted (spy);
   - the joiner aborts → it rejects with its reason, the initiator still resolves, the result is
     stored, the shared signal was never aborted;
   - every waiter aborts → the shared signal is aborted and nothing is stored;
   - every waiter aborts and the same key is requested again before the cancelled read settles →
     a second `serverRead` starts with a signal that is not aborted, the new caller resolves with
     its result, and the late settlement of the first read removes nothing; run it twice, the
     first read resolving late with a storable result and rejecting late: in both the cache holds
     the second read's result and `cache.set` was called once;
   - in `in-flight-reads.spec.ts`: a current read that resolves calls `onResolved` once with the
     value while the map still holds the entry, and `join(key)` is `undefined` once
     `entry.promise` has resolved; a current read that rejects never calls `onResolved` and is
     removed; a cancelled read that resolves or rejects late never calls `onResolved`; a
     cancelled read that settles after a second `start` of the key leaves the second entry in the
     map;
   - a storable read resolves and the same key is requested in the continuation of the first
     caller → a cache hit, no second `serverRead`;
   - every waiter aborts and the cancelled read then resolves with a storable result, no other
     read of the key having started → nothing is stored;
   - the initiator aborts while a joiner remains → the read is not cancelled, the joiner resolves
     and the result is stored;
   - `record` called once per caller with the stated `isCached`;
   - `jest.getTimerCount()` is `0` after each test.

Constraints:
- No timer is started by the cache or the in-flight registry; listeners are always removed.
- A raw adapter value never reaches this code: it handles finished results only (§10.8).
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/admin/cache` — expected: all pass, 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 9.2 to ✅ Done in `docs/tasks/phase-09-admin-result-cache.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/3 tasks`).
4. Update the P9 row in `docs/plans/nest-database-plan.md` (status, `N/3`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 9.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(9.2)`, without attribution trailers.
```

---

### Task 9.3 — Wire the cache into every server read and empty it at shutdown

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 9.2
- **Owns**: no public name (the cache wiring in the read pipeline and the service's shutdown hook)

#### Description

Insert `cachedRead` at the one seam of `AdminReadRunner.run` so every server read is cached as
§10.8 states, except the runs whose `cacheKey` is `null`; cache the live members of
`describeConfig` as one entry around those runs, never one by one; mark and count hits, and empty
the cache at
`OnApplicationShutdown` so a read after shutdown reaches the adapter and rejects with
`database.not_ready`.

#### Acceptance criteria

- [x] Every case of §14.12 holds through the public methods of `DatabaseAdminService` on the fake
      adapter, against a fake clock, with no timer left pending (AC-49).
- [x] `getStoreSize`, `listDatasets`, `getSessionsByState`, `listSlowOperations` and
      `getEngineSection` are cached under the keys built in phases 7 and 8; the in-memory methods are
      never cached; `not_supported` is never stored (AC-49).
- [x] A run whose `cacheKey` is `null` (the live reads of `describeConfig`) is never looked up,
      joined or stored by the runner: it reaches the reader and is recorded with
      `isCached: false`, so the only cache that holds a live read of `describeConfig` is the one
      entry `[connection, 'describe_config']` (§10.8).
- [x] `describeConfig()` caches its live members only when `isReachable` is `true` and neither the
      admin-access read nor the server-version read was rejected; a `serverVersion` of `null`
      that the adapter resolved is stored like any finished result; a hit returns
      `isCached: true` with the earlier `readAt` and records every live read with
      `isCached: true`; with the server down it returns `isReachable: false` and
      `serverVersion: null` and stores nothing (AC-30, AC-49).
- [x] What the cache holds is the finished result: a sentinel raw client address, an adapter text
      withheld as `possible_literal`, a text matching a sensitive pattern, a text beyond the cap and
      a driver error are unreachable through any stored value (AC-50).
- [x] A hit or a join adds to `adminCacheHits` and not to `adminReads` in
      `DatabaseService.tallySnapshot()`.
- [x] After `app.close()` the cache is empty, a read in flight at shutdown is not stored, and the
      next read rejects with `database.not_ready` (AC-49).
- [x] `pnpm mutation` reports 100% on `src/admin/**` before the phase's pull request.

#### Files to create / modify

- ✎ `src/admin/services/admin-read-runner.ts` — route `run` through `cachedRead`
- ✎ `src/admin/services/database-admin.service.ts` — `describeConfig` live-member caching over the
  runner's cache, `OnApplicationShutdown`
- ✚ `src/admin/services/database-admin.cache.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 9 (admin-result-cache) — Task 9.3 of 3 (LAST of this phase)

PRECONDITIONS
- Tasks 9.1 and 9.2 are ✅ Done: `AdminReadCache`, `adminReadKey`, `deepFreeze`, `InFlightReads`
  and `cachedRead` exist under `src/admin/cache/`.
- `AdminReadRunner.run` receives `cacheKey` and `shouldBypassCache` and does not use them yet;
  every read method of `DatabaseAdminService` builds its key after validation and defaults, and
  `describeConfig` runs its three live reads with `cacheKey: null` (task 7.6).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §5.3 "Critical Signatures" (`recordAdminRead`,
  `tallySnapshot`), §9.2 "Metrics — `DatabasePoolMetrics`" (the two admin counters), §10.3
  "`DatabaseAdminService`" (`describeConfig`), §10.4 "Result Shapes" (`DatabaseAdminConfig.readAt`
  and `isCached`), §10.5 "What the Service Adds on Top of the Adapter" (step 8), §10.8 "Result
  Cache", §13.2 "Threats and Mitigations" (T16, T17), §13.5 "Client Address Masking" (the last
  paragraphs), §14.9 "Shutdown", §14.12 "The Result Cache"
- `docs/tasks/phase-09-admin-result-cache.md` § Rules-of-phase and § Phase-local reading
- `docs/tasks/phase-07-admin-module-and-common-reads.md` § Phase-local readings (R7-f)
- `src/admin/services/admin-read-runner.ts`, `src/admin/services/database-admin.service.ts`,
  `src/admin/cache/cached-read.ts`

TASK
Wire the cache into the single read seam and into `describeConfig`, count hits through
`recordAdminRead`, and empty the cache at application shutdown, then prove every case of §14.12
through the public service.

DELIVERABLES

1. `src/admin/services/admin-read-runner.ts`: the runner owns one `AdminReadCache` (constructed
   with `ttlMs: options.cacheTtlMs`, `maxEntries: MAX_ADMIN_CACHE_ENTRIES`, `now: () => Date.now()`)
   and one `InFlightReads`. `run` validates nothing new. A supported read whose `cacheKey` is
   `null` skips `cachedRead`: it runs the existing reader call with the caller's signal, is
   recorded once with `isCached: false`, and is never looked up, joined or stored, because its
   caller caches it inside a larger result (deliverable 2). For every other supported read it
   calls `cachedRead` with `key: adminReadKey(request.cacheKey)`, the caller's signal,
   `shouldBypassCache`,
   `isStorable: (envelope) => envelope.status === 'ok' || envelope.status === 'not_available'`,
   and a `serverRead` that is the existing reader call (deadline built from the shared signal, the
   finished result produced by `finish`, `readAt` and `durationMs` measured). `not_supported`
   still bypasses the cache entirely. Each caller's envelope is a new object: `{ ...base,
   isCached }` around the shared frozen data. `recordAdminRead` is called once per caller with the
   `isCached` value `cachedRead` reports. Add `clear()` and an `isClosed` flag: once closed,
   nothing is stored.
2. `src/admin/services/database-admin.service.ts`:
   - `describeConfig`: its live reads are cached together as one entry under
     `[connection, 'describe_config']`, holding `{ slowOperationSource, serverVersion,
     adminAccess, isReachable, readAt }`, and in no other entry. The service calls `cachedRead`
     itself with that key, the caller's signal and `shouldBypassCache`, over the runner's
     `AdminReadCache`, `InFlightReads` and closed flag (one store for every read, so
     `MAX_ADMIN_CACHE_ENTRIES` bounds them together and nothing is stored once closed; the runner
     exposes them internally, not from the entry); its `serverRead` runs the three live reads
     concurrently through `AdminReadRunner.run` with `cacheKey: null` (as task 7.6 wrote them) and
     the shared signal as their signal, and assembles the live members as task 7.6 does (R7-f: a
     rejected live read leaves its member `null`; when the shared signal aborted because every
     waiter left, `serverRead` rejects with its reason and nothing is stored). Its
     `record` callback records nothing for the initiator, whose three runs each recorded their own
     read with `isCached: false`. `isStorable` is `isReachable === true` and neither the
     admin-access read nor the server-version read rejected (an unsupported admin-access read is
     not a rejection, and a server version resolved as `null` is stored, as the table of §10.4
     states). On a hit or a join, every live read is recorded with `isCached: true`
     (`server_version` always, `slow_operation_source` only when supported, `admin_access` only
     when supported). `bounds`, `adapter` and `capabilities` are always built live (they are
     in-memory). `isCached` and `readAt` come from the live members.
   - `implements OnApplicationShutdown`: `onApplicationShutdown()` marks the runner closed and
     clears the cache (§10.8, Shutdown row). It does not cancel reads in flight; the core closes the
     pools and the adapter rejects them with `database.not_ready`.
3. `src/admin/services/database-admin.cache.spec.ts` — a Nest testing application with
   `BymaxDatabaseModule` on the fake adapter, Jest modern fake timers, one `it` per row of §14.12:
   the same read twice within `cacheTtlMs` (the fake reader called once; second envelope
   `isCached: true` with the first `readAt` and `durationMs`); after `cacheTtlMs` (a new read,
   `isCached: false`); `listDatasets()` and `listDatasets({ limit: 20 })` with `defaultLimit: 20`
   (one entry); `limit` 20 and 21 (two); the same read on two connections (two); two identical
   reads at the same instant (one reader call, joiner `isCached: true`); a read that rejects
   (nothing stored, next call reaches the reader); a rejection under `shouldBypassCache` while a
   valid entry exists (rejection returned, the entry still answers the next call); `not_available`
   stored; `shouldBypassCache: true` (reader called, entry replaced); `cacheTtlMs: 0` (every call
   reaches the reader, `isCached` always `false`); the 129th distinct read (the oldest `readAt`
   dropped: reading it again reaches the reader); mutating a returned result throws;
   `describeConfig()` with the server down (`isReachable: false`, `serverVersion: null`, a second
   call reaches the reader again); `describeConfig()` whose server-version read rejects while the
   other live reads resolve (`serverVersion: null`, the rest returned, nothing stored: a second
   call reaches each of the three readers again, so no live read was stored on its own);
   `describeConfig()` twice within `cacheTtlMs` with every live read resolving (the second reaches
   no reader, `isCached: true`, three observations with `isCached: true`, and the cache holds one
   entry for it); `describeConfig()` with `readServerVersion` resolving `null`
   (`serverVersion: null`, stored: a second call within `cacheTtlMs` is a hit); after
   `app.close()` the next read rejects with `database.not_ready`. Plus:
   - the tally: after one miss and one hit, `tallySnapshot().adminReads.store_size.ok === 1` and
     `adminCacheHits.store_size === 1`;
   - AC-50: script a sentinel raw address, a `possible_literal` row, a text with `password`, a text
     longer than the cap and a reader rejection whose error message holds a sentinel; after the
     reads, walk every value the cache holds (through a test-only accessor on the runner that is
     not exported from the entry, or by `JSON.stringify` of every envelope returned from the cache)
     and assert no sentinel, no `.77`-style raw octet and no text beyond the cap appears;
   - `jest.getTimerCount()` is `0` after each test.
4. Run `pnpm mutation` on `src/admin/**`, kill every surviving mutant, and record the score in the
   pull request description.

Constraints:
- No public signature changes; nothing new is exported from `src/admin/index.ts`.
- The cache starts no timer and holds finished results only.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/admin` — expected: all pass, 100% coverage
- `pnpm mutation` — expected: 100% on `src/admin/**`
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 9.3 to ✅ Done in `docs/tasks/phase-09-admin-result-cache.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/3 tasks`).
4. Update the P9 row in `docs/plans/nest-database-plan.md` (status ✅ when all three tasks are
   done, `3/3`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 9.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(9.3)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 9.1 ✅ 2026-12-12 — bounded AdminReadCache (oldest readAt evicted, no timer), key builder and deep freeze, at 100% coverage

- 9.2 ✅ 2026-12-12 — InFlightReads registry and cachedRead flow: join, abort-safe shared reads, bypass, lifetime 0, one observation per caller

- 9.3 ✅ 2026-12-12 — result cache wired into every server read and the live members of describeConfig (one entry), hits counted, emptied at shutdown

<!-- entries will be added as tasks complete -->
