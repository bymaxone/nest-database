# AGENTS.md — @bymax-one/nest-database

> Architecture and working agreement for agents and human contributors. The dense quick rules
> live in [CLAUDE.md](./CLAUDE.md); the authoritative design lives in
> [docs/technical_specification.md](./docs/technical_specification.md). The package is
> published on npm at version `0.1.0`.

## Table of Contents

1. Project Overview
2. Architecture
3. Backend Patterns
4. Security Specification
5. Testing Strategy
6. Build and Publish
7. Common Pitfalls
8. Pre-Task Checklist
9. Guidelines Reference

Plus [Code Review Rules](#code-review-rules) — unnumbered, because its shared half is
replaced wholesale by the `agents-sync` workflow and the heading has to read the same in
every Bymax repository.

## 1. Project Overview

`@bymax-one/nest-database` owns database connectivity for a NestJS application: validated
options, the lifecycle of the connection pools, one typed outage error applied to every route
handler, a readiness indicator,
pool metrics, and a bounded read-only admin service over server statistics. It is ORM-agnostic
(the application receives the driver's native handle) and engine-neutral (everything that knows
a driver lives in an adapter). PostgreSQL is the first adapter; MongoDB and MySQL are planned.
It reads no environment variable; everything comes through DI. Public, MIT,
zero-runtime-dependency package on the platform line of `@bymax-one/nest-core` 1.8: Node.js 26,
NestJS 12 and, for `./observability`, `@prometheus-io/client` 0.16 (`prom-client` is not
supported).

## 2. Architecture

- **Subpaths (6):** `.` (core), `./admin`, `./observability`, `./postgres`, `./testing`,
  `./shared`. `./mongodb` and `./mysql` are reserved.
- **Two layers:** the core defines the adapter contract (`IDatabaseAdapter`,
  `IDatabaseAdminReader`) and never imports a driver; an adapter implements the contract for one
  engine and is the only code that imports that engine's driver.
- **Dynamic module:** `BymaxDatabaseModule.forRoot()` / `forRootAsync()` built on
  `ConfigurableModuleBuilder`, global by default via `setExtras`.
- **Connections:** one to eight named connections, fixed at registration; each has an
  application pool and a separate, small admin pool.
- **Core units:** the connection registry and lifecycle, `DatabaseService` with its tally, the
  outage translation and its global interceptor, `DatabaseAdminService` (validation, bounds,
  masking, text cap, sensitive patterns, deadline, result cache).

## 3. Backend Patterns

- `Symbol` injection tokens; **explicit `@Inject(TOKEN)`** on every provider and factory
  `inject: []`.
- Singletons only — no `Scope.REQUEST`. Pools are built while the module's providers are
  constructed, checked at `OnModuleInit` and closed at `OnApplicationShutdown`, after the HTTP
  server.
- Errors via `DatabaseException` + `DATABASE_ERROR_CODES` (namespaced `database.*`,
  append-only).
- "Not supported" and "not available" are result states of an admin read, not exceptions.
- Capabilities are static: describing them needs no connection and cannot fail.
- No embedded logger: diagnostics go through the `events.onEvent` callback.
- Outage translation is automatic for route handlers: the core binds
  its interceptor under `APP_INTERCEPTOR`. It rethrows and never renders a response;
  the library ships no exception filter. `guard()` covers code outside interceptors.

## 4. Security Specification

- **No query crosses in.** No SQL, command, filter, identifier or connection string from a
  caller. Statements are module-level constants; the one exception is the audited completion
  the specification names for an adapter.
- **Read-only admin**, proved three ways: a build gate over every statement, a read-only
  transaction on the server, an end-to-end run under an account that cannot write.
- **Bounded reads:** row limit, server-side time limit, client deadline, separate pool.
- **No secret in any output;** a sentinel test proves it.
- **Statement text proved free of constants, capped;** the adapter's deterministic check
  decides, never the server's normalisation alone. Sensitive patterns are extensible and cannot
  be disabled. Masked client addresses.
- **The admin cache** holds finished results only, bounded in time and entries, never a
  rejection.
- **Operator-only:** admin reads are platform-wide; the library knows no tenant.
- Full analysis: specification §13.

## 5. Testing Strategy

- **100% coverage** on statements, branches, functions and lines; **100% mutation score**
  (Stryker, `break: 100`, `ignoreStatic: false`).
- Unit tests use the fake adapter; end-to-end tests use real containers pinned by digest, on the
  oldest and the newest supported server version.
- Every adapter runs `ADAPTER_CONFORMANCE_CASES` from `./testing`.
- Full strategy: specification §18.

Commands (the scripts of `package.json` are the truth):

- `pnpm verify` is the single local gate and CI runs the same command.
- `pnpm test:e2e` runs the end-to-end suites and needs Docker.
- `pnpm mutation` is Stryker, incremental; `pnpm mutation:full` discards the incremental file.
- `pnpm check:threats` proves each threat has a test that fails once its mitigation is removed.
- Jest and Stryker start Node with `--experimental-vm-modules`; the package scripts do this.

## 6. Build and Publish

- ECMAScript modules only (`index.mjs` and `index.d.ts`) for every subpath; Node.js 26 `require()`
  loads the same file. `sideEffects: false`, peers always external.
- `README.md` and `CHANGELOG.md` ship in the package: once published, a correction to either is
  a patch release.
- Publishing uses provenance through OIDC trusted publishing; no long-lived token.
- A release is a tag on `main`: the release workflow runs the full gate set and publishes. The
  tag is the owner's act, and the `publish` job waits for the owner's approval in the
  `npm-publish` environment.
- `pnpm release` publishes from the working tree; `prepublishOnly` runs `pnpm verify` and
  `pnpm check:threats` first. From a developer machine it needs `--provenance=false`, because
  provenance is generated only on a CI runner. Never add `--dry-run` to it: npm passes the flag to
  the gates, and those that pack or install write nothing and fail. Rehearse with
  `npm publish --dry-run --ignore-scripts --provenance=false` after the gates.

## 7. Common Pitfalls

- **Naming something after PostgreSQL in the core.** `table`, `schema`, `statement`, `vacuum`
  and `SQLSTATE` belong to the adapter. The core says dataset, namespace, operation.
- **Returning `0` for a figure the engine did not report.** It is `null`, or the read is
  `not_supported`.
- **Reading a driver's private field** to obtain a pool count. Derive it from documented events
  or report `null`.
- **Matching a driver's error by substring.** Match a code, a class, a name or a whole message.
- **Setting a session-level parameter** in an admin read. It leaks across clients behind a
  transaction-mode pooler; settings are transaction-local.
- **Writing a database fact from memory.** Take it from the official documentation of the
  version it applies to and link it.
- **Copying a comment, a path or a name from a consuming application** into this public
  repository. Describe it as "a consuming application".

## 8. Pre-Task Checklist

- Read the sections of the specification the change touches.
- If the change alters the common read model or the contract, re-check §15 (the mapping onto
  MongoDB and MySQL) and update it in the same pull request.
- If the change adds a statement, it is a constant, it is read-only, it has a row limit, and
  §11 shows its exact text.
- If the change adds an output field, the sentinel test covers it.

## 9. Guidelines Reference

- `docs/technical_specification.md` — the API, the adapter contract, the exact SQL, the error
  catalog, the planned adapters, the open questions.

## Code Review Rules

<!-- shared:begin -->
<!-- shared:end -->

### Where this repository narrows a shared rule

The block above holds across every Bymax repository and is filled by the `agents-sync`
workflow. What follows is the sharper form some rules take here.

- **A statement outside a module-level constant is a blocker**, whatever its content. The one
  exception is the audited completion the specification names for an adapter, where a value that
  is not a caller's completes a constant.
- **A parameter typed `string` on an admin method is a blocker** unless it is a connection name
  or a section id, both compared against a closed set and never interpolated.
- **An engine's word in the core is a blocker** (see Common Pitfalls).
- **A new output field without a line in the sentinel test is a blocker.**
- **A database fact without a source in the pull request description is a blocker** for a change
  to the specification.
