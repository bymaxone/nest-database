# Roadmap — @bymax-one/nest-database, first version

> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)
> **Tasks index**: [`docs/tasks/README.md`](../tasks/README.md)
> **Last updated**: 2026-12-12
> **Scope**: the first version — the core (`.`), `./shared`, `./postgres`, `./admin`,
> `./observability` and `./testing`. `./mongodb` and `./mysql` stay reserved and out of scope
> (§1.6 N6, §15).

---

## Status legend

| Emoji | Meaning     |
| ----- | ----------- |
| 📋    | ToDo        |
| 🔄    | In Progress |
| 👀    | Review      |
| ✅    | Done        |
| ⛔    | Blocked     |
| 🟡    | Partial     |

---

## Progress

> Update this every time a phase moves status. Recompute % from the table below.

**Overall progress**: 📋 0 / 19 phases done (0%)
**Tasks done**: 0 / 86
**Active phase**: —
**Blocked**: —

---

## Phase dashboard

| ID  | Phase                                                                                                       | Status  | Progress | Size | Last updated |
| --- | ----------------------------------------------------------------------------------------------------------- | ------- | -------- | ---- | ------------ |
| P0  | scaffold-and-gates — tooling, ESM-only build, test tooling, the driver-free gate and CI on an empty package | 📋 ToDo | 0/6      | L    | —            |
| P1  | shared-types-and-constants — the closed sets, the error-code catalog and the read-model types               | 📋 ToDo | 0/4      | S    | —            |
| P2  | core-contract-errors-and-fake-adapter — exception, tokens, option types, contract, pool validation          | 📋 ToDo | 0/6      | L    | —            |
| P3  | core-registry-lifecycle-and-tally — option validation, event hook, tally, registry and lifecycle            | 📋 ToDo | 0/4      | M    | —            |
| P4  | database-service-and-module — outage translation, `DatabaseService`, `BymaxDatabaseModule`                  | 📋 ToDo | 0/4      | L    | —            |
| P5  | outage-interceptor — `DatabaseOutageInterceptor` bound under `APP_INTERCEPTOR`                              | 📋 ToDo | 0/3      | M    | —            |
| P6  | conformance-kit — `ADAPTER_CONFORMANCE_CASES`, written before any real adapter                              | 📋 ToDo | 0/5      | L    | —            |
| P7  | admin-module-and-common-reads — options, read pipeline, masking, `describeConfig`                           | 📋 ToDo | 0/6      | L    | —            |
| P8  | admin-text-rules-slow-operations-and-sections — text cap, sensitive patterns, section keys                  | 📋 ToDo | 0/4      | M    | —            |
| P9  | admin-result-cache — the bounded in-memory cache and shared reads in flight                                 | 📋 ToDo | 0/3      | M    | —            |
| P10 | observability — readiness indicator, pool metrics, log event codes                                          | 📋 ToDo | 0/5      | M    | —            |
| P11 | postgres-options-pools-and-classifier — options, instrumented pool, classifier, statement gates             | 📋 ToDo | 0/4      | L    | —            |
| P12 | postgres-reader-common-reads — read envelope, store size, datasets, sessions, admin access                  | 📋 ToDo | 0/4      | L    | —            |
| P13 | postgres-constant-check-slow-operations-and-sections — `hasPostgresConstant`, slow operations, sections     | 📋 ToDo | 0/4      | L    | —            |
| P14 | postgres-adapter-and-providers — `postgresAdapter`, lifecycle, ping, pool providers                         | 📋 ToDo | 0/4      | M    | —            |
| P15 | e2e-postgres-conformance-and-core — containers pinned by digest, conformance, outage, translation           | 📋 ToDo | 0/5      | L    | —            |
| P16 | e2e-admin-reads — every admin read, privilege and text rule against a real server and a pooler              | 📋 ToDo | 0/6      | L    | —            |
| P17 | security-hardening — the secrets test, the threat matrix, the public-surface audit                          | 📋 ToDo | 0/4      | M    | —            |
| P18 | docs-and-release — README, CHANGELOG, API-surface gate, dogfood smoke test, release workflow                | 📋 ToDo | 0/5      | M    | —            |

---

## Dependency graph

```
P0 ── P1 ── P2 ──┬── P3 ── P4 ──┬── P5 ───────────────────────────────────────┐
                 │              ├── P10 ──────────────────────────────────────┤
                 │              ├── P7 ── P8 ──┬── P9 ────────────────────┐   │
                 │              └──────────────┼─────────────┐            │   │
                 ├── P6 ──────────────┐        │             │            │   │
                 │                    ▼        ▼             ▼            │   ▼
                 └── P11 ─────────── P12 ──── P13 ───────── P14 ──────────┼─ P15
                                                                          ▼
                                                                         P16 ── P17 ── P18
```

| Phase | Depends on   | Why                                                                                                                                                           |
| ----- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1    | P0           | Needs the build, lint and coverage gates                                                                                                                      |
| P2    | P1           | The contract and the exception are typed by the shared closed sets                                                                                            |
| P3    | P2           | The registry drives adapters through the contract; it is tested on the fake adapter                                                                           |
| P4    | P3           | `DatabaseService` and the module sit on the registry, the tally and the hook                                                                                  |
| P5    | P4           | The interceptor calls `DatabaseService.translateOutage` and is bound by the module                                                                            |
| P6    | P2           | The kit is written against the contract and run on the fake adapter, before any adapter                                                                       |
| P7    | P4           | `./admin` resolves `DatabaseService` from the core module                                                                                                     |
| P8    | P7           | Slow operations and sections reuse the read pipeline                                                                                                          |
| P9    | P8           | The cache wraps every finished server read, sections and slow operations included                                                                             |
| P10   | P4           | Metrics and readiness read `DatabaseService`                                                                                                                  |
| P11   | P2           | The adapter options reuse `validatePoolOptions` and the contract types                                                                                        |
| P12   | P11, P6      | The reader runs on the instrumented admin pool; the kit's admin cases exist first                                                                             |
| P13   | P12, P8      | Slow operations and sections run inside the read envelope; the section keys are built with `engineSectionKey`, imported from the `./admin` entry (§10.6, G53) |
| P14   | P13, P4      | The factory assembles every reader; the providers resolve through `DatabaseService`                                                                           |
| P15   | P14, P5, P10 | The end-to-end suite exercises the adapter, the interceptor and the metrics for real                                                                          |
| P16   | P15, P9      | Admin end-to-end suites need the harness and the full admin service with its cache                                                                            |
| P17   | P16          | The secrets test and the threat matrix exercise every subpath                                                                                                 |
| P18   | P17          | The release documents what was built and audits §26                                                                                                           |

### Parallelization notes

- The code dependencies allow three tracks after P4: the outage interceptor (P5), observability
  (P10) and the admin service (P7 → P8 → P9), and a fourth after P2: the conformance kit (P6) and
  the PostgreSQL options, pools and common reads (P11 → P12). They touch disjoint directories
  (`src/server/`, `src/observability/`, `src/admin/`, `src/testing/`, `src/postgres/`).
- The tracks are not independent to the end. P13 imports `engineSectionKey` from the `./admin`
  entry that P8 publishes (§3.3, §10.6, G53), and P14 resolves its providers through the core of
  P4, so the PostgreSQL track never moves ahead of P8 from P13 on. Every other subpath a phase
  imports from is published by that phase or an ancestor in the graph above.
- Execution stays sequential: one phase per pull request, in ID order. The tracks above say what
  could be reordered if a phase is blocked, never that two phases run at once.
- P6 precedes P12 on purpose: the specification warns that a conformance kit written last would
  let the PostgreSQL adapter define the contract by accident (§22).
- P15 and P16 need Docker. Every phase before them runs without a socket (§18.2).

---

## Global conventions

> Project-wide rules that every phase respects. Lifted from `CLAUDE.md`, `AGENTS.md`, the
> specification (§18, §19) and `/bymax-workflow:standards`.

| Area                  | Rule                                                                                                                                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package manager       | `pnpm@12.28.0` (`packageManager`, §19.4)                                                                                                                                                                 |
| Platform line         | Node.js `>=26.0.0`, NestJS `^12.6.0`, `rxjs` `^7.0.0`, `reflect-metadata` `^0.2.0`; optional `pg` `^8.23.0`, `@bymax-one/nest-core` `^1.8.0`, `@prometheus-io/client` `^0.16.1` (§19.2, D21)             |
| Dependencies          | `"dependencies": {}`. Everything else is a peer or a `node:` builtin (§19.1)                                                                                                                             |
| TypeScript            | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`. Zero `any`; `unknown` and narrowing instead                                                                    |
| Suppressions          | Banned: `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `istanbul ignore`. A mutant no test can kill carries an inline reason that `pnpm check:mutants` verifies                                     |
| Naming                | kebab-case files, PascalCase classes, UPPER_SNAKE constants, boolean identifiers prefixed `is` / `has` / `should` / `can`                                                                                |
| Format                | Prettier with the repository `.prettierrc`: no semicolons, single quotes, 2-space indent, 100 columns, no trailing commas, LF                                                                            |
| Imports               | `node:` → external → internal → relative → types. A subpath other than `.` and `./shared` imports the core by package specifier, never relatively (§3.2)                                                 |
| Engine neutrality     | No file outside an adapter's directory imports a driver or names an engine's catalog, command or error code. The core says store, dataset, operation, session (§6.5)                                     |
| NestJS                | `Symbol` tokens; explicit `@Inject(TOKEN)` on every constructor parameter and factory `inject` (§4.4); no `Scope.REQUEST` (§8.5); `ConfigurableModuleBuilder` with `isGlobal` through `setExtras` (§4.2) |
| Configuration         | The library reads no environment variable; everything arrives through `forRoot` / `forRootAsync` or an adapter factory                                                                                   |
| Errors                | `DatabaseException` with codes from `DATABASE_ERROR_CODES` (append-only); `details` keys from the allowlist of §12.1 only, never an option value or a server message                                     |
| Security              | No free-form query; read-only `./admin`; no secret in any output; closed-set metric labels; statement text only when proved free of constants (§13)                                                      |
| Documentation         | JSDoc on every exported symbol and on every member of an exported result type (§18.1). File-header JSDoc on every non-trivial file                                                                       |
| Comments              | English only and timeless: a comment states a constraint that still holds, never history, a phase or a task number                                                                                       |
| Tests                 | Co-located `*.spec.ts`, Arrange–Act–Assert, one behaviour per test, every `it` naming the scenario; the core runs on the fake adapter; no unit test opens a socket (§18.2)                               |
| Coverage              | 100% statements, branches, functions and lines, no per-directory tier and no excluded source file (§18.1)                                                                                                |
| Mutation              | Stryker, `break: 100`, `ignoreStatic: false`; runs on `main` after merge, weekly cold, and before a release (§18.4); each phase runs it incrementally on its own files before its PR                     |
| Database facts        | A database or driver fact used in code is taken from the official documentation or the driver's source of the version it applies to, and cited in the pull request description                           |
| Placeholders          | No `.gitkeep`; a directory exists when a real file is in it (§3.1)                                                                                                                                       |
| Commits               | Conventional Commits; English; no attribution trailers                                                                                                                                                   |
| Specification changes | None from a phase. A contradiction met during implementation is resolved by the readings below or raised to the owner; the phase never edits `docs/technical_specification.md`                           |

