# Phase 5 — outage-interceptor

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 3 / 3 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-12
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P5
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

Phase 4 is merged. An application registers connections with `BymaxDatabaseModule`, injects
`DatabaseService`, and translates an outage explicitly with `guard`. `translateOutage(error)`
applies the rule of §8.2 across every registered connection, builds the `database.unavailable`
exception at most once per error, and emits the `unavailable` event when it builds one. A route
handler whose query fails because the database is down still answers a bare 500, because nothing
translates on its behalf.

This phase delivers the automatic translation of D27: `DatabaseOutageInterceptor`, bound by the
core module under `APP_INTERCEPTOR` through a factory that returns a pass-through when
`isOutageTranslationEnabled` is `false`, and the HTTP proof of every case of §14.13 that needs no
server. The proof through `@bymax-one/nest-core`'s envelope against a real database is phase 15.

---

## Rules-of-phase

1. The interceptor never renders a response, and the library ships no exception filter (§8.5).
2. The class reads no option; the module chooses what it binds (§8.5).
3. One `unavailable` event per translated error, whether `guard` or the interceptor made it (§8.5,
   §9.3).
4. `rxjs` is imported only under `src/server/outage/` (§18.1, `check:core-driver-free`).
5. An error that is not an outage passes through by identity (§8.4).

---

## Reference docs

- `docs/technical_specification.md` §2.2, §4.4, §8.2, §8.4, §8.5, §9.3, §12.1, §14.13, §18.2,
  §24.3, §25.2 (D27)
- `docs/plans/nest-database-plan.md` § Global conventions, § Readings (G36)
- `docs/tasks/README.md` § Ownership register
- `CLAUDE.md` § Critical Rules 6
- `/bymax-workflow:standards` skill

---

## Task index

| ID  | Task                                                               | Status  | Priority | Size | Depends on |
| --- | ------------------------------------------------------------------ | ------- | -------- | ---- | ---------- |
| 5.1 | Implement `DatabaseOutageInterceptor`                              | ✅ Done | P0       | M    | 4.4        |
| 5.2 | Bind the interceptor under `APP_INTERCEPTOR` with its pass-through | ✅ Done | P0       | S    | 5.1        |
| 5.3 | Prove the §14.13 cases over HTTP on the fake adapter               | ✅ Done | P0       | M    | 5.2        |

---

## Tasks

### Task 5.1 — Implement `DatabaseOutageInterceptor`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 4.4
- **Owns**: `DatabaseOutageInterceptor`

#### Description

Implement the interceptor of §8.5: a stateless singleton that acts on the error path of the
handler's stream only, passes a `DatabaseException` and any other `HttpException` through by
identity, throws the outage exception when `translateOutage` finds one, and rethrows anything else
by identity. Export it from the core entry.

#### Acceptance criteria

- [x] Every row of the table of §8.5 that concerns the class behaves as stated, asserted with
      `toBe` where an error passes through (AC-14).
- [x] An `HttpException` whose `cause` is an outage is rethrown without its `cause` being inspected
      (`translateOutage` is not called).
- [x] A synchronous throw from the handler and an `Observable` that errors are treated alike; a
      successful stream is returned unchanged.
- [x] One `unavailable` event per translated error; none when a `DatabaseException` passes through.
- [x] The class has a constructor with `@Inject(DatabaseService)` only, no `Scope.REQUEST`, and no
      field that changes after construction.
- [x] `DatabaseOutageInterceptor` is exported from the core entry and the entry's export-list test
      includes it (AC-05 completed for the core).

#### Files to create / modify

- ✚ `src/server/outage/database-outage.interceptor.ts`
- ✚ `src/server/outage/database-outage.interceptor.spec.ts`
- ✎ `src/server/index.ts`, `src/server/index.spec.ts`

#### Agent prompt (EN)

````
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, rxjs ^7, Jest, Stryker.

CURRENT PHASE: 5 (outage-interceptor) — Task 5.1 of 3 (FIRST of this phase)

PRECONDITIONS
- Phase 4 is merged: `DatabaseService` (`src/server/services/database.service.ts`) with
  `translateOutage(error)`, which returns the outage exception (emitting `unavailable` only when it
  builds a new one), the error itself when it already is a `database.unavailable`
  `DatabaseException`, or `null`; `BymaxDatabaseModule`; the core entry without the interceptor.
- `rxjs` is a required peer and installed as a dev dependency; `check:core-driver-free` allows
  `rxjs` only under `src/server/outage/`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §8.5 "Automatic Translation — `DatabaseOutageInterceptor`",
  §8.2 "The Rule", §8.4 "What It Does Not Do", §12.1 "`DatabaseException`", §3.3 "Public API"
  (core block), §18.2 "Unit Tests" (the interceptor bullet)

TASK
Implement `DatabaseOutageInterceptor` exactly as §8.5 declares it, test every row of its table that
concerns the class, and export it from the core entry.

DELIVERABLES

1. `src/server/outage/database-outage.interceptor.ts`:

   ```ts
   @Injectable()
   export class DatabaseOutageInterceptor implements NestInterceptor {
     constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}
     intercept(context: ExecutionContext, next: CallHandler): Observable<unknown>
   }
   ```

   `intercept` returns
   `defer(() => next.handle()).pipe(catchError((error: unknown) => throwError(() => decide(error))))`,
   so a handler that throws synchronously inside `handle()` is caught by the same `catchError` as
   one whose stream errors; `decide`: a `DatabaseException` → the same object; any other
   `HttpException` → the same object, without reading its `cause`; otherwise `this.database.translateOutage(error) ?? error`.
   `context` is not inspected. Import `DatabaseService` by relative path inside the core (this file
   is part of `.`). Copy the JSDoc of §8.5 onto the class and the method, and add a class-level
   paragraph saying what it does not reach (middleware, guards, non-request work: use `guard`).

2. `src/server/outage/database-outage.interceptor.spec.ts`, Arrange–Act–Assert, one behaviour per
   `it`, with a `DatabaseService` built through `BymaxDatabaseModule.forRoot` on fake adapters from
   `@bymax-one/nest-database/testing` (so classification is real) and a `CallHandler` stub:
   - a `DatabaseException` of each of two codes passes through by identity, and `translateOutage`
     is not called (spy);
   - `NotFoundException`, and an `HttpException` whose `cause` is a scripted outage error, pass
     through by identity, and `translateOutage` is not called;
   - a scripted outage error becomes `database.unavailable` (status 503, `cause` the original by
     identity, `details.connection` the single connection);
   - two connections recognising the error: `details.connection` absent, `details.reason` present;
   - a non-outage `Error` and a non-`Error` thrown value pass through by identity;
   - the handler's stream errors asynchronously (an `Observable` built with `throwError`) and the
     handler throws synchronously inside `handle()`: same results;
   - a successful stream emits its value unchanged and completes;
   - one `unavailable` event for a translated error; none for a pass-through; one in total when the
     error was already translated by `guard`.

3. `src/server/index.ts`: add
   `export { DatabaseOutageInterceptor } from './outage/database-outage.interceptor'` at the place
   §3.3 lists it. `src/server/index.spec.ts`: add it to the expected export list, which now equals
   the full §3.3 core block.

Constraints:
- No exception filter, no response rendering, no `Scope.REQUEST`, no mutable state.
- The class reads no option (rule of §8.5: a bound instance always translates).
- `rxjs` imports stay in `src/server/outage/`.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/server/outage src/server/index.spec.ts` — expected: all pass
- `pnpm verify` — expected: every step passes, `check:core-driver-free` included

Completion Protocol (after the agent reports done):
1. Set task 5.1 to ✅ Done in `docs/tasks/phase-05-outage-interceptor.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/3 tasks`).
4. Update the P5 row in `docs/plans/nest-database-plan.md` (status, `N/3`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 5.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(5.1)`, without attribution trailers.
````

---

### Task 5.2 — Bind the interceptor under `APP_INTERCEPTOR` with its pass-through

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 5.1
- **Owns**: no public name (the `APP_INTERCEPTOR` factory provider and the internal pass-through)

#### Description

Add to `BymaxDatabaseModule` a factory provider under NestJS's `APP_INTERCEPTOR`, with
`DatabaseService` and `BYMAX_DATABASE_OPTIONS` injected by explicit token, that returns a
`DatabaseOutageInterceptor` unless `isOutageTranslationEnabled` is `false`, and otherwise an
interceptor that returns the handler's stream unchanged.

#### Acceptance criteria

- [x] The module's providers include exactly one `APP_INTERCEPTOR` factory with
      `inject: [DatabaseService, BYMAX_DATABASE_OPTIONS]` and no `scope` (AC-13).
- [x] With the option absent or `true` the factory returns a `DatabaseOutageInterceptor`; with
      `false` it returns the pass-through, which returns `next.handle()` by identity (AC-16).
- [x] With `isOutageTranslationEnabled: false`, `guard` still translates, and an instance bound by
      the application with `@UseInterceptors(DatabaseOutageInterceptor)` still translates (§8.5).
- [x] The binding applies to handlers of modules that do not import the database module, with
      `isGlobal: false` as well (§8.5: it does not depend on `isGlobal`).
- [x] The pass-through is internal: not exported from any entry.