---

## Readings adopted where the specification is silent or inconsistent

The specification is the source of truth. Where it leaves a point open or says two things, the
tasks follow the reading below, chosen as the one the rest of the document supports. Each is
cited by its ID in the task that applies it. None changes the specification; the owner may
overturn any of them, and the release audit (task 18.5) lists those still standing.

| ID  | Where              | The gap or the contradiction                                                                                                                                                                                                                                                                                                                                                                                                                                                            | The reading the tasks follow                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | —                  | Withdrawn: `IDatabaseAdminReader` has `readServerVersion` (§6.4), and §10.4 takes `DatabaseAdminConfig.serverVersion` from it, with the outcomes of its table and the cache rule of §10.8; §11.8 gives the PostgreSQL statement                                                                                                                                                                                                                                                         | None: tasks 7.6, 9.3 and 13.3 follow §10.4 and §11.8                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| G2  | §10.2, §13.4, §6.5 | `statementTextMaxLength: 0` "never return text", but no member of `OPERATION_TEXT_WITHHELD_REASONS` fits, and a `null` text must carry a reason                                                                                                                                                                                                                                                                                                                                         | With a cap of `0` a text the adapter returned becomes the empty string, cut at the cap (`isTextTruncated: true` when the adapter's text was not empty), with `textWithheldReason: null`. A text the adapter withheld stays `null` with its own reason. Every type invariant of §6.5 then holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| G3  | §9.3               | `DATABASE_LOG_EVENTS` is named with four example codes and an ellipsis                                                                                                                                                                                                                                                                                                                                                                                                                  | One stable code per member of `DATABASE_EVENT_NAMES`: `DATABASE_` followed by the event name in upper snake case (`DATABASE_POOL_OPENED`, …, `DATABASE_HOOK_FAILED`), as a frozen record keyed by event name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| G4  | §3.3, §16.2        | `FakeAdapterOptions` has no shape, and §3.3 exports it from `./conformance-cases`                                                                                                                                                                                                                                                                                                                                                                                                       | The shape is designed by task 2.5 (scriptable engine, capabilities, read outcomes, ping, classifier, pool figures, close result). The type lives beside `createFakeAdapter`; the `./testing` entry exports the same names §3.3 lists                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| G5  | §16.2              | The pool case "a non-default value of an unsupported neutral option is refused by the factory" cannot be expressed through `AdapterConformanceHarness`, which has no factory hook                                                                                                                                                                                                                                                                                                       | The case asserts what the harness can reach: an adapter applies the library's defaults to every neutral option it was not given (`describe().pool`). The refusal itself is a unit-test obligation of each adapter's factory, through `validatePoolOptions(…, { unsupported })`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| G6  | §26, §16.2         | "`createFakeAdapter` passes every case that does not need a server", with no marker on a case saying it needs one                                                                                                                                                                                                                                                                                                                                                                       | No public member is added. The kit's own test runs a fake harness and holds two closed lists of case ids, "runs on the fake" and "needs a server"; a case in neither list fails the test, so a new case must be classified                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| G7  | §12.1              | `details` "is held to an allowlist of keys", with no stated mechanism                                                                                                                                                                                                                                                                                                                                                                                                                   | The constructor keeps the signature of §12.1. An internal `DatabaseExceptionDetails` type lists the allowed keys and every library call site builds `details` through it; the secrets test (17.1) asserts that every thrown exception's `details` keys are in the allowlist                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| G8  | §3.3, §4.1, §6.2   | `DatabaseCapabilities` and `DatabaseEngineSectionDescriptor` are exported by the core from its interface file, while `./shared` must carry "every type the adapter contract takes or returns (§6.3 to §6.5)" and "every result type named above", and imports nothing. One of those result types, `DatabaseAdminConfig` (§10.4), holds a `DatabaseAdapterDescription` (§6.2), whose `pool` is a `ResolvedDatabasePoolOptions` (§4.1); §3.3 exports both from the core's interface files | Every §6.3–§6.5 type but `IDatabaseAdminReader`, the result types of G24, `DatabaseAdapterDescription`, `DatabasePoolOptions` and `ResolvedDatabasePoolOptions` are defined in `src/shared/` (task 1.3); the core's interface files re-export the ones §3.3 lists from them. The other §6.2 types (`DatabaseAdapterContext`, `IDatabaseAdapterObserver`, `DatabaseReadContext`, `DatabaseCloseResult`) and the interfaces of §6.1 and §6.4 are defined by the core (tasks 2.2 and 2.3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| G9  | §3.3, §4.1         | `DatabaseConnectionName` and `ResolvedDatabasePoolOptions` are exported but never defined                                                                                                                                                                                                                                                                                                                                                                                               | `DatabaseConnectionName` is a `string` alias whose JSDoc states the pattern of §2.5; `ResolvedDatabasePoolOptions` is the readonly form of `DatabasePoolOptions` with all five members present. Both are defined in `src/shared/` (tasks 1.1 and 1.3, G8)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| G10 | §3.3, §12.3        | `DATABASE_ERROR_CODES` is listed in `./shared` (which imports nothing) and exported by the core from its error file                                                                                                                                                                                                                                                                                                                                                                     | Defined once in `src/shared/`; the core's error file re-exports it and defines `DATABASE_ERROR_MESSAGES` and the internal status map                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| G11 | §18.1, §21         | `check:api` compares the built declarations "with the previous release"; the first version has none                                                                                                                                                                                                                                                                                                                                                                                     | Task 18.3 builds the tool and commits the first API report as the baseline; the gate compares from then on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| G12 | §10.3, §10.6       | `EngineSectionParams` and the rule for `limit` on a section that is not a list are unstated                                                                                                                                                                                                                                                                                                                                                                                             | `limit` is accepted only when the section's descriptor has `isList: true`; on any other section it is refused with `database.invalid_query`. A list section's truncation is the adapter's, because the section's data is opaque to the service                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| G13 | §10.3, §10.4       | `describeConfig().isReachable` reports "the probe", which is not named                                                                                                                                                                                                                                                                                                                                                                                                                  | The live members are the probe: `isReachable` is `true` when at least one live read (server version, slow-operation source, admin access) resolved, and `false` when every one rejected. The server-version read is not a member of `commonReads` and is called on every engine (§15.4), so a call that is not answered from the cache always sends at least that read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| G14 | §2.3, §14.2, D13   | "A failure [of the boot ping] stops the boot with `database.unavailable`", while an authentication failure is not an outage                                                                                                                                                                                                                                                                                                                                                             | A boot ping that fails with an outage stops the boot with `database.unavailable` naming the connection; any other failure stops the boot with the original error, unchanged, so a misconfiguration is not disguised as a transient condition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| G15 | §25.1 Q18          | Q18 asked whether the package ships a dual build or ECMAScript modules only, and the specification's body (§3.2, §19.2, §19.3) describes the dual build                                                                                                                                                                                                                                                                                                                                 | The owner answered ECMAScript modules only, the shape of `@bymax-one/nest-core` 1.8.0 (the answer is recorded under "Open questions of §25.1"). This answer supersedes the specification's dual-build statements, which stay unedited: the JSON `exports` map of §3.2 (its `import` and `require` conditions, `.cjs` and `.d.cts` files, `main`, `module`, `types` and `typesVersions`) and the paragraph after it on `types` per condition and `typesVersions`, the "every module-resolution mode" of the `check:exports` row of §18.1, the Published artifact row of §18.4 ("in ESM and in CommonJS"), the sentence of §19.2 on this library's CommonJS build, the "Module formats" row of §19.3, the Q18 entry of §25.1 and the §26 item "build to ESM, CommonJS and declarations". Replacement. `package.json` carries `"type": "module"` and, in place of §3.2's map: `{"type":"module","exports":{".":{"types":"./dist/server/index.d.ts","default":"./dist/server/index.mjs"},"./admin":{"types":"./dist/admin/index.d.ts","default":"./dist/admin/index.mjs"},"./observability":{"types":"./dist/observability/index.d.ts","default":"./dist/observability/index.mjs"},"./postgres":{"types":"./dist/postgres/index.d.ts","default":"./dist/postgres/index.mjs"},"./testing":{"types":"./dist/testing/index.d.ts","default":"./dist/testing/index.mjs"},"./shared":{"types":"./dist/shared/index.d.ts","default":"./dist/shared/index.mjs"},"./package.json":"./package.json"},"types":"./dist/server/index.d.ts","sideEffects":false,"files":["dist","LICENSE","README.md","CHANGELOG.md"]}`; it has no `main`, no `module` and no `typesVersions`, and `exports` has no `import` or `require` condition. tsup builds with `format: ['esm']`, `dts: true`, `outExtension: () => ({ js: '.mjs' })` and `target: 'node26'`, and emits `index.mjs` and `index.d.ts` per subpath: 12 files for six subpaths. Every non-core entry keeps `@bymax-one/nest-database` external, so the paragraph of §3.2 on bundling the core still holds. `check:exports` is `attw --pack . --profile esm-only` (the `strict` profile fails an ECMAScript-modules-only package). On Node.js 26 `require()` loads the same `.mjs` file `import` does, so the load proofs (task 0.5) and the dogfood smoke test (task 18.4) keep a CommonJS consumer that `require()`s the file the `default` condition names; there is no `.cjs` output. NestJS 12 ships ECMAScript modules only, so Jest runs as `node --experimental-vm-modules --disable-warning=ExperimentalWarning node_modules/jest/bin/jest.js` on every path: the scripts `test`, `test:cov` and `test:e2e`, Stryker's `testRunnerNodeArgs` (`["--experimental-vm-modules", "--disable-warning=ExperimentalWarning"]`) and any CI step that runs Jest directly. The revision is done: this roadmap (the P0 dashboard row, P0's scope, Definition of Done and rule-of-phase 2, P18's goal, AC-03, this reading and the Q18 entry), tasks 0.1, 0.3, 0.4, 0.5, 0.6, 1.4, 8.4, 17.2 and 18.4, the Context and rule-of-phase 2 of the phase 0 task file and the Context of the phase 1 and phase 18 task files, the 0.3 row of `docs/tasks/README.md`, the product summary and the `pnpm smoke` gate row of `docs/AUTOPILOT.md`, `README.md` and `AGENTS.md`. Tasks 2.6 and 10.5 name the ESM file `index.mjs`, which holds; `commitlint.config.cjs` (task 0.2) is a tool configuration and does not depend on the answer |
| G16 | `CLAUDE.md`, §19   | The repository's `CLAUDE.md` describes the specification stage: its verification section names the formatter alone and says the family's command line replaces it once the package is scaffolded, and its status line says no source code exists                                                                                                                                                                                                                                        | The specification wins. Task 0.6 replaces the verification section and confirms that the platform line names Node.js 26, NestJS 12 and `@prometheus-io/client` (D21, §19.2), correcting any line that differs; task 18.2 moves the status lines of `CLAUDE.md` and `AGENTS.md` to an implemented, unreleased package                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| G17 | §14.6, §25.3 U10   | A recovery-conflict cancellation "surfaces as SQLSTATE class `40`" from knowledge only                                                                                                                                                                                                                                                                                                                                                                                                  | The reader maps every failure that is neither an outage nor a timeout to `database.admin_read_failed`, whatever its class, so the behaviour does not depend on U10; task 15.4 records the SQLSTATE a standby actually raises                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| G18 | §6.4, §10.5, §11.1 | "The server's time limit becomes `database.read_timeout`" in the engine-neutral service, but recognising SQLSTATE `57014` is engine knowledge the core may not hold, and the contract has no member that reports it                                                                                                                                                                                                                                                                     | The PostgreSQL reader turns `57014` raised inside the read envelope into `DatabaseException(database.read_timeout)` itself; the service passes a `DatabaseException` through (§10.5, step 7) and maps its own client deadline to `database.read_timeout`. A caller's own abort rejects with the abort (§14.10)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| G19 | §7.2               | `parsePoolParametersFromUrl` names `pool_timeout` "in seconds" and gives no unit for `pool_idle_timeout`                                                                                                                                                                                                                                                                                                                                                                                | Both `_timeout` parameters are read as whole seconds and converted to milliseconds before the bounds of §4.1 apply; the JSDoc states the units                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| G20 | §11.1, §6.2        | The envelope's `$3` is `readTimeoutMs + deadlineGraceMs`, but the adapter receives only `DatabaseReadContext.timeoutMs`                                                                                                                                                                                                                                                                                                                                                                 | The contract is not extended. The reader sets `$3` to `timeoutMs` plus the largest `deadlineGraceMs` §10.2 allows (5000 ms), a constant of the adapter, so the server never ends the session before the client's own deadline destroys it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| G21 | §11.1, §12.2       | The envelope sets `lock_timeout`, whose expiry raises SQLSTATE `55P03`, but only `57014` is mapped                                                                                                                                                                                                                                                                                                                                                                                      | `55P03` raised by the envelope's own `lock_timeout` is a server-side time limit of the read: the reader maps it to `database.read_timeout` like `57014`. Task 16.5 proves both against a real server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

### Readings found while detailing the tasks

Writing each task against the specification's text surfaced the points below. Each is stated in
full in the task that applies it; this table indexes them so the release audit (task 18.5) can
list every one. Phases P4, P7 and P9 also keep phase-local readings R4-a, R7-a to R7-f and R9-a in
their task files (a classifier answer outside the closed set of outage reasons, absent versus
`undefined` parameters, counting of refused and aborted reads, a clearable client deadline timer,
the readiness flag read from `BYMAX_DATABASE_OPTIONS`, the envelope of a `not_supported` answer, a
rejected live read of `describeConfig`, and counting a joined read that rejects).

| ID  | Applied in               | The gap and the reading                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G22 | 2.2, 2.3                 | The option types reference the contract (`DatabaseConnectionOptions.adapter` is an `IDatabaseAdapter`, written by the next task), so the option file does not compile alone; the two tasks are verified together and land in one commit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| G23 | 2.2                      | `useFactory(...args: unknown[])` written as a property rejects the factory of §4.5 under strict function types; it is declared in method syntax and a type test compiles the §4.5 example                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| G24 | 1.3, 1.4, 7.2, 8.4, 17.3 | §3.3 gives `./shared` "every result type named above", and the Admin block names six result shapes of §10.4: `AdminReadEnvelope`, `DatasetListResult`, `SlowOperationListResult`, `DatabaseConnectionSummary`, `DatabaseAdminBounds` and `DatabaseAdminConfig`. They are defined in `src/shared/` (task 1.3) with the types they need (G8), and `./admin` re-exports them, so it exports the names §3.3 lists. The five parameter types, `EngineSectionKey` (the key `getEngineSection` takes, declared with its builder `engineSectionKey` in §10.6) and the admin option types are not result shapes and stay in `./admin`; the PostgreSQL section types stay in `./postgres`, because the shape of an engine-specific section is the adapter's (§1.5, §2.2) |
| G25 | 3.1                      | A non-boolean `isLazy` or `isRequiredForReadiness` and a non-function `events.onEvent` are refused with `database.invalid_options`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| G26 | 3.2                      | §9.3 lists no key of its own for `hook_failed`, names `error` only for `idle_error` and `unavailable`, and leaves `connection` and `engine` absent only from an `unavailable` the interceptor raised for several connections. So `hook_failed` carries `connection` and `engine` and no other key: those of the event whose delivery threw, or, when that event carried none, those of the event the report precedes; when neither carries them, the report carries neither. A run of consecutive throws is reported once and reporting re-arms after a call that succeeds                                                                                                                                                                                     |
| G27 | 3.4                      | `closing` and `closed` are emitted per connection during the reverse-order close, so every event carries `connection` and `engine`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| G28 | 3.4                      | An adapter `close` that rejects or never settles is awaited until the shutdown deadline plus a 1000 ms grace, then reported as `shutdown_timeout` with `destroyedConnections: null`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| G29 | 3.4                      | When an adapter's `open` fails during boot, the connections already opened are closed in reverse order and the original error is rethrown by identity                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| G30 | 3.4, 4.1, 4.3            | The registry's boot ping takes injected `ping` and `translate` functions; phase 4 passes `DatabaseService.ping` (2000 ms default) and the outage rule of 4.1, which is where G14 is applied                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| G31 | 2.4                      | Unknown keys inside `pool` are not read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| G32 | 3.4, 4.2, 7.3            | `database.connection_not_found` carries no `details`: §12.1 allows `connection` only for a registered name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| G33 | 4.2                      | G14 extends to `ping`: a failure that classifies becomes `database.unavailable`; any other error, a `DatabaseException` included, passes through by identity                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| G34 | 4.2                      | At the core's own deadline `ping` rejects with `database.unavailable`, reason `timeout`, a `TimeoutError` on `cause`; a caller's abort rejects with `signal.reason`; `timeoutMs` must be an integer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| G35 | 4.1                      | The `unavailable` event fires only when a new outage exception is built; passing one through emits nothing, and `isUnavailableError` never emits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| G36 | 4.4, 5.1                 | `DatabaseOutageInterceptor` is added to the core's export list by 5.1; until then the export-surface test excludes it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| G37 | 6.3                      | The harness cannot provoke a server syntax or permission error: the case asserts that a read cancelled by its own time limit classifies as `null`; the other errors stay a unit obligation of each classifier                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| G38 | 6.5                      | The secrets case searches `DatabaseException` rejections (message, `details`, response body); a raw driver error is excluded, like the raw `error` field of an event                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| G39 | 6.3, 6.4                 | The held-connection outage case asserts the next ping after the server stops; slow-operation cases find the item by a `calls` increase and expect `not_available` unless the source is `available`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| G40 | 7.4, 10.2                | `DatabaseService` exposes no `isRequiredForReadiness`; the admin service and the health indicator read it from `BYMAX_DATABASE_OPTIONS`, defaulting to `true`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| G41 | 10.3                     | Every series exists from the first scrape, except `bymax_database_pool_waiting` for a pool whose `waiting` is `null`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| G42 | 10.1, 10.4               | Whether the metrics client can create a labelled histogram series at zero is settled from its typings; if no member does, 10.4 stops and reports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| G43 | 11.1                     | The admin pool keeps `ssl`, `keepAlive` and `keepAliveInitialDelayMs` and none of the application pool's time limits; `admin.connectionString` replaces the identity, otherwise `admin.user`/`password` override it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| G44 | 12.2, 12.3, 12.4         | SQLSTATE `42501` on a common read other than slow operations returns `remedy: null`; the remedy codes of §17.4 name slow-operation steps only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| G45 | 12.1                     | Statement constants carry no trailing semicolon; the end-to-end suite proves every text runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| G46 | 13.2                     | The server cuts by characters, the cap is in UTF-16 units: a text longer than the cap is cut by the adapter without splitting a surrogate pair, then checked with `hasPostgresConstant(text, true)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| G47 | —                        | Withdrawn: §11.5 counts a hidden entry (a `NULL` `queryid` with the text `<insufficient privilege>`) in `hidden_entries` instead of ranking it, maps to `server_withheld` only a ranked row whose text equals the marker, and sends any other text through the constant check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| G48 | —                        | Withdrawn: the failure mapping of §11.5 states both cases of an empty ranking, `ok` with no items when `hidden_entries` is 0 and `not_available` / `insufficient_privilege` when it is above 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| G49 | 6.3, 14.1                | A ping timeout is an adapter-owned error that the classifier maps to `timeout`, one recognition beyond the table of §8.3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| G50 | 14.1                     | `describe().driver.version` is read from the driver's `package.json` through `createRequire`, or `null` when the driver's exports hide it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| G51 | 13.3, 15.2               | The unaliased cast columns of `SECTION_DATABASE_ACTIVITY` are read under their column names; the sections conformance case catches a mismatch                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| G52 | 13.3                     | A section read that meets `42501` maps it as the common reads do (G44)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| G53 | 13.3                     | `./postgres` imports `engineSectionKey` from `@bymax-one/nest-database/admin` at run time, as §10.6 says adapters do; P13 therefore depends on P8, which publishes the `./admin` entry (task 8.4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| G54 | 17.3                     | "No method accepts a connection string" covers methods called at run time; configuration given once at wiring (`postgresAdapter`, `parsePoolParametersFromUrl`) is a closed, reviewed allowlist                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| G55 | 18.5                     | The specification is not edited: the §26 audit records status and evidence in this roadmap's traceability table, and the owner ticks the specification's checklist                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| G56 | 18.2, 18.5               | `CHANGELOG.md` holds `## [0.1.0] - Unreleased`; 18.5 sets the version to `0.1.0`; the release workflow refuses a tag while the entry is unreleased, and the owner sets the date                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| G57 | 16.5                     | The time-limit proof makes a constant read slow through catalog size (`57014`) and through a held `ACCESS EXCLUSIVE` lock (`55P03`), after confirming from the documentation which lock the read takes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| G58 | 16.2                     | The §14.2 row on reading `pg_stat_user_tables` rows of a schema the role may not read is recorded as the server shows it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| G59 | 17.2                     | T10 and T14 are mitigated by documentation: their tests assert that no export carries controller or route metadata and that the operator-only statement is present                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| G60 | 17.1                     | The TLS-key sentinel of §18.3 runs on the unit run over the driver double; the real-server run uses the container's actual password and an unresolvable host on a lazy connection                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

### Open questions of §25.1

- **Q10** (the MongoDB dataset scan) does not affect the first version; no task depends on it.
- **Q18** (dual build or ECMAScript modules only) is decided: the owner answered ECMAScript modules
  only, the shape of `@bymax-one/nest-core` 1.8.0. The answer supersedes the dual-build statements
  of the specification (§3.2, §19.2, §19.3) and is recorded together with the revision of every
  statement G15 lists: the lines of this roadmap that stated the dual build (the P0 dashboard row,
  P0's scope, Definition of Done and rule-of-phase 2, P18's goal, AC-03, G15 and this entry), the
  tasks and task-file sections it names, the tasks index, `docs/AUTOPILOT.md`, `README.md` and
  `AGENTS.md`. G15 holds the replacement manifest, build and Jest invocation.

- **Q18 answer**: ECMAScript modules only

---

## Facts not confirmed in official documentation (§25.3)

Every unconfirmed fact the first version depends on is an explicit verification task or an
acceptance criterion of the task that depends on it.

| Fact | Verified by                                                                                                                                                                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1   | 13.2 (unit: entries with a `NULL` `queryid` counted as hidden; the exact marker on a ranked row maps to `server_withheld`), 16.2 (a role without `pg_read_all_stats` reads while another role's statements are recorded: only hidden, mixed, and with `pg_monitor`) |
| U2   | 13.2 (unit mapping), 16.2 (extension created without the preload raises `55000`)                                                                                                                                                                                    |
| U3   | 11.3 (each message constant with a near-miss test), 15.4 (each message produced by the real driver and matched)                                                                                                                                                     |
| U4   | 11.2 (the double), 15.2 and 15.3 (the real `pool.query` goes through `connect` and is timed)                                                                                                                                                                        |
| U5   | Not used by the design; no task relies on the `release` event                                                                                                                                                                                                       |
| U6   | 0.1 keeps the `pg` floor at `^8.23.0`; it is lowered only with proof                                                                                                                                                                                                |
| U7   | 16.1 (every function and clause U7 lists runs on 15 and 19)                                                                                                                                                                                                         |
| U8   | 16.2 (the default container records query identifiers; the test records `compute_query_id`)                                                                                                                                                                         |
| U9   | 16.1 (partitioned parents and materialized views in `pg_stat_user_tables` are settled), 18.1 (the README states the result)                                                                                                                                         |
| U10  | 12.1 (mapping independent of the class, G17), 15.4 (the SQLSTATE a standby raises is recorded)                                                                                                                                                                      |
| U11  | 12.3 (an unknown state maps to `other`; the mapping does not depend on the version)                                                                                                                                                                                 |
| U12  | MongoDB only; out of the first version                                                                                                                                                                                                                              |
| U13  | MySQL only; out of the first version                                                                                                                                                                                                                                |
| U14  | 12.4 (a rejected statement leaves `adminAccess` `null`), 16.3 (best effort: a table dropped between scan and call)                                                                                                                                                  |
| U15  | 16.3 (a grant through `PUBLIC`, through membership and through ownership each answers `true`; a superuser answers `true`)                                                                                                                                           |
| U16  | 12.4 (a check whose roles are absent yields `null`), 16.3 (the roles exist on 15 and 19)                                                                                                                                                                            |
| U17  | 15.5 (guards run before interceptors; a provider under `APP_INTERCEPTOR` reaches every handler)                                                                                                                                                                     |
| U18  | 10.1 (the installed typings of `@prometheus-io/client` 0.16.1 are read and the used members confirmed)                                                                                                                                                              |
| U19  | 16.4 (whether a comment survives in the representative text is recorded; the check withholds it either way)                                                                                                                                                         |
| U20  | 16.4 (whether `TRUE`, `FALSE` and `NULL` are replaced is recorded)                                                                                                                                                                                                  |
| U21  | 16.4 (the check is applied on 15 to plannable statements too)                                                                                                                                                                                                       |
| U22  | 16.4 (the share of texts withheld on a realistic workload, type modifiers included, is measured and reported, R11)                                                                                                                                                  |
| U23  | MongoDB and MySQL only; out of the first version                                                                                                                                                                                                                    |
| U24  | 16.3 (every function and clause of §11.7 runs on 15 and 19), 16.1 (the slow-operation statement of §11.5, with its `LEFT JOIN … ON true` and `ORDER BY … LIMIT` over the joined rows, runs on 15 and 19)                                                            |
| U25  | 12.3 (unit: a row with a `NULL` state counts under `unknown` and in `total`), 16.2 (a second role's open session, read without `pg_monitor`, counts under `unknown` and in `total` and is absent from `byClient`; with `pg_monitor` under its own state)            |
| U26  | 16.1 (`describeConfig().serverVersion` equals `postgres.server.version` and the container's `SHOW server_version`, read as the role of §17.1 and as a role without `pg_monitor`, on 15 and 19)                                                                      |

---

## Acceptance traceability (§26)

Every checklist item of §26 maps to the tasks that deliver it. Task 18.5 ticks each one against
evidence before the release.

| #     | §26 item (abridged)                                                                                                  | Tasks                                          |
| ----- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| AC-01 | `dependencies` empty; optional and required peers as stated                                                          | 0.1, 0.4, 17.3                                 |
| AC-02 | Peer ranges and `engines.node` of §19.2 and §19.4                                                                    | 0.1, 0.4                                       |
| AC-03 | Six subpaths build to ESM and declarations only; `attw` passes                                                       | 0.3, 18.4                                      |
| AC-04 | Core subpaths load with `pg` absent, proved by a test                                                                | 0.5, 18.4                                      |
| AC-05 | Every §3.3 export exists with JSDoc, nothing else is exported                                                        | 1.4, 2.6, 4.4, 5.1, 6.5, 8.4, 10.5, 14.4, 17.3 |
| AC-06 | `./mongodb` and `./mysql` are not exported                                                                           | 0.1, 0.3, 0.4, 17.3                            |
| AC-07 | `forRoot` and `forRootAsync` (factory, class, existing) register 1 to 8 connections                                  | 4.3, 15.3                                      |
| AC-08 | Every rule of §4.6 refused with its code; no option value in `details`                                               | 3.1                                            |
| AC-09 | Another `contractVersion` refused with `database.adapter_incompatible`                                               | 3.1                                            |
| AC-10 | Pools open at construction, close after the HTTP server, reverse order, in time                                      | 3.4, 4.3, 15.3                                 |
| AC-11 | `DatabaseService` implements every method of §5.2 with the stated errors                                             | 4.2                                            |
| AC-12 | `guard` rethrows a non-outage error by identity                                                                      | 4.2                                            |
| AC-13 | Factory under `APP_INTERCEPTOR`, explicit tokens, no request scope; 503 by default                                   | 5.2, 5.3                                       |
| AC-14 | Every row of §8.5 and every case of §14.13; pass-through by identity                                                 | 5.1, 5.3, 15.5                                 |
| AC-15 | Through nest-core's envelope: the code once, the driver error on `cause`                                             | 15.5                                           |
| AC-16 | `isOutageTranslationEnabled: false` makes the global interceptor a pass-through                                      | 5.2                                            |
| AC-17 | Tally methods as in §5.3; no open value reaches the tally                                                            | 3.3, 4.2                                       |
| AC-18 | Every option of §7.2 validated as in §7.3; `acquireTimeoutMs: 0` refused                                             | 11.1                                           |
| AC-19 | The injected handle is the adapter's `pg.Pool`, disposed by the library                                              | 14.1, 14.3, 15.3                               |
| AC-20 | Acquisition timed for the promise form, the callback form and `pool.query`                                           | 11.2, 15.3                                     |
| AC-21 | Every row of §8.3 classifies as stated; the excluded codes return `null`                                             | 11.3, 15.4                                     |
| AC-22 | An idle-connection error during a restart raises no unhandled error                                                  | 14.1, 15.4                                     |
| AC-23 | The health indicator is discovered, goes `down`, carries no message                                                  | 10.2, 15.5                                     |
| AC-24 | Metrics on the registry nest-core hands over, never on a default registry                                            | 10.3, 15.5                                     |
| AC-25 | The seven metrics with names, types, labels, buckets; every combination present                                      | 10.3, 10.4, 15.5                               |
| AC-26 | A scrape performs no I/O                                                                                             | 10.3                                           |
| AC-27 | Wiring the admin module never fails because of the server's state                                                    | 7.1, 16.2                                      |
| AC-28 | Every method of §10.3 with its parameters; every rule refused with its code                                          | 7.3, 7.4, 7.5, 7.6, 8.2, 8.3                   |
| AC-29 | `describeConfig()` returns bounds, capabilities, live state, server version; never rejects when down                 | 7.6, 16.2                                      |
| AC-30 | A rejected server-version read: `null`, the call not failed, never stored, counted; equals `postgres.server.version` | 7.6, 9.3, 13.3, 16.1, 16.2                     |
| AC-31 | `listDatasets` truncated on `limit + 1` items or `isScanTruncated`, only then; PostgreSQL reports `false`            | 7.4, 12.2, 16.1                                |
| AC-32 | The statements executed are exactly those of §11, asserted by text                                                   | 12.1, 12.2, 12.3, 12.4, 13.2, 13.3, 14.1, 16.5 |
| AC-33 | Each case of §14.1 and §14.2 against a real server                                                                   | 16.2                                           |
| AC-34 | An admin read succeeds while the application pool is fully held                                                      | 6.4, 16.5                                      |
| AC-35 | A read is cancelled by the server at `readTimeoutMs`                                                                 | 12.1, 16.5                                     |
| AC-36 | No text longer than the cap; a surrogate pair is never split                                                         | 8.1, 8.2                                       |
| AC-37 | Built-in and additional sensitive patterns withhold; nothing disables the check                                      | 8.1, 8.2, 16.4                                 |
| AC-38 | Every rule of `additionalSensitivePatterns`; the refused entry in no output                                          | 7.1, 17.1                                      |
| AC-39 | No pattern reaches a statement, a bind parameter or the server's log                                                 | 8.2, 16.5                                      |
| AC-40 | `hasPostgresConstant` verdicts and cut property; every case of §14.11                                                | 13.1, 13.2, 16.4                               |
| AC-41 | A text with a constant is withheld with its figures; PG 15 utility text withheld                                     | 13.2, 16.4                                     |
| AC-42 | Sessions keep rows with a `NULL` backend type, under `unknown` and in `total`                                        | 12.3, 16.2                                     |
| AC-43 | Hidden statements: `not_available`, or `ok` with `hasHiddenOperations`; one trip                                     | 8.2, 13.2, 16.2                                |
| AC-44 | A type modifier or a function-style cast is withheld as `possible_literal`                                           | 13.1, 13.2, 16.4                               |
| AC-45 | Every client address masked; masking precedes grouping                                                               | 7.5                                            |
| AC-46 | At most `clientAddressLimit + 1` addresses in one statement; both flags as §13.5                                     | 7.5, 12.3, 16.4                                |
| AC-47 | `adminAccess`; each condition of §11.7 makes `canWrite` true; unanswered is `null`                                   | 7.6, 12.4, 13.3, 16.3                          |
| AC-48 | `describeConfig()` carries no store name, host or role name                                                          | 7.6, 17.3                                      |
| AC-49 | Every case of §14.12                                                                                                 | 9.1, 9.2, 9.3, 16.5                            |
| AC-50 | The cache holds finished results only                                                                                | 9.3, 17.1                                      |
| AC-51 | `check:admin-readonly` and `check:sql-static` exist and fail on a planted violation                                  | 11.4, 13.2, 13.3, 13.4                         |
| AC-52 | The admin API passes under a role that cannot write; a planted write is refused                                      | 16.5                                           |
| AC-53 | `IDatabaseAdapter` and `IDatabaseAdminReader` exported exactly as in §6                                              | 2.3, 17.3                                      |
| AC-54 | `ADAPTER_CONFORMANCE_CASES` holds every case of §16.2; no test framework                                             | 6.2, 6.3, 6.4, 6.5                             |
| AC-55 | The PostgreSQL adapter passes every case on 15 and 19, pinned by digest                                              | 15.2                                           |
| AC-56 | `createFakeAdapter` passes every case that needs no server                                                           | 6.5                                            |
| AC-57 | The secrets test of §18.3 passes                                                                                     | 17.1                                           |
| AC-58 | No method accepts statement text, a filter, an identifier or a connection string                                     | 17.3                                           |
| AC-59 | No metric label from an open set                                                                                     | 10.3, 17.3                                     |
| AC-60 | Each threat T1–T19 has a test that fails without its mitigation                                                      | 17.2                                           |
| AC-61 | 100% coverage on four axes                                                                                           | 0.4, 18.5                                      |
| AC-62 | 100% mutation score                                                                                                  | 0.4, 0.6, 18.5                                 |
| AC-63 | No `any`, no suppression directive                                                                                   | 0.2, 0.6, 18.5                                 |
| AC-64 | Comments are timeless                                                                                                | 0.6, 18.5                                      |
| AC-65 | The README documents everything §26 lists                                                                            | 18.1                                           |
| AC-66 | `CHANGELOG.md` has the first release's entry                                                                         | 18.2                                           |
| AC-67 | §15 is still true of the contract as built                                                                           | 17.4                                           |

---

## Phase details

### P0 — scaffold-and-gates

- **Goal**: an empty package with six subpath entries builds, lints, type-checks, tests at 100%
  coverage, packs and passes every gate that can run without source, locally and in CI.
- **Scope**:
  - In: `package.json` (peers, engines, `packageManager`, `exports`, `files`,
    `sideEffects`, scripts), TypeScript, ESLint, Prettier, commit tooling, tsup ECMAScript-modules-only
    build, Jest (unit, coverage, e2e; started with the `--experimental-vm-modules` invocation of G15),
    Stryker, the scripts `check-size.mjs`,
    `check-core-driver-free.mjs` and `check-mutation-directives.mjs`, the CI workflows, the
    `pnpm verify` aggregate, the verification section of `CLAUDE.md`.
  - Out: any library behaviour; `check-sql-static.mjs` and `check-admin-readonly.mjs` (P11, which
    writes them with planted violations before the first statement constants arrive in P12); the
    API-surface gate and the dogfood smoke test (P18).
- **Definition of Done**:
  - [ ] `pnpm verify` passes on a clean clone with Node.js 26 and `pnpm@12.28.0`.
  - [ ] `pnpm build` emits `index.mjs` and `index.d.ts` for all six subpaths (12 files, no CommonJS
        file) and `pnpm check:exports` (profile `esm-only`) passes.
  - [ ] `pnpm check:core-driver-free` passes on the tree and fails on each planted violation.
  - [ ] CI runs the same gates on pull requests and exposes one aggregate check named
        `CI passed`; mutation runs on `main` after merge and weekly.
- **Context / preconditions**: the repository holds the specification and governance files only.
  The platform versions of §19 must be resolvable on the npm registry. The owner's answer to Q18
  (§25.1) is recorded under "Open questions of §25.1": ECMAScript modules only (G15).
- **Rules-of-phase**:
  1. Versions come from §19, not from the sibling library.
  2. The module format is the owner's answer to Q18 (§25.1): ECMAScript modules only. G15 gives the
     manifest and supersedes the specification's dual-build text (§3.2, §19.3).
  3. No `.gitkeep`; each subpath directory exists because its `index.ts` does.
  4. Every gate script ships with a test that plants a violation and sees it fail.
- **References**: Spec §3.1, §3.2, §18.1, §19, §21; `CLAUDE.md` § Verification; the sibling
  repository `bymaxone/nest-cache` for layout and gate names only.
- **Estimated size**: L
- **Tasks**: `docs/tasks/phase-00-scaffold-and-gates.md`

---

### P1 — shared-types-and-constants

- **Goal**: `./shared` exports every closed set, union type, read-model type, common result shape
  and the error-code catalog, and imports nothing.
- **Scope**:
  - In: the constants and types listed for `./shared` in §3.3, the §6.3–§6.5 contract types
    (G8), the six result shapes of §10.4 the Admin block names (G24), `DatabaseAdapterDescription`
    and the two pool option types they need (G8, G9), `DATABASE_ERROR_CODES` (G10), an
    export-surface test and an import-free proof.
  - Out: anything that needs NestJS; the core's and `./admin`'s re-exports (P2, P7); the admin
    parameter types (P7); the PostgreSQL section types (P13).
- **Definition of Done**:
  - [ ] Every `./shared` export of §3.3 exists with JSDoc on it and on every member.
  - [ ] A test proves `src/shared/` imports nothing outside itself.
  - [ ] The runtime export list of `./shared` equals the expected list, no more.
  - [ ] `pnpm verify` passes.
- **Context / preconditions**: P0 merged.
- **Rules-of-phase**:
  1. Closed sets are `as const` arrays with a derived union type.
  2. No engine-specific value appears except the engine names of `DATABASE_ENGINES`.
  3. Types are copied verbatim, JSDoc included, from §4.1 (the pool budget), §5.4, §6.2 (the two
     closed sets and `DatabaseAdapterDescription`), §6.3–§6.5, §10.4 and §12.3.
- **References**: Spec §3.3, §4.1, §5.4, §6.2, §6.3, §6.4, §6.5, §9.3, §10.4, §12.3.
- **Estimated size**: S
- **Tasks**: `docs/tasks/phase-01-shared-types-and-constants.md`

---

### P2 — core-contract-errors-and-fake-adapter

- **Goal**: the core's typed foundation exists — the exception with its catalog, the tokens and
  limits, the module option types, the adapter contract, `validatePoolOptions` — together with
  the fake adapter every later core test runs on.
- **Scope**:
  - In: `DatabaseException`, `DATABASE_ERROR_MESSAGES`, the internal status map and details
    allowlist (G7); the constants of §4.4; the option and event types of §4.1, §4.2, §9.3; the
    contract of §6.1, §6.2, §6.4, with the types `./shared` defines re-exported (G8);
    `validatePoolOptions` (§4.1, §15.1); `createFakeAdapter` (G4); the export lists of the core
    and `./testing` entries.
  - Out: the module, the registry, `DatabaseService`, the conformance cases.
- **Definition of Done**:
  - [ ] Every type of §6 is exported exactly as specified (AC-53).
  - [ ] `DatabaseException` serialises to `{ error: { code, message, details } }` with the status
        of §12.2 for every code.
  - [ ] `validatePoolOptions` applies every bound and default of §4.1 and refuses a non-default
        unsupported option, naming the option and never its value.
  - [ ] The fake adapter follows the lifecycle of §6.6 and every rule of §6.7 that applies to it.
  - [ ] `pnpm verify` passes.
- **Context / preconditions**: P1 merged.
- **Rules-of-phase**:
  1. `details` keys come from the allowlist of §12.1 only.
  2. Interfaces are copied from §6 with their JSDoc; nothing is added to the contract.
  3. The fake adapter imports the core by package specifier.
- **References**: Spec §4.1, §4.2, §4.4, §6.1, §6.2, §6.4, §6.6, §6.7, §12, §15.1, §16.2.
- **Estimated size**: L
- **Tasks**: `docs/tasks/phase-02-core-contract-errors-and-fake-adapter.md`

---

### P3 — core-registry-lifecycle-and-tally

- **Goal**: the core validates its options, opens every connection's pools while its providers
  are constructed, pings at boot, closes in reverse order within the deadline, absorbs a faulty
  event hook and keeps the tally.
- **Scope**:
  - In: `validateOptions` (§4.6), resolved defaults, the event hook wrapper, the tally and the
    adapter observer, the connection registry and its lifecycle (§2.3, §2.5, §6.6).
  - Out: `DatabaseService`, the module class, the interceptor.
- **Definition of Done**:
  - [ ] Every rule of §4.6 is refused with its code and `details.option`, never with a value.
  - [ ] Connections open in declaration order and close in reverse order; shutdown never rejects
        and reports `shutdown_timeout` with the destroyed count.
  - [ ] A hook that throws is absorbed and reported once as `hook_failed` on its next call.
  - [ ] The tally holds every member of every closed set from zero and refuses open values.
  - [ ] `pnpm verify` passes.
- **Context / preconditions**: P2 merged; the fake adapter is the only adapter used.
- **Rules-of-phase**:
  1. No unit test opens a socket.
  2. The registry never names an engine.
  3. A boot-ping failure follows G14.
- **References**: Spec §2.3, §2.5, §4.3, §4.6, §5.3, §5.4, §6.6, §9.3, §14.9.
- **Estimated size**: M
- **Tasks**: `docs/tasks/phase-03-core-registry-lifecycle-and-tally.md`

---

### P4 — database-service-and-module

- **Goal**: an application registers connections with `BymaxDatabaseModule`, injects
  `DatabaseService`, obtains a handle, pings, reads pool figures and the tally, and translates
  outages with `guard`.
- **Scope**:
  - In: the rule of §8.2 (cause-chain walk, classifiers, attribution), every method of §5.2, the
    module (§4.2, §4.4, `ConfigurableModuleBuilder`, `forRoot`, `forRootAsync` with factory,
    class and existing, `isGlobal` through `setExtras`), the lifecycle hooks, the core entry.
  - Out: the interceptor and its `APP_INTERCEPTOR` binding (P5).
- **Definition of Done**:
  - [ ] `DatabaseService` implements every method of §5.2 with the errors of §5.3 (AC-11, AC-12).
  - [ ] `forRoot` and `forRootAsync` (factory, class, existing) register one to eight
        connections on the fake adapter; the module is global by default.
  - [ ] Pools close at `OnApplicationShutdown`, after the HTTP server of a Nest test application.
  - [ ] The `unavailable` event is emitted once per translation.
  - [ ] `pnpm verify` passes.
- **Context / preconditions**: P3 merged.
- **Rules-of-phase**:
  1. Explicit `@Inject(TOKEN)` on every constructor parameter; no `Scope.REQUEST`.
  2. A non-outage error leaves the library by identity.
  3. `DatabaseService` exposes no query method.
- **References**: Spec §2.3, §4.2, §4.4, §4.5, §5, §8.2, §8.4, §9.3, §14.5, §14.9.
- **Estimated size**: L
- **Tasks**: `docs/tasks/phase-04-database-service-and-module.md`

---

### P5 — outage-interceptor

- **Goal**: every route handler of an application that registered nothing answers 503
  `database.unavailable` when its database work fails with an outage, and every other error
  passes through by identity.
- **Scope**:
  - In: `DatabaseOutageInterceptor`, the factory under `APP_INTERCEPTOR` with its pass-through,
    the HTTP integration of §14.13 on the fake adapter.
  - Out: the end-to-end proof through `@bymax-one/nest-core`'s envelope (P15).
- **Definition of Done**:
  - [ ] Every row of the table of §8.5 behaves as stated, with identity assertions (AC-14).
  - [ ] `isOutageTranslationEnabled: false` makes the global interceptor a pass-through while
        `guard` still translates (AC-16).
  - [ ] An HTTP request against a Nest test application answers 503 with
        `{ error: { code: 'database.unavailable', … } }` and no host.
  - [ ] `rxjs` is imported only under `src/server/outage/`.
  - [ ] `pnpm verify` passes.
- **Context / preconditions**: P4 merged.
- **Rules-of-phase**:
  1. The interceptor never renders a response and the library ships no exception filter.
  2. The class reads no option; the module chooses what it binds.
  3. One `unavailable` event per translated error, whether `guard` or the interceptor made it.
- **References**: Spec §8.4, §8.5, §14.13, §24.3, D27.
- **Estimated size**: M
- **Tasks**: `docs/tasks/phase-05-outage-interceptor.md`

---

### P6 — conformance-kit

- **Goal**: `./testing` exports `ADAPTER_CONFORMANCE_CASES` with every case of §16.2, written
  against the contract and proved on the fake adapter before any real adapter exists.
- **Scope**:
  - In: the harness and case types, every case group of §16.2 (lifecycle, pool, outage,
    capabilities, admin budget, admin reads, read-only, secrets, sections), the fake harness run
    and its two classification lists (G6), the `./testing` entry.
  - Out: a real-server harness (P15).
- **Definition of Done**:
  - [ ] `ADAPTER_CONFORMANCE_CASES` holds every case of §16.2, in a fixed order, with stable ids
        (AC-54).
  - [ ] The kit imports no test framework and no container library; it asserts with
        `node:assert`.
  - [ ] Every case that needs no server passes on the fake adapter, and every case id is
        classified (AC-56).
  - [ ] `pnpm verify` passes.
- **Context / preconditions**: P2 merged.
- **Rules-of-phase**:
  1. A case asserts the contract, never a PostgreSQL detail.
  2. A case whose capability is absent asserts the refusal instead of skipping.
  3. A case that cannot be expressed through the harness follows G5.
- **References**: Spec §6, §15.8, §16.1, §16.2, §16.3, D17.
- **Estimated size**: L
- **Tasks**: `docs/tasks/phase-06-conformance-kit.md`

---

### P7 — admin-module-and-common-reads

- **Goal**: `./admin` wires, validates its options, and answers the in-memory methods, store
  size, datasets, sessions with masked client groups, and `describeConfig`, on the fake adapter.
- **Scope**:
  - In: `BymaxDatabaseAdminModule`, every option of §10.2 with its bounds, the constants of
    §3.3, the parameter types of §10.3 and the result shapes of §10.4 re-exported from `./shared`
    (G24), the read pipeline of §10.5 steps 1–3, 7 and 9,
    client-address masking and grouping (§13.5), `describeConfig` (G13).
  - Out: text cap and sensitive patterns, slow operations and sections (P8); the cache (P9).
- **Definition of Done**:
  - [ ] Every option rule of §10.2 is refused with `database.invalid_options`, naming the path and
        never the value; the resolved options are frozen.
  - [ ] Every parameter rule of §10.3 on the methods this phase delivers (`connection`, `signal`,
        `shouldBypassCache`, and `limit` and `sortBy` of `listDatasets`) and every case of §14.10
        that needs no server and names no section hold on those methods.
  - [ ] Every address leaves the service masked, masking precedes grouping, and both flags follow
        §13.5.
  - [ ] Every read ends in exactly one `recordAdminRead` call.
  - [ ] `listDatasets` reports `isTruncated` on an extra item or on `isScanTruncated`, and
        `describeConfig()` takes `serverVersion` from `readServerVersion` with the outcomes of
        §10.4 (AC-30, AC-31).
  - [ ] `pnpm verify` passes.
- **Context / preconditions**: P4 merged.
- **Rules-of-phase**:
  1. No parameter is coerced; an unknown property is refused.
  2. The service holds no counter and imports no metrics client.
  3. Raw addresses never leave the method call that read them.
- **References**: Spec §10.1, §10.2, §10.3, §10.4, §10.5, §13.5, §13.6, §14.2, §14.4, §14.10.
- **Estimated size**: L
- **Tasks**: `docs/tasks/phase-07-admin-module-and-common-reads.md`

---

### P8 — admin-text-rules-slow-operations-and-sections

- **Goal**: `listSlowOperations` returns capped text that passed the adapter's constant check and
  the sensitive patterns, says when the source hid operations, and engine sections are read
  through typed keys.
- **Scope**:
  - In: the UTF-16 cap, the sensitive-pattern matcher, `listSlowOperations` (§10.5 steps 4–5,
    G2), `engineSectionKey`, `resolveEngineSection`, `getEngineSection` (G12), the `./admin`
    entry and its type tests.
  - Out: the cache (P9); the PostgreSQL constant check (P13).
- **Definition of Done**:
  - [ ] No text longer than `statementTextMaxLength` leaves the service; a surrogate pair is never
        split (AC-36).
  - [ ] Built-in and additional patterns withhold with `sensitive_pattern`, in any case; the row
        keeps its figures; the service never restores a text the adapter withheld.
  - [ ] `hasHiddenOperations` reaches the result as the adapter reported it (AC-43).
  - [ ] An undeclared section id is refused with `database.unknown_section` and never parsed.
  - [ ] The parameter rules of §10.3 and the cases of §14.10 that need no server hold on
        `listSlowOperations` and on sections (AC-28).
  - [ ] `pnpm verify` passes, including the type tests of `getEngineSection`.
- **Context / preconditions**: P7 merged.
- **Rules-of-phase**:
  1. A pattern is a literal substring, never a regular expression, never sent to a server.
  2. Withholding removes a text, never a row.
  3. Rule order of §13.4: the adapter's reason decides before the service's.
- **References**: Spec §6.5, §10.2, §10.3, §10.5, §10.6, §13.4, §14.11.
- **Estimated size**: M
- **Tasks**: `docs/tasks/phase-08-admin-text-rules-slow-operations-and-sections.md`

---

### P9 — admin-result-cache

- **Goal**: identical admin reads within `cacheTtlMs` cost the server one read, identical reads
  in flight share one, rejections are never stored, and every result says where it came from.
- **Scope**:
  - In: the cache of §10.8 and every case of §14.12, its wiring into every server read and the
    live members of `describeConfig` (one entry, never one per live read), emptying at shutdown,
    cache-hit counting.
  - Out: any shared or persistent store (§20).
- **Definition of Done**:
  - [ ] Every case of §14.12 holds against a fake clock, with no timer left pending (AC-49).
  - [ ] The live reads of `describeConfig` are stored only as its one entry, so a result whose
        admin-access or server-version read was rejected leaves nothing stored (§10.8).
  - [ ] What the cache holds is the finished result: masked, capped, withheld (AC-50).
  - [ ] A read answered from the cache or by joining is recorded with `isCached: true`.
  - [ ] `pnpm verify` passes.
- **Context / preconditions**: P8 merged.
- **Rules-of-phase**:
  1. The cache starts no timer.
  2. A rejection of any kind is never stored.
  3. A cached value is deeply frozen and shared; each caller receives its own envelope.
- **References**: Spec §10.2, §10.4, §10.5, §10.8, §14.12, §13.2 (T16, T17), D31.
- **Estimated size**: M
- **Tasks**: `docs/tasks/phase-09-admin-result-cache.md`

---

### P10 — observability

- **Goal**: `./observability` publishes readiness and the seven pool metrics through the
  contracts of `@bymax-one/nest-core` `^1.8.0` and `@prometheus-io/client` `^0.16.1`, with a scrape
  that performs no I/O.
- **Scope**:
  - In: the verification of the consumed contracts (U18), `DatabaseHealthIndicator`,
    `DatabasePoolMetrics`, the metric name constants, `DATABASE_LOG_EVENTS` (G3), the entry.
  - Out: the end-to-end scrape against a real database (P15).
- **Definition of Done**:
  - [ ] The indicator is discovered by nest-core's health module, is `down` when a required
        connection fails, and its details carry no message (AC-23).
  - [ ] The seven metrics register on the registry the contributor contract hands over, with the
        names, types, labels and buckets of §9.2, and a sample for every combination (AC-24,
        AC-25).
  - [ ] A scrape reads only `poolSnapshot()` and `tallySnapshot()` (AC-26).
  - [ ] `pnpm verify` passes; `@bymax-one/nest-core` and `@prometheus-io/client` are imported only
        under `src/observability/`.
- **Context / preconditions**: P4 merged; `@bymax-one/nest-core@1.8.0` and
  `@prometheus-io/client@0.16.1` resolvable on npm.
- **Rules-of-phase**:
  1. Every label value is a member of a closed set.
  2. No collector is registered on a global default registry.
  3. The consumed APIs are read from their shipped typings, never written from memory.
- **References**: Spec §9, §19.2, D25, D26, D37, U18.
- **Estimated size**: M
- **Tasks**: `docs/tasks/phase-10-observability.md`

---

### P11 — postgres-options-pools-and-classifier

- **Goal**: the PostgreSQL adapter's options validate as §7.3 states, its instrumented pool times
  every acquisition, its classifier maps exactly the errors of §8.3, and the two statement gates
  exist.
- **Scope**:
  - In: `PostgresAdapterOptions`, `PostgresAdminOptions`, validation, the mapping onto `pg`,
    `parsePoolParametersFromUrl`, the hand-written `pg` double, the `Pool` subclass, the
    classifier, `check-sql-static.mjs` and `check-admin-readonly.mjs` with planted violations.
  - Out: statements and readers (P12, P13); the factory and providers (P14).
- **Definition of Done**:
  - [ ] Every option of §7.2 is validated as in §7.3 and `acquireTimeoutMs: 0` is refused (AC-18).
  - [ ] Acquisition is timed for the promise form, the callback form and `pool.query` on the
        double (AC-20).
  - [ ] Every row of §8.3 has a match test and a near-miss test; every excluded code returns
        `null` (AC-21).
  - [ ] `pnpm check:sql-static` and `pnpm check:admin-readonly` run in `pnpm verify` and fail on a
        planted violation (AC-51).
  - [ ] `pnpm check:sql-static` accepts, as the text of a query call, a module-level constant, an
        element of a frozen map whose every value it verifies to be such a constant (a sort key
        selecting among constants, §11.3, §13.2 T1), and the audited completion of either, and
        nothing else.
- **Context / preconditions**: P2 merged; `pg@8.23.0` resolvable on npm.
- **Rules-of-phase**:
  1. `pg` is imported only under `src/postgres/`.
  2. A message is matched by equality, never by substring.
  3. No private driver field is read.
- **References**: Spec §7.2, §7.3, §7.5, §8.3, §10.7, §11.3, §13.2, §15.2, §18.1, §18.2, §23.1 (R4,
  R5).
- **Estimated size**: L
- **Tasks**: `docs/tasks/phase-11-postgres-options-pools-and-classifier.md`

---

### P12 — postgres-reader-common-reads

- **Goal**: the PostgreSQL reader runs every common read but slow operations inside the read-only
  envelope, on the admin pool, bounded in rows, time and connections.
- **Scope**:
  - In: the statement constants of §11.1–§11.4 and §11.7, the envelope executor (§11.1), the
    exact 64-bit conversion (§6.5), `readStoreSize`, `readDatasets`, `readSessions`,
    `readAdminAccess` with the scan limit and the folding into `AdminAccess`.
  - Out: slow operations, the constant check and sections (P13); the factory (P14).
- **Definition of Done**:
  - [ ] Every statement is a module-level constant asserted by text in a unit test (AC-32).
  - [ ] The envelope sets the three limits transaction-locally, rolls back on error, and
        destroys the connection on a deadline, an abort or a failed rollback.
  - [ ] `readAdminAccess` follows the scan table of §11.7 and the three outcomes of `canWrite`.
  - [ ] The session read keeps the rows whose backend type is `NULL` and counts them under
        `unknown` and in `total` (AC-42).
  - [ ] `pnpm verify` passes, including both statement gates.
- **Context / preconditions**: P11 and P6 merged.
- **Rules-of-phase**:
  1. Every caller value is a bind parameter; sort keys select among constants.
  2. `pg_stat_activity.query` is never selected.
  3. A figure the server did not report is `null`, never `0`.
- **References**: Spec §6.4, §6.5, §11.1, §11.2, §11.3, §11.4, §11.7, §14.2, §14.3, §14.8, §25.3
  (U25).
- **Estimated size**: L
- **Tasks**: `docs/tasks/phase-12-postgres-reader-common-reads.md`

---

### P13 — postgres-constant-check-slow-operations-and-sections

- **Goal**: slow operations are read from `pg_stat_statements` with the one audited completion and
  every text proved free of constants, the four PostgreSQL sections are readable, and the server
  version is read by the statement of §11.8.
- **Scope**:
  - In: `hasPostgresConstant` with its tables (§11.5, §18.2), `readSlowOperationSource`,
    `readSlowOperations`, the remedy codes, the four sections with their types and
    `POSTGRES_SECTIONS`, `readServerVersion` (§11.8), the gates' literal allowlist over every
    statement of §11.
  - Out: the factory and providers (P14).
- **Definition of Done**:
  - [ ] `hasPostgresConstant` gives the verdict of §11.5 for every construct and satisfies the cut
        property; a type modifier is withheld like any other digit (AC-40, AC-44).
  - [ ] Every row of the failure mapping of §11.5 resolves as stated, hidden entries counted
        by the ranking statement; a withheld row keeps its figures (AC-41, AC-43).
  - [ ] Each section returns the shape of §11.6 and nothing that names a host, an address, a path
        or a role.
  - [ ] Both statement gates pass on every statement of §11 and fail on a planted violation.
- **Context / preconditions**: P12 and P8 merged (`engineSectionKey` is imported from the
  `./admin` entry, G53).
- **Rules-of-phase**:
  1. The schema completion of §11.5 is the only statement text completed at run time.
  2. The constant check is pure, linear, has no switch and errs toward withholding.
  3. A section repeats no common read and carries no raw address or operation text.
- **References**: Spec §6.7, §10.6, §10.7, §11.5, §11.6, §11.7, §11.8, §13.4, §14.3, §14.11, §17.4,
  §18.2.
- **Estimated size**: L
- **Tasks**: `docs/tasks/phase-13-postgres-constant-check-slow-operations-and-sections.md`

---

### P14 — postgres-adapter-and-providers

- **Goal**: `postgresAdapter({...})` returns a complete `IDatabaseAdapter<Pool>` and an
  application injects the `pg.Pool` by a typed token.
- **Scope**:
  - In: the factory, lazy driver import with `database.driver_missing`, `open`, `handle`, `ping`
    (§7.6), `poolSnapshot`, `describe` (§14.7), `close`, the capabilities of §7.7, the assembled
    reader, `getPostgresPoolToken`, `providePostgresPool`, `InjectPostgresPool`, the `./postgres`
    entry.
  - Out: any real server (P15).
- **Definition of Done**:
  - [ ] The adapter follows §6.6 and every rule of §6.7 on the double.
  - [ ] `describe()` carries no host, port, user, password, connection string or TLS key.
  - [ ] `providePostgresPool` resolves the adapter's own pool and refuses a connection of another
        engine at boot (AC-19).
  - [ ] `pnpm verify` passes.
- **Context / preconditions**: P13 and P4 merged.
- **Rules-of-phase**:
  1. `pg` is loaded when `open` runs, never at module load.
  2. `close` never rejects and absorbs a pool the application already ended.
  3. The library never sets `rejectUnauthorized: false`.
- **References**: Spec §6.1, §6.6, §6.7, §7.1, §7.4, §7.6, §7.7, §14.5, §14.7, §14.9, §19.2.
- **Estimated size**: M
- **Tasks**: `docs/tasks/phase-14-postgres-adapter-and-providers.md`

---

### P15 — e2e-postgres-conformance-and-core

- **Goal**: against real PostgreSQL 15 and 19 containers pinned by digest, the adapter passes the
  conformance kit, the pool lifecycle and the outage reasons hold for real, and the automatic
  translation and the metrics work through the real `@bymax-one/nest-core` modules.
- **Scope**:
  - In: the container images pinned by digest, the PostgreSQL harness, the conformance loop on
    both versions, the double-against-driver check, pool lifecycle, module, acquisition timing,
    every outage reason a container can produce (a standby included), translation through the
    envelope, the readiness probe and a scrape.
  - Out: the admin end-to-end suites (P16).
- **Definition of Done**:
  - [ ] Every conformance case passes on 15 and 19 (AC-55).
  - [ ] Each reason of §8.3 a container can produce is produced and classified, and each driver
        message constant matches the real driver (U3, R4).
  - [ ] A route with no `guard` answers 503 `database.unavailable` inside nest-core's envelope,
        with no `details`, and the sink receives the driver error on `cause` (AC-15).
  - [ ] `pnpm test:e2e` joins the gates and passes in CI.
- **Context / preconditions**: P14, P5 and P10 merged; Docker available.
- **Rules-of-phase**:
  1. Every image is pinned by digest in one place.
  2. One suite at a time; containers are stopped even when a test fails.
  3. A fact the suite establishes is written in the pull request with its evidence.
- **References**: Spec §8.3, §8.5, §9, §14.5, §16.2, §18.2, §18.4, §19.3, §23.1, §25.3.
- **Estimated size**: L
- **Tasks**: `docs/tasks/phase-15-e2e-postgres-conformance-and-core.md`

---

### P16 — e2e-admin-reads

- **Goal**: every admin read, every unavailable state, the admin-access checks, the text rules,
  the client bounds, the cache, the budgets and the read-only guarantee hold against a real
  server, directly and through PgBouncer in transaction mode.
- **Scope**:
  - In: the admin suites of §18.4, the unconfirmed facts U1, U2, U7–U9, U14–U16, U19–U22,
    U24–U26.
  - Out: the secrets test and the threat matrix (P17).
- **Definition of Done**:
  - [ ] Each case of §14.1 and §14.2 produces its outcome against a real server (AC-33); a role
        without `pg_monitor` sees another role's session under `unknown` and its statements as
        hidden (AC-42, AC-43).
  - [ ] One role per condition of §11.7 reports its member `true`; the monitoring role reports
        every member `false`; a cut scan reports `null` (AC-47).
  - [ ] The whole admin API passes under a role that cannot write and a planted write is refused
        with `25006` (AC-52).
  - [ ] With statement logging on, the server's log shows only the constant texts of §11.
- **Context / preconditions**: P15 and P9 merged; Docker available.
- **Rules-of-phase**:
  1. Each finding about an unconfirmed fact is recorded in the pull request.
  2. No test relaxes a bound to pass.
  3. The suite measures and reports the share of withheld texts (R11).
- **References**: Spec §11, §13.5, §14.1, §14.2, §14.8, §14.10, §14.11, §14.12, §17, §18.4, §25.3.
- **Estimated size**: L
- **Tasks**: `docs/tasks/phase-16-e2e-admin-reads.md`

---

### P17 — security-hardening

- **Goal**: the secrets test passes, each threat of §13.2 has a test that fails without its
  mitigation, the public surface matches §3.3 exactly, and §15 is still true.
- **Scope**:
  - In: §18.3 across every subpath, the threat matrix T1–T19, the export and JSDoc audit, the
    "no free-form parameter" and "closed labels" audits, the §15 review.
  - Out: documentation (P18).
- **Definition of Done**:
  - [ ] The secrets test passes, including the cache, metrics and health details (AC-57).
  - [ ] A matrix names the test for each of T1–T19 and each test fails when its mitigation is
        removed (AC-60).
  - [ ] Each subpath's runtime export list equals §3.3 and every export carries JSDoc (AC-05).
  - [ ] The §15 review finds no member of the contract that only PostgreSQL can implement
        (AC-67).
- **Context / preconditions**: P16 merged.
- **Rules-of-phase**:
  1. A finding is fixed in this phase only when it is a confirmed defect of the first version.
  2. A planted mutation of a mitigation is reverted in the same test run, never committed.
- **References**: Spec §13, §15, §16.4, §18.3, §26.
- **Estimated size**: M
- **Tasks**: `docs/tasks/phase-17-security-hardening.md`

---

### P18 — docs-and-release

- **Goal**: the repository documents what was built, the API surface is frozen by a gate, the
  packed tarball loads by `import` and by `require()`, and every item of §26 is ticked against evidence,
  ready for the owner to tag `0.1.0`.
- **Scope**:
  - In: the README, `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md`, the API-surface
    gate and its baseline (G11), the dogfood smoke test, the final size budgets, the release
    workflow (tag on `main`, provenance through OIDC), the §26 audit and the readings still open.
  - Out: creating the tag or publishing; that is the owner's act.
- **Definition of Done**:
  - [ ] The README covers every item §26 lists (AC-65) and `CHANGELOG.md` has the first entry
        (AC-66).
  - [ ] `pnpm check:api` and `pnpm smoke` join the gates and pass.
  - [ ] The release workflow passes a dry run with provenance and no long-lived token.
  - [ ] Every §26 item is ticked with its evidence, and each reading (G1–G60 and the phase-local
        readings R4-a, R7-a to R7-f and R9-a) is either confirmed by the owner or listed as open.
- **Context / preconditions**: P17 merged.
- **Rules-of-phase**:
  1. The README and the CHANGELOG ship in the package: write them as a release would.
  2. No tag and no publish from the chain.
- **References**: Spec §1.4, §17, §19, §20, §21, §23.2, §26.
- **Estimated size**: M
- **Tasks**: `docs/tasks/phase-18-docs-and-release.md`

---

## Update protocol

When a phase moves status:

1. Edit the row in the **Phase dashboard** table — status emoji, progress (`done/total` tasks)
   and last-updated date.
2. Update the **Overall progress** counter and percentage, and the **Tasks done** counter.
3. Update the **Active phase** and **Blocked** lines at the top.
4. Mirror the same row in `docs/tasks/README.md`.
5. If the phase is ✅ Done, confirm every bullet of its Definition of Done against `git` and CI,
   then append a one-line entry to the **Completion log** below; any unmet bullet makes it
   🟡 Partial instead.
6. If a downstream phase becomes unblocked, leave it 📋 ToDo until work on it starts.
7. Leave the commit to the user — suggested message when they ask:
   `chore(roadmap): nest-database phase <N> → <status>`. Commands that run this protocol never
   commit on their own.

---

## Completion log

> Append-only. One line per phase completion.

<!-- entries will be added as phases complete -->

---

## Sign-off

The owner approved this roadmap in advance on 2026-12-12. Execution starts at P0, from the task
file each phase names, once the owner's answer to Q18 is recorded under "Open questions of §25.1"
(G15).