#### Files to create / modify

- ✚ `src/server/outage/outage-interceptor.provider.ts`
- ✚ `src/server/outage/outage-interceptor.provider.spec.ts`
- ✎ `src/server/bymax-database.module.ts`, `src/server/bymax-database.module.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, rxjs ^7, Jest, Stryker.

CURRENT PHASE: 5 (outage-interceptor) — Task 5.2 of 3 (MIDDLE of this phase)

PRECONDITIONS
- Task 5.1 is ✅ Done: `src/server/outage/database-outage.interceptor.ts`, exported from the core.
- `BymaxDatabaseModule` (`src/server/bymax-database.module.ts`) registers the core providers and
  `BYMAX_DATABASE_OPTIONS` holds the options the application gave (for `forRootAsync`, what the
  factory resolved).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §8.5 "Automatic Translation — `DatabaseOutageInterceptor`"
  (the Registration paragraph and the last paragraph), §4.1 "`BymaxDatabaseModuleOptions`
  interface" (`isOutageTranslationEnabled`), §4.4 "Injection Tokens" (last paragraph)

TASK
Bind the interceptor globally from the core module through a factory under `APP_INTERCEPTOR`,
choosing between the interceptor and a pass-through from `isOutageTranslationEnabled`.

DELIVERABLES

1. `src/server/outage/outage-interceptor.provider.ts` (inside `outage/` because the pass-through's
   type comes from `rxjs`):
   - an internal `PassThroughInterceptor` object or class implementing `NestInterceptor` whose
     `intercept(_context, next)` returns `next.handle()` unchanged;
   - `OUTAGE_INTERCEPTOR_PROVIDER: FactoryProvider` =
     `{ provide: APP_INTERCEPTOR, useFactory: (database: DatabaseService, options: BymaxDatabaseModuleOptions) => options.isOutageTranslationEnabled === false ? passThrough : new DatabaseOutageInterceptor(database), inject: [DatabaseService, BYMAX_DATABASE_OPTIONS] }`.
     No `scope` key. JSDoc stating that the class always translates and that the option selects
     only what the module registers globally.
2. `src/server/bymax-database.module.ts`: add `OUTAGE_INTERCEPTOR_PROVIDER` to the module's
   providers (not to its exports).
3. `src/server/outage/outage-interceptor.provider.spec.ts`: the factory with the option absent,
   `true` and `false` (the returned type; the pass-through returns the same `Observable` object it
   was given); the provider object has `provide === APP_INTERCEPTOR`, the exact `inject` array and
   no `scope`.
4. `src/server/bymax-database.module.spec.ts`: compile a module with `forRoot` and with
   `forRootAsync` and assert, through `moduleRef.get(APP_INTERCEPTOR, …)` or by resolving the
   application's global interceptors, that the right interceptor is bound in each option state;
   with `isGlobal: false` the binding still exists; with the option `false`, `guard` still returns
   `database.unavailable` for a scripted outage.

Constraints:
- Explicit tokens in `inject`; no `Scope.REQUEST`; no `@Global()`.
- Nothing new is exported from `src/server/index.ts`.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/server/outage src/server/bymax-database.module.spec.ts` — expected: all pass
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 5.2 to ✅ Done in `docs/tasks/phase-05-outage-interceptor.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/3 tasks`).
4. Update the P5 row in `docs/plans/nest-database-plan.md` (status, `N/3`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 5.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(5.2)`, without attribution trailers.
```

---

### Task 5.3 — Prove the §14.13 cases over HTTP on the fake adapter

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 5.2
- **Owns**: no public name (the HTTP integration suite of the automatic translation)

#### Description

Start a real NestJS HTTP application on the Express platform, with the core module on fake
adapters and nothing registered by the application, and prove each case of §14.13 that needs no
server through real requests.

#### Acceptance criteria

- [x] A handler whose work fails with a scripted outage answers 503 with
      `{ error: { code: 'database.unavailable', message, details } }`, and no host or driver message
      appears in the body (AC-13, AC-14).
- [x] The same work wrapped in `guard` answers the same, with one `unavailable` event, not two.
- [x] `NotFoundException`, an `HttpException` whose `cause` is an outage, and a scripted non-outage
      server error each answer as without the library (404, the chosen status, 500).
- [x] A guard whose lookup fails with an outage answers 500 without `guard` and 503 with it.
- [x] Two connections recognising the error give a 503 without `details.connection`; one
      connection gives a 503 naming it.
- [x] With `isOutageTranslationEnabled: false` the outage handler answers 500 and the `guard`
      handler 503; a handler returning an `Observable` that errors with an outage answers 503; a
      successful handler's body is unchanged (AC-14).
- [x] `pnpm mutation` reports 100% on the files of this phase.

#### Files to create / modify

- ✚ `src/server/outage/database-outage.http.spec.ts`

#### Agent prompt (EN)

```
You are a senior NestJS test engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, rxjs ^7, Jest, Stryker.

CURRENT PHASE: 5 (outage-interceptor) — Task 5.3 of 3 (LAST of this phase)

PRECONDITIONS
- Tasks 5.1 and 5.2 are ✅ Done: the interceptor and its `APP_INTERCEPTOR` binding.
- `@nestjs/platform-express` is a dev dependency. Node.js 26 has a global `fetch`; no HTTP test
  client is added.
- The fake adapter is importable from `@bymax-one/nest-database/testing`; read
  `src/testing/fake-adapter.ts` to see how a classifier is scripted (for example an error object
  with a marker property the fake classifies as `unreachable`).

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §14.13 "Automatic Outage Translation", §8.5 "Automatic
  Translation — `DatabaseOutageInterceptor`", §12.1 "`DatabaseException`", §12.2 "Code Table",
  §24.3 "Outage Translation"

TASK
Prove every case of §14.13 that needs no server through real HTTP requests to a NestJS
application whose only database wiring is `BymaxDatabaseModule` on fake adapters.

DELIVERABLES

1. `src/server/outage/database-outage.http.spec.ts` (under `outage/` because one handler returns an
   `rxjs` `Observable`). Arrange, per `describe`, an application built with
   `Test.createTestingModule({ imports: [BymaxDatabaseModule.forRoot(...)], controllers: [...] })`,
   `createNestApplication()`, `listen(0)`, requests with `fetch` to `http://127.0.0.1:<port>`, and
   `app.close()` in `afterEach`. Record events with an `events.onEvent` collector. The application
   registers no interceptor and no filter. Controllers and a test guard cover the rows of §14.13:
   - `GET /outage`: the handler awaits work that rejects with a scripted outage error → 503, body
     `error.code === 'database.unavailable'`, `error.details.reason` set, `error.details.connection`
     the single connection; the body contains no host, port or driver message (stringify and
     search for the scripted error's message).
   - `GET /outage-guarded`: the same work inside `database.guard(...)` → the same answer; exactly
     one `unavailable` event.
   - `GET /not-found`: throws `NotFoundException` → 404, the framework's own body.
   - `GET /chosen`: throws `new ServiceUnavailableException('x', { cause: outageError })` or another
     `HttpException` with a status of the test's choosing → that status and body, untouched.
   - `GET /defect`: rejects with a scripted error the fake does not classify (standing for a
     syntax error) → 500.
   - `GET /guarded-route` behind a `CanActivate` guard whose lookup rejects with an outage → 500;
     the same guard calling `database.guard(...)` → 503.
   - `GET /observable`: returns `throwError(() => outageError)` → 503.
   - `GET /ok`: returns `{ ok: true }` → 200 and the same body.
   - A second application with two connections whose fakes both classify the error → 503 and
     `error.details.connection` absent.
   - A third application with `isOutageTranslationEnabled: false` → `/outage` 500 and
     `/outage-guarded` 503.
2. Run `pnpm mutation --mutate "src/server/outage/**/*.ts,src/server/bymax-database.module.ts"`
   (incremental) and kill every surviving mutant of this phase's files with a test.

Constraints:
- No database socket: only the local HTTP listener, closed after each test.
- Assert status and body for every case; assert identity in the unit tests of task 5.1, not here.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments, timeless comments.

Verification:
- `pnpm test src/server/outage/database-outage.http.spec.ts` — expected: all pass, no open handle
- `pnpm verify` — expected: every step passes
- `pnpm mutation --mutate "src/server/outage/**/*.ts,src/server/bymax-database.module.ts"` —
  expected: mutation score 100%

Completion Protocol (after the agent reports done):
1. Set task 5.3 to ✅ Done in `docs/tasks/phase-05-outage-interceptor.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/3 tasks`).
4. Update the P5 row in `docs/plans/nest-database-plan.md` (status ✅ when all three tasks are
   done, `3/3`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 5.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(5.3)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 5.1 ✅ 2026-12-12 — DatabaseOutageInterceptor added and exported from the core entry; every row of the table of 8.5 proved by identity on fake adapters
- 5.2 ✅ 2026-12-12 — the module binds the interceptor under APP_INTERCEPTOR through a factory that returns an internal pass-through when isOutageTranslationEnabled is false
- 5.3 ✅ 2026-12-12 — HTTP integration suite on a real Express application proves every case of 14.13 that needs no server, with no filter or interceptor registered by the application
