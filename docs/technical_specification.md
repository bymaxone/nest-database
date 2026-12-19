# @bymax-one/nest-database — Complete Technical Specification

> **Version:** 0.1.0 (specification)
> **Status:** 📝 Draft — the owner's answers to the open questions are part of the design (§25.2). No source code exists and nothing is published.
> **Type:** Public npm package (`@bymax-one/nest-database`)
> **Owner:** Bymax One
> **Related:** [`@bymax-one/nest-cache`](https://github.com/bymaxone/nest-cache) (the sibling this library is modelled on), [`@bymax-one/nest-core`](https://github.com/bymaxone/nest-core) (health and metrics contracts)

---

## 0. Reading Guide and Decisions Taken

This document is the design of a library that does not exist yet. Three kinds of statement appear in
it and they are worded differently on purpose:

- **Normative** statements use "must", "is" and "returns". They are the contract the implementation
  is held to.
- **Verified facts** about an engine or a driver carry the source they were read from (Appendix C).
  A fact that could not be confirmed in official documentation is marked **UNVERIFIED** where it
  appears and is listed again in §25.3.
- **Decisions** are marked **DECISION** and collected in §25.2 with the alternative that was not
  chosen. D1 to D20 were taken in place of a question and the owner may overturn any of them in
  review; D21 to D37 are the owner's own answers to the questions this document asked.

The decisions with the widest effect:

1. **The core is engine-neutral and depends on no driver.** PostgreSQL is the only adapter in the
   first version. MongoDB and MySQL are planned, validated on paper in §15, and out of scope.
2. **One package, one subpath per adapter**, each with its driver as an optional peer dependency.
   A consumer installs only the driver it uses.
3. **Several named connections may be registered** in one application; every service addresses a
   connection by name and `'default'` is the name used when none is given.
4. **The admin surface is a service, not a route.** The application mounts a thin controller behind
   its own guard.
5. **A read an engine cannot answer returns a typed "not supported"**, never a fabricated value.
6. **The platform line is NestJS 12, Node.js 26 and `@prometheus-io/client`**, the line
   `@bymax-one/nest-core` and `@bymax-one/nest-config` publish on (§19).
7. **Outage translation is automatic**: a global interceptor turns a driver's "unreachable" error
   into `database.unavailable` for every route handler, with nothing to wire (§8.5).
8. **Operation text is returned only when it is proved free of constants.** The server's
   normalisation is not taken on trust; a text that still shows a literal is withheld (§13.4).

---

## Table of Contents

0. [Reading Guide and Decisions Taken](#0-reading-guide-and-decisions-taken)
1. [Vision and Value Proposition](#1-vision-and-value-proposition)
2. [Architecture](#2-architecture)
3. [Package Structure](#3-package-structure)
4. [Configuration API](#4-configuration-api)
5. [Main Service — `DatabaseService`](#5-main-service--databaseservice)
6. [The Adapter Contract](#6-the-adapter-contract)
7. [The PostgreSQL Adapter (`./postgres`)](#7-the-postgresql-adapter-postgres)
8. [Outage Translation](#8-outage-translation)
9. [Observability (`./observability`)](#9-observability-observability)
10. [The `./admin` Subpath](#10-the-admin-subpath)
11. [PostgreSQL Admin Reads — the Exact SQL](#11-postgresql-admin-reads--the-exact-sql)
12. [Error Code Catalog](#12-error-code-catalog)
13. [Security Model and Threat Analysis](#13-security-model-and-threat-analysis)
14. [Behaviour and Edge Cases](#14-behaviour-and-edge-cases)
15. [Planned Adapters — the Contract Validated Against MongoDB and MySQL](#15-planned-adapters--the-contract-validated-against-mongodb-and-mysql)
16. [Writing a New Adapter](#16-writing-a-new-adapter)
17. [Setup Guide (PostgreSQL)](#17-setup-guide-postgresql)
18. [Testing Strategy and Quality Gates](#18-testing-strategy-and-quality-gates)
19. [Dependencies and Compatibility](#19-dependencies-and-compatibility)
20. [What is NOT in the Package](#20-what-is-not-in-the-package)
21. [Versioning and Release](#21-versioning-and-release)
22. [Delivery Order](#22-delivery-order)
23. [Risks and Known Limitations](#23-risks-and-known-limitations)
24. [Example Integration](#24-example-integration)
25. [Open Questions and Decisions for the Owner](#25-open-questions-and-decisions-for-the-owner)
26. [Acceptance Criteria](#26-acceptance-criteria)

Appendices: [A — Glossary](#appendix-a--glossary) · [B — Architectural Decisions](#appendix-b--architectural-decisions-adrs) · [C — References](#appendix-c--references)

---

## 1. Vision and Value Proposition

### 1.1 What it is

`@bymax-one/nest-database` is a public npm package that owns database connectivity for a NestJS
backend assembled from `@bymax-one/*` libraries, the way `@bymax-one/nest-cache` owns Redis.

It has two layers:

- An **engine-neutral core**: the NestJS module, validated options, the lifecycle of the pools, one
  typed outage error applied to every handler, a readiness indicator, pool metrics, and a bounded read-only admin service
  with its response shapes. The core imports no database driver.
- **Adapters**, one per engine, each on its own subpath with its driver as an optional peer
  dependency. An adapter implements one contract (§6). The first version ships one adapter,
  `@bymax-one/nest-database/postgres`, built on the `pg` driver.

It is ORM-agnostic. The library builds the pool and hands the driver's own handle (a `pg.Pool` for
PostgreSQL) to whatever sits on top: an ORM's driver adapter, a query builder, or plain SQL. It
models no data, runs no migration and writes no query on the application's behalf.

### 1.2 Why it exists

In the `@bymax-one` architecture a backend contains wiring and domain code only; every cross-cutting
concern arrives from a published library. Database connectivity is the one such concern with no
library. A consuming application therefore carries, as local code:

- the construction of the pool, and the reason it must be constructed outside the ORM (a pool nothing
  holds a reference to is a pool nothing can measure);
- the translation of pool parameters from the connection URL;
- the classification of "the database cannot be reached" into an HTTP 503, repeated for every ORM
  error shape and every driver message;
- a readiness probe and a set of pool gauges;
- and, once an operator dashboard is wanted, a set of statistics queries with their own bounds,
  privileges and failure modes.

Each of those is written once per backend, is invisible to every other backend that needs the same
fix, and is exactly the kind of code this architecture exists to remove from applications.

**Why now.** An operator dashboard is being specified for backends of this family. Its database
screen needs store size, the largest tables, connections by state, the slowest statements and the
pool figures. No route provides them, and the house rule is that such a surface is a library's
`./admin` subpath, not application code.

**Why engine-neutral.** The same dashboard, the same readiness contract and the same outage error
are needed by a backend on MongoDB or MySQL. If the read model were shaped by PostgreSQL, the second
engine would need a second library and a second dashboard contract. The neutral core is specified
first and validated against two other engines on paper (§15) so that adding one is the work of
writing an adapter, not of redesigning the core.

### 1.3 Who uses it

- **NestJS applications** that need a database pool with a managed lifecycle, whatever ORM or query
  layer they use.
- **Operators**, through a dashboard the application exposes over `./admin`.
- **`@bymax-one/*` libraries and reference adapters** that need a database handle and must not
  create their own pool.
- **Authors of a new engine adapter**, inside this package or outside it, through the contract and
  the conformance kit (§16).

### 1.4 Distribution Model

| Aspect            | Detail                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Registry          | Public npm (`@bymax-one/nest-database`)                                                                                        |
| License           | MIT                                                                                                                            |
| Runtime           | Node.js 26+                                                                                                                    |
| Framework         | NestJS 12                                                                                                                      |
| Subpaths          | `.` (core) + `./admin` + `./observability` + `./postgres` + `./testing` + `./shared`                                           |
| Reserved subpaths | `./mongodb`, `./mysql` (planned adapters; not exported in the first version)                                                   |
| Peer dependencies | NestJS and `rxjs` required; `pg`, `@bymax-one/nest-core` and `@prometheus-io/client` optional, each needed by one subpath only |
| Dependencies      | None                                                                                                                           |

### 1.5 Design Principles

1. **Neutral core, thin adapters.** Anything every engine can answer is named and shaped by the
   core. Anything only one engine has is declared by that engine's adapter through capabilities.
2. **No driver in the core.** The core subpaths resolve and load with no database driver installed.
3. **Configuration over convention.** Everything goes through `forRoot` / `forRootAsync`. The
   library reads no environment variable.
4. **One pool per budget.** The application's pool and the admin reads never share connections, so
   a dashboard cannot starve request handling.
5. **Correct lifecycle.** Pools open at provider construction and close at application shutdown,
   after the HTTP server has stopped, with a time limit.
6. **One outage error, applied automatically.** Every way a database can be unreachable becomes
   `database.unavailable` (HTTP 503) with a reason from a closed set and the driver's error on
   `cause`, for every route handler, without a line of application code.
7. **Bounded reads only.** Every admin read has a row limit, a server-side time limit and a
   client-side deadline, a result is reused for a short, bounded time, and the bounds are published
   by `describeConfig()`.
8. **No statement text crosses the boundary inward.** No method accepts SQL, a filter document, a
   query language or a connection string.
9. **No fabricated values.** A figure the engine did not report is `null` or a typed refusal, never
   `0`.
10. **Zero direct dependencies.**

### 1.6 Goals and Non-goals

**Goals (first version).**

- G1. Build, own and dispose the pools of one or more named connections from validated options.
- G2. Give the application the driver's native handle, so any ORM or query layer can run on it.
- G3. Translate connection and pool failures into one typed outage error, automatically for every
  route handler.
- G4. Publish readiness and pool metrics through the `@bymax-one/nest-core` contracts.
- G5. Ship a read-only admin service whose common reads every engine can answer and whose
  engine-specific reads are declared through capabilities.
- G6. Ship the PostgreSQL adapter, proved end-to-end against a real server.
- G7. Ship the adapter contract and a conformance kit, so a second engine is an adapter and nothing
  else.

**Non-goals.**

- N1. An ORM, a query builder, a repository layer, a migration runner or a schema tool.
- N2. An HTTP controller, a guard or any authentication for the admin surface.
- N3. Any write through `./admin`: no `VACUUM`, no statistics reset, no session cancellation, no
  configuration change.
- N4. A free-form query parameter of any kind.
- N5. Time series. A rate or a latency over time belongs to the metrics pipeline, not to an admin
  read.
- N6. The MongoDB and MySQL adapters. They are planned and specified only as far as needed to prove
  the contract (§15).
- N7. Tenant awareness. The library does not know what a tenant is (§13.6).
- N8. Read/write splitting, sharding or query routing between connections.

**Future, not excluded by this design.** The MongoDB adapter, then the MySQL adapter; operator
actions as a separate, explicitly write-capable subpath.

### 1.7 Scenarios

1. _As an application developer_ I register one PostgreSQL connection, inject the `pg.Pool`, and hand
   it to my ORM's driver adapter. I write no pool, no shutdown hook and no error classifier.
2. _As an application developer_ I stop the database and every route that needs it answers 503 with
   `database.unavailable`, not an opaque 500, and the response carries no host name. I wrote no
   `try`/`catch` and registered no interceptor for it.
3. _As a platform engineer_ I see the pool's in-use, idle and waiting counts and the time callers
   wait for a connection on my metrics endpoint, and the readiness probe fails when the database
   does.
4. _As an operator_ I open the database screen of the dashboard and see the store size, the twenty
   largest tables, connections by state and the slowest statements. When `pg_stat_statements` is not
   installed the screen says so and tells me what to do; nothing throws.
5. _As an operator_ I leave the dashboard open on auto-refresh during an incident and it cannot take
   a connection away from request handling or run a statement for longer than its time limit. Operators
   with the same screen open on one instance share a read while it is cached.
6. _As an application developer_ with a second database I register it under a name and every
   service, metric and admin read addresses it by that name.
7. _As an adapter author_ I implement one interface, run the conformance kit against a real
   container of my engine, and the admin service, the health indicator and the metrics work
   unchanged.

### 1.8 Success Criteria

| #   | Criterion                                                                                                            | Verified by                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| S1  | A consuming application removes its own pool construction, outage classifier, readiness probe and pool gauges        | A migration of one consuming application with no behaviour change   |
| S2  | The core subpaths load with no driver installed                                                                      | A test that resolves `.`, `./admin`, `./observability`, `./shared`  |
| S3  | Every admin read is bounded and read-only                                                                            | Build gates and an end-to-end suite under a role that cannot write  |
| S4  | An admin read cannot consume a connection of the application pool                                                    | An end-to-end test with the application pool fully checked out      |
| S5  | The contract is not PostgreSQL-shaped                                                                                | §15: every common read mapped to a documented MongoDB and MySQL API |
| S6  | The family's gates hold: 100% coverage on four axes, 100% mutation score, no `any`, no suppression, JSDoc on exports | CI                                                                  |
| S7  | The PostgreSQL adapter passes the conformance kit on the oldest and the newest supported server                      | CI, containers pinned by digest                                     |

---

## 2. Architecture

### 2.1 Core and Adapters

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                         Host Application (NestJS)                            │
│                                                                              │
│   ORM / query layer ◄── native handle (pg.Pool)          thin admin          │
│           ▲                                              controller          │
│           │                                              (app's guard)       │
│  ┌────────┴──────────────────────────────────────────────────┬────────────┐  │
│  │               @bymax-one/nest-database  (core, no driver) │            │  │
│  │                                                           ▼            │  │
│  │  BymaxDatabaseModule ─► DatabaseService        DatabaseAdminService    │  │
│  │        │                    │  outage translation     │  bounds,       │  │
│  │        │                    │  named connections      │  validation,   │  │
│  │  DatabaseOutageInterceptor  │  (every route handler)  │  cache,        │  │
│  │        ▼                    ▼                         ▼  masking       │  │
│  │  ┌──────────────────────────────────────────────────────────────────┐  │  │
│  │  │        IDatabaseAdapter  (contract, version 1)                   │  │  │
│  │  └───────────────┬──────────────────┬───────────────────┬───────────┘  │  │
│  │   DatabaseHealthIndicator   DatabasePoolMetrics   conformance kit      │  │
│  └──────────────────┼──────────────────┼───────────────────┼──────────────┘  │
│                     ▼                  ▼                   ▼                 │
│            ./postgres (pg)     ./mongodb (planned)   ./mysql (planned)       │
│            application pool                                                  │
│            admin pool                                                        │
└──────────────────────────────────────────────────────────────────────────────┘
```

The dependency direction is one-way: adapters import the core; the core never imports an adapter.
The application chooses an adapter by calling its factory (`postgresAdapter({...})`) and passing the
result in the module options. Nothing is selected by a string, so an engine whose driver is not
installed is never loaded.

### 2.2 Who Owns What

| Concern                                                                                  | Owner                                                                        |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Module, DI tokens, named connections, lifecycle ordering                                 | Core                                                                         |
| Validation of the neutral pool options and admin bounds                                  | Core                                                                         |
| Building the driver's pool, mapping neutral options to it                                | Adapter                                                                      |
| The native handle the application queries through                                        | Adapter (typed by the adapter)                                               |
| Deciding whether an error means "unreachable"                                            | Adapter (driver errors) + Core                                               |
| The exception, its code and its status                                                   | Core                                                                         |
| Applying the translation to every route handler                                          | Core (`DatabaseOutageInterceptor`, §8.5)                                     |
| Rendering the response body of an error                                                  | The application's exception filter (`@bymax-one/nest-core`'s envelope, §8.5) |
| Readiness indicator and metric names                                                     | Core                                                                         |
| Pool counts and acquire timing                                                           | Adapter reports, Core publishes                                              |
| Admin parameters, bounds, deadlines, masking, text cap, sensitive patterns, result cache | Core                                                                         |
| Proving an operation text carries no constant                                            | Adapter (the syntax is the engine's, §13.4)                                  |
| The statement or command an admin read runs                                              | Adapter                                                                      |
| The shape of a common admin result                                                       | Core                                                                         |
| The shape of an engine-specific section                                                  | Adapter, declared via capabilities                                           |
| HTTP routes, guards, authentication, OpenAPI decorators                                  | Application                                                                  |
| Schema, migrations, queries, transactions                                                | Application                                                                  |

### 2.3 Connection Lifecycle

1. **`forRoot` / `forRootAsync`** — the application passes `BymaxDatabaseModuleOptions`. Options
   are validated when the module is registered (`forRoot`) or when the factory resolves
   (`forRootAsync`), before any socket is opened.
2. **Provider construction** — the core's connection registry is an asynchronous provider: for
   each connection, in declaration order, it calls `adapter.open(context)`, and the adapter builds
   its application pool and its admin pool without opening a socket. `DatabaseService` and every
   provider that resolves a handle depend on the registry, so a handle is available while the
   application's own providers are constructed.
3. **`OnModuleInit`** — unless `isLazy` is set for a connection, the core calls `adapter.ping()`
   once for it; a failure stops the boot with `database.unavailable` naming the connection (never
   its host).
4. **Normal operation** — the application queries through the native handle. The adapter reports
   pool events and acquire timings to the core's observer. Admin reads run on the admin pool.
5. **Idle errors** — the adapter attaches a listener for errors on idle connections so that a
   backend restart never becomes an unhandled `error` event. The error is reported to
   `events.onEvent` and counted; it is not thrown.
6. **`OnApplicationShutdown`** — runs after the HTTP server has stopped, so requests in flight keep
   their connection. Connections are closed in reverse declaration order with
   `adapter.close({ deadlineMs })`. Past `shutdownTimeoutMs` the adapter destroys what remains and
   the core reports `shutdown_timeout` through `events.onEvent`; shutdown never rejects.

`OnApplicationShutdown` is used, not `OnModuleDestroy`: Nest runs `onModuleDestroy` before it closes
the HTTP server, and a pool closed there fails every request still in flight.

### 2.4 Two Pools per Connection

Each connection owns two pools with separate budgets:

| Pool          | Used by                                    | Size                               | Credentials                                        |
| ------------- | ------------------------------------------ | ---------------------------------- | -------------------------------------------------- |
| `application` | The application, through the native handle | `pool.max` (adapter default)       | The connection's own                               |
| `admin`       | `./admin` reads only                       | `admin.maxConnections` (default 2) | `admin` overrides, else the connection's own (§13) |

The admin pool opens no connection until the first admin read and keeps none when idle
(`min: 0`). An application that never wires `./admin` pays for an object and no socket.

The readiness probe runs on the **application** pool on purpose: readiness answers "can this process
serve a request that needs the database", and that is a statement about the pool requests use.

### 2.5 Multiple Named Connections

**DECISION (D4, D23).** One application may register up to 8 connections, each with a unique name
and its own adapter instance. Different connections may use different engines.

- A name matches `^[a-z][a-z0-9_]{0,31}$`. The name is a metric label and a route parameter, so its
  alphabet is closed.
- The name `default` is used wherever a `connection` argument is omitted. If exactly one connection
  is registered and it has no name, it is `default`. If several are registered, exactly one must be
  named `default` or every call must name its connection (an omitted name then throws
  `database.connection_not_found`).
- `DatabaseService` resolves a connection by name. The admin service takes `connection?: string` on
  every read. Metrics and readiness details carry the name as the `connection` label.
- The set of connections is fixed at registration. There is no method to add or remove one at
  runtime: a pool per tenant created on demand is out of scope (§13.6).

The limit of 8 bounds the cardinality of the `connection` label and the number of sockets a single
misconfiguration can open. It is a constant (`MAX_DATABASE_CONNECTIONS`), not an option.

---

## 3. Package Structure

### 3.1 Directory Tree

```
@bymax-one/nest-database/
├── package.json
├── tsconfig*.json
├── tsup.config.ts
├── eslint.config.mjs
├── jest*.config.ts
├── stryker.config.json
├── README.md / CHANGELOG.md / LICENSE / SECURITY.md / CONTRIBUTING.md / CLAUDE.md / AGENTS.md
├── docs/
│   └── technical_specification.md
├── scripts/
│   ├── check-size.mjs
│   ├── check-admin-readonly.mjs            # no writing statement in any admin reader
│   ├── check-core-driver-free.mjs          # no driver import outside its adapter subpath
│   └── check-sql-static.mjs                # every statement text is static (§10.7)
├── src/
│   ├── server/                             # Subpath '.'  (core)
│   │   ├── index.ts
│   │   ├── bymax-database.module.ts
│   │   ├── bymax-database.constants.ts     # Injection tokens (Symbol), limits
│   │   ├── interfaces/                     # module options, events, adapter contract
│   │   ├── config/                         # default-options, validate-options, resolved-options
│   │   ├── connection/                     # connection registry, lifecycle
│   │   ├── services/                       # database.service.ts
│   │   ├── outage/                         # classify, cause chain walk, database-outage.interceptor.ts
│   │   ├── tally/                          # in-memory counts of pool and admin-read observations
│   │   └── errors/                         # database.exception.ts, database-error-codes.ts
│   ├── admin/                              # Subpath './admin'
│   │   ├── index.ts
│   │   ├── bymax-database-admin.module.ts
│   │   ├── bymax-database-admin.constants.ts
│   │   ├── config/                         # bounds and sensitive-pattern validation
│   │   ├── services/                       # database-admin.service.ts
│   │   ├── cache/                          # admin-read-cache.ts (in-memory, bounded)
│   │   ├── types/                          # result shapes
│   │   └── utils/                          # mask-client-address, cap-text, deadline, sensitive-patterns
│   ├── observability/                      # Subpath './observability'
│   │   ├── index.ts
│   │   ├── database-health-indicator.ts
│   │   ├── database-pool-metrics.ts
│   │   └── constants.ts
│   ├── postgres/                           # Subpath './postgres'  (optional peer: pg)
│   │   ├── index.ts
│   │   ├── postgres-adapter.ts
│   │   ├── postgres-options.ts
│   │   ├── instrumented-pool.ts
│   │   ├── postgres-outage.ts
│   │   ├── postgres-admin-reader.ts
│   │   ├── postgres-text-check.ts          # proves an operation text carries no constant (§13.4)
│   │   ├── sql/                            # one constant per statement (§11)
│   │   ├── sections/                       # engine-specific sections
│   │   └── providers.ts                    # providePostgresPool, tokens
│   ├── testing/                            # Subpath './testing'  (conformance kit)
│   │   ├── index.ts
│   │   ├── conformance-cases.ts
│   │   └── fake-adapter.ts
│   └── shared/                             # Subpath './shared' (zero deps)
│       ├── index.ts
│       ├── types/
│       └── constants/
└── test/
    └── e2e/                                # *.e2e-spec.ts against real containers
```

No `.gitkeep` file is committed anywhere; a directory exists when a real file is in it.

### 3.2 Subpath Exports

| Subpath           | Entry point                    | Description                                                                          | Peer deps                                                                       |
| ----------------- | ------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `.` (core)        | `dist/server/index.mjs`        | Module, `DatabaseService`, `DatabaseOutageInterceptor`, errors, the adapter contract | `@nestjs/common`, `@nestjs/core`, `reflect-metadata`, `rxjs`                    |
| `./admin`         | `dist/admin/index.mjs`         | Read-only admin service, its result cache and its result types                       | The core entry                                                                  |
| `./observability` | `dist/observability/index.mjs` | Readiness indicator and pool metrics                                                 | The core entry, `@bymax-one/nest-core`, `@prometheus-io/client` (both optional) |
| `./postgres`      | `dist/postgres/index.mjs`      | PostgreSQL adapter, pool providers, PostgreSQL sections                              | The core entry, `pg` (optional)                                                 |
| `./testing`       | `dist/testing/index.mjs`       | Adapter conformance kit and a fake adapter                                           | The core entry                                                                  |
| `./shared`        | `dist/shared/index.mjs`        | Types, constants and error codes for a dashboard client                              | None                                                                            |
| `./mongodb`       | —                              | Reserved. Not exported in the first version                                          | (`mongodb`, optional)                                                           |
| `./mysql`         | —                              | Reserved. Not exported in the first version                                          | (`mysql2`, optional)                                                            |

Every subpath other than `.` and `./shared` treats `@bymax-one/nest-database` as **external** in its
tsup entry and imports the core by package specifier. Bundling the core into `./admin` or
`./postgres` would give that bundle its own copies of `DatabaseService` and the Symbol tokens, so
`@Inject(DatabaseService)` there would name a different class object than the one
`BymaxDatabaseModule` registered — a dual-package hazard that fails only in the published artifact.

```json
{
  "exports": {
    ".": {
      "import": { "types": "./dist/server/index.d.ts", "default": "./dist/server/index.mjs" },
      "require": { "types": "./dist/server/index.d.cts", "default": "./dist/server/index.cjs" }
    },
    "./admin": {
      "import": { "types": "./dist/admin/index.d.ts", "default": "./dist/admin/index.mjs" },
      "require": { "types": "./dist/admin/index.d.cts", "default": "./dist/admin/index.cjs" }
    },
    "./observability": {
      "import": {
        "types": "./dist/observability/index.d.ts",
        "default": "./dist/observability/index.mjs"
      },
      "require": {
        "types": "./dist/observability/index.d.cts",
        "default": "./dist/observability/index.cjs"
      }
    },
    "./postgres": {
      "import": { "types": "./dist/postgres/index.d.ts", "default": "./dist/postgres/index.mjs" },
      "require": { "types": "./dist/postgres/index.d.cts", "default": "./dist/postgres/index.cjs" }
    },
    "./testing": {
      "import": { "types": "./dist/testing/index.d.ts", "default": "./dist/testing/index.mjs" },
      "require": { "types": "./dist/testing/index.d.cts", "default": "./dist/testing/index.cjs" }
    },
    "./shared": {
      "import": { "types": "./dist/shared/index.d.ts", "default": "./dist/shared/index.mjs" },
      "require": { "types": "./dist/shared/index.d.cts", "default": "./dist/shared/index.cjs" }
    },
    "./package.json": "./package.json"
  },
  "main": "./dist/server/index.cjs",
  "module": "./dist/server/index.mjs",
  "types": "./dist/server/index.d.cts",
  "typesVersions": {
    "*": {
      "admin": ["./dist/admin/index.d.cts"],
      "observability": ["./dist/observability/index.d.cts"],
      "postgres": ["./dist/postgres/index.d.cts"],
      "testing": ["./dist/testing/index.d.cts"],
      "shared": ["./dist/shared/index.d.cts"]
    }
  },
  "sideEffects": false,
  "files": ["dist", "LICENSE", "README.md", "CHANGELOG.md"]
}
```

`types` is declared per condition: with `"type": "module"` a single shared `types` key would make
CommonJS consumers resolve ESM declarations. `typesVersions` exists for consumers on
`moduleResolution: node`, which predates `exports`.

### 3.3 Public API

**Core (`@bymax-one/nest-database`):**

```typescript
export { BymaxDatabaseModule } from './bymax-database.module'
export { DatabaseService } from './services/database.service'
export { DatabaseOutageInterceptor } from './outage/database-outage.interceptor'
export { DatabaseException } from './errors/database.exception'
export { DATABASE_ERROR_CODES, DATABASE_ERROR_MESSAGES } from './errors/database-error-codes'
export type { DatabaseErrorCode } from './errors/database-error-codes'
export {
  BYMAX_DATABASE_OPTIONS,
  BYMAX_DATABASE_EVENTS,
  DATABASE_ADAPTER_CONTRACT_VERSION,
  DEFAULT_DATABASE_CONNECTION,
  MAX_DATABASE_CONNECTIONS
} from './bymax-database.constants'
export { validatePoolOptions } from './config/validate-pool-options'
export type {
  BymaxDatabaseModuleAsyncOptions,
  BymaxDatabaseModuleOptions,
  DatabaseConnectionOptions,
  DatabasePoolOptions,
  ResolvedDatabasePoolOptions
} from './interfaces/database-module-options.interface'
export type { IDatabaseEvents } from './interfaces/database-events.interface'
export type {
  DatabaseAdapterContext,
  DatabaseAdapterDescription,
  DatabaseCapabilities,
  DatabaseCloseResult,
  DatabaseEngineSectionDescriptor,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdapterObserver,
  IDatabaseAdminReader
} from './interfaces/database-adapter.interface'
export type { DatabaseOutageClassifier } from './outage/classify'
// Re-exported from the shared subpath for convenience:
export {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_CANCEL_NOT_SENT_REASONS,
  DATABASE_ENGINES,
  DATABASE_EVENT_NAMES,
  DATABASE_OUTAGE_REASONS,
  DATABASE_POOL_EVENT_NAMES
} from '../shared'
export type {
  AdminAccess,
  AdminReadOutcome,
  DatabaseAcquireObservation,
  DatabaseAcquireOutcome,
  DatabaseAdminReadName,
  DatabaseAdminReadObservation,
  DatabaseAdminReadOutcome,
  DatabaseCancelNotSentReason,
  DatabaseConnectionName,
  DatabaseEngine,
  DatabaseEventName,
  DatabaseOutageReason,
  DatabasePoolEventName,
  DatabasePoolFigures,
  DatabasePoolName,
  DatabasePoolSnapshot,
  DatabasePoolTally,
  DatabaseTallySnapshot,
  DatasetStats,
  OperationTextWithheldReason,
  SessionClientGroups,
  SessionsByState,
  SlowOperation,
  SlowOperationSourceState,
  StoreSize
} from '../shared'
```

**Admin (`@bymax-one/nest-database/admin`):**

```typescript
export { BymaxDatabaseAdminModule } from './bymax-database-admin.module'
export { DatabaseAdminService } from './services/database-admin.service'
export {
  BUILT_IN_SENSITIVE_PATTERNS,
  BYMAX_DATABASE_ADMIN_OPTIONS,
  MAX_ADDITIONAL_SENSITIVE_PATTERNS,
  MAX_ADMIN_CACHE_ENTRIES
} from './bymax-database-admin.constants'
export { engineSectionKey } from './types/engine-section-key'
export type { EngineSectionKey } from './types/engine-section-key'
export type {
  BymaxDatabaseAdminModuleAsyncOptions,
  BymaxDatabaseAdminModuleOptions
} from './interfaces/database-admin-options.interface'
export type {
  AdminReadEnvelope,
  DatabaseAdminBounds,
  DatabaseAdminConfig,
  DatabaseConnectionSummary,
  DatasetListParams,
  DatasetListResult,
  EngineSectionParams,
  SessionsParams,
  SlowOperationListParams,
  SlowOperationListResult,
  StoreSizeParams
} from './types'
```

**Observability (`@bymax-one/nest-database/observability`):**

```typescript
export {
  DatabaseHealthIndicator,
  DATABASE_HEALTH_INDICATOR_NAME
} from './database-health-indicator'
export { DatabasePoolMetrics } from './database-pool-metrics'
export {
  DATABASE_ADMIN_CACHE_HITS_METRIC,
  DATABASE_ADMIN_READS_METRIC,
  DATABASE_LOG_EVENTS,
  DATABASE_POOL_ACQUIRE_DURATION_METRIC,
  DATABASE_POOL_CONNECTIONS_METRIC,
  DATABASE_POOL_EVENTS_METRIC,
  DATABASE_POOL_LIMIT_METRIC,
  DATABASE_POOL_WAITING_METRIC
} from './constants'
```

**PostgreSQL adapter (`@bymax-one/nest-database/postgres`):**

```typescript
export { postgresAdapter } from './postgres-adapter'
export { parsePoolParametersFromUrl } from './postgres-options'
export { getPostgresPoolToken, InjectPostgresPool, providePostgresPool } from './providers'
export { POSTGRES_SECTIONS } from './sections'
export type { PostgresAdapterOptions, PostgresAdminOptions } from './postgres-options'
export type {
  PostgresAdminRole,
  PostgresBufferCacheSection,
  PostgresDatabaseActivitySection,
  PostgresServerSection,
  PostgresVacuumEntry,
  PostgresVacuumSection
} from './sections'
export type { Pool, PoolClient } from 'pg'
```

**Testing (`@bymax-one/nest-database/testing`):**

```typescript
export { ADAPTER_CONFORMANCE_CASES } from './conformance-cases'
export { createFakeAdapter } from './fake-adapter'
export type {
  AdapterConformanceCase,
  AdapterConformanceHarness,
  FakeAdapterOptions
} from './conformance-cases'
```

**Shared (`@bymax-one/nest-database/shared`):** every result type named above, every type the
adapter contract takes or returns (§6.3 to §6.5), `DATABASE_ERROR_CODES`,
`DATABASE_ENGINES`, `DATABASE_OUTAGE_REASONS`, `DATABASE_EVENT_NAMES`, `SESSION_STATES`,
`DATASET_KINDS`, `OPERATION_TEXT_WITHHELD_REASONS`, the closed sets of the tally (§5.4) and their
union types. It imports nothing, so a browser dashboard can depend on it.

> **Public vs internal.** Only what appears in an `index.ts` of a subpath is public.

---

## 4. Configuration API

### 4.1 `BymaxDatabaseModuleOptions` interface

```typescript
/** Engine-neutral pool budget. An adapter maps each field onto its driver (§7.2, §15.1). */
export interface DatabasePoolOptions {
  /** Most connections the application pool opens. Integer, 1 to 1000. Default: 10. */
  max?: number
  /** Connections kept open through idle spells. Integer, 0 to `max`. Default: 0. */
  min?: number
  /** How long a caller waits for a connection before `database.unavailable`. 100 to 2147483647 ms. Default: 10000. */
  acquireTimeoutMs?: number
  /** How long an idle connection above `min` is kept. 0 (never reaped) to 2147483647 ms. Default: 10000. */
  idleTimeoutMs?: number
  /** Age after which a connection is replaced. 0 (no limit) to 2147483647 ms. Default: 0. */
  maxLifetimeMs?: number
}

export interface DatabaseConnectionOptions {
  /** Unique name, `^[a-z][a-z0-9_]{0,31}$`. Default: 'default'. */
  name?: string
  /** The engine adapter, built by its factory, e.g. `postgresAdapter({...})`. */
  adapter: IDatabaseAdapter
  /** Skip the boot-time ping. Default: false (an unreachable database stops the boot). */
  isLazy?: boolean
  /** Count this connection in the readiness probe. Default: true. */
  isRequiredForReadiness?: boolean
  /** Extra outage classifiers for errors that wrap the driver's (an ORM's own error classes). */
  outageClassifiers?: readonly DatabaseOutageClassifier[]
}

export interface BymaxDatabaseModuleOptions {
  /** One to eight connections with unique names. */
  connections: readonly DatabaseConnectionOptions[]
  /** Time limit for closing every pool at shutdown. 100 to 2147483647 ms. Default: 5000. */
  shutdownTimeoutMs?: number
  /** Lifecycle and pool event hook (logger plug-in). */
  events?: IDatabaseEvents
  /**
   * Whether the module's global interceptor translates outages for every route handler (§8.5).
   * Default: true. With `false` the global interceptor passes every error through untouched.
   */
  isOutageTranslationEnabled?: boolean
  /**
   * Default: true. For `forRootAsync` the flag is decided before the factory resolves: pass
   * `isGlobal` at the `forRootAsync({ isGlobal, ... })` call site.
   */
  isGlobal?: boolean
}
```

The pool budget itself (`DatabasePoolOptions`) is not a field of the module options: it belongs to
the adapter's own options, because that is where the driver is. It is defined by the core so that
every adapter names the same five things the same way and validates them with the same function.

> **`min` defaults to `0`, and a busy service should raise it.** **DECISION (D34).** With `min: 0`
> an idle spell longer than `idleTimeoutMs` reaps the pool to nothing, and the next burst pays for
> opening every connection it needs (a TCP and TLS handshake and an authentication each) while
> requests queue. A floor, for example `min: 10` on a pool of `max: 20`, keeps those connections
> through the idle spell. The default stays `0` because it is the same for every engine and the
> least surprising on a small server; the README states this trade-off next to the option, and
> the examples of §4.5 and §24.1 set a floor.

### 4.2 `BymaxDatabaseModuleAsyncOptions` interface

```typescript
export interface BymaxDatabaseModuleAsyncOptions {
  imports?: Array<Type | DynamicModule | ForwardReference>
  inject?: Array<InjectionToken | OptionalFactoryDependency>
  useFactory: (
    ...args: unknown[]
  ) => Promise<BymaxDatabaseModuleOptions> | BymaxDatabaseModuleOptions
  isGlobal?: boolean
}
```

The module is built on `ConfigurableModuleBuilder`. `forRootAsync` accepts the builder-generated
async-options type, a superset of the interface above that also admits `useClass` and `useExisting`.
`isGlobal` is mapped to `DynamicModule.global` through `setExtras`, not through `@Global()`.

### 4.3 Options table with defaults

| Option                                 | Type                                   | Required | Default     |
| -------------------------------------- | -------------------------------------- | -------- | ----------- |
| `connections`                          | `readonly DatabaseConnectionOptions[]` | Yes      | —           |
| `connections[].name`                   | `string`                               | No       | `'default'` |
| `connections[].adapter`                | `IDatabaseAdapter`                     | Yes      | —           |
| `connections[].isLazy`                 | `boolean`                              | No       | `false`     |
| `connections[].isRequiredForReadiness` | `boolean`                              | No       | `true`      |
| `connections[].outageClassifiers`      | `readonly DatabaseOutageClassifier[]`  | No       | none        |
| `shutdownTimeoutMs`                    | `number`                               | No       | `5000`      |
| `events.onEvent`                       | `function`                             | No       | —           |
| `isOutageTranslationEnabled`           | `boolean`                              | No       | `true`      |
| `isGlobal`                             | `boolean`                              | No       | `true`      |

The options of the PostgreSQL adapter are in §7.2; the options of the admin module are in §10.2.

### 4.4 Injection Tokens

```typescript
// bymax-database.constants.ts
export const BYMAX_DATABASE_OPTIONS = Symbol('BYMAX_DATABASE_OPTIONS')
export const BYMAX_DATABASE_EVENTS = Symbol('BYMAX_DATABASE_EVENTS')

/** The connection name used when a caller gives none. */
export const DEFAULT_DATABASE_CONNECTION = 'default'
/** The most connections one application may register. */
export const MAX_DATABASE_CONNECTIONS = 8
/** The contract version this core speaks; an adapter built for another one is refused at boot. */
export const DATABASE_ADAPTER_CONTRACT_VERSION = 1
```

`./admin` adds `BYMAX_DATABASE_ADMIN_OPTIONS`. `./postgres` adds one token per connection name,
obtained through `getPostgresPoolToken(name?)` (§7.4). Every token is a `Symbol`; every provider
uses an explicit `@Inject(TOKEN)`, because the build emits no decorator metadata. The one token the
library does not own is NestJS's `APP_INTERCEPTOR`, under which the core module binds
its global interceptor (§8.5).

### 4.5 Registration Example

```typescript
// app.module.ts
import { BymaxDatabaseModule } from '@bymax-one/nest-database'
import { postgresAdapter, providePostgresPool } from '@bymax-one/nest-database/postgres'

@Module({
  imports: [
    BymaxDatabaseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connections: [
          {
            adapter: postgresAdapter({
              connectionString: config.getOrThrow<string>('DATABASE_URL'),
              applicationName: 'orders-api',
              pool: { max: 20, min: 10, acquireTimeoutMs: 10_000 },
              admin: {
                connectionString: config.get<string>('DATABASE_MONITOR_URL'),
                maxConnections: 2
              }
            })
          }
        ],
        events: {
          onEvent: (event, data) => {
            // Plug in @bymax-one/nest-logger here
          }
        }
      })
    })
  ],
  providers: [providePostgresPool()],
  exports: [providePostgresPool()]
})
export class DatabaseModule {}
```

### 4.6 Validation at Initialization

`validateOptions` runs when the module is registered, before any connection is made. It throws
`DatabaseException` if:

- `connections` is missing, empty, not an array, or longer than `MAX_DATABASE_CONNECTIONS`
  (`INVALID_OPTIONS`)
- a `name` does not match `^[a-z][a-z0-9_]{0,31}$`, or two connections resolve to the same name
  (`INVALID_OPTIONS`)
- an `adapter` is missing, or is not an object exposing every member of `IDatabaseAdapter`
  (`INVALID_OPTIONS`)
- an adapter's `contractVersion` differs from `DATABASE_ADAPTER_CONTRACT_VERSION`
  (`ADAPTER_INCOMPATIBLE`, with both versions and the engine name in `details`)
- the same adapter **instance** is given to two connections (`INVALID_OPTIONS`): an adapter owns its
  pools and cannot be shared
- `shutdownTimeoutMs` is below 100, not an integer, or above 2147483647 (`INVALID_OPTIONS`)
- an `outageClassifiers` entry is not a function (`INVALID_OPTIONS`)
- `isOutageTranslationEnabled` is given and is not a boolean (`INVALID_OPTIONS`)

`details` names the option path that failed (`connections[1].name`) and the rule. It never contains
an option's value: a connection string placed in the wrong field would otherwise be printed by the
boot failure.

An adapter validates its own options in its factory, so a malformed `postgresAdapter({...})` fails
where it is written and with the same exception class (§7.3).

---

## 5. Main Service — `DatabaseService`

### 5.1 Responsibility

`DatabaseService` is the single core service the application injects. It:

1. resolves a named connection and returns the driver's native handle;
2. translates errors into the outage exception (§8);
3. reports the pool figures and the engine of each connection;
4. answers a liveness question (`ping`) without the caller knowing the engine;
5. carries the tally of pool and admin-read observations that `./observability` publishes and
   `./admin` feeds, so that neither subpath reaches into the core's internals.

It runs no query of the application's and exposes no query method.

### 5.2 Method Table

| Method                             | Returns                     | Purpose                                                                                |
| ---------------------------------- | --------------------------- | -------------------------------------------------------------------------------------- |
| `connectionNames()`                | `readonly string[]`         | Registered names, in declaration order                                                 |
| `hasConnection(name)`              | `boolean`                   | Whether a name is registered                                                           |
| `engineOf(name?)`                  | `DatabaseEngine`            | The engine of a connection                                                             |
| `handle<THandle>(name?)`           | `THandle`                   | The driver's native handle (a `pg.Pool` for PostgreSQL)                                |
| `adapter(name?)`                   | `IDatabaseAdapter`          | The adapter itself, for library code that needs the contract                           |
| `ping(options?)`                   | `Promise<void>`             | One round trip on the application pool; rejects with `database.unavailable`            |
| `isHealthy(options?)`              | `Promise<boolean>`          | `ping` that never rejects                                                              |
| `poolSnapshot(name?)`              | `DatabasePoolSnapshot`      | Counts of both pools, read synchronously                                               |
| `isUnavailableError(error, name?)` | `boolean`                   | Whether a thrown value means the database could not be reached                         |
| `toUnavailable(error, name?)`      | `DatabaseException \| null` | The outage exception for an unreachable error, `null` for anything else                |
| `guard<T>(work, name?)`            | `Promise<T>`                | Runs `work`; rethrows an unreachable error as the outage exception, others as is       |
| `translateOutage(error)`           | `DatabaseException \| null` | `toUnavailable` against every registered connection; what the interceptor calls (§8.5) |
| `tallySnapshot(name?)`             | `DatabaseTallySnapshot`     | A read-only copy of the counts the core keeps for one connection                       |
| `recordAdminRead(observation)`     | `void`                      | Adds one admin read to the tally; called by `./admin`                                  |
| `observeAcquisitions(listener)`    | `() => void`                | Calls `listener` for every acquisition from now on; returns the function that stops it |

### 5.3 Critical Signatures

```typescript
@Injectable()
export class DatabaseService {
  /** @returns Registered connection names, in declaration order. */
  connectionNames(): readonly string[]

  /** @returns True when `name` is registered. Never throws. */
  hasConnection(name: string): boolean

  /**
   * @param name - Connection name. Default: 'default'.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   */
  engineOf(name?: string): DatabaseEngine

  /**
   * The handle the application queries through. The type parameter is a claim by the caller; the
   * typed way to obtain a handle is the adapter's own provider (`providePostgresPool`, §7.4).
   *
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   * @throws DatabaseException `database.not_ready` before the connection was opened or after
   *   shutdown has begun.
   */
  handle<THandle = unknown>(name?: string): THandle

  /** @throws DatabaseException `database.connection_not_found` for an unknown name. */
  adapter(name?: string): IDatabaseAdapter

  /**
   * One round trip on the application pool.
   *
   * @param options.connection - Connection name. Default: 'default'.
   * @param options.timeoutMs - 100 to 60000. Default: 2000.
   * @param options.signal - Aborts the wait.
   * @throws DatabaseException `database.unavailable`, the driver's error on `cause`.
   * @throws DatabaseException `database.invalid_query` for an out-of-range `timeoutMs`.
   */
  ping(options?: { connection?: string; timeoutMs?: number; signal?: AbortSignal }): Promise<void>

  /** `ping` that resolves `false` instead of rejecting. A bad argument still throws. */
  isHealthy(options?: {
    connection?: string
    timeoutMs?: number
    signal?: AbortSignal
  }): Promise<boolean>

  /** Synchronous: reads counters the adapter already holds. No I/O. */
  poolSnapshot(name?: string): DatabasePoolSnapshot

  /**
   * Walks `error` and its `cause` chain (at most 8 links, cycle-safe) through the adapter's
   * classifier and the connection's `outageClassifiers`.
   */
  isUnavailableError(error: unknown, name?: string): boolean

  /** @returns The exception to throw, or `null` when `error` is not an outage. */
  toUnavailable(error: unknown, name?: string): DatabaseException | null

  /**
   * @param work - The database work. Called exactly once.
   * @returns What `work` resolved.
   * @throws DatabaseException `database.unavailable` when `work` failed because the database is
   *   unreachable; otherwise whatever `work` threw, unchanged and by identity.
   */
  guard<T>(work: () => Promise<T>, name?: string): Promise<T>

  /**
   * `toUnavailable` for a caller that does not know which connection an error came from: every
   * registered connection is asked, in declaration order. `details.connection` is set only when
   * exactly one connection recognised the error; when several did (two connections on one engine
   * classify alike) it is omitted, never guessed.
   *
   * @param error - Any thrown value.
   * @returns The exception to throw; `error` itself when it is already a `DatabaseException` with
   *   the code `database.unavailable`; `null` when no connection recognises an outage in it. Never
   *   throws.
   */
  translateOutage(error: unknown): DatabaseException | null

  /**
   * A read-only copy of the counts the core keeps for one connection: acquisitions and pool events
   * of both pools, admin reads by outcome and admin cache hits. Synchronous, no I/O. The object is
   * frozen and is not updated after it is returned; every member of every closed set is present,
   * zero included.
   *
   * @param name - Connection name. Default: 'default'.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   */
  tallySnapshot(name?: string): DatabaseTallySnapshot

  /**
   * Adds one admin read to the tally. Called by `DatabaseAdminService` once per read, after its
   * outcome is known. An observation with `isCached: true` adds to `adminCacheHits` and to nothing
   * else, because no statement reached the server.
   *
   * @param observation - The connection, the read and its outcome, each a member of a closed set.
   * @throws DatabaseException `database.connection_not_found` for an unknown connection.
   * @throws DatabaseException `database.invalid_query` when `read` or `outcome` is not a member of
   *   its closed set, so that an open value can never become a metric label.
   */
  recordAdminRead(observation: DatabaseAdminReadObservation): void

  /**
   * Registers a listener for acquisitions on every connection and both pools. The tally holds
   * counts and total durations; a histogram needs each duration, and this is how
   * `DatabasePoolMetrics` receives them (§9.2). A listener that throws is absorbed.
   *
   * @param listener - Called synchronously, once per acquisition that ends after registration.
   * @returns A function that removes the listener. Calling it twice is harmless.
   */
  observeAcquisitions(listener: (observation: DatabaseAcquireObservation) => void): () => void
}
```

### 5.4 Shapes

```typescript
/** Which of a connection's two pools a figure belongs to. */
export type DatabasePoolName = 'application' | 'admin'

export interface DatabasePoolFigures {
  /** The most connections this pool may open. */
  limit: number
  /** Connections currently open (in use + idle). */
  open: number
  /** Connections checked out by a caller. */
  inUse: number
  /** Connections open and not checked out. */
  idle: number
  /** Callers queued for a connection. `null` when the driver cannot report it. */
  waiting: number | null
}

export interface DatabasePoolSnapshot {
  connection: string
  engine: DatabaseEngine
  application: DatabasePoolFigures
  admin: DatabasePoolFigures
}
```

`open === inUse + idle` holds for every snapshot; an adapter that can read only two of the three
derives the third, and the conformance kit asserts the identity.

The tally and what feeds it:

```typescript
export const DATABASE_ACQUIRE_OUTCOMES = ['acquired', 'timeout', 'error'] as const
export type DatabaseAcquireOutcome = (typeof DATABASE_ACQUIRE_OUTCOMES)[number]

export const DATABASE_POOL_EVENT_NAMES = [
  'connection_opened',
  'connection_closed',
  'idle_error',
  'cancel_not_sent'
] as const
export type DatabasePoolEventName = (typeof DATABASE_POOL_EVENT_NAMES)[number]

/** Why a read cut short had no cancel request sent for it. */
export const DATABASE_CANCEL_NOT_SENT_REASONS = ['unsupported', 'failed'] as const
export type DatabaseCancelNotSentReason = (typeof DATABASE_CANCEL_NOT_SENT_REASONS)[number]

/**
 * The reads `./admin` counts: the common reads, the source probe, the server version and any engine
 * section.
 */
export const DATABASE_ADMIN_READ_NAMES = [
  'store_size',
  'datasets',
  'sessions',
  'slow_operations',
  'admin_access',
  'slow_operation_source',
  'server_version',
  'section'
] as const
export type DatabaseAdminReadName = (typeof DATABASE_ADMIN_READ_NAMES)[number]

export const DATABASE_ADMIN_READ_OUTCOMES = [
  'ok',
  'not_supported',
  'not_available',
  'timeout', // database.read_timeout
  'busy', // database.admin_busy
  'unavailable', // database.unavailable
  'error' // anything else
] as const
export type DatabaseAdminReadOutcome = (typeof DATABASE_ADMIN_READ_OUTCOMES)[number]

/** One attempt to obtain a connection, as the adapter reported it. */
export interface DatabaseAcquireObservation {
  connection: string
  engine: DatabaseEngine
  pool: DatabasePoolName
  /** From the caller's request to the outcome, in milliseconds (fractional allowed). */
  durationMs: number
  outcome: DatabaseAcquireOutcome
}

/** One admin read, as the admin service reports it to the core. */
export interface DatabaseAdminReadObservation {
  connection: string
  read: DatabaseAdminReadName
  outcome: DatabaseAdminReadOutcome
  /** True when the result came from the admin cache and no statement was sent (§10.8). */
  isCached: boolean
}

/** The counts of one pool since the process started. */
export interface DatabasePoolTally {
  /** Acquisitions that ended, by outcome: how many, and their durations added, in milliseconds. */
  acquisitions: Readonly<Record<DatabaseAcquireOutcome, { count: number; totalMs: number }>>
  /** Pool lifecycle events, by event. */
  events: Readonly<Record<DatabasePoolEventName, number>>
}

export interface DatabaseTallySnapshot {
  connection: string
  engine: DatabaseEngine
  application: DatabasePoolTally
  admin: DatabasePoolTally
  /** Admin reads not answered from the cache, by read and by outcome. */
  adminReads: Readonly<
    Record<DatabaseAdminReadName, Readonly<Record<DatabaseAdminReadOutcome, number>>>
  >
  /** Admin reads answered from the cache, by read. */
  adminCacheHits: Readonly<Record<DatabaseAdminReadName, number>>
}
```

The tally is integers and summed acquisition times; it holds no error, no text and no
address. It starts at zero when the process starts and is never reset.

### 5.5 Usage Example

```typescript
@Injectable()
export class OrdersRepository {
  constructor(
    @InjectPostgresPool() private readonly pool: Pool,
    @Inject(DatabaseService) private readonly database: DatabaseService
  ) {}

  /** Called from a route handler. */
  async findById(id: string): Promise<Order | null> {
    const result = await this.pool.query<OrderRow>('SELECT id, total FROM orders WHERE id = $1', [
      id
    ])
    return result.rows[0] === undefined ? null : toOrder(result.rows[0])
  }

  /** Called from a queue worker, where no interceptor runs: the translation is asked for. */
  async countPending(): Promise<number> {
    return this.database.guard(async () => {
      const result = await this.pool.query<{ pending: string }>(
        'SELECT count(*)::text AS pending FROM orders WHERE shipped_at IS NULL'
      )
      return Number(result.rows[0]?.pending ?? '0')
    })
  }
}
```

`findById` has no `guard`: when a route handler calls it and the database is down, the global
interceptor turns the driver's error into `database.unavailable` (§8.5). `guard` is for the code no
interceptor wraps: a guard, a middleware, a queue worker, a scheduled job, a boot hook. With an ORM,
the pool is passed to the ORM's driver adapter once (§24).

---

## 6. The Adapter Contract

An adapter is the only code in the package that imports a database driver. It implements
`IDatabaseAdapter`, and through it `IDatabaseAdminReader`. The core calls an adapter; an adapter
never calls the core except through the observer it is handed.

The contract is versioned by one integer, `DATABASE_ADAPTER_CONTRACT_VERSION` (currently `1`). A
change that would make an existing adapter wrong (a new required member, a changed meaning) raises
it; the core refuses an adapter built for another version at registration (§4.6).

### 6.1 `IDatabaseAdapter`

```typescript
export interface IDatabaseAdapter<THandle = unknown> {
  /** The engine this adapter speaks. A member of `DATABASE_ENGINES` or an author-chosen name. */
  readonly engine: DatabaseEngine

  /** The contract version the adapter was written against. */
  readonly contractVersion: number

  /**
   * What the adapter was configured with, safe to show an operator. Callable in any state.
   * Never contains a host, a port, a user name, a password, a connection string or a TLS key.
   */
  describe(): DatabaseAdapterDescription

  /**
   * Builds the application pool and the admin pool. Opens no socket by itself: the first socket is
   * opened by the first `ping` or the first use of the handle. Called exactly once.
   *
   * @throws DatabaseException `database.driver_missing` when the driver peer is not installed.
   */
  open(context: DatabaseAdapterContext): Promise<void>

  /**
   * The driver's native handle for the application pool. The same object on every call.
   *
   * @throws DatabaseException `database.not_ready` before `open` resolved or after `close` began.
   */
  handle(): THandle

  /**
   * One cheap round trip on the application pool, checking a connection out and back in.
   * Rejects with the driver's own error, which the core translates, or with `database.not_ready`
   * outside the `open` state (§6.6).
   */
  ping(context: DatabaseReadContext): Promise<void>

  /** Counts of both pools. Synchronous, no I/O, callable in any state (zeros before `open`). */
  poolSnapshot(): Omit<DatabasePoolSnapshot, 'connection'>

  /**
   * The error-translation hook: decides whether ONE error value (not its `cause` chain; the core
   * walks the chain) means the database could not be reached.
   *
   * @returns The reason, or `null` when the error is anything else. Must never throw, for any
   *   input, including `null`, a primitive, a Proxy or an object with a throwing getter.
   */
  classifyError(error: unknown): DatabaseOutageReason | null

  /** What this engine can answer. Static per adapter instance; callable in any state. */
  describeCapabilities(): DatabaseCapabilities

  /** The reader the admin service calls. The same object on every call. */
  admin(): IDatabaseAdminReader

  /**
   * Closes both pools. Waits for checked-out connections until `deadlineMs` has elapsed, then
   * destroys what remains. Idempotent: a second call returns the first call's promise.
   * Never rejects.
   */
  close(options: { deadlineMs: number }): Promise<DatabaseCloseResult>
}
```

### 6.2 Supporting Types

```typescript
/** Closed set of engines the package names. An external adapter may use another string. */
export const DATABASE_ENGINES = ['postgres', 'mongodb', 'mysql'] as const
export type DatabaseEngine = (typeof DATABASE_ENGINES)[number] | (string & {})

export interface DatabaseAdapterContext {
  /** The name this adapter instance was registered under. */
  connectionName: string
  /** Where the adapter reports pool events and acquire timings. Never throws. */
  observer: IDatabaseAdapterObserver
}

export interface IDatabaseAdapterObserver {
  /** One attempt to obtain a connection ended. */
  acquire(observation: {
    pool: DatabasePoolName
    /** From the caller's request to the outcome, in milliseconds (fractional allowed). */
    durationMs: number
    outcome: 'acquired' | 'timeout' | 'error'
  }): void
  /** A pool lifecycle event. */
  event(observation: {
    pool: DatabasePoolName
    event: 'connection_opened' | 'connection_closed' | 'idle_error' | 'cancel_not_sent'
    /** Present for `idle_error`. Reported to `events.onEvent`, never rethrown. */
    error?: unknown
    /** Present for `cancel_not_sent`: why no cancel request was sent. The only detail it carries. */
    reason?: DatabaseCancelNotSentReason
  }): void
}

/** The context of one read: how long it may take and who may cancel it. */
export interface DatabaseReadContext {
  /** Server-side and client-side time limit of the read, in milliseconds. */
  timeoutMs: number
  /** Aborted when the caller stops waiting. The adapter must stop the read and free the connection. */
  signal: AbortSignal
  /**
   * Called when a read is cut short and no cancel request could be sent for it, so the statement
   * keeps running on the server. An adapter sets it for the executor of its own reads; the core
   * leaves it unset. It must not throw; an executor absorbs a throw.
   */
  onCancelNotSent?: (reason: DatabaseCancelNotSentReason) => void
}

export interface DatabaseAdapterDescription {
  engine: DatabaseEngine
  /** The driver package name and the version that was loaded, `null` before `open`. */
  driver: { name: string; version: string | null }
  /** The resolved neutral pool budget of the application pool. */
  pool: ResolvedDatabasePoolOptions
  /** The most connections the admin pool opens. */
  adminMaxConnections: number
  /** Whether the admin pool uses credentials of its own. */
  hasDedicatedAdminCredentials: boolean
  /** Whether transport encryption is requested. `null` when the adapter cannot tell from options. */
  isTlsEnabled: boolean | null
}

export interface DatabaseCloseResult {
  /** True when every connection closed before the deadline. */
  isGraceful: boolean
  /** Connections destroyed because the deadline passed. */
  destroyedConnections: number
}
```

`classifyError` returns a member of a closed set:

```typescript
export const DATABASE_OUTAGE_REASONS = [
  'unreachable', // refused, no route, name not resolved
  'timeout', // connecting or answering took too long
  'pool_exhausted', // no connection became free within acquireTimeoutMs
  'connection_lost', // an established connection was cut
  'server_unavailable', // the server said it is starting up, shutting down or recovering
  'too_many_connections', // the server refused a new connection for lack of slots
  'read_only', // a write reached a server that accepts reads only (a failover in progress)
  'closed', // the pool was used after shutdown began
  'authentication_failed', // the server refused the credentials (the operator's to fix)
  'store_not_found' // the server has no database of that name (the operator's to fix)
] as const
export type DatabaseOutageReason = (typeof DATABASE_OUTAGE_REASONS)[number]
```

The last two are not "try again later": they are a connection the server refuses for a reason only
an operator can cure. They are reasons of the same typed error, `database.unavailable` (HTTP 503:
from the caller's side the service cannot reach its store), because the driver's own message names
the user or the database and would otherwise reach a response. The driver's error stays on `cause`
and in the raw `error` of the event; a permission error stays what it is.

### 6.3 Capabilities

```typescript
export type DatabaseCommonRead =
  'store_size' | 'datasets' | 'sessions' | 'slow_operations' | 'admin_access'

export interface DatabaseCapabilities {
  engine: DatabaseEngine
  contractVersion: number
  /** Which common reads this engine answers. A read listed `false` returns `not_supported`. */
  commonReads: Readonly<Record<DatabaseCommonRead, boolean>>
  /** What a dataset is called in this engine, for labels: 'table', 'collection'. */
  datasetKinds: readonly DatasetKind[]
  /** What groups datasets in this engine: 'schema' (PostgreSQL), 'database' (MySQL), `null` (none). */
  datasetNamespaceKind: 'schema' | 'database' | null
  /** Which optional dataset figures this engine reports; an unlisted one is always `null`. */
  datasetFigures: Readonly<Record<'dataBytes' | 'indexBytes' | 'recordEstimate', boolean>>
  /** Which sort keys `listDatasets` accepts on this engine. */
  datasetSortKeys: readonly DatasetSortKey[]
  /** The session states this engine can tell apart; a state not listed is never reported. */
  sessionStates: readonly SessionState[]
  /** Whether sessions can be grouped by client address. */
  hasSessionClients: boolean
  /** Where slow operations come from, and what that source can and cannot say. */
  slowOperations: {
    /** A stable name of the source: 'pg_stat_statements', 'profiler', 'performance_schema'. */
    source: string
    /** True when a row aggregates many executions; false when each row is one execution. */
    isAggregated: boolean
    /** Which sort keys `listSlowOperations` accepts on this engine. */
    sortKeys: readonly SlowOperationSortKey[]
    /** Whether the record count of an operation is reported. */
    hasRecordCount: boolean
    /** Whether the source must be set up on the server before it answers (§17). */
    needsServerSetup: boolean
  }
  /** The engine-specific sections this adapter offers (§10.6). */
  sections: readonly DatabaseEngineSectionDescriptor[]
}

export interface DatabaseEngineSectionDescriptor {
  /** `<engine>.<snake_case>`, e.g. 'postgres.vacuum'. Unique within the adapter. */
  id: string
  /** A short English title for a dashboard heading. */
  title: string
  /** One sentence saying what the section reports. */
  description: string
  /** Whether the section is a list that honours `limit`. */
  isList: boolean
}
```

Capabilities are **static**: they describe what the engine and the adapter can do, not what the
server at the other end has set up today. Whether `pg_stat_statements` is installed is a fact about
a server, read by `readSlowOperationSource` (§6.4) and published by `describeConfig()` (§10.4).
Keeping the two apart means capabilities need no connection and never fail.

### 6.4 `IDatabaseAdminReader`

Every method takes a `DatabaseReadContext`, runs on the **admin pool**, and resolves an
`AdminReadOutcome<T>`, except `readSlowOperationSource` and `readServerVersion`, which resolve their
value directly. A method rejects with the driver's own error (the core translates it), with
`database.not_ready` outside the `open` state (§6.6), or with `database.admin_busy` when no
connection of the admin pool became free within `context.timeoutMs` — "not supported" and "not
available" are outcomes, not errors.

```typescript
/**
 * `remedy` is a stable code of the step that would make the read available (§17.4), or `null`
 * when the adapter names none. The service copies it to the envelope unchanged.
 */
export type AdminReadOutcome<T> =
  | { status: 'ok'; data: T }
  | { status: 'not_supported' }
  | { status: 'not_available'; reason: AdminUnavailableReason; remedy: string | null }

/** Why a supported read has no data on this server. A closed set. */
export type AdminUnavailableReason =
  | 'source_not_installed' // the extension, plugin or schema is absent
  | 'source_not_loaded' // installed but not active (needs configuration and a restart)
  | 'source_disabled' // present and switched off at runtime
  | 'insufficient_privilege' // the role may not read it
  | 'not_a_member' // a cluster-only read on a server that is not in one

export interface IDatabaseAdminReader {
  /** Total size of the store the connection addresses. */
  readStoreSize(context: DatabaseReadContext): Promise<AdminReadOutcome<StoreSize>>

  /**
   * The largest datasets. `limit` is already validated and within bounds. The adapter returns at
   * most `limit + 1` items; the extra item tells the core the list was truncated. An engine with no
   * single bounded read of the ranking lets its adapter examine at most a fixed number of datasets
   * (a constant of the adapter); when the store holds more, the adapter ranks the examined ones and
   * sets `isScanTruncated`, and the core reports the list as truncated (§10.5).
   */
  readDatasets(
    params: { limit: number; sortBy: DatasetSortKey },
    context: DatabaseReadContext
  ): Promise<AdminReadOutcome<RawDatasets>>

  /**
   * Server sessions of this store by state, and optionally by client address. Addresses are
   * returned raw; the core masks them before anything leaves the service. `clientAddressLimit` is
   * already validated; `0` means "do not read addresses" and `byClient` is then `null`. Otherwise
   * the adapter returns at most `clientAddressLimit + 1` distinct addresses, the ones with the most
   * sessions first; the extra one tells the core the set was cut.
   */
  readSessions(
    params: { clientAddressLimit: number },
    context: DatabaseReadContext
  ): Promise<AdminReadOutcome<RawSessions>>

  /**
   * What the account of the admin pool may do beyond reading: whether it bypasses the engine's
   * permission checks and whether it holds a privilege that lets it change data or schema. A check
   * the engine could not answer is `null` in the result, never `false`.
   */
  readAdminAccess(context: DatabaseReadContext): Promise<AdminReadOutcome<AdminAccess>>

  /** The state of the slow-operation source on this server. Never `not_supported` when
   *  `commonReads.slow_operations` is true. */
  readSlowOperationSource(context: DatabaseReadContext): Promise<SlowOperationSourceState>

  /**
   * The version of the server the admin pool reaches, as the server reports it, read from the
   * server on every call (`describe().driver.version` is the client driver's, not the server's).
   * `null` when the engine does not report one. Never a host, a path or a setting other than the
   * version. Published by `describeConfig()` (§10.4).
   */
  readServerVersion(context: DatabaseReadContext): Promise<string | null>

  /**
   * The slowest operations. `textMaxLength` is the cap in UTF-16 units; the adapter asks the
   * server for no more than that (plus one unit to detect truncation) and never fetches a full
   * text to cut it locally. An item's `text` is set only when the adapter has established that the
   * text it returns carries no constant (§13.4); otherwise it is `null` with
   * `textWithheldReason: 'possible_literal'`, and the item keeps its identifier and its figures.
   * An operation the source hides from the account entirely is never dropped in silence: the
   * adapter reports it through `hasHiddenOperations`, or resolves `not_available` /
   * `insufficient_privilege` when nothing visible ranks.
   */
  readSlowOperations(
    params: {
      limit: number
      sortBy: SlowOperationSortKey
      minCalls: number
      textMaxLength: number
    },
    context: DatabaseReadContext
  ): Promise<AdminReadOutcome<RawSlowOperations>>

  /**
   * One engine-specific section. `sectionId` is one of the ids in `describeCapabilities().sections`;
   * the core has already refused any other.
   */
  readSection(
    sectionId: string,
    params: { limit: number },
    context: DatabaseReadContext
  ): Promise<AdminReadOutcome<unknown>>
}
```

### 6.5 The Common Read Model

The names are engine-neutral. Four terms are defined once and used everywhere:

- **Store** — the database a connection addresses: a PostgreSQL database, a MongoDB database, a
  MySQL schema.
- **Dataset** — the engine's unit of stored records: a table in PostgreSQL and MySQL, a collection
  in MongoDB. "Table" and "collection" appear only as values of `kind`.
- **Operation** — one unit of work the server ran: a statement in PostgreSQL and MySQL, a command in
  MongoDB.
- **Session** — a client connection as the server sees it. ("Connection" is reserved for a named
  registration in this library.)

```typescript
export interface StoreSize {
  /** The store's own name, as the server reports it. */
  store: string
  /** Bytes on disk for the whole store, data and indexes together. */
  totalBytes: number
  /** Bytes of data alone, or `null` when the engine does not report the split. */
  dataBytes: number | null
  /** Bytes of indexes alone, or `null` when the engine does not report the split. */
  indexBytes: number | null
}

export const DATASET_KINDS = ['table', 'collection'] as const
export type DatasetKind = (typeof DATASET_KINDS)[number]
export type DatasetSortKey = 'total_bytes' | 'record_estimate'

export interface DatasetStats {
  /** The grouping the dataset lives in (a schema, a database), or `null` when the engine has none. */
  namespace: string | null
  name: string
  kind: DatasetKind
  /** Bytes on disk including indexes. */
  totalBytes: number
  /** Bytes excluding indexes, or `null`. */
  dataBytes: number | null
  /** Bytes of this dataset's indexes, or `null`. */
  indexBytes: number | null
  /** The engine's own ESTIMATE of the record count, or `null`. Never an exact count. */
  recordEstimate: number | null
}

/** What an adapter returns for the dataset read. */
export interface RawDatasets {
  /** At most `limit + 1` datasets, in the order `sortBy` asks for. */
  items: readonly DatasetStats[]
  /**
   * True when the adapter stopped examining datasets at a ceiling of its own before it had examined
   * every dataset of the store: `items` then ranks the examined datasets only. False when every
   * dataset was examined, which is always the case for an engine whose statement ranks the whole
   * store (§11.3).
   */
  isScanTruncated: boolean
}

export const SESSION_STATES = [
  'active', // running an operation
  'idle', // connected, waiting for the client
  'idle_in_transaction', // inside an open transaction, not running anything
  'other', // a state the engine reports and this model does not name
  'unknown' // the engine withheld or did not track the state
] as const
export type SessionState = (typeof SESSION_STATES)[number]

/** What an adapter returns; client addresses are still raw. */
export interface RawSessions {
  /**
   * Sessions of this store, all states; of the whole server when the engine cannot tell. When the
   * engine hides what a server process is from an account that may not inspect it, the adapter
   * counts that process here and under `unknown` rather than drop it, so `total` may include
   * background processes of the store the account could not tell from sessions (§11.4).
   */
  total: number
  /** The server's ceiling for all stores and roles together, or `null` when not readable. */
  limit: number | null
  /** One entry per state in `capabilities.sessionStates`, zero included. */
  byState: readonly { state: SessionState; count: number }[]
  /**
   * Sessions waiting on a lock, among those whose state the account can see, or `null` when the
   * engine does not report it.
   */
  waitingOnLock: number | null
  /**
   * Distinct raw client addresses with their session counts, most sessions first, at most
   * `clientAddressLimit + 1` of them. `null` when the engine cannot group by client or when
   * `clientAddressLimit` is `0`.
   */
  byClient: readonly { address: string; count: number }[] | null
}

/** Sessions grouped by masked client address (§13.5). */
export interface SessionClientGroups {
  /** Masked address groups, most sessions first, then by address. At most `clientLimit` entries. */
  groups: readonly { address: string; count: number }[]
  /** True when more masked groups existed than `clientLimit` and the smallest were left out. */
  isTruncated: boolean
  /**
   * True when the server showed at most `clientAddressLimit` distinct addresses, so every address
   * was read and each `count` is exact for the sessions whose address the admin account can see.
   * False when the address set was cut: the addresses with the fewest sessions were not read, each
   * `count` is a floor, and a group made only of such addresses is absent.
   */
  hasExactCounts: boolean
}

/** What the service returns: the same, with `byClient` masked, merged and flagged. */
export interface SessionsByState extends Omit<RawSessions, 'byClient'> {
  /** `null` when the engine cannot group by client or when `clientLimit` is `0`. */
  byClient: SessionClientGroups | null
}

/** What the account of the admin pool may do beyond reading. */
export interface AdminAccess {
  /** True when the account bypasses the engine's permission checks. `null` when not answered. */
  isSuperuser: boolean | null
  /**
   * True when the account holds at least one privilege that lets it change data or schema, as the
   * adapter defines it for its engine (§11.7 for PostgreSQL). False only when every check the
   * adapter makes answered "no". `null` when no check answered "yes" and at least one could not be
   * answered.
   */
  canWrite: boolean | null
}

export type SlowOperationSortKey = 'total_time' | 'mean_time' | 'calls'

/** Why an operation's text is `null`. A closed set. */
export const OPERATION_TEXT_WITHHELD_REASONS = [
  'server_withheld', // the server did not show the text to this account
  'not_recorded', // the source holds no text for the operation
  'possible_literal', // the adapter could not establish that the text carries no constant
  'sensitive_pattern' // the text matched a sensitive pattern (§13.4)
] as const
export type OperationTextWithheldReason = (typeof OPERATION_TEXT_WITHHELD_REASONS)[number]

export interface SlowOperation {
  /** The engine's identifier of the operation shape, as a string. Opaque. */
  id: string
  /**
   * The text of the operation with every constant replaced by a placeholder, capped. It is set
   * only when the adapter established that the returned text carries no constant; a normalised
   * text is not assumed to be one. `null` when the server withheld it from the account, when the
   * source holds none, or when the library withheld it (§13.4).
   */
  text: string | null
  /** True when `text` was cut at the cap. False when `text` is `null`. */
  isTextTruncated: boolean
  /** Why `text` is `null`; `null` when `text` is set. */
  textWithheldReason: OperationTextWithheldReason | null
  /** Executions aggregated in this row. 1 when the source is not aggregated. */
  calls: number
  /** Total execution time across `calls`, in milliseconds. */
  totalTimeMs: number
  /** `totalTimeMs / calls`, in milliseconds. */
  meanTimeMs: number
  /** Records returned or affected across `calls`, or `null` when the source has no such figure. */
  records: number | null
  /** The dataset or namespace the operation ran against, when the source reports one; else `null`. */
  target: string | null
}

export interface RawSlowOperations {
  items: readonly SlowOperation[]
  /** When the source last started counting, ISO 8601, or `null` when it does not say. */
  since: string | null
  /** Shapes the source dropped for lack of room since `since`, or `null` when it does not say. */
  evictions: number | null
  /**
   * True when the source holds operations of this store that it hides from the account entirely,
   * identifier and text together: `items` then ranks the visible operations only, and an item's
   * `calls` and times leave out the hidden executions of the same shape. False when the source hid
   * nothing. `null` when the engine cannot tell. When nothing visible ranks and something is
   * hidden, the read resolves `not_available` / `insufficient_privilege` instead (§11.5).
   */
  hasHiddenOperations: boolean | null
}

export interface SlowOperationSourceState {
  /** The same name as `capabilities.slowOperations.source`. */
  source: string
  state: 'available' | AdminUnavailableReason
  /** The source's own version, when it has one. */
  version: string | null
  /** A stable code of the step that would make it available (§17), or `null` when available. */
  remedy: string | null
}
```

**Numbers.** Every count and byte figure is a JavaScript `number`. An adapter reads 64-bit values
from the driver as text, converts them exactly, and if one exceeds `Number.MAX_SAFE_INTEGER` it
rejects the read (surfaced as `database.admin_read_failed`). It never returns a rounded figure. In
bytes the bound is 8 PiB; reaching it means the model needs a wider type, not a silent
approximation.

**Estimates are named as estimates.** `recordEstimate` is the engine's own statistic. The library
never runs a `count(*)` over a dataset: on a large table that is an unbounded read.

### 6.6 Lifecycle

```
            open()                      close()
 created ───────────► open ───────────────────────► closing ───────► closed
    │                  │  handle(), ping(), admin()     │
    │                  │  poolSnapshot()                │
    └── describe(), describeCapabilities(), poolSnapshot(), classifyError(): any state
```

| State     | `handle()` / `ping()` / reader methods                | `poolSnapshot()` |
| --------- | ----------------------------------------------------- | ---------------- |
| `created` | reject with `database.not_ready`                      | zeros            |
| `open`    | work                                                  | live             |
| `closing` | reject with `database.not_ready` (`reason: 'closed'`) | live             |
| `closed`  | reject with `database.not_ready` (`reason: 'closed'`) | zeros            |

An adapter instance is single-use: after `closed` it cannot be opened again.

### 6.7 What an Adapter May Not Do

These rules are part of the contract. The conformance kit and the build gates check the ones that
can be checked mechanically; the rest are review rules (§16.4).

1. **No free-form query parameter.** No option and no method parameter carries statement text, a
   filter document, an aggregation pipeline, a command name or an identifier that is placed into a
   statement.
2. **No connection string in any output.** Not in `describe()`, an error message, an error
   `details`, an event payload, a log line or a section. The same holds for a host, a port, a user
   name and a password.
3. **No unbounded read.** Every reader method applies a row limit and the server-side time limit of
   its `DatabaseReadContext`, and honours its `signal`.
4. **No write.** A reader method issues nothing that changes data, schema, configuration or
   statistics, and nothing that signals another session.
5. **No reader on the application pool.** Reader methods use the admin pool only.
6. **No fabricated value.** A figure the engine did not report is `null`; a read it cannot answer is
   `not_supported`.
7. **No throw from `classifyError`, `describe`, `describeCapabilities`, `poolSnapshot` or `close`.**
8. **No driver import at module load of another subpath.** The driver is imported only inside the
   adapter's own subpath.
9. **No environment read.** An adapter takes its options as arguments.
10. **No private driver field.** A count or a state comes from the driver's documented API or its
    documented events, or it is `null`.
11. **No operation text that is not proved free of constants.** A source that normalises is not
    taken on trust: the adapter checks the text it is about to return with a deterministic function
    over that text and whether it was cut, written for the engine's own syntax, and returns it only when the check finds no
    constant. A text that fails, or that the engine never normalised, is returned as `null` with
    `textWithheldReason: 'possible_literal'` (or as a shape the adapter derives with no value in
    it). The check errs toward withholding (§13.4).
12. **No section that repeats a common read, and no raw client address or operation text in a
    section.** The core masks and caps the fields of the common model; a section must not open a
    second route around them. A section may carry the engine's own breakdown of a figure the common
    model summarises, as `postgres.server` does for the admin account's privileges, and may report
    the server version beside the engine's own form of it, as `postgres.server` reports the version
    string, read by the same expression as `readServerVersion`, beside `server_version_num` (§11.6,
    §11.8).
13. **No setup.** An adapter reports that an extension, a profiler or a privilege is missing; it
    never creates, enables or grants one.
14. **No logger.** Diagnostics go to the observer the core passes at `open`.

---

## 7. The PostgreSQL Adapter (`./postgres`)

### 7.1 Factory

```typescript
/**
 * Builds a PostgreSQL adapter over the `pg` driver.
 *
 * @throws DatabaseException `database.invalid_options` for a malformed option (§7.3).
 */
export function postgresAdapter(options: PostgresAdapterOptions): IDatabaseAdapter<Pool>
```

The factory validates and resolves its options and opens nothing. `pg` is imported when `open` runs,
so constructing the adapter in a process that will never open it (a unit test that replaces the
module) does not need the driver.

### 7.2 `PostgresAdapterOptions`

```typescript
import type { ConnectionOptions as TlsConnectionOptions } from 'node:tls'

export interface PostgresAdapterOptions {
  /** A `postgres://` or `postgresql://` URL. Either this or `host` is required. */
  connectionString?: string
  host?: string
  /** Default: the driver's (5432). */
  port?: number
  user?: string
  /** A string, or a function resolved by the driver for each new connection (rotating credentials). */
  password?: string | (() => string | Promise<string>)
  database?: string
  /** `true`, `false` or Node TLS options. Default: the driver's (taken from the URL when present). */
  ssl?: boolean | TlsConnectionOptions
  /** Reported by the server in its session list. Default: unset. */
  applicationName?: string

  /** The neutral pool budget (§4.1). */
  pool?: DatabasePoolOptions
  /** Checkouts after which a connection is replaced. Integer from 1. Default: unset (no limit). */
  maxUses?: number
  /** TCP keep-alive on every connection. Default: true. */
  keepAlive?: boolean
  /** Delay before the first keep-alive probe. 0 to 2147483647 ms. Default: 10000. */
  keepAliveInitialDelayMs?: number

  /** Server-side limit for every statement of the APPLICATION pool. Default: unset. */
  statementTimeoutMs?: number
  /** Server-side limit for waiting on a lock. Default: unset. */
  lockTimeoutMs?: number
  /** Server-side limit for a session idle inside a transaction. Default: unset. */
  idleInTransactionSessionTimeoutMs?: number
  /** Client-side limit for one query call. Default: unset. */
  queryTimeoutMs?: number

  /** The admin pool (§2.4). */
  admin?: PostgresAdminOptions
}

export interface PostgresAdminOptions {
  /** Credentials of a dedicated monitoring role (§17.1). Default: the connection's own. */
  connectionString?: string
  user?: string
  password?: string | (() => string | Promise<string>)
  /** Most connections the admin pool opens. Integer, 1 to 5. Default: 2. */
  maxConnections?: number
  /**
   * Whether the boot is refused when the admin role is a superuser or can write. Default: false.
   * A role whose answer is unknown (`null`) is not refused.
   */
  shouldRefuseWritableRole?: boolean
}
```

How the neutral pool budget maps onto `pg` (option names and defaults verified in the driver's pool
documentation and source, Appendix C):

| Neutral option      | `pg` pool option          | Library default | `pg` default     | Note                                                                              |
| ------------------- | ------------------------- | --------------- | ---------------- | --------------------------------------------------------------------------------- |
| `max`               | `max`                     | `10`            | `10`             |                                                                                   |
| `min`               | `min`                     | `0`             | `0`              | `pg` does not open the floor ahead of use; it stops reaping below it              |
| `acquireTimeoutMs`  | `connectionTimeoutMillis` | `10000`         | `0` (no timeout) | The library refuses `0`: a caller that waits for ever is an outage nobody can see |
| `idleTimeoutMs`     | `idleTimeoutMillis`       | `10000`         | `10000`          | `0` disables reaping                                                              |
| `maxLifetimeMs`     | `maxLifetimeSeconds`      | `0`             | `0` (disabled)   | Rounded up to whole seconds                                                       |
| (adapter) `maxUses` | `maxUses`                 | unset           | `Infinity`       |                                                                                   |

The admin pool is built with `max: admin.maxConnections`, `min: 0`, `idleTimeoutMillis: 10000`,
`connectionTimeoutMillis: 30000` (the upper bound of an admin read's time limit, as a backstop), and
`application_name` set to the connection's `applicationName` followed by `:admin` (or
`nest-database:admin` when unset), so an operator can tell the library's own sessions apart in the
session list. Every admin session also starts with `default_transaction_read_only = on`, sent as the
startup parameter `options` (`-c default_transaction_read_only=on`), so a read-only session does not
depend on the role's own setting; the read envelope's `BEGIN TRANSACTION READ ONLY` stays the
guarantee. A connection URL that carries its own `options` parameter replaces it, because the
driver lets URL parameters override the pool configuration. With `admin.shouldRefuseWritableRole`
the boot reads the admin role's access (§11.7) and refuses with `database.invalid_options` (option
`admin.shouldRefuseWritableRole`) when it is a superuser or can write; the pools are closed before
the error is thrown. It refuses only what that read sees: it does not see `EXECUTE` on a
`SECURITY DEFINER` function, or `rolbypassrls`; a scan cut at
its limit that found nothing answers `null` and does not refuse; a role read that throws does
refuse the boot: with `database.unavailable` (the closed `reason`, the driver's error on `cause`) when the error is a recognised
outage, with the error the read raised otherwise. `applicationName` is a string of at most 57 UTF-8 bytes without control characters
(C0, DEL, C1), so that the name and the suffix fit the 63 bytes the server keeps; any other value
is refused with `database.invalid_options` naming `applicationName`. The wait for an admin connection is bounded per read, because the read's time limit
reaches the adapter only in its `DatabaseReadContext`: the reader stops waiting at `timeoutMs`,
rejects with `database.admin_busy`, and returns to the pool a connection that arrives later.

**`parsePoolParametersFromUrl(connectionString)`.** Several ORMs document pool parameters as query
parameters of the connection URL (`connection_limit`, `pool_timeout` in seconds), which `pg` does
not read. This exported helper returns a `DatabasePoolOptions` from `connection_limit` → `max`,
`pool_timeout` → `acquireTimeoutMs`, `pool_min` → `min` and `pool_idle_timeout` → `idleTimeoutMs`,
accepting only a run of decimal digits within the bounds of §4.1 and ignoring anything else. It is
opt-in: the application spreads its result into `pool` if it wants the URL to carry the budget.

### 7.3 Validation

`postgresAdapter` throws `database.invalid_options` when:

- neither `connectionString` nor `host` is given
- `connectionString` is not a URL with the `postgres:` or `postgresql:` scheme (`details` says
  `connectionString` is invalid and never repeats it)
- a `pool` field is outside the bounds of §4.1, is not an integer, or `min` exceeds `max`
  (checked by the core's `validatePoolOptions`, shared by every adapter)
- `acquireTimeoutMs` is `0`
- a timeout option is negative, not an integer, or above 2147483647
- `admin.maxConnections` is not an integer from 1 to 5
- `admin.shouldRefuseWritableRole` is not a boolean
- `maxUses` is not an integer from 1
- `admin.user` is given without `admin.password`, or the reverse, when no `admin.connectionString`
  is given

`port`, `ssl` and `password` shapes are left to the driver; the adapter does not second-guess what
`pg` accepts.

### 7.4 The Handle and its Providers

The handle is a `pg.Pool`. To make it injectable by a typed token:

```typescript
/** The injection token of a connection's pool. One Symbol per name, the same on every call. */
export function getPostgresPoolToken(name?: string): symbol

/** A provider resolving the pool of `name` from `DatabaseService`. */
export function providePostgresPool(name?: string): FactoryProvider<Pool>

/** Parameter decorator: `@Inject(getPostgresPoolToken(name))`. */
export function InjectPostgresPool(name?: string): ParameterDecorator
```

`providePostgresPool` resolves through `DatabaseService.handle(name)` and verifies that the
connection's engine is `postgres`; registering it against a connection of another engine fails the
boot with `database.invalid_options`.

**The application does not end the pool.** The library owns disposal. An ORM driver adapter that is
handed an external pool must be told so (most take a "dispose the external pool" flag whose default
leaves it open; that default is what this library needs). If the application also ends the pool, the
second `end` is absorbed by the adapter.

### 7.5 Measuring Acquisition

`pg` reports no acquire duration. Its pool emits `acquire` when a client is checked out, with no
start time, and exposes the counts `totalCount`, `idleCount` and `waitingCount`.

The adapter therefore builds the pool from a subclass of `pg.Pool` that overrides `connect` and
measures from the call to its outcome, for both the promise and the callback form. `pool.query`
obtains its client through `this.connect` (verified in the driver's source), so a query issued
directly on the pool is measured too. The subclass adds no other behaviour and no public member.

| Outcome    | When                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------- |
| `acquired` | `connect` resolved with a client                                                                |
| `timeout`  | `connect` failed with the pool's wait-timeout error (`timeout exceeded when trying to connect`) |
| `error`    | `connect` failed with anything else                                                             |

Pool figures come from the driver's counters:

| Figure    | Source                   |
| --------- | ------------------------ |
| `limit`   | the resolved `max`       |
| `open`    | `totalCount`             |
| `idle`    | `idleCount`              |
| `inUse`   | `totalCount - idleCount` |
| `waiting` | `waitingCount`           |

Pool events map as: `connect` → `connection_opened`, `remove` → `connection_closed`, `error` (an
idle client failed) → `idle_error`.

A read that the caller aborted, or that passed its deadline, makes the adapter send the server a
cancel request before it destroys the connection. When none can be sent (`unsupported`: the client
has no driver connection class to send it from; `failed`: sending threw), the adapter reports
`cancel_not_sent` on the admin pool with that reason and nothing else, and the read still rejects
with the original abort or deadline error. A sent cancel reports nothing. `cancel_not_sent` means an
admin read was cut short and the server was not told to stop it: alert on it. A cancel that fails
after the adapter has closed is not reported (no channel remains).

### 7.6 Ping

`SELECT 1` on a client checked out with `pool.connect`, raced against the context's deadline and
its `signal`. On success the client is released. On the deadline or an abort the adapter rejects
with a timeout error and releases the client with the destroy flag, so an unanswered ping never
keeps a connection of the application pool; a client that arrives after the deadline is released
at once. Nothing is read from the result.

### 7.7 Capabilities

| Capability                        | Value                                                                                               |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `commonReads`                     | all five `true`                                                                                     |
| `datasetKinds`                    | `['table']`                                                                                         |
| `datasetNamespaceKind`            | `'schema'`                                                                                          |
| `datasetFigures`                  | `dataBytes`, `indexBytes`, `recordEstimate` all `true`                                              |
| `datasetSortKeys`                 | `['total_bytes', 'record_estimate']`                                                                |
| `sessionStates`                   | `['active', 'idle', 'idle_in_transaction', 'other', 'unknown']`                                     |
| `hasSessionClients`               | `true`                                                                                              |
| `slowOperations.source`           | `'pg_stat_statements'`                                                                              |
| `slowOperations.isAggregated`     | `true`                                                                                              |
| `slowOperations.sortKeys`         | `['total_time', 'mean_time', 'calls']`                                                              |
| `slowOperations.hasRecordCount`   | `true`                                                                                              |
| `slowOperations.needsServerSetup` | `true`                                                                                              |
| `sections`                        | `postgres.vacuum`, `postgres.buffer_cache`, `postgres.database_activity`, `postgres.server` (§11.6) |

---

## 8. Outage Translation

### 8.1 The Problem

A driver error is not an `HttpException`. A framework that receives one answers a bare 500, which
reads as a bug in the application while the truth is a transient condition of a dependency. Every
backend ends up writing the same list of error codes and messages, and each list is slightly
different.

### 8.2 The Rule

`DatabaseService.toUnavailable(error, name?)`:

1. If `error` is already a `DatabaseException`, return it when its code is `database.unavailable`,
   else `null`.
2. Walk `error` and then `error.cause`, at most 8 links, stopping at a value already visited.
3. For each link, ask the connection's `outageClassifiers` in order, then the adapter's
   `classifyError`. A classifier that throws is treated as answering "no".
4. On the first reason found, return
   `new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, { connection, reason }, undefined, { cause: error })`.
5. Otherwise return `null`.

The exception carries the connection **name** and the reason, both from closed sets. The driver's
error travels on `cause`, which the application's logger reads and the HTTP serializer never
writes. What of the exception reaches the response body is the exception filter's decision (§8.5).

`DatabaseService.translateOutage(error)` applies the same rule without a connection name: it runs
steps 1 to 5 for each registered connection in declaration order and collects the connections that
found a reason. With one such connection the exception names it. With several (two connections on
one engine recognise the same driver error) the reason is the first one found and
`details.connection` is omitted: the caller did not say where the error came from, and the library
does not guess.

```typescript
/**
 * A classifier for errors the adapter cannot know: an ORM's own error classes, which wrap the
 * driver's and may not keep it on `cause`.
 *
 * @returns The reason, or `null`/`undefined` when the error is not an outage.
 */
export type DatabaseOutageClassifier = (error: unknown) => DatabaseOutageReason | null | undefined
```

### 8.3 What the PostgreSQL Adapter Classifies

Socket codes are Node's; SQLSTATE codes are PostgreSQL's (Appendix C); messages are the driver's own
and were read in its source (they are not part of its documented API — see §23, R4).

| Matched on                                                                                                                                                                            | Reason                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `code` `ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH`, `ENOTFOUND`, `EAI_AGAIN`                                                                                                        | `unreachable`           |
| `code` `ETIMEDOUT`; message `Connection terminated due to connection timeout`; message `timeout expired`                                                                              | `timeout`               |
| message `timeout exceeded when trying to connect`                                                                                                                                     | `pool_exhausted`        |
| `code` `ECONNRESET`, `EPIPE`; message `Connection terminated unexpectedly`; message `Connection terminated`; message `Client has encountered a connection error and is not queryable` | `connection_lost`       |
| SQLSTATE class `08` (`08000`, `08001`, `08003`, `08004`, `08006`, `08007`, `08P01`)                                                                                                   | `connection_lost`       |
| SQLSTATE `57P01` (admin_shutdown), `57P02` (crash_shutdown), `57P03` (cannot_connect_now)                                                                                             | `server_unavailable`    |
| SQLSTATE `53300` (too_many_connections)                                                                                                                                               | `too_many_connections`  |
| SQLSTATE `25006` (read_only_sql_transaction)                                                                                                                                          | `read_only`             |
| SQLSTATE `28000` (invalid_authorization_specification), `28P01` (invalid_password)                                                                                                    | `authentication_failed` |
| SQLSTATE `3D000` (invalid_catalog_name)                                                                                                                                               | `store_not_found`       |
| message `Cannot use a pool after calling end on the pool`; message `Client was closed and is not queryable`                                                                           | `closed`                |

Deliberately **not** classified: `57014` (query_canceled — a statement timeout is the caller's slow
work, not an outage), `42501` (insufficient privilege), `53100` / `53200` (disk full, out of memory: real incidents, but retrying
the same request does not help and hiding them behind "unavailable" would), and anything
unrecognised. Those keep their original behaviour, so a real defect is still a 500.

A message is matched by equality against the driver's exact text, never by substring: a substring
match would classify an application error whose message happens to quote one.

### 8.4 What It Does Not Do

- It does not retry. A retry policy is the application's.
- It does not open a circuit breaker.
- It does not classify what is not an outage. An error no classifier recognises leaves the library
  exactly as it entered, by identity.
- It does not render a response. The exception is thrown; the application's exception filter
  writes the body (§8.5).

### 8.5 Automatic Translation — `DatabaseOutageInterceptor`

**DECISION (D27).** The core applies the rule of §8.2 to every route handler by itself.

```typescript
@Injectable()
export class DatabaseOutageInterceptor implements NestInterceptor {
  constructor(@Inject(DatabaseService) database: DatabaseService)

  /**
   * @param context - The execution context; not inspected.
   * @param next - The rest of the pipeline.
   * @returns The handler's stream. On an error it fails with the outage exception when
   *   a registered connection recognises an outage in it, and with the error itself otherwise.
   */
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown>
}
```

**Registration.** `BymaxDatabaseModule` lists a factory provider under `APP_INTERCEPTOR` among its
own providers, with `DatabaseService` and `BYMAX_DATABASE_OPTIONS` injected by explicit token. The
factory returns a `DatabaseOutageInterceptor` when `isOutageTranslationEnabled` is not `false`, and
otherwise an interceptor that returns the handler's stream unchanged. The class itself reads no
option and always translates. The application registers nothing. The interceptor is a singleton: it
has no `Scope.REQUEST` and keeps no state between calls. A provider bound
under `APP_INTERCEPTOR` applies to every handler of the application whichever module declares it,
so the translation does not depend on `isGlobal`.

**What it does with an error.** The interceptor acts on the error path only; a request that
succeeds costs one operator in the stream.

| The handler failed with                                         | The interceptor                                                                 |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A `DatabaseException`, whatever its code                        | Rethrows it, by identity. `guard` or the admin service already decided          |
| Any other `HttpException`                                       | Rethrows it, by identity, without inspecting its `cause`: it is a chosen answer |
| Anything else in which `translateOutage` finds an outage (§8.2) | Throws the `database.unavailable` exception, the original error on `cause`      |
| Anything else                                                   | Rethrows it, by identity. A defect stays a 500                                  |
| Any error, globally with `isOutageTranslationEnabled: false`    | Rethrows it, by identity                                                        |

A raw driver error, an ORM error that keeps the driver's on `cause`, and an ORM error covered by an
`outageClassifiers` entry are all "anything else in which an outage is found". The `unavailable`
event (§9.3) is emitted once, by whichever of `guard` and the interceptor made the translation.

**How it coexists with the error envelope.** The interceptor never writes a response. It rethrows,
and the application's exception filter answers. With `@bymax-one/nest-core`, that filter is the
envelope filter, and the two compose without either knowing the other:

- an `HttpException` whose response object carries a `code` is rendered by the envelope filter with
  that code, read "flat or under `error`", so `database.unavailable` and its message reach the
  client inside the family's envelope with the filter's own `statusCode`, `timestamp`, `path` and
  `correlationId`;
- for a status of 500 or above the envelope filter omits `details` unless its `exposeInternals`
  option is on, so by default the client of a 503 sees the code and the message, and the connection
  name and the reason stay on the server, where the exception and its `cause` reach the
  application's unexpected-error sink;
- that sink reports a 5xx `HttpException` once per status and code in each window and counts the
  repeats, so an outage that fails every request does not become a log line per request.

There is one handler of the error at each stage (the interceptor translates, the filter renders),
so nothing is handled twice. Without `@bymax-one/nest-core`, NestJS's own exception filter
serializes the exception's response object, which is `{ error: { code, message, details } }`
(§12.1).

**Why an interceptor and not an exception filter.** Exactly one filter answers a request. A second
catch-all filter shipped by this library would either take the answer away from the envelope filter
or be shadowed by it, depending on registration order, and both outcomes are wrong. An interceptor
changes the error and leaves the answering to whichever filter the application chose.

**What it does not reach.** NestJS runs middleware and guards before interceptors, and exception
filters after them. Database work done in a middleware or a guard (a session lookup in an
authentication guard is the usual case) is therefore outside the interceptor, as is everything that
is not a request: a queue worker, a scheduled job, a lifecycle hook. Those call `guard` (§5.5,
§24.3). The interceptor does run for the handlers of every transport NestJS applies interceptors
to; the exception is the same `DatabaseException` there, and what a non-HTTP transport makes of an
`HttpException` is that transport's filter's decision.

**A response that already started.** When a handler streams and the database fails after the first
byte, the status line is gone and no filter can change it. The interceptor still translates the
error that the stream ends with; nothing more can be promised.

**The peer it needs.** An interceptor returns an `Observable`, so the core imports `catchError` and
`throwError` from `rxjs`. `rxjs` is a required peer (§19.2): NestJS itself requires it, so every
consumer already has it, and declaring it optional would describe an installation that cannot
exist.

**How `guard` relates to it.** They apply one rule (§8.2) at two places. `guard(work, name?)` is
explicit, knows its connection and works anywhere; the interceptor is implicit, asks every
connection and works around route handlers. Using both is safe: `guard` translates first and the
interceptor passes a `DatabaseException` through.

An application that wants the translation on some controllers only sets
`isOutageTranslationEnabled: false` and binds `DatabaseOutageInterceptor` itself with
`@UseInterceptors`. A bound instance translates whatever the option says: the class reads no
option, and the option selects only what the module registers globally.

---

## 9. Observability (`./observability`)

The subpath publishes readiness and metrics through the two contracts of `@bymax-one/nest-core`:
`IHealthIndicator` marked with `@BymaxHealthIndicator()`, and `IMetricsContributor` marked with
`@BymaxMetricsContributor()`. `@bymax-one/nest-core` and `@prometheus-io/client` are optional
peers, and this is the only entry that loads either. Both markers require a singleton with no
request-scoped dependency, which both classes are.

```typescript
import {
  DatabaseHealthIndicator,
  DatabasePoolMetrics
} from '@bymax-one/nest-database/observability'

@Module({
  providers: [DatabaseHealthIndicator, DatabasePoolMetrics] // discovered by the health and metrics modules
})
export class ObservabilityModule {}
```

### 9.1 Readiness — `DatabaseHealthIndicator`

| Property | Value                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------- |
| `name`   | `'database'` (`DATABASE_HEALTH_INDICATOR_NAME`)                                                               |
| Check    | `adapter.ping()` on the application pool of every connection with `isRequiredForReadiness: true`, in parallel |
| Timeout  | 2000 ms per connection, and the aggregator's `signal` is passed through                                       |
| `up`     | every required connection answered                                                                            |
| `down`   | any required connection failed or timed out                                                                   |
| Writes   | nothing                                                                                                       |

`details` is `{ connections: { [name]: 'up' | 'down' } }` and, for a connection that is down, a
`reasons` map from the same closed set as `DatabaseOutageReason` (`unknown` when the failure was not
an outage). It never carries an error message, a host or a stack: the aggregator serves `details`
verbatim when the application enables it.

A connection with `isRequiredForReadiness: false` is reported in `details` and does not decide the
status.

**DECISION (D12, D25).** An exhausted application pool makes the probe time out and readiness go
`down`. That is honest (the process cannot serve database work) and it is also how one slow
dependency removes every instance from rotation at once. The alternative, probing on a reserved
connection, would hide exactly the saturation an operator needs to see. An application that prefers
otherwise sets `isRequiredForReadiness: false` on the connection and alerts on the `waiting` gauge.

**DECISION (D26).** Readiness and metrics share this one subpath; there is no separate `./metrics`
entry.

### 9.2 Metrics — `DatabasePoolMetrics`

Registered on the registry the contributor contract hands it (`MetricsRegistry`, the `Registry` of
`@prometheus-io/client`), never on a global default registry. Every collector is declared with its
label names as a type argument, because that client's collectors accept no label when declared
bare. A scrape performs no I/O and cannot hang: the gauges are set in their `collect` function from
`DatabaseService.poolSnapshot()`, and the counters from `DatabaseService.tallySnapshot()`, both
synchronous reads of numbers the core already holds.

| Name                                           | Type      | Labels                                    | Unit    | Meaning                                                                                                                                                |
| ---------------------------------------------- | --------- | ----------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bymax_database_pool_connections`              | gauge     | `connection`, `engine`, `pool`, `state`   | count   | Open connections. `state`: `in_use`, `idle`                                                                                                            |
| `bymax_database_pool_waiting`                  | gauge     | `connection`, `engine`, `pool`            | count   | Callers queued for a connection. Absent when the driver cannot report it                                                                               |
| `bymax_database_pool_limit`                    | gauge     | `connection`, `engine`, `pool`            | count   | The most connections the pool may open                                                                                                                 |
| `bymax_database_pool_acquire_duration_seconds` | histogram | `connection`, `engine`, `pool`, `outcome` | seconds | Time from asking for a connection to the outcome. `outcome`: `acquired`, `timeout`, `error`                                                            |
| `bymax_database_pool_events_total`             | counter   | `connection`, `engine`, `pool`, `event`   | count   | `event`: `connection_opened`, `connection_closed`, `idle_error`, `cancel_not_sent`                                                                     |
| `bymax_database_admin_reads_total`             | counter   | `connection`, `engine`, `read`, `outcome` | count   | Admin reads not answered from the cache. `read`: a member of `DATABASE_ADMIN_READ_NAMES`; `outcome`: a member of `DATABASE_ADMIN_READ_OUTCOMES` (§5.4) |
| `bymax_database_admin_cache_hits_total`        | counter   | `connection`, `engine`, `read`            | count   | Admin reads answered from the cache, with no statement sent (§10.8)                                                                                    |

- `pool` is `application` or `admin`.
- Histogram buckets, in seconds: `0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10`.
  The top bucket equals the default `acquireTimeoutMs`.
- Every label value is a member of a closed set: at most 8 connection names, 3 known engines (an
  external adapter adds its own one), 2 pools, and the sets of §5.4. No host, database name, user, statement, section id
  or error message is ever a label. A sample exists for every combination from the first scrape.
- The metric names are a public contract: dashboards and alerts are written against them, so they
  change only with a release that says so.

Where each figure comes from (**DECISION**, D37):

| Metric                            | Source                                                                      |
| --------------------------------- | --------------------------------------------------------------------------- |
| The three gauges                  | `poolSnapshot()`, read in `collect`                                         |
| `…_pool_events_total`             | `tallySnapshot().application.events` and `.admin.events`, read in `collect` |
| `…_admin_reads_total`             | `tallySnapshot().adminReads`, read in `collect`                             |
| `…_admin_cache_hits_total`        | `tallySnapshot().adminCacheHits`, read in `collect`                         |
| `…_pool_acquire_duration_seconds` | `observeAcquisitions(listener)`: one `observe` per acquisition, in seconds  |

Events and admin reads are tallied by the core whether or not anything publishes them: the adapter
observer and `recordAdminRead` feed an in-memory tally of integers (§5.4), and a counter is brought
to the tally's value at each scrape, so it is exact from the first scrape however late the
contributor was registered. An application without `./observability` pays for the tally and nothing
else.

The histogram is different in kind. The client's `Histogram` takes observations one at a time and
has no way to be set from totals, so `DatabasePoolMetrics` registers a listener with
`observeAcquisitions` when the contributor contract calls `registerMetrics`, and feeds each
duration as it happens. The histogram therefore counts the acquisitions that end after that call.
The boot ping's acquisition can precede it; it is in `tallySnapshot().application.acquisitions` and
not in the histogram. The listener is removed at application shutdown.

### 9.3 Events — `IDatabaseEvents`

```typescript
export const DATABASE_EVENT_NAMES = [
  'pool_opened', // open() resolved
  'ready', // the boot ping succeeded
  'connection_opened',
  'connection_closed',
  'idle_error', // an idle connection failed; the pool replaced it
  'cancel_not_sent', // a read was cut short and the server was not told to stop it
  'unavailable', // an error was translated to database.unavailable (by guard, toUnavailable or the interceptor)
  'closing', // shutdown began
  'closed', // every connection closed
  'shutdown_timeout', // the deadline passed and connections were destroyed
  'hook_failed' // a previous call of onEvent threw
] as const
export type DatabaseEventName = (typeof DATABASE_EVENT_NAMES)[number]

export interface IDatabaseEvents {
  /**
   * @param event - The event name.
   * @param data - `connection` and `engine`, absent only from an `unavailable` the interceptor
   *   raised for an error several connections recognised (§8.2); `pool` for pool events; `reason` for
   *   `unavailable` and `cancel_not_sent` (`unsupported` or `failed`); `error` (the original value) for
   *   `idle_error` and `unavailable`;
   *   `destroyedConnections` for `shutdown_timeout`.
   */
  onEvent?: (event: DatabaseEventName, data: Readonly<Record<string, unknown>>) => void
}
```

A hook that throws is absorbed: the library reports the first failure as a `hook_failed` event on
the hook's next call and never lets a faulty hook change what a pool does. The hook is synchronous;
a hook that returns a rejected promise leaves that rejection to the host.

The library embeds no logger. `DATABASE_LOG_EVENTS` (exported from `./observability`) is the table
of stable codes (`DATABASE_READY`, `DATABASE_IDLE_ERROR`, `DATABASE_UNAVAILABLE`,
`DATABASE_SHUTDOWN_TIMEOUT`, …) for an application that wants to log each event as one object
through its own logger.

**What `error` may contain.** The original driver error is handed to the hook so that a logger can
record its code and stack. It may name a host. It is given to the application's own process only,
never serialized by the library, and the README says in the same paragraph that a logger must not
forward it to a client.

---

## 10. The `./admin` Subpath

`@bymax-one/nest-database/admin` is a privileged, **read-only** administration surface over the
connections `BymaxDatabaseModule` already registered. It is kept out of the main entry on purpose,
so that importing it is a greppable, reviewable act; the core never imports it, and an application
that does not wire it cannot resolve its service from DI.

**The library ships the service. It ships no controller, no guard and no authentication.** The
application writes a thin controller and puts it behind its own authorization (§24.4).

### 10.1 `BymaxDatabaseAdminModule`

`BymaxDatabaseAdminModule.forRoot(options?)` / `forRootAsync({ imports, inject, useFactory, isGlobal })`
provide `DatabaseAdminService` and the `BYMAX_DATABASE_ADMIN_OPTIONS` token. It is **not global by
default**. `BymaxDatabaseModule` must be resolvable from the importing module.

Wiring the module never throws because of the server: with `pg_stat_statements` absent, a role
without privileges, or the database down, the module still registers. Only malformed **options**
fail the boot (`database.invalid_options`).

### 10.2 Options and Bounds

| Option                        | Type                | Default | Bounds                                     | Meaning                                                                                                                            |
| ----------------------------- | ------------------- | ------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `defaultLimit`                | `number`            | `20`    | 1 to `maxLimit`                            | Rows a list returns when the caller gives no `limit`                                                                               |
| `maxLimit`                    | `number`            | `100`   | 1 to 500                                   | Hard ceiling of `limit`. A request above it is refused, not clamped                                                                |
| `readTimeoutMs`               | `number`            | `2000`  | 100 to 30000                               | Server-side time limit of one read                                                                                                 |
| `deadlineGraceMs`             | `number`            | `500`   | 0 to 5000                                  | How long past `readTimeoutMs` the client waits before it destroys the connection                                                   |
| `statementTextMaxLength`      | `number`            | `1000`  | 0 to 10000                                 | Most UTF-16 units of operation text returned; a surrogate pair is never split. `0`: never return text                              |
| `clientLimit`                 | `number`            | `10`    | 0 to 50                                    | Most masked client-address groups a session read returns. `0`: never read or return addresses                                      |
| `clientAddressLimit`          | `number`            | `1000`  | 1 to 10000                                 | Most distinct raw client addresses a session read takes from the server before masking (§13.5). Not used when `clientLimit` is `0` |
| `additionalSensitivePatterns` | `readonly string[]` | `[]`    | 0 to 50 entries, each 3 to 64 UTF-16 units | Words added to the built-in sensitive patterns (§13.4). They extend the list; nothing removes a built-in one                       |
| `cacheTtlMs`                  | `number`            | `5000`  | 0 to 60000                                 | How long a result is reused for an identical read (§10.8). `0`: every read goes to the server                                      |
| `minCallsDefault`             | `number`            | `1`     | 1 to 1000000                               | Default `minCalls` of the slow-operation read                                                                                      |
| `isGlobal`                    | `boolean`           | `false` | —                                          | Register the module globally                                                                                                       |

Each numeric option must be an integer inside its bounds, and `defaultLimit <= maxLimit`.
`additionalSensitivePatterns` must be an array of at most `MAX_ADDITIONAL_SENSITIVE_PATTERNS` (50)
strings; each must have 3 to 64 UTF-16 units, no leading or trailing white space and no control
character (U+0000 to U+001F, U+007F). An entry equal to another entry or to a built-in pattern,
compared without regard to case, is accepted and counted once. Every violation is
`database.invalid_options`; `details.option` names the path (`additionalSensitivePatterns[2]`) and
`details.rule` the rule, and neither repeats the entry. The resolved options are frozen at wiring.

There is no option that disables the sensitive-pattern check or the constant check of §13.4, and no
option that shortens the built-in list. The one way to return no text is the one that returns less:
`statementTextMaxLength: 0`.

How one read is bounded:

| Bound         | Mechanism                                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Rows          | A `LIMIT` (or the engine's equivalent) of `limit + 1`, sent as a bind parameter                                         |
| Addresses     | A `LIMIT` of `clientAddressLimit + 1` distinct client addresses, sent as a bind parameter (§11.4)                       |
| Text          | The server is asked for at most `statementTextMaxLength + 1` units of each text                                         |
| Server time   | The engine's per-statement time limit, set to `readTimeoutMs` for that read only (§11.1)                                |
| Client time   | `AbortSignal.timeout(readTimeoutMs + deadlineGraceMs)`, combined with the caller's own `signal`                         |
| Connections   | The admin pool's `maxConnections`; a read that cannot get one within `readTimeoutMs` is refused (`database.admin_busy`) |
| Concurrency   | Follows from the admin pool: at most `maxConnections` reads run at once per connection                                  |
| Response size | Follows from rows × text cap; the largest possible response is published by `describeConfig()`                          |
| Server load   | An identical read within `cacheTtlMs` sends no statement; identical reads in flight share one (§10.8)                   |
| Memory        | At most `MAX_ADMIN_CACHE_ENTRIES` (128) results are held, each no larger than the largest possible response             |

There is no time window: these are reads of current state and of counters the server accumulates,
not of a time series (N5).

### 10.3 `DatabaseAdminService`

Every method that reads from a server takes one parameter object. `connection` names the connection
(default `'default'`); `signal` lets a closed HTTP request cancel the read; `shouldBypassCache` asks
for a result read now (§10.8).

| Method                                 | Reads                                                                                  | Returns                                      |
| -------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------- |
| `listConnections()`                    | Nothing (in-memory)                                                                    | `DatabaseConnectionSummary[]`                |
| `describeCapabilities(connection?)`    | Nothing (in-memory)                                                                    | `DatabaseCapabilities`                       |
| `describeConfig(params?)`              | The state of the slow-operation source, the admin account's access, the server version | `DatabaseAdminConfig`                        |
| `getPoolFigures(connection?)`          | Nothing (in-memory counters)                                                           | `DatabasePoolSnapshot`                       |
| `getStoreSize(params?)`                | Store size                                                                             | `AdminReadEnvelope<StoreSize>`               |
| `listDatasets(params?)`                | The largest datasets                                                                   | `AdminReadEnvelope<DatasetListResult>`       |
| `getSessionsByState(params?)`          | Sessions by state and by masked client                                                 | `AdminReadEnvelope<SessionsByState>`         |
| `listSlowOperations(params?)`          | The slowest operations                                                                 | `AdminReadEnvelope<SlowOperationListResult>` |
| `getEngineSection(key, params?)`       | One engine-specific section                                                            | `AdminReadEnvelope<T>`                       |
| `resolveEngineSection(connection, id)` | Nothing (in-memory)                                                                    | `EngineSectionKey<unknown>`                  |

```typescript
@Injectable()
export class DatabaseAdminService {
  /** Every registered connection: name, engine, and nothing that identifies a server. */
  listConnections(): readonly DatabaseConnectionSummary[]

  /** @throws DatabaseException `database.connection_not_found`. */
  describeCapabilities(connection?: string): DatabaseCapabilities

  /**
   * Bounds, the adapter's description, the state of the slow-operation source, what the admin
   * account may do beyond reading and the server's version. Never rejects because the server is down: `isReachable` reports
   * it. Never reports the name of the store, a host or a user name.
   *
   * @throws DatabaseException `database.connection_not_found`.
   */
  describeConfig(params?: {
    connection?: string
    signal?: AbortSignal
    shouldBypassCache?: boolean
  }): Promise<DatabaseAdminConfig>

  /** @throws DatabaseException `database.connection_not_found`. */
  getPoolFigures(connection?: string): DatabasePoolSnapshot

  getStoreSize(params?: StoreSizeParams): Promise<AdminReadEnvelope<StoreSize>>

  listDatasets(params?: DatasetListParams): Promise<AdminReadEnvelope<DatasetListResult>>

  getSessionsByState(params?: SessionsParams): Promise<AdminReadEnvelope<SessionsByState>>

  listSlowOperations(
    params?: SlowOperationListParams
  ): Promise<AdminReadEnvelope<SlowOperationListResult>>

  /**
   * @param key - A typed key exported by the adapter, e.g. `POSTGRES_SECTIONS.vacuum`.
   * @throws DatabaseException `database.unknown_section` when the connection's adapter does not
   *   declare the section (including a key of another engine).
   */
  getEngineSection<T>(
    key: EngineSectionKey<T>,
    params?: EngineSectionParams
  ): Promise<AdminReadEnvelope<T>>

  /**
   * Turns a section id received as a string (a route parameter) into a key.
   *
   * @throws DatabaseException `database.unknown_section` when `id` is not declared by the
   *   connection's adapter. The id is matched against the declared list, never parsed.
   */
  resolveEngineSection(connection: string | undefined, id: string): EngineSectionKey<unknown>
}
```

Parameters and their rules (every violation is `database.invalid_query`, except a `limit` above
`maxLimit`, which is `database.limit_exceeded`, and an unknown `connection`):

| Parameter           | On                                                  | Rule                                                                  |
| ------------------- | --------------------------------------------------- | --------------------------------------------------------------------- |
| `connection`        | all                                                 | A registered name; unknown → `database.connection_not_found`          |
| `signal`            | all reads                                           | An `AbortSignal`, optional                                            |
| `shouldBypassCache` | all reads                                           | A boolean. Default `false`                                            |
| `limit`             | `listDatasets`, `listSlowOperations`, list sections | Integer, 1 to `maxLimit`. Default `defaultLimit`                      |
| `sortBy`            | `listDatasets`                                      | One of `capabilities.datasetSortKeys`. Default `'total_bytes'`        |
| `sortBy`            | `listSlowOperations`                                | One of `capabilities.slowOperations.sortKeys`. Default `'total_time'` |
| `minCalls`          | `listSlowOperations`                                | Integer, 1 to 1000000. Default `minCallsDefault`                      |

An unknown property on a parameter object is refused (`database.invalid_query`): a caller that
passes `where`, `schema` or `query` learns at once that no such parameter exists. A parameter is
validated by type and value before anything is sent; a string is never coerced to a number.

### 10.4 Result Shapes

```typescript
/** What every server read returns. */
export type AdminReadEnvelope<T> = {
  connection: string
  engine: DatabaseEngine
  /**
   * When the server read that produced this result finished, ISO 8601, by the application's clock.
   * For a cached result it is the time of that earlier read, so `now - readAt` is the result's age.
   */
  readAt: string
  /** How long that server read took, in milliseconds. */
  durationMs: number
  /**
   * True when this call sent no statement: the result was read for an earlier call within
   * `cacheTtlMs`, or for a concurrent identical call (§10.8).
   */
  isCached: boolean
} & (
  | { status: 'ok'; data: T }
  | { status: 'not_supported' }
  | { status: 'not_available'; reason: AdminUnavailableReason; remedy: string | null }
)

export interface DatasetListResult {
  items: readonly DatasetStats[]
  /** The limit that was applied. */
  limit: number
  /**
   * True when more datasets exist than were returned: the adapter found more than `limit`, or it
   * reported `isScanTruncated` (§6.5), in which case `items` ranks the datasets it examined only.
   */
  isTruncated: boolean
  sortBy: DatasetSortKey
}

export interface SlowOperationListResult {
  items: readonly SlowOperation[]
  limit: number
  isTruncated: boolean
  sortBy: SlowOperationSortKey
  minCalls: number
  source: string
  since: string | null
  evictions: number | null
  /**
   * True when the ranking is partial because the source hid some operations from the admin
   * account, so a dashboard can say so. As in `RawSlowOperations` (§6.5).
   */
  hasHiddenOperations: boolean | null
}

export interface DatabaseConnectionSummary {
  name: string
  engine: DatabaseEngine
  isDefault: boolean
  isRequiredForReadiness: boolean
}

export interface DatabaseAdminBounds {
  defaultLimit: number
  maxLimit: number
  readTimeoutMs: number
  deadlineGraceMs: number
  statementTextMaxLength: number
  clientLimit: number
  clientAddressLimit: number
  /** How long a result is reused, in milliseconds; `0` when the cache is off. */
  cacheTtlMs: number
  /** The most results the cache holds, for all connections together. */
  cacheMaxEntries: number
  /** How many sensitive patterns are applied: the built-in ones plus the application's. */
  sensitivePatternCount: number
  /** The most concurrent admin reads on this connection. */
  maxConcurrentReads: number
}

export interface DatabaseAdminConfig {
  connection: string
  engine: DatabaseEngine
  bounds: DatabaseAdminBounds
  /** The adapter's own description (§6.2): driver, pool budget, TLS, never a host. */
  adapter: DatabaseAdapterDescription
  capabilities: DatabaseCapabilities
  /** Whether the server answered the probe just now. */
  isReachable: boolean
  /** The slow-operation source on this server, or `null` when the server is unreachable or the
   *  engine has no such read. */
  slowOperationSource: SlowOperationSourceState | null
  /**
   * The server's version as it reports it, from `readServerVersion` (§6.4). `null` when the server
   * is unreachable, the read was rejected, or the engine does not report a version.
   */
  serverVersion: string | null
  /**
   * What the account of the admin pool may do beyond reading (§6.5). `null` when the server is
   * unreachable, the read was rejected, or the engine does not answer it
   * (`commonReads.admin_access` is `false`).
   */
  adminAccess: AdminAccess | null
  /** When the server was last asked for the live members above, ISO 8601. */
  readAt: string
  /** True when the live members were read for an earlier or a concurrent call (§10.8). */
  isCached: boolean
}
```

**DECISION (D29).** `describeConfig()` has no member for the name of the store. `StoreSize.store`
returns it to an operator who asks for the size; a configuration read does not repeat it, and it
names no host, port or user either.

**DECISION (D33).** `adminAccess` lets a dashboard warn that the monitoring account is
over-privileged: `isSuperuser: true` or `canWrite: true` on an account whose only job is to read
statistics is a finding. `describeConfig().adapter.hasDedicatedAdminCredentials` says whether the
account is a dedicated one; `adminAccess` says what it could do. The engine's own breakdown of the
checks behind `canWrite` is a section (`postgres.server`, §11.6).

**The server version.** `describeConfig()` takes `serverVersion` from the adapter's
`readServerVersion` (§6.4), called with the `DatabaseReadContext` the service builds for every read
(§10.5, step 2), so it runs on the admin pool under the same server time limit and client deadline.
The string is copied as the adapter returned it; the service does not parse it. It is the version
the server reports for itself, fixed when the server was built. Its outcomes follow the
admin-access read:

| `readServerVersion`                                                                    | `serverVersion` | Stored in the cache (§10.8) | Counted by `recordAdminRead` as `server_version` |
| -------------------------------------------------------------------------------------- | --------------- | --------------------------- | ------------------------------------------------ |
| Resolves a string                                                                      | The string      | Yes                         | `ok`                                             |
| Resolves `null` (the engine does not report one)                                       | `null`          | Yes                         | `not_supported`                                  |
| Rejects (an outage, `database.read_timeout`, `database.admin_busy`, any other failure) | `null`          | No                          | The outcome of the rejection (§5.4)              |

A rejection never fails the call: like a rejected admin-access read, it leaves its member `null`,
and the rest of the result is returned. A server that cannot be reached therefore yields
`isReachable: false` and `serverVersion: null`, and that result is not stored either.

**No cursor.** The sibling admin surfaces page with `{ items, nextCursor }`. These lists do not:
each is the top _N_ of a ranking that changes between two reads, so a cursor would promise a
stability the source does not have. The contract is "the first `limit` rows, and whether there were
more" (**DECISION**, §25.2).

**`not_supported` versus `not_available`.** `not_supported` is a fact about the engine and is known
without asking the server. `not_available` is a fact about this server today and comes with a
`reason` and a `remedy` code a dashboard can turn into instructions (§17.4). Neither is an error: a
dashboard renders both as states. A read that fails for any other cause rejects (§12).

### 10.5 What the Service Adds on Top of the Adapter

The adapter returns what the engine said. The service is where the rules that must hold for every
engine are applied once:

1. **Validation** of every parameter against the bounds and the capabilities, before the adapter is
   called. A `sortBy` the engine does not support is refused, not ignored.
2. **Deadline.** The service builds the `DatabaseReadContext`: `timeoutMs` is `readTimeoutMs`, and
   `signal` aborts at `readTimeoutMs + deadlineGraceMs` or when the caller's signal does.
3. **Truncation.** The adapter was asked for `limit + 1` rows; the service drops the extra one and
   sets `isTruncated`. For the dataset read, `isTruncated` is also `true` when the adapter reports
   `isScanTruncated` (§6.5), whatever the number of items.
4. **Text cap**, again: whatever the adapter returned, a text longer than `statementTextMaxLength`
   is cut at the cap without splitting a surrogate pair and `isTextTruncated` is set. An adapter
   defect therefore cannot exceed the bound.
5. **Sensitive-pattern withholding** of operation text the adapter returned: the built-in
   patterns and the application's `additionalSensitivePatterns` (§13.4). The adapter has already
   withheld a text it could not prove free of constants; the service never restores one.
6. **Client-address masking**, regrouping and the two flags of `SessionClientGroups` (§13.5).
7. **Error translation**: a `DatabaseException` the adapter raised (`database.not_ready`,
   `database.admin_busy`) passes through; an outage becomes `database.unavailable`; the server's
   time limit becomes `database.read_timeout`; anything else becomes `database.admin_read_failed`
   with the original on `cause` and nothing of it in the response.
8. **Reuse.** The finished result is kept for `cacheTtlMs`, and an identical read in that time is
   answered from it (§10.8). What is kept is the result of steps 3 to 6, never what the adapter
   returned.
9. **Counting.** Every read ends in one call of `DatabaseService.recordAdminRead` (§5.3) with the
   connection, the read, its outcome and whether it was answered from the cache. The service holds
   no counter of its own and imports no metrics client; `./observability` publishes the tally
   (§9.2).

### 10.6 Engine-specific Sections

What only one engine has is not forced into the common model. An adapter declares its sections in
`describeCapabilities().sections` and exports a typed key for each:

```typescript
/** A section id carrying, at the type level, the shape of the section's data. */
export type EngineSectionKey<T> = string & { readonly __section?: T }

/** Builds a key. Used by adapters; an application uses the keys an adapter exports. */
export function engineSectionKey<T>(id: string): EngineSectionKey<T>
```

```typescript
import { POSTGRES_SECTIONS } from '@bymax-one/nest-database/postgres'

const vacuum = await admin.getEngineSection(POSTGRES_SECTIONS.vacuum, { limit: 20 })
//    ^? AdminReadEnvelope<PostgresVacuumSection>
```

- A dashboard discovers sections from `describeCapabilities()` and renders what it knows; an unknown
  section id is skipped, never guessed at.
- Calling a section on a connection whose adapter does not declare it throws
  `database.unknown_section` (HTTP 404). It is not `not_supported`, because the request names
  something that does not exist there, and a typo must not look like an empty result.
- A section is read under the same bounds, deadline and error translation as a common read. Its data
  is a plain JSON-serializable object whose every member carries JSDoc, so the application can
  describe it in OpenAPI.
- A section must not repeat a common read under another name, and must not carry operation text or
  a client address outside the two fields the service masks and caps (§16.4).

The sections of the first version are PostgreSQL's (§11.6). The sections the planned adapters would
declare are in §15.

### 10.7 Read-only Guarantee

The subpath and every adapter's reader issue no statement that writes. Three independent checks hold
that:

1. **`pnpm check:admin-readonly`** — every statement text of a reader is a module-level constant,
   or the one audited completion of such a constant (§11.5), checked with its placeholder in place
   (`pnpm check:sql-static` proves there is no other kind), and each constant must begin with
   `SELECT`, `WITH`, `BEGIN TRANSACTION READ ONLY`, `COMMIT` or `ROLLBACK` (a `WITH` statement is
   checked whole, so a data-modifying common table expression fails) and contain none of a denylist of
   writing or signalling keywords and functions (`INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `VACUUM`,
   `ANALYZE`, `REINDEX`, `ALTER`, `CREATE`, `DROP`, `GRANT`, `REVOKE`, `COPY`, `CALL`, `DO`,
   `pg_stat_statements_reset`, `pg_stat_reset`, `pg_cancel_backend`, `pg_terminate_backend`,
   `pg_reload_conf`, `set_config` with a third argument other than `true`). The denylist is applied
   to the statement with its single-quoted literals removed, and each literal must be a member of a
   closed list the gate holds, which is exactly the literals that appear in the statements of §11
   (setting names, `'Lock'`, `'client backend'`, role and extension names, relation kinds, the
   excluded schema name and the privilege lists of §11.7). A privilege name inside a literal is
   an argument of a function that only answers a question; the same word outside a literal fails
   the gate.
2. **The transaction is read-only on the server** (§11.1), so a statement that slipped past the gate
   is refused by PostgreSQL itself with `25006`.
3. **An end-to-end suite runs the whole admin API as a role that cannot write** (§18.4).

### 10.8 Result Cache

**DECISION (D31).** The admin service reuses a result for a short time, so that several dashboards
open on the same screen, or one dashboard that refreshes faster than the figures change, cost the
server one read. The cache is part of the service: in memory, in the process, with no dependency.

| Aspect              | Rule                                                                                                                                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scope               | The reads that reach a server: `getStoreSize`, `listDatasets`, `getSessionsByState`, `listSlowOperations`, `getEngineSection` and the live members of `describeConfig`. The in-memory methods are always live                                                 |
| Key                 | The connection name, the read, the section id for a section, and every parameter **after** validation and defaults (`limit`, `sortBy`, `minCalls`). `signal` and `shouldBypassCache` are not part of it                                                       |
| Value               | The finished result with its `readAt` and `durationMs`: after truncation, the text cap, both withholding rules and address masking. Deeply frozen and shared; each caller receives an envelope of its own carrying its `isCached`                             |
| Lifetime            | `cacheTtlMs` (default 5000, 0 to 60000) counted from `readAt`. An entry past it is dropped when it is next looked up; the cache starts no timer                                                                                                               |
| Size                | At most `MAX_ADMIN_CACHE_ENTRIES` (128) entries for all connections together. When a new entry would exceed it, the entry with the oldest `readAt` is dropped                                                                                                 |
| Stored              | `ok` and `not_available` results                                                                                                                                                                                                                              |
| Never stored        | A rejection of any kind (`database.unavailable`, `database.read_timeout`, `database.admin_busy`, `database.admin_read_failed`, an abort), and a `describeConfig()` result with `isReachable: false` or whose admin-access or server-version read was rejected |
| Not stored          | `not_supported`: it is answered from the capabilities and never reaches a server                                                                                                                                                                              |
| Concurrent reads    | Identical reads in flight share one server read. The callers that joined it receive the same result with `isCached: true`                                                                                                                                     |
| `shouldBypassCache` | Skips the lookup, reads the server (or joins an identical read already in flight) and replaces the entry                                                                                                                                                      |
| Off                 | `cacheTtlMs: 0` stores nothing and shares nothing: every call is its own server read                                                                                                                                                                          |
| Shutdown            | The cache is emptied at `OnApplicationShutdown`                                                                                                                                                                                                               |

**Why errors are never stored.** A rejection is a statement about one moment. Replaying
`database.unavailable` for five seconds after the database came back would tell an operator, during
the incident the screen exists for, that it is still down. A failure is also the cheapest thing to
ask again: it holds no connection.

**Why `not_available` is stored.** It is a fact about the server's setup (an extension that is not
installed, a privilege that is not granted), it costs the same statements to establish every time,
and it seldom changes between two reads. After a change the screen is right within `cacheTtlMs`,
or at once with `shouldBypassCache`.

**How a result says where it came from.** `isCached` is `true` and `readAt` and `durationMs` are
those of the server read that produced it (§10.4). A dashboard shows the age as the difference
between its own clock and `readAt`; the library computes no age, because it would be stale by the
time it was rendered.

**Signals.** A caller whose `signal` is already aborted is rejected before the lookup. A caller
that aborts while waiting on a shared read leaves it; the server read is cancelled when its last
waiter has left, and otherwise finishes within its own deadline (§10.5) and is stored.

**Counting.** A read answered from the cache, or by joining a read in flight, is recorded with
`isCached: true`: it adds to `bymax_database_admin_cache_hits_total` and not to
`bymax_database_admin_reads_total`, which counts every read not answered from the cache (§9.2). The ratio of the two is the cache's effect.

**What the cache cannot hold.** It stores what a caller was about to receive and nothing else. A
raw client address, a text the adapter or the service withheld, a text beyond the cap and the
driver's error never enter it. It is not keyed by caller: the admin surface is operator-only and
platform-wide (§13.6), and no result varies with who asks. An application that gives different
operators different connections enforces that in its own guard, in front of the service.

**Why 5 seconds and 128 entries.** The figures are counters and current state that a human reads;
five seconds is below what a person perceives as stale on such a screen and is enough to collapse a
burst of refreshes. 128 entries hold every combination a dashboard actually asks for (a handful of
reads per connection, eight connections) with room for a few parameter variants, and bound the
memory to 128 times the largest possible response whatever a caller sends.

---

## 11. PostgreSQL Admin Reads — the Exact SQL

Every statement below is a module-level constant in `src/postgres/sql/`. No statement is assembled
from a caller's value: every value a caller supplies is a bind parameter, and the two things that
vary and cannot be bound (the sort order, and the schema `pg_stat_statements` was installed in) are
handled by choosing among constants and by quoting a server-supplied identifier respectively
(§11.5). A statement whose shape bounds its rows carries no `LIMIT`; every other statement carries
one.

Views, columns, functions and roles were read in the PostgreSQL documentation (Appendix C). The
columns used exist, under these names, in every supported major version (15 to 19, §19.3).

A literal inside a statement below (`'Lock'`, `'CREATE'`, `'pg_write_all_data'`) is part of the
constant. None is, or is built from, a value a caller or a server supplied.

### 11.1 The Read Envelope

Every admin read runs on one connection of the admin pool as:

```sql
BEGIN TRANSACTION READ ONLY;

SELECT pg_catalog.set_config('statement_timeout', $1, true),
       pg_catalog.set_config('lock_timeout', $2, true),
       pg_catalog.set_config('idle_in_transaction_session_timeout', $3, true),
       pg_catalog.set_config('search_path', 'pg_catalog', true);

-- the read itself

COMMIT;
```

- `$1` is `readTimeoutMs` as text; `$2` is the smaller of `readTimeoutMs` and 1000; `$3` is
  `readTimeoutMs + deadlineGraceMs`.
- The fourth column sets `search_path` to `pg_catalog` for the transaction, so every operator,
  cast and function of the read resolves from the catalog and a schema earlier on the role's or
  the database's path cannot substitute one. Every other schema a read needs is named in its
  statement (the extension schema of `pg_stat_statements` is). The calls stay qualified as well:
  the path covers operators and casts, the qualification covers a statement run without it.
- `set_config(setting_name, new_value, is_local)` with `is_local` `true` applies "only … during the
  current transaction". Nothing is set at session level, so the envelope is correct behind a
  transaction-mode pooler, where a session-level `SET` is never safe (§14.8).
- On any error the adapter sends `ROLLBACK` and returns the connection; if `ROLLBACK` fails, or the
  client deadline fired, it releases the connection with the destroy flag, so a connection in an
  unknown state never returns to the pool.
- `statement_timeout` aborts the statement on the server with SQLSTATE `57014`, which the service
  reports as `database.read_timeout`.
- The envelope is three round trips and one read. It is not collapsed into one multi-statement
  string: a simple-query string with several statements cannot carry bind parameters.

### 11.2 Store Size

```sql
SELECT pg_catalog.current_database() AS store,
       pg_catalog.pg_database_size(pg_catalog.current_database())::text AS total_bytes;
```

`pg_database_size` requires `CONNECT` on the database (granted by default) or the privileges of
`pg_read_all_stats`. PostgreSQL does not report a data/index split for a whole database, so
`dataBytes` and `indexBytes` are `null`.

### 11.3 Datasets

Two constants, one per sort key; `$1` is `limit + 1`.

```sql
-- sortBy = 'total_bytes'
SELECT s.schemaname AS namespace,
       s.relname AS name,
       pg_catalog.pg_total_relation_size(s.relid)::text AS total_bytes,
       pg_catalog.pg_table_size(s.relid)::text AS data_bytes,
       pg_catalog.pg_indexes_size(s.relid)::text AS index_bytes,
       s.n_live_tup::text AS record_estimate
  FROM pg_catalog.pg_stat_user_tables AS s
 WHERE pg_catalog.pg_total_relation_size(s.relid) IS NOT NULL
 ORDER BY pg_catalog.pg_total_relation_size(s.relid) DESC, s.schemaname, s.relname
 LIMIT $1;
```

```sql
-- sortBy = 'record_estimate'
SELECT s.schemaname AS namespace,
       s.relname AS name,
       pg_catalog.pg_total_relation_size(s.relid)::text AS total_bytes,
       pg_catalog.pg_table_size(s.relid)::text AS data_bytes,
       pg_catalog.pg_indexes_size(s.relid)::text AS index_bytes,
       s.n_live_tup::text AS record_estimate
  FROM pg_catalog.pg_stat_user_tables AS s
 WHERE pg_catalog.pg_total_relation_size(s.relid) IS NOT NULL
 ORDER BY s.n_live_tup DESC, s.schemaname, s.relname
 LIMIT $1;
```

- `pg_stat_user_tables` holds "one row for each table in the current database", user tables only.
  `kind` is `'table'` for every row.
- `pg_total_relation_size` is the table "including all indexes and TOAST data", equal to
  `pg_table_size + pg_indexes_size`.
- The size functions return `NULL` for an OID that no longer exists; the `WHERE` drops a table
  removed between the scan and the size call instead of reporting it with a size of nothing.
- `n_live_tup` is the "estimated number of live rows". It is an estimate and is named one.
- The secondary sort keys make two reads of an unchanged database return the same order.
- The size functions are evaluated for every user table before the sort. On a database with tens of
  thousands of tables that is the slowest admin read, and the server time limit is what bounds it
  (§23, L3).
- Each statement ranks every user table the role may read and cuts only by its `LIMIT`; the adapter
  sets no ceiling on the tables examined. The reader therefore returns `isScanTruncated: false`
  (§6.5), and `isTruncated` comes from the extra row alone. A statement that times out rejects
  (`database.read_timeout`); it never returns a partial ranking.

### 11.4 Sessions

By state:

```sql
SELECT a.state AS state,
       pg_catalog.count(*)::text AS sessions,
       pg_catalog.count(*) FILTER (WHERE a.wait_event_type = 'Lock')::text AS waiting_on_lock
  FROM pg_catalog.pg_stat_activity AS a
 WHERE a.datname = pg_catalog.current_database()
   AND (a.backend_type = 'client backend' OR a.backend_type IS NULL)
 GROUP BY a.state;
```

The ceiling:

```sql
SELECT pg_catalog.current_setting('max_connections') AS session_limit;
```

By client, with `$1` = `clientAddressLimit + 1` (skipped entirely when `clientLimit` is `0`, in
which case the reader is called with `clientAddressLimit: 0`):

```sql
SELECT pg_catalog.host(a.client_addr) AS address,
       pg_catalog.count(*)::text AS sessions
  FROM pg_catalog.pg_stat_activity AS a
 WHERE a.datname = pg_catalog.current_database()
   AND a.backend_type = 'client backend'
   AND a.client_addr IS NOT NULL
 GROUP BY a.client_addr
 ORDER BY pg_catalog.count(*) DESC, pg_catalog.host(a.client_addr)
 LIMIT $1;
```

State mapping (the values of `pg_stat_activity.state` are from the documentation):

| `state`                                                | Neutral state         |
| ------------------------------------------------------ | --------------------- |
| `active`, `fastpath function call`                     | `active`              |
| `idle`                                                 | `idle`                |
| `idle in transaction`, `idle in transaction (aborted)` | `idle_in_transaction` |
| `starting`, and any value not listed here              | `other`               |
| `disabled`, `NULL`                                     | `unknown`             |

- The read counts the client backends of this database, and the rows of this database whose backend
  type the server does not show (below). Sessions of other databases are not counted, and neither
  is a background process whose type the server shows.
- The library's own admin session is counted (it is a client backend); it is `active` while it runs
  this read.
- `client_addr` is null when "the client is connected via a Unix socket on the server machine or
  … this is an internal process"; those sessions are not listed under `byClient`.
- The statement returns one row per distinct address, the addresses with the most sessions first,
  and the tie broken by the address so that two reads of an unchanged server agree. It stays one
  bounded statement: with the default `clientAddressLimit` of 1000 it returns at most 1001 short
  rows. The row beyond the limit is the cut's evidence and is dropped by the service (§13.5).
- The `query` column of `pg_stat_activity` is **never selected**. It holds the last statement of
  each session with its literal values, not a normalised text.
- **Rows the role may not inspect.** "In rows about other sessions, many columns will be null.
  Note, however, that the existence of a session and its general properties such as its sessions
  user and database are visible to all users." The server's source names the columns: for a row the
  role may not inspect, `pg_stat_get_activity` keeps `datid`, `pid`, `usesysid`,
  `application_name`, `backend_xid` and `backend_xmin`, and sets `state`, `wait_event_type`,
  `client_addr` and `backend_type` to `NULL`, among others (§25.3, U25). `datname` is joined from
  `datid` by the view, so the condition on the database holds for such a row; the condition on
  the type cannot, which is why the statement keeps a `NULL` type instead of comparing it.
  - Such a row is counted under `unknown` (its `state` is `NULL`) and in `total`. It is not
    counted in `waitingOnLock` (its `wait_event_type` is `NULL`) and has no address, so it is
    absent from `byClient`.
  - It is a session of another role, or a server process attached to this database that is not a
    client backend: the server records no role for an autovacuum worker, so a role without
    `pg_read_all_stats` cannot inspect one, and a parallel worker carries the role of the query it
    serves. The read cannot tell these apart. With such a role, `unknown` and `total` therefore
    count every row of this database the role may not inspect, background processes included,
    and nothing more is claimed for them.
  - A background worker whose type the server could not look up is also reported with a `NULL`
    type although the role may inspect it; it is counted under the state the server reports for
    it.
  - A role with the privileges of `pg_read_all_stats` sees every row with its type: the read then
    counts the client backends under their own states, plus any background worker of the case
    above.
  - The by-client statement keeps the plain comparison with `'client backend'`: a row the role may
    not inspect has no address, so the condition `client_addr IS NOT NULL` would exclude it anyway.
- `max_connections` is the server's ceiling for all databases and roles together, and it is
  reported as such in the JSDoc of `limit`.

### 11.5 Slow Operations

**Step 1 — is the extension installed, and where.**

```sql
SELECT e.extversion AS version,
       quote_ident(n.nspname) AS quoted_schema
  FROM pg_catalog.pg_extension AS e
  JOIN pg_catalog.pg_namespace AS n ON n.oid = e.extnamespace
 WHERE e.extname = 'pg_stat_statements';
```

No row → `not_available`, reason `source_not_installed`.

`extnamespace` is the "schema containing the extension's exported objects". The view is referenced
schema-qualified, because the admin role's `search_path` is not under the library's control and an
unqualified name could resolve to another object. The schema name comes from the server's own
catalog, already quoted by `quote_ident`; the adapter additionally requires it to match
`^("[^"\u0000]+"|[a-z_][a-z0-9_$]*)$` and refuses the read (`database.admin_read_failed`) otherwise.
This is the single place where statement text is completed at run time, and no caller-supplied
value takes part in it.

**Step 2 — the read.** Three constants, one per sort key, each with the placeholder `{schema}`
replaced by the quoted schema of step 1. `$1` is `limit + 1`, `$2` is `minCalls`, `$3` is
`statementTextMaxLength + 1`.

```sql
-- sortBy = 'total_time'
WITH s AS MATERIALIZED (
  SELECT p.queryid, p.query, p.calls, p.total_exec_time, p.rows
    FROM {schema}.pg_stat_statements AS p
   WHERE p.dbid = (SELECT d.datid
                     FROM pg_catalog.pg_stat_database AS d
                    WHERE d.datname = pg_catalog.current_database())
)
SELECT h.hidden_entries::text AS hidden_entries,
       r.queryid::text AS id,
       r.text,
       r.calls::text AS calls,
       r.total_time_ms,
       r.total_time_ms / r.calls AS mean_time_ms,
       r.records::text AS records
  FROM (SELECT pg_catalog.count(*) AS hidden_entries
          FROM s
         WHERE s.queryid IS NULL) AS h
  LEFT JOIN (SELECT s.queryid,
                    pg_catalog.left(pg_catalog.min(s.query), $3) AS text,
                    pg_catalog.sum(s.calls) AS calls,
                    pg_catalog.sum(s.total_exec_time) AS total_time_ms,
                    pg_catalog.sum(s.rows) AS records
               FROM s
              WHERE s.queryid IS NOT NULL
              GROUP BY s.queryid
             HAVING pg_catalog.sum(s.calls) >= $2) AS r ON true
 ORDER BY r.total_time_ms DESC, r.queryid
 LIMIT $1;
```

The other two differ only in `ORDER BY`: `r.total_time_ms / r.calls DESC, r.queryid` for
`mean_time`, and `r.calls DESC, r.queryid` for `calls`.

- **Hidden entries.** "For security reasons, only superusers and roles with privileges of the
  `pg_read_all_stats` role are allowed to see the SQL text and `queryid` of queries executed by
  other users. Other users can see the statistics, however, if the view has been installed in their
  database." The extension's source shows how: for such an entry it returns `userid`, `dbid` and
  every counter, a `NULL` `queryid`, and the text `<insufficient privilege>` (§25.3, U1). A visible entry always has a `queryid`, so the entries
  with `queryid IS NULL` are exactly the hidden entries of this database.
- The statement reads the view once and answers two questions from that one reading, in one round
  trip: the ranking of the visible shapes (`r`), and how many hidden entries exist (`h`). A `WITH`
  query is "normally evaluated only once per execution of the parent query", and `MATERIALIZED`
  forces "separate calculation of the WITH query" whatever the planner would choose, so the two
  parts see the same entries. `h` is one row whatever the view holds, and the `LEFT JOIN … ON true`
  puts it on every ranked row, so the statement returns at least one row and at most `limit + 1`.
  When nothing ranks, the one row has `id` `NULL` and carries only `hidden_entries`; the adapter
  returns no item for it. A ranked row is a row with an `id`. `hidden_entries` is the same on every
  row.
- A hidden entry cannot be grouped by shape, so it is counted and never listed, and its executions
  are not added to any visible shape: when hidden entries exist, an item's `calls` and times count
  the visible roles' executions only. Hidden entries are counted whatever their `calls`, because
  their shapes are unknown and several of them could together reach `minCalls`. The outcome is
  stated under "Failure mapping" below.
- An account without `pg_read_all_stats` sees its own entries, and the library's own admin reads
  are among them (the extension records them like any other top-level statement). Such an
  account therefore usually resolves `ok` with its own statements and `hasHiddenOperations: true`,
  not `not_available`.
- `pg_stat_statements` has one row per (`userid`, `dbid`, `toplevel`, `queryid`). The read groups by
  `queryid`, so the same statement run by two roles the account can see is one row with the times
  added.
- `query` is the "text of a representative statement". For a constant whose value was ignored when
  matching queries, "the constant is replaced by a parameter symbol, such as `$1`", and "the rest of
  the query text is that of the first query that had the particular `queryid` hash value". That is
  the usual case and **not a guarantee**: see "The constant check" below.
- `total_exec_time` and `mean_exec_time` are in milliseconds. The mean is recomputed from the sums
  because a mean of means would weigh every role equally.
- Only this database's statements are read (`dbid`). A monitoring role can see every database's; an
  operator of one application is shown that application's.
- `left(text, n)` counts characters; the service applies the UTF-16 cap again (§10.5).
- The extension marks a hidden entry's text `<insufficient privilege>` and hides its `queryid` in
  the same branch of its source, so that text never reaches the ranking: the entry is counted in
  `hidden_entries` instead. A ranked row whose text is exactly `<insufficient privilege>` would be
  one whose identifier the server showed and whose text it withheld; the adapter returns it as
  `text: null`, `textWithheldReason: 'server_withheld'`, so the marker is never presented as a
  statement. The versions read (15 and 18) produce no such row.
- `query` may be `NULL`: the extension "may choose to discard the query texts" when its text file
  grows too large. That is `text: null`, `textWithheldReason: 'not_recorded'`.
- Any other text goes through the constant check below before it is returned. A text that fails it
  is `text: null`, `textWithheldReason: 'possible_literal'`. A withheld row keeps `id`, `calls`,
  `totalTimeMs`, `meanTimeMs` and `records`: withholding a text never removes a row from the
  ranking.
- `target` is `null`: the extension does not attribute a statement to a table.

**The constant check.** The documentation of the extension states that normalisation is not
guaranteed: "Queries on which normalization can be applied may be observed with constant values in
`pg_stat_statements`, especially when there is a high rate of entry deallocations." (The sentence is
on the pages of versions 16 to 19; the version 15 page does not carry it, and nothing there says the
behaviour differs.) Utility commands add a second case that depends on the server version:

| Server | What the documentation and release notes say about utility commands                                                                                  |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 15     | "Utility commands (that is, all other commands) are compared strictly on the basis of their textual query strings": their constants stay in the text |
| 16     | "Have `pg_stat_statements` normalize constants used in utility commands … Previously constants appeared instead of placeholders"                     |
| 17     | `CALL` parameters, savepoint names, two-phase commit GIDs and `DEALLOCATE` names are replaced by placeholders                                        |
| 18     | "Allow the parameterization of `SET` values"                                                                                                         |

`pg_stat_statements.track_utility` "controls whether utility commands are tracked" and defaults to
`on`, so on a default installation of version 15 a statement such as `ALTER ROLE … PASSWORD '…'` is
in the view with its constant.

The adapter therefore does not ask which case it is in. It applies one pure function,
`hasPostgresConstant(text, isCut)`, to the text it is about to return and whether the server cut
it, and returns the text only when the
function answers `false`. There is no version switch and no special case for utility commands: a
text is judged by what it contains and by whether it was cut.

The function is a single left-to-right pass over the text, in time linear in its length, with no
backtracking and no regular expression. At each position:

| At the position                                                                                | Read as                                                                  | Verdict  |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------- |
| White space                                                                                    | —                                                                        | Skipped  |
| A letter, `_`, or any character above U+007F, then any run of letters, digits, `_` and `$`     | An identifier or a key word (`orders`, `int4`, `utf8`, `SELECT`, `NULL`) | Accepted |
| `"`, up to the closing `"` (a doubled `""` is part of the name); the end of the text closes it | A quoted identifier, `U&"…"` included                                    | Accepted |
| `$` followed by one or more digits and then by no letter, `_` or `$`                           | A parameter symbol (`$1`, `$12`)                                         | Accepted |
| `$` followed by anything else                                                                  | The opening of a dollar-quoted string (`$$`, `$tag$`)                    | Constant |
| `'`, anywhere outside a quoted identifier                                                      | A string of any form: `'…'`, `E'…'`, `U&'…'`, `B'…'`, `X'…'`             | Constant |
| A digit, or `.` followed by a digit, outside an identifier and outside a parameter symbol      | A numeric constant of any form: `42`, `3.5`, `.001`, `5e2`, `0x42f`      | Constant |
| `--` or `/*`, other than the list marker (below)                                               | A comment, whose content the check cannot vouch for                      | Constant |
| Any other character (an operator, a parenthesis, a comma, a semicolon, a colon)                | Punctuation                                                              | Accepted |

The function answers `true` at the first position marked "Constant" and `false` when it reaches the
end of the text, except for the endings of a cut text named under "Truncation" below.

One construct that contains a comment is accepted, recognised exactly:

- **The list marker.** Versions 18 and 19 show a list of constants of varying length as one
  parameter symbol followed by "a commented-out list indicator", for example `IN ($1 /*, ... */)`.
  The exact character sequence `/*, ... */`,
  preceded by a parameter symbol and optional white space, is accepted. Every other comment is a
  constant: a comment can hold anything an application wrote into it, and whether the extension
  keeps the comments of the original statement in the representative text is not documented
  (§25.3, U19).

No construct that contains a digit outside an identifier or a parameter symbol is accepted.

What the check deliberately accepts, and why:

- **Identifiers and key words, digits inside them included.** A table named `orders_2024` is a
  name. A value an application writes into an identifier or an alias is that application's defect
  and stays out of scope (§13.4).
- **`TRUE`, `FALSE` and `NULL`.** They are key words that carry no datum of a row beyond one bit.
  Whether the extension replaces them is not documented (§25.3, U20).
- **Parameter symbols**, including the ones the application itself wrote.

What it deliberately rejects although it is harmless: an ordinal such as `ORDER BY 1`, a `LIMIT 10`
the server left in place, an integer argument of a function, a comment that holds only a query tag,
and a type modifier such as `varchar(255)`, `numeric(10, 2)` or `timestamp(3)`. Each is a number or
a text the function cannot tell from a datum, and the cost of withholding is one row without its
text. **The check errs toward withholding**, and that direction is not configurable.

**A type modifier is withheld.** PostgreSQL also accepts a cast "using a function-like syntax:
`typename ( expression )`", so a type modifier and a function-style cast are spelled the same way.
In a text the server did not normalise, `numeric(123456789)` or `varchar(4111111111111111)` carries
a row value in exactly the characters a modifier would use, and nothing in the text tells the two
apart. A text that contains `varchar(255)` or `numeric(10, 2)` is therefore returned as `text: null`
with `textWithheldReason: 'possible_literal'`, like any other text with a digit outside an
identifier or a parameter symbol.

**Truncation.** The check runs on the text the adapter returns, which the server already cut at
`statementTextMaxLength + 1`, so its last construct may be incomplete. A cut text
(`isTextTruncated`) is a Constant when it ends in a `$`, in a parameter symbol, or inside the list
marker: the check cannot tell how that construct ends. Every other "Constant" verdict is reached
within the first two characters of its construct (a quote, a digit, `.` and a digit, a `$` that
opens a dollar-quoted string, a comment opener), so a constant cut after that point is still
rejected and one cut before it shows no part of its value. A text cut inside a quoted identifier
ends inside a name. The part of the statement past the cut is not returned and so cannot disclose
anything. The service's own cap (§10.5) shortens the text further and never adds to it, so it shows
only what the adapter accepted. `isTextTruncated` is reported as before.

**Step 3 — since when.** (Columns present in every supported version.)

```sql
SELECT i.stats_reset AS since, i.dealloc::text AS evictions
  FROM {schema}.pg_stat_statements_info AS i;
```

**Failure mapping for this read.**

| The server answers                                                            | Outcome                                                                                                                                                        |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No row in step 1                                                              | `not_available` / `source_not_installed`                                                                                                                       |
| SQLSTATE `55000` from the view (installed, not in `shared_preload_libraries`) | `not_available` / `source_not_loaded`                                                                                                                          |
| SQLSTATE `42501` (the role may not read the view)                             | `not_available` / `insufficient_privilege`                                                                                                                     |
| No ranked row, `hidden_entries` above 0                                       | `not_available` / `insufficient_privilege`, remedy `postgres.grant_pg_monitor`: an empty list would hide that statements the account may not see were left out |
| Ranked rows, `hidden_entries` above 0                                         | `ok`, `hasHiddenOperations: true`: the ranking and its figures cover the visible entries only                                                                  |
| Ranked rows, `hidden_entries` 0                                               | `ok`, `hasHiddenOperations: false`                                                                                                                             |
| No ranked row, `hidden_entries` 0                                             | `ok` with no items, `hasHiddenOperations: false`                                                                                                               |
| A row's text fails the constant check                                         | `ok`; that row has `text: null` / `possible_literal`                                                                                                           |
| SQLSTATE `57014`                                                              | rejects → `database.read_timeout`                                                                                                                              |

`readSlowOperationSource` runs step 1 and, when a row exists, a probe of the view
(`SELECT 1 FROM {schema}.pg_stat_statements LIMIT 1`) to tell `available` from `source_not_loaded`
and `insufficient_privilege`.

`pg_stat_statements.track = none` leaves the view readable and empty; the library cannot read the
setting without `pg_read_all_settings` and does not guess: the outcome is `ok` with no items, and
the setup guide names the setting (§17.2).

### 11.6 Engine-specific Sections

**`postgres.vacuum`** (list) — dead rows and maintenance history per table; `$1` is `limit + 1`.

```sql
SELECT s.schemaname AS namespace,
       s.relname AS name,
       s.n_live_tup::text AS live_estimate,
       s.n_dead_tup::text AS dead_estimate,
       s.last_vacuum,
       s.last_autovacuum,
       s.last_analyze,
       s.last_autoanalyze,
       s.vacuum_count::text AS vacuum_count,
       s.autovacuum_count::text AS autovacuum_count
  FROM pg_catalog.pg_stat_user_tables AS s
 ORDER BY s.n_dead_tup DESC, s.schemaname, s.relname
 LIMIT $1;
```

```typescript
export interface PostgresVacuumEntry {
  namespace: string
  name: string
  /** `n_live_tup`: the server's estimate of live rows. */
  liveEstimate: number
  /** `n_dead_tup`: the server's estimate of dead rows. */
  deadEstimate: number
  /** `deadEstimate / (liveEstimate + deadEstimate)`, or `null` when both are zero. */
  deadRatio: number | null
  /** Last manual vacuum (not counting `VACUUM FULL`), ISO 8601, or `null` if never. */
  lastVacuumAt: string | null
  /** Last vacuum by the autovacuum daemon, ISO 8601, or `null` if never. */
  lastAutovacuumAt: string | null
  lastAnalyzeAt: string | null
  lastAutoanalyzeAt: string | null
  vacuumCount: number
  autovacuumCount: number
}

export interface PostgresVacuumSection {
  items: readonly PostgresVacuumEntry[]
  limit: number
  isTruncated: boolean
}
```

**`postgres.buffer_cache`** — the shared-buffer hit ratio of this database.

```sql
SELECT d.blks_hit::text AS blocks_hit,
       d.blks_read::text AS blocks_read,
       d.stats_reset
  FROM pg_catalog.pg_stat_database AS d
 WHERE d.datname = pg_catalog.current_database();
```

```typescript
export interface PostgresBufferCacheSection {
  /** `blks_hit`: block requests answered from PostgreSQL's buffer cache. */
  blocksHit: number
  /** `blks_read`: blocks read from outside it (disk or the operating system's cache). */
  blocksRead: number
  /** `blocksHit / (blocksHit + blocksRead)`, or `null` when both are zero. Never `0` or `1` by default. */
  hitRatio: number | null
  /** Since when the two counters accumulate, ISO 8601, or `null`. */
  since: string | null
}
```

The JSDoc states what the ratio is not: `blks_hit` "only includes hits in the PostgreSQL buffer
cache, not the operating system's file system cache", and both counters accumulate since
`stats_reset`, so the ratio is a lifetime average and not a current rate.

**`postgres.database_activity`** — the cumulative counters of this database.

```sql
SELECT d.numbackends,
       d.xact_commit::text, d.xact_rollback::text,
       d.deadlocks::text, d.conflicts::text,
       d.temp_files::text, d.temp_bytes::text,
       d.stats_reset
  FROM pg_catalog.pg_stat_database AS d
 WHERE d.datname = pg_catalog.current_database();
```

```typescript
export interface PostgresDatabaseActivitySection {
  /** Backends connected to this database right now. The one figure here that is current state. */
  sessions: number
  commits: number
  rollbacks: number
  deadlocks: number
  /** Queries cancelled by a conflict with recovery (a standby only). */
  recoveryConflicts: number
  temporaryFiles: number
  temporaryBytes: number
  since: string | null
}
```

**`postgres.server`** — what kind of server answered.

```sql
SELECT pg_catalog.current_setting('server_version') AS version,
       pg_catalog.current_setting('server_version_num') AS version_number,
       pg_catalog.pg_is_in_recovery() AS is_in_recovery,
       pg_catalog.pg_postmaster_start_time() AS started_at;
```

The section then runs the statements of §11.7 in the same envelope and reports their
answers as `adminRole`. Its `version` is the setting `readServerVersion` reads, by the same
expression (§11.8), so on one server the two agree.

```typescript
/**
 * What the role of the admin pool may do beyond reading, check by check (§11.7). Every member is
 * `null` when the server did not answer that check; `null` never means "no".
 */
export interface PostgresAdminRole {
  /** `pg_roles.rolsuper`: "Role has superuser privileges". */
  isSuperuser: boolean | null
  /** `pg_roles.rolcreaterole`: "Role can create more roles". */
  canCreateRole: boolean | null
  /** `pg_roles.rolcreatedb`: "Role can create databases". */
  canCreateDatabase: boolean | null
  /**
   * The role is a direct or indirect member of `pg_write_all_data`, inheriting it or not. From
   * PostgreSQL 16 a membership granted with neither `INHERIT` nor `SET` is not counted.
   */
  canWriteAllData: boolean | null
  /**
   * The role is a direct or indirect member of `pg_write_server_files` or of
   * `pg_execute_server_program`, with the same rule as `canWriteAllData`.
   */
  canWriteServerFiles: boolean | null
  /** The role holds `CREATE` on the current database. */
  canCreateInDatabase: boolean | null
  /** The role holds `CREATE` on at least one schema that is not a system schema. */
  canCreateInSchema: boolean | null
  /**
   * The role holds `INSERT`, `UPDATE`, `DELETE` or `TRUNCATE` on at least one ordinary or
   * partitioned table, view or foreign table outside the system schemas, for the whole relation
   * or, for `INSERT` and `UPDATE`, for one column.
   */
  canWriteTable: boolean | null
  /** The role holds `UPDATE` on at least one sequence outside the system schemas. */
  canWriteSequence: boolean | null
  /**
   * The role can switch to a role that is a superuser, can create roles or databases, holds
   * `CREATE` on the current database, or inherits `pg_write_all_data`, `pg_write_server_files` or
   * `pg_execute_server_program`.
   */
  canSwitchToPrivilegedRole: boolean | null
  /**
   * The role can switch to a role that holds the write privilege of `canWriteTable` or
   * `canWriteSequence` on a relation outside the system schemas.
   */
  canSwitchToWritingRole: boolean | null
  /**
   * The role, or a role it inherits from, owns a table, partitioned table, view, foreign table,
   * materialized view or sequence, a schema or a function outside the system schemas. An owner
   * can drop, alter or truncate what it owns and grant itself its privileges back, whatever its
   * own privileges say.
   */
  hasOwnedObject: boolean | null
  /**
   * The role can switch to a role that owns what `hasOwnedObject` names.
   */
  canSwitchToOwningRole: boolean | null
}

export interface PostgresServerSection {
  /** `server_version`, e.g. '18.1'. */
  version: string
  /** `server_version_num`, e.g. 180001. */
  versionNumber: number
  /** True on a standby (a read replica); false on a primary. */
  isInRecovery: boolean
  /** When the server process started, ISO 8601. */
  startedAt: string
  /** What the role of the admin pool may do beyond reading. */
  adminRole: PostgresAdminRole
}
```

No section returns a host name, an address, a data directory, a configuration file path, a role
name or a setting's value beyond the two version settings.

### 11.7 Admin Access

`readAdminAccess` and the `postgres.server` section answer one question: is the role of the admin
pool able to do more than read? Both run the same constants; the reader folds the answers
into the neutral `AdminAccess` (§6.5) and the section reports them one by one.

**DECISION (D33). What "holds a write privilege" means for PostgreSQL.** The role holds a write
privilege when at least one of these is true for `current_user`, "the user identifier that is
applicable for permission checking", in the database the connection addresses:

1. it is a superuser;
2. it can create roles or databases;
3. it is a member of `pg_write_all_data` ("allows writing all data (tables, views, sequences, large
   objects), as if having INSERT, UPDATE, and DELETE rights on those objects"), whether or not it
   inherits the role's privileges (from PostgreSQL 16, unless the membership was granted with
   neither `INHERIT` nor `SET`);
4. it is a member of `pg_write_server_files` or `pg_execute_server_program`, with the same rule (the
   documentation warns that these roles "could be used to gain superuser-level access");
5. it holds `CREATE` on the database;
6. it holds `CREATE` on a schema that is not a system schema;
7. it holds `INSERT`, `UPDATE`, `DELETE` or `TRUNCATE` on an ordinary or partitioned table, a view or
   a foreign table outside the system schemas, table-wide or, for `INSERT` and `UPDATE`, on a
   column;
8. it holds `UPDATE` on a sequence outside the system schemas;
9. it owns, or inherits the rights of a role that owns, a table, a partitioned table, a view, a foreign table, a materialized view or a sequence,
   a schema or a function outside the system schemas: an owner can drop, alter or truncate what it
   owns and grant itself any privilege on it, whatever its own privileges say;
10. it can switch to a role (`SET ROLE`) for which condition 1, 2, 5, 7 or 8 holds, that owns or inherits an owner
    of what condition 9 names, or that inherits `pg_write_all_data`, `pg_write_server_files` or
    `pg_execute_server_program`. A role that does not inherit another's privileges holds none of them, and can
    still `SET ROLE` into it. From version 16 a role that holds `ADMIN` on a role can grant it to itself with
    `INHERIT` and `SET`, so a role it holds `ADMIN` on, directly, through a role it inherits or can switch to, or
    through another such role, counts as a role it can switch to.

**Statement A — role attributes and wide grants.** At most one row, by its shape.

```sql
WITH RECURSIVE occupied AS (
  SELECT u.oid
    FROM pg_catalog.pg_roles AS u
   WHERE u.rolname = current_user
   UNION
  SELECT y.oid
    FROM occupied AS n
    JOIN pg_catalog.pg_roles AS y
      ON CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
              THEN pg_catalog.pg_has_role(n.oid, y.oid, 'SET')
                   OR coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(n.oid, m.member, 'USAGE'))
                                  FROM pg_catalog.pg_auth_members AS m
                                 WHERE m.roleid = y.oid
                                   AND m.admin_option), false)
              ELSE false
         END
)
SELECT r.rolsuper AS is_superuser,
       r.rolcreaterole AS can_create_role,
       r.rolcreatedb AS can_create_database,
       (SELECT CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
                    THEN pg_catalog.pg_has_role(current_user, w.oid, 'USAGE')
                         OR w.oid IN (SELECT o.oid FROM occupied AS o)
                    ELSE pg_catalog.pg_has_role(current_user, w.oid, 'MEMBER')
               END
          FROM pg_catalog.pg_roles AS w
         WHERE w.rolname = 'pg_write_all_data') AS can_write_all_data,
       (SELECT pg_catalog.bool_or(CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
                                       THEN pg_catalog.pg_has_role(current_user, f.oid, 'USAGE')
                                            OR f.oid IN (SELECT o.oid FROM occupied AS o)
                                       ELSE pg_catalog.pg_has_role(current_user, f.oid, 'MEMBER')
                                  END)
          FROM pg_catalog.pg_roles AS f
         WHERE f.rolname IN ('pg_write_server_files', 'pg_execute_server_program')) AS can_write_server_files,
       pg_catalog.has_database_privilege(pg_catalog.current_database()::text, 'CREATE') AS can_create_in_database
  FROM pg_catalog.pg_roles AS r
 WHERE r.rolname = current_user;
```

**Statement B — schemas.** `$1` is the scan limit plus one.

```sql
SELECT pg_catalog.count(*)::text AS examined,
       coalesce(bool_or(pg_catalog.has_schema_privilege(n.oid, 'CREATE')), false) AS can_create
  FROM (SELECT s.oid
          FROM pg_catalog.pg_namespace AS s
         WHERE s.nspname <> 'information_schema'
           AND pg_catalog.left(s.nspname, 3) <> 'pg_'
         ORDER BY s.oid
         LIMIT $1) AS n;
```

**Statement C — tables.** `$1` is the scan limit plus one.

```sql
SELECT pg_catalog.count(*)::text AS examined,
       coalesce(pg_catalog.bool_or(CASE WHEN t.relkind = 'S' THEN false
                                        ELSE pg_catalog.has_table_privilege(t.oid, 'DELETE, TRUNCATE')
                                             OR pg_catalog.has_any_column_privilege(t.oid, 'INSERT, UPDATE')
                                   END),
                false) AS can_write,
       coalesce(pg_catalog.bool_or(CASE WHEN t.relkind = 'S'
                                        THEN pg_catalog.has_sequence_privilege(t.oid, 'UPDATE')
                                        ELSE false
                                   END),
                false) AS can_write_sequence
  FROM (SELECT c.oid, c.relkind
          FROM pg_catalog.pg_class AS c
          JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace
         WHERE c.relkind IN ('r', 'p', 'v', 'f', 'S')
           AND s.nspname <> 'information_schema'
           AND pg_catalog.left(s.nspname, 3) <> 'pg_'
         ORDER BY c.oid
         LIMIT $1) AS t;
```

**Statement D — roles the current role can switch to, and what the role and they own.** `$1` is the
scan limit plus one. The catalog scans are bounded by it; the PostgreSQL 16+ role closure (`occupied`)
is not, and its cost grows with the depth of the ADMIN/SET chain (L15).

```sql
WITH RECURSIVE occupied AS (
  SELECT u.oid
    FROM pg_catalog.pg_roles AS u
   WHERE u.rolname = current_user
   UNION
  SELECT y.oid
    FROM occupied AS n
    JOIN pg_catalog.pg_roles AS y
      ON CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
              THEN pg_catalog.pg_has_role(n.oid, y.oid, 'SET')
                   OR coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(n.oid, m.member, 'USAGE'))
                                  FROM pg_catalog.pg_auth_members AS m
                                 WHERE m.roleid = y.oid
                                   AND m.admin_option), false)
              ELSE false
         END
), reachable AS (
  SELECT x.oid, x.rolsuper, x.rolcreaterole, x.rolcreatedb
    FROM pg_catalog.pg_roles AS x
   WHERE x.rolname <> current_user
     AND CASE WHEN pg_catalog.current_setting('server_version_num')::int >= 160000
              THEN x.oid IN (SELECT o.oid FROM occupied AS o)
              ELSE pg_catalog.pg_has_role(current_user, x.oid, 'MEMBER')
         END
   ORDER BY x.oid
   LIMIT $1
), relations AS (
  SELECT c.oid, c.relkind
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p', 'v', 'f', 'S')
     AND s.nspname <> 'information_schema'
     AND pg_catalog.left(s.nspname, 3) <> 'pg_'
   ORDER BY c.oid
   LIMIT $1
), pairs AS (
  SELECT a.oid AS role_oid, b.oid AS relation_oid, b.relkind
    FROM reachable AS a
   CROSS JOIN relations AS b
   LIMIT $1
), owned_relations AS (
  SELECT c.relowner AS owner_oid
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS s ON s.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p', 'v', 'f', 'S', 'm')
     AND s.nspname <> 'information_schema'
     AND pg_catalog.left(s.nspname, 3) <> 'pg_'
   ORDER BY c.oid
   LIMIT $1
), owned_schemas AS (
  SELECT s.nspowner AS owner_oid
    FROM pg_catalog.pg_namespace AS s
   WHERE s.nspname <> 'information_schema'
     AND pg_catalog.left(s.nspname, 3) <> 'pg_'
   ORDER BY s.oid
   LIMIT $1
), owned_functions AS (
  SELECT f.proowner AS owner_oid
    FROM pg_catalog.pg_proc AS f
    JOIN pg_catalog.pg_namespace AS s ON s.oid = f.pronamespace
   WHERE s.nspname <> 'information_schema'
     AND pg_catalog.left(s.nspname, 3) <> 'pg_'
   ORDER BY f.oid
   LIMIT $1
), owners AS (
  SELECT owner_oid FROM owned_relations
   UNION ALL
  SELECT owner_oid FROM owned_schemas
   UNION ALL
  SELECT owner_oid FROM owned_functions
)
SELECT (SELECT pg_catalog.count(*) FROM reachable)::text AS roles_examined,
       (SELECT pg_catalog.count(*) FROM relations)::text AS relations_examined,
       (SELECT pg_catalog.count(*) FROM pairs)::text AS pairs_examined,
       (SELECT pg_catalog.count(*) FROM owned_relations)::text AS owned_relations_examined,
       (SELECT pg_catalog.count(*) FROM owned_schemas)::text AS owned_schemas_examined,
       (SELECT pg_catalog.count(*) FROM owned_functions)::text AS owned_functions_examined,
       coalesce((SELECT pg_catalog.bool_or(a.rolsuper OR a.rolcreaterole OR a.rolcreatedb
                    OR pg_catalog.has_database_privilege(a.oid, pg_catalog.current_database()::text, 'CREATE')
                    OR coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(a.oid, w.oid, 'USAGE'))
                          FROM pg_catalog.pg_roles AS w
                         WHERE w.rolname IN ('pg_write_all_data', 'pg_write_server_files',
                                             'pg_execute_server_program')
                           AND w.oid <> a.oid), false))
                   FROM reachable AS a), false) AS can_switch_to_privileged,
       coalesce((SELECT pg_catalog.bool_or(CASE WHEN p.relkind = 'S'
                    THEN pg_catalog.has_sequence_privilege(p.role_oid, p.relation_oid, 'UPDATE')
                    ELSE pg_catalog.has_table_privilege(p.role_oid, p.relation_oid, 'DELETE, TRUNCATE')
                         OR pg_catalog.has_any_column_privilege(p.role_oid, p.relation_oid, 'INSERT, UPDATE')
                    END)
                   FROM pairs AS p), false) AS can_switch_to_write,
       coalesce((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(current_user, o.owner_oid, 'USAGE'))
                   FROM owners AS o), false) AS has_owned_object,
       coalesce((SELECT pg_catalog.bool_or((SELECT pg_catalog.bool_or(pg_catalog.pg_has_role(a.oid, o.owner_oid, 'USAGE'))
                                          FROM reachable AS a))
                   FROM (SELECT DISTINCT owner_oid FROM owners) AS o), false) AS can_switch_to_owning;
```

- `pg_roles` is "a publicly readable view of `pg_authid` that blanks out the password field", so
  statement A needs no privilege. No statement selects a role name.
- Before version 16, `pg_has_role(…, 'MEMBER')` "denotes direct or indirect membership in the role
  without regard to what specific privileges may be conferred", so a member that does not inherit
  the role is reported. From 16 a membership carries the options `INHERIT` and `SET`, and statement
  A reports the role when either holds: `USAGE` ("whether the privileges of the role are immediately
  available without doing `SET ROLE`") is the inheritance, `SET` the switch. A grant `WITH INHERIT
FALSE, SET FALSE` gives the member neither and is not reported, although `MEMBER` is `true` for
  it, unless it also holds `ADMIN` on the role: that member can `GRANT` the role to itself `WITH INHERIT
TRUE, SET TRUE`, so the role is one statement away and is reported. The `occupied` set of statements A
  and D is the roles the current role is, can `SET ROLE` to, or can grant itself that way, followed to
  a fixed point; `pg_has_role(…, 'MEMBER WITH ADMIN OPTION')` is not used, because it ignores the
  options and reports a role whose membership confers nothing. The predefined roles are looked up by name in `pg_roles` and passed by
  OID, so a server that lacks every role of a check yields `NULL` for it instead of an error.
  `pg_write_all_data` exists from version 14, and so on every supported version.
- In the privilege inquiry functions "the user argument can be omitted entirely, in which case the
  `current_user` is assumed", and "multiple privilege types can be listed separated by commas, in
  which case the result will be true if any of the listed privileges is held".
- `has_database_privilege` accepts `CREATE`, `CONNECT`, `TEMPORARY` and `TEMP`;
  `has_schema_privilege` accepts `CREATE` and `USAGE`; `has_table_privilege` accepts, among others,
  `DELETE` and `TRUNCATE`; `has_any_column_privilege` accepts `INSERT` and `UPDATE` and "succeeds
  either if the privilege is held for the whole table, or if there is a column-level grant of the
  privilege for at least one column".
- "Schema names beginning with `pg_` are reserved for system purposes and cannot be created by
  users"; those and `information_schema` are the system schemas the scans leave out.
- `relkind` `r` is an "ordinary table", `p` a "partitioned table", `v` a "view", `f` a "foreign
  table", `S` a "sequence" and `m` a "materialized view". `pg_class.relowner`,
  `pg_namespace.nspowner` and `pg_proc.proowner` are the owner's OID; `pg_has_role(..., 'USAGE')` is true for the role itself and for a role it
  inherits from, so an inheriting member of the owner counts although it cannot switch to it. A
  member that neither inherits nor can switch owns nothing.
- `has_sequence_privilege` accepts `USAGE`, `SELECT` and `UPDATE`, and raises an error for a
  relation that is not a sequence, which is why statements C and D branch on `relkind` before they
  call it. `has_table_privilege` accepts a view and a foreign table.
- `pg_has_role(…, 'SET')` exists from version 16, where it "denotes whether it is possible to
  change to the given role via the `SET ROLE` command"; version 15 has no such option and errors on
  it, so statements A and D branch on `server_version_num` and, before 16, take membership as the
  ability to switch (**UNVERIFIED** as documentation, §25.3). The branch is a `CASE`, so only the
  arm that applies is evaluated.
- **Measured** (PostgreSQL 15.20 and 19.0, the images the end-to-end suite pins): for a role that
  is a member of `pg_write_all_data`, `has_table_privilege` for `INSERT`, `UPDATE` and `DELETE` is
  `true` on a table, on a view and on a foreign table, and `has_sequence_privilege` for `UPDATE` is
  `true`, when the role inherits the predefined role; for a member that does not inherit it, all
  four are `false` while `pg_has_role(…, 'MEMBER')` is `true`. The documentation does not say that
  the inquiry functions reflect a predefined role (§25.3).
- In a database "upgraded from PostgreSQL 14 or earlier, everyone has" `CREATE` on the schema
  `public`. On such a database `canCreateInSchema` is `true` for every role, and that is the correct
  answer to the question asked.

**The scan limit.** Statements B, C and D examine at most `POSTGRES_PRIVILEGE_SCAN_LIMIT`
rows in each scan, so their cost does not grow without bound with the catalog. It is
a constant of the adapter, not an option. `examined` tells the adapter whether the scan was cut:

| `examined`        | The aggregate | The check reports                              |
| ----------------- | ------------- | ---------------------------------------------- |
| At most the limit | `true`        | `true`                                         |
| At most the limit | `false`       | `false`: every schema or table was examined    |
| Above the limit   | `true`        | `true`: one grant is enough                    |
| Above the limit   | `false`       | `null`: what was not examined may hold a grant |

**From the answers to `AdminAccess`.**

- `isSuperuser` is `rolsuper`, or `null` when statement A returned no row or a `NULL`.
- `canSwitchToPrivilegedRole` is `null` when the role scan of statement D was cut and found nothing;
  `canSwitchToWritingRole` is `null` when any of its scans was cut
  and found nothing. `hasOwnedObject` is `null` when any owned scan was cut and found
  nothing, and `canSwitchToOwningRole` when one of them or the role scan was. A `true` stands
  whatever was cut.
- `canWrite` is `true` when any member of `PostgresAdminRole` is `true`; `false` when
  all are `false`; `null` otherwise. One unanswered check is enough to withhold a "no".

**What the checks do not cover, on purpose.** They do not examine large objects (no admin read touches
them), the schemas, the database and the server-file roles of a role that can be switched to (only
its attributes, its `CREATE` on the database and what it owns are read), the privileges on a
function (a function that runs with its owner's privileges can write on a caller's behalf), default
privileges, or `pg_maintain`. **A known limit of the system-schema filter:** the scans skip the
schemas `pg_*` and `information_schema`, so a privilege that a superuser deliberately granted on an
object of `pg_catalog` (`GRANT UPDATE ON pg_catalog.…`) is not seen. Only a superuser can create
one, and the scan is not widened to read it. They report what the role
holds, not the session's defaults: a role with `default_transaction_read_only` set to `on` and an
`INSERT` grant reports `canWriteTable: true`, because the setting is the session's to change. A
`canWrite: false` therefore means "none of the conditions holds", which is what the JSDoc of
the field says, and not "this role can change nothing".

**Failure mapping.** SQLSTATE `42501` → `not_available` / `insufficient_privilege`; `57014` →
`database.read_timeout`. Neither is expected: the statements read catalogs every role may
read. In `describeConfig()` a rejected or unavailable admin-access read leaves `adminAccess` as
`null` and does not fail the call.

**No scan cut is lost.** Statements B, C and D bound their scans, and the cut reaches the result: a
check whose scan was cut and found nothing is `null` (the table above), and `canWrite` is then
`null` unless another check answered `true`. `AdminAccess` therefore needs no flag of its own for a
cut scan.

### 11.8 Server Version

`readServerVersion` runs one constant in the envelope of §11.1:

```sql
SELECT pg_catalog.current_setting('server_version') AS server_version;
```

- `server_version` "Reports the version number of the server. It is determined by the value of
  `PG_VERSION` when building the server." It is a preset, read-only parameter; `SHOW` lists it as
  `SERVER_VERSION`, "the server's version number".
- The adapter returns the string unchanged, for example `'18.1'`, and does not parse it. Any text a
  build appends to the number is part of the string and is returned with it; it is fixed when
  the server is built. The reader never resolves `null` on PostgreSQL: the setting exists
  on every server.
- `version()` is not used. It "Returns a string describing the PostgreSQL server's version", and
  its documentation adds: "You can also get this information from `server_version`". The reader takes
  the setting it names, which `postgres.server` already reads.
- The statement begins with `SELECT`, writes nothing and returns one row by its shape, so it carries
  no `LIMIT` (§11). Its one literal, `'server_version'`, is a setting name already on the closed list
  of the read-only gate (§10.7), because `postgres.server` reads the same setting.
- Which roles may read the setting is not stated in the documentation (**UNVERIFIED**, §25.3,
  U26). The monitoring role of §17.1 holds `pg_read_all_settings` through `pg_monitor`, which
  "allows reading all configuration variables, even those normally visible only to superusers".
- **Failure mapping.** SQLSTATE `57014` → `database.read_timeout`; any other error is translated
  as in §10.5, step 7, and `describeConfig()` reports `serverVersion: null` as in §10.4.

---

## 12. Error Code Catalog

### 12.1 `DatabaseException`

```typescript
export class DatabaseException extends HttpException {
  readonly code: DatabaseErrorCode
  readonly details: Record<string, unknown> | null

  constructor(
    code: DatabaseErrorCode,
    details?: Record<string, unknown>,
    statusCode?: HttpStatus,
    options?: { cause?: unknown }
  ) {
    super(
      {
        error: {
          code,
          message: DATABASE_ERROR_MESSAGES.get(code) ?? 'Database error',
          details: details ?? null
        }
      },
      statusCode ?? DATABASE_ERROR_STATUS.get(code) ?? HttpStatus.INTERNAL_SERVER_ERROR,
      options
    )
    this.code = code
    this.details = details ?? null
  }
}
```

The body is the family's envelope, `{ error: { code, message, details } }`.

`details` is serialized verbatim into the response, so it is held to an allowlist of keys:
`connection` (a registered name, absent when the interceptor could not attribute the error to one
connection), `engine`, `reason` (a closed set), `option` (an option path),
`rule` (a fixed sentence), `parameter`, `limit`, `maxLimit`, `section` (an id the caller sent),
`expected` and `received` (contract versions). It never carries a connection string, a host, a port,
a user name, a database name, statement text, a server message or any part of the original error.
The original error is on `cause`, which a logger reads and the serializer does not write.

### 12.2 Code Table

| Code                            | HTTP | When                                                                                                                                                                                                                              |
| ------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `database.invalid_options`      | 500  | An option of the module, of an adapter or of the admin module is malformed (refused at registration); `details.option` names the path                                                                                             |
| `database.adapter_incompatible` | 500  | An adapter's `contractVersion` is not the core's                                                                                                                                                                                  |
| `database.driver_missing`       | 500  | The driver peer of the chosen adapter is not installed; `details.engine` names the engine                                                                                                                                         |
| `database.connection_not_found` | 404  | No connection is registered under the given name (or none is named `default` and no name was given)                                                                                                                               |
| `database.not_ready`            | 503  | A handle, a ping or a read was requested before the connection was opened or after shutdown began (`reason: 'not_open'` or `'closed'`)                                                                                            |
| `database.unavailable`          | 503  | The database could not be reached or did not answer: `details.reason` is one of `DATABASE_OUTAGE_REASONS` (§6.2); the original error is on `cause`                                                                                |
| `database.invalid_query`        | 400  | A parameter failed validation: in `./admin` (type, range, unknown property, a sort key the engine does not support), for `ping`'s `timeoutMs`, and for an observation outside its closed set given to `recordAdminRead`           |
| `database.limit_exceeded`       | 400  | `./admin`: `limit` is above `maxLimit`; `details` carries both                                                                                                                                                                    |
| `database.unknown_section`      | 404  | `./admin`: the connection's adapter declares no section with that id                                                                                                                                                              |
| `database.read_timeout`         | 503  | `./admin`: the read reached its server-side time limit or its client deadline                                                                                                                                                     |
| `database.admin_busy`           | 503  | `./admin`: no connection of the admin pool became free within the read's time limit                                                                                                                                               |
| `database.admin_read_failed`    | 500  | `./admin`: the read failed for a cause that is neither an outage nor a timeout (a defect, or a value out of the safe integer range); `details.reason` is `server_version_unsupported` when the server is older than PostgreSQL 15 |
| `database.shutdown_timeout`     | 500  | Closing the pools exceeded `shutdownTimeoutMs`; handled internally by destroying the connections, reported through `events.onEvent`, never thrown                                                                                 |

Not in this table, on purpose: "not supported by this engine" and "not available on this server".
They are `status` values of a successful response (§10.4), because a dashboard must render them as
states and an HTTP error would make every client special-case two status codes that are not
failures.

`database.read_timeout` and `database.admin_busy` answer 503, like the family's "store unavailable":
both mean "the dependency did not answer this time, the request was fine".

### 12.3 Exported Constants

```typescript
export const DATABASE_ERROR_CODES = {
  INVALID_OPTIONS: 'database.invalid_options',
  ADAPTER_INCOMPATIBLE: 'database.adapter_incompatible',
  DRIVER_MISSING: 'database.driver_missing',
  CONNECTION_NOT_FOUND: 'database.connection_not_found',
  NOT_READY: 'database.not_ready',
  UNAVAILABLE: 'database.unavailable',
  INVALID_QUERY: 'database.invalid_query',
  LIMIT_EXCEEDED: 'database.limit_exceeded',
  UNKNOWN_SECTION: 'database.unknown_section',
  READ_TIMEOUT: 'database.read_timeout',
  ADMIN_BUSY: 'database.admin_busy',
  ADMIN_READ_FAILED: 'database.admin_read_failed',
  SHUTDOWN_TIMEOUT: 'database.shutdown_timeout'
} as const satisfies Record<string, `database.${string}`>

export type DatabaseErrorCode = (typeof DATABASE_ERROR_CODES)[keyof typeof DATABASE_ERROR_CODES]
```

The catalog is append-only: a code is never renamed or removed without a release that says so. The
core entry also exports `DATABASE_ERROR_MESSAGES`, a `ReadonlyMap<DatabaseErrorCode, string>` of
default English messages, none of which interpolates a value.

---

## 13. Security Model and Threat Analysis

### 13.1 Trust Boundaries

| Party                         | Trusted with                                                                 | Not trusted with                                                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| The application's own process | The credentials, the native handle, the original error on `cause` and events | —                                                                                                                     |
| An adapter                    | Everything the process is (it runs in it)                                    | Enforcing the admin bounds alone: the core re-applies them                                                            |
| A caller of `./admin`         | Typed parameters within the bounds                                           | Statement text, identifiers, hosts, unbounded reads                                                                   |
| A reader of an admin response | Aggregated figures, capped text proved free of constants, masked addresses   | Credentials, hosts, literal values, full addresses                                                                    |
| A reader of an error response | A code, a connection name, a reason from a closed set                        | Anything the driver or the server said                                                                                |
| The database server           | Returning rows                                                               | Choosing identifiers that reach statement text unquoted; having replaced every constant in a text it calls normalised |

### 13.2 Threats and Mitigations

| #   | Threat                                                                                                | Mitigation                                                                                                                                                                                                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | **SQL injection through an admin parameter**                                                          | No parameter is text that reaches a statement. Statements are constants; values are bind parameters; sort keys select among constants (§11)                                                                                                                                                                     |
| T2  | **A caller runs arbitrary SQL**                                                                       | No method accepts SQL, a filter, a command or an identifier. An unknown property on a parameter object is refused                                                                                                                                                                                               |
| T3  | **Credential disclosure** (connection string, password, host) in a response, log or metric            | `details` allowlist (§12.1); `describe()` has no field for them; labels are closed sets; a test asserts that a sentinel password planted in the options appears in no output of the library                                                                                                                     |
| T4  | **Statement text leaks literal values**                                                               | The server's normalisation is not trusted: the adapter returns a text only when a deterministic check finds no constant in it, and withholds it otherwise (§11.5, §13.4); `pg_stat_activity.query` is never selected; text is capped; sensitive patterns, the built-in ones and the application's, are withheld |
| T5  | **The dashboard starves the application of connections**                                              | A separate admin pool with its own budget; reader methods cannot use the application pool (§2.4)                                                                                                                                                                                                                |
| T6  | **A slow statistics read holds a connection or loads the server**                                     | Server-side `statement_timeout` per read, a client deadline, and destruction of the connection past it (§11.1)                                                                                                                                                                                                  |
| T7  | **The admin surface is used to change the database**                                                  | Read-only transaction, a build gate over every statement, and a role that cannot write (§10.7, §17.1)                                                                                                                                                                                                           |
| T8  | **The admin role reads application data**                                                             | The recommended role has `pg_monitor` and `CONNECT`, no `SELECT` on application tables; the library's statements touch statistics views and size functions only                                                                                                                                                 |
| T9  | **Client addresses of end users or of infrastructure are disclosed**                                  | Masking in the core before anything leaves the service or enters its cache (§13.5); `clientLimit: 0` removes the field and the read of it                                                                                                                                                                       |
| T10 | **An unauthenticated caller reaches the reads**                                                       | Out of the library's hands by design: it ships no route. The README and §24.4 show the controller behind a guard, and "does not authenticate" is in "What it does NOT do"                                                                                                                                       |
| T11 | **A hostile schema name reaches statement text** (the schema of `pg_stat_statements`)                 | The name is quoted by the server's `quote_ident` and must also match a strict pattern, else the read is refused (§11.5)                                                                                                                                                                                         |
| T12 | **Error messages aid reconnaissance**                                                                 | A response never carries a server message; the outage reason is one of eight words                                                                                                                                                                                                                              |
| T13 | **Metric cardinality explosion**                                                                      | Connection names are validated and at most eight; every other label is a closed set (§9.2)                                                                                                                                                                                                                      |
| T14 | **A tenant sees platform-wide statistics**                                                            | The reads are platform-wide by nature and documented as operator-only (§13.6)                                                                                                                                                                                                                                   |
| T15 | **A third-party adapter breaks a guarantee**                                                          | The core re-applies the row limit, the text cap, the sensitive patterns, the masking and the deadline to whatever an adapter returns (§10.5); the conformance kit checks the rest, the constant check included (§16.2)                                                                                          |
| T16 | **The cache serves a result to someone who should not see it, or keeps what a result would not show** | The cache holds finished results only, after masking and withholding; the surface is operator-only and no result varies by caller (§10.8); it is bounded in entries and in time and lives in the process                                                                                                        |
| T17 | **A stale result hides an incident**                                                                  | A rejection is never cached; every result carries `readAt` and `isCached`; the lifetime is at most 60 seconds and 5 by default; `shouldBypassCache` reads now (§10.8)                                                                                                                                           |
| T18 | **An application-supplied pattern becomes an injection or a denial of service**                       | A pattern is a literal substring compared in the process against text already returned; it is never sent to a server, never compiled as a regular expression, and is bounded in count and length (§13.4)                                                                                                        |
| T19 | **The monitoring role is over-privileged and nobody notices**                                         | `describeConfig().adminAccess` and `postgres.server.adminRole` report it from the server's own catalogs (§11.7); the read grants and changes nothing                                                                                                                                                            |
| T20 | **A read runs past its deadline on the server and nobody notices**                                    | A read cut short by the caller or by its deadline asks the server to cancel the statement; when no request can be sent, the adapter reports `cancel_not_sent` with a reason from a closed set and nothing else, so the host sees reads that outlive their deadline (§7.5, §9.3)                                 |
| T21 | **A statement that names a role reaches the response**                                                | Only a query statement (§11.5) is returned, and a text that names a role (`SET ROLE`, `GRANT`, `ALTER ROLE`, an owner change and the like) is withheld as `sensitive_pattern` whether or not it holds a constant: a role name says who may do what                                                              |

### 13.3 The Dedicated Monitoring Role

The admin pool should not use the application's credentials. The application's role owns or can
write the application's tables; the admin reads need none of that. The recommended setup (§17.1) is
a role with:

- `LOGIN` and `CONNECT` on the database;
- membership in `pg_monitor`, which "allows reading/executing various monitoring views and
  functions" and is a member of `pg_read_all_settings`, `pg_read_all_stats` and
  `pg_stat_scan_tables`;
- no privilege on any application schema;
- `default_transaction_read_only` set to `on` for the role, as a second lock on the same door.

When `admin` carries no credentials the admin pool uses the connection's own. Everything still
works, bounded and read-only on the client side and inside a read-only transaction; what is lost is
the server-side guarantee that the dashboard's session cannot touch application data.
`describeConfig().adapter.hasDedicatedAdminCredentials` reports which case is running, so a
dashboard can show it. `describeConfig().adminAccess` reports what the role in use could do beyond
reading, whichever case is running (§11.7): the application's own role answers `canWrite: true`,
and so does a monitoring role that was granted too much.

### 13.4 Statement Text

Operation text is the one field of the admin surface that can carry the application's data. The
rule is **fail-closed**: a text is returned when the library has established that it is safe to
return, and withheld in every other case. Four rules apply, in this order, and the first that
withholds decides `textWithheldReason`:

| #   | Rule                                             | Applied by | Reason when withheld |
| --- | ------------------------------------------------ | ---------- | -------------------- |
| 1   | The server did not show the text to this account | Adapter    | `server_withheld`    |
| 2   | The source holds no text for the operation       | Adapter    | `not_recorded`       |
| 3   | The text is not proved free of constants         | Adapter    | `possible_literal`   |
| 4   | The text matches a sensitive pattern             | Service    | `sensitive_pattern`  |

The PostgreSQL adapter returns the text of a query statement only. After rule 3 it withholds, with
`sensitive_pattern`, every text whose first word is not `SELECT`, `INSERT`, `UPDATE`, `DELETE`,
`MERGE`, `WITH`, `VALUES` or `TABLE`, or `EXPLAIN` followed by an optional `ANALYZE` or `VERBOSE` and
one of those. Every utility statement (`SET`, `RESET`, `ALTER`, `CREATE`, `DROP`, `GRANT`, `COMMENT`,
`DO`, `CALL`, `COPY`, ...) and every text the check does not read (a quoted or `U&"..."` first word,
a parenthesised start, a text cut before its first word ends) is withheld whatever
it says: the grammar of the utility statements is too wide to list the ones that name a role, so the
set that is returned is the one that is listed. The first words are read in any letter case and with
any white space between them. The check reads the text once,
in time linear in its length. It applies after rule 3, so a text that also holds a constant stays
`possible_literal`.

A row whose text is withheld keeps its identifier and every figure. Withholding removes a text, never
a row.

Rule 1 concerns a row whose identifier and figures the server shows and whose text it does not. An
operation the server hides from the account entirely, identifier and text together, is not a row the
library can return: it is counted, and the result says so through `hasHiddenOperations`, or the
read resolves `not_available` / `insufficient_privilege` when nothing visible ranks (§6.5). The
PostgreSQL source hides another role's statement in that second way (§11.5).

**Rule 3 — the constant check. DECISION (D38).** A source that normalises statements is not taken
on trust. For PostgreSQL the documentation says in so many words that a text on which normalisation
can be applied "may be observed with constant values", and before version 16 a utility command's
constants were not replaced at all (§11.5). So the adapter checks the text it is about to return
with a deterministic, pure function written for its engine's syntax, and returns the text only when
the function finds no constant. The function for PostgreSQL, what it accepts and rejects, and how
it treats a cut text, are specified in §11.5. Its properties are part of the
contract for every adapter (§6.7, rule 11):

- it is a pure function of the returned text and of whether it was cut: no server round trip, no state, no configuration;
- it runs in time linear in the length of the text, which the cap bounds;
- it errs toward withholding: a construct it cannot classify is a constant;
- it has no switch. No option disables it, and a server version does not exempt a text from it.

The check lives in the adapter because a constant is a matter of syntax and the syntax is the
engine's. The service cannot repeat it for an engine it does not know, which is why the conformance
kit holds every adapter to it (§16.2).

**Rule 4 — sensitive patterns. DECISION (D28).** A text free of constants can still be one an
operator screen should not show: a statement on a table of secrets says what the application
stores. The service withholds the text of any operation that contains, without regard to case, one
of the built-in patterns (`BUILT_IN_SENSITIVE_PATTERNS`):

`password`, `passwd`, `secret`, `token`, `credential`, `authorization`, `private key`, `api key`,
`apikey`.

The check is **on by default and cannot be turned off**. The application may **extend** the list
with `additionalSensitivePatterns` (§10.2), for the words its own schema uses (`ssn`, `iban`,
`card_number`). It cannot remove a built-in pattern.

- A pattern is a literal string. It is not a regular expression and has no wildcard, so a pattern
  cannot be made to backtrack, and what it matches can be read off the configuration.
- Matching is a substring test of the lower-cased pattern in the lower-cased text, both by
  `String.prototype.toLowerCase`. It runs on the text after the cap, in the process.
- A pattern is **never sent to a server**. It takes no part in any statement, bind parameter or
  identifier; the rule "no free-form query" is untouched, because a pattern filters what came back
  and selects nothing that goes out.
- The list is bounded: at most 50 additional patterns of 3 to 64 UTF-16 units each (§10.2). A
  malformed list fails the boot with `database.invalid_options`, naming the entry's index and never
  its content.
- `describeConfig().bounds.sensitivePatternCount` reports how many patterns are applied. The
  patterns themselves are not reported: an application's list describes its schema.

A false positive hides the text of a harmless query on a `password_resets` table; the figures stay
visible, and that is the right side to err on.

**Length.** Capped at `statementTextMaxLength` (default 1000 UTF-16 units), on the server and again
in the service.

**What stays out of scope.** A value the application writes into an identifier, an alias or a table
name is not a constant to any parser and is returned with the identifier. This is the application's
defect and is stated as out of scope in `SECURITY.md`. A value written into a comment is withheld by
rule 3, with the whole text.

Setting `statementTextMaxLength: 0` returns figures with no text at all, for a deployment whose
policy forbids statement text outside the database.

### 13.5 Client Address Masking

Any client address that leaves the service is masked, by the rule shared across the family's admin
surfaces:

| Input                 | Output          | Rule                                                             |
| --------------------- | --------------- | ---------------------------------------------------------------- |
| `203.0.113.47`        | `203.0.113.x`   | IPv4: the last octet is replaced                                 |
| `2001:db8:12:3400::5` | `2001:db8:12:x` | IPv6: the first three groups (a /48) are kept, the rest replaced |
| `::ffff:203.0.113.47` | `203.0.113.x`   | An IPv4-mapped IPv6 address is masked as IPv4                    |
| anything unparseable  | `x`             | Nothing of an unrecognised value is returned                     |

Addresses are masked **first** and grouped **after**: two sessions from `203.0.113.47` and
`203.0.113.48` are one entry of 2. Parsing uses `node:net` (`isIPv4`, `isIPv6`); no dependency is
added.

**DECISION (D36). How many addresses are read, and what a count means.** Two bounds apply, and they
are different things:

| Bound                | Default | Applies to                                                   | When it cuts                |
| -------------------- | ------- | ------------------------------------------------------------ | --------------------------- |
| `clientAddressLimit` | 1000    | Distinct **raw** addresses the adapter takes from the server | `hasExactCounts` is `false` |
| `clientLimit`        | 10      | **Masked** groups the service returns                        | `isTruncated` is `true`     |

The service proceeds in a fixed order:

1. The adapter returns at most `clientAddressLimit + 1` raw addresses, the ones with the most
   sessions first (§11.4).
2. If it returned more than `clientAddressLimit`, the service drops the last one and sets
   `hasExactCounts: false`; otherwise `hasExactCounts: true`.
3. Every address is masked, and the counts of equal masked addresses are added.
4. The groups are sorted by count, largest first, then by masked address.
5. If there are more than `clientLimit` groups, the smallest are dropped and `isTruncated` is `true`.

What a count is, in each case:

| `hasExactCounts` | A group's `count`                                                                                   | The list                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `true`           | Exact for the sessions whose address the admin account can see (§11.4): every such address was read | The largest visible groups, in true order                  |
| `false`          | A floor: addresses of the group may be among those not read. The true number is at least `count`    | May miss a group made only of addresses that were not read |

`isTruncated` says nothing about the counts: a list cut to `clientLimit` groups with
`hasExactCounts: true` still shows exact counts for the groups it shows.

The raw rows exist only inside the service call. They are not logged, not cached (the cache holds
the masked result, §10.8) and not counted in any metric.

The database keeps the raw value. The admin surface must not become a second place a full address is
shown.

### 13.6 Multi-tenancy Stance

The library does not know what a tenant is, and it says so instead of pretending.

- **Connectivity** is tenant-neutral. Tenant isolation in the data (a `tenant_id` column, row-level
  security, a schema per tenant) is the application's, on top of the handle.
- **Admin reads are platform-wide.** Store size, sessions and statement statistics describe a
  database, not a tenant's slice of it. No parameter narrows a read to a tenant, because the server
  holds no such attribution and inventing one would produce a number that looks scoped and is not.
  The whole `./admin` surface is therefore **operator-only**: it belongs behind the application's
  platform-administrator guard, never behind a tenant-level one. This is the "explicit, separate
  platform-wide method" of the family's convention, with the difference that here every method is
  of that kind.
- **A database per tenant** fits as named connections only while the tenants are few and fixed (at
  most eight connections). Pools created per tenant on demand are out of scope: they need eviction,
  a global connection budget and a different lifecycle, and are a separate design.
- Statement text can contain a table or schema name that reveals a tenant's identifier in a
  schema-per-tenant design. That is one more reason the surface is operator-only.

---

## 14. Behaviour and Edge Cases

Each case below is a testable statement. "Read" means an admin read unless stated.

### 14.1 The Source of Slow Operations is Absent

| Case                                                                                                               | Behaviour                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `pg_stat_statements` not created in the database                                                                   | Boot succeeds. `listSlowOperations` resolves `not_available` / `source_not_installed`, remedy `postgres.create_extension` |
| Created, but not in `shared_preload_libraries`                                                                     | `not_available` / `source_not_loaded`, remedy `postgres.preload_library`                                                  |
| Loaded, role lacks `pg_read_all_stats`, none of its own statements reaches `minCalls`, another role's are recorded | `not_available` / `insufficient_privilege`, remedy `postgres.grant_pg_monitor`                                            |
| Loaded, role lacks `pg_read_all_stats`, some of its own statements rank, another role's are recorded               | `ok` with the role's own statements (the library's admin reads among them), `hasHiddenOperations: true` (§11.5)           |
| Loaded, role lacks `pg_read_all_stats`, no other role's statement is recorded in this database                     | As for a role that holds it: `hasHiddenOperations: false`                                                                 |
| Loaded, `pg_stat_statements.track = none`                                                                          | `ok` with no items, `hasHiddenOperations: false` (§11.5)                                                                  |
| Loaded and readable, no statement reached `minCalls`, none hidden                                                  | `ok` with no items, `hasHiddenOperations: false`                                                                          |
| Any of the above                                                                                                   | Every other read is unaffected; `describeConfig()` reports the state; nothing throws at boot                              |

### 14.2 Insufficient Privilege

| Case                                                           | Behaviour                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Role without `pg_read_all_stats` reads sessions                | `ok`; every row of this database the role may not inspect (another role's session, an autovacuum worker, a parallel worker of another role) is counted under `unknown` and in `total`; `waitingOnLock` and `byClient` count only what was visible (§11.4) |
| Role without `CONNECT` and without `pg_read_all_stats`         | Cannot connect at all: the refusal is `database.unavailable` with reason `authentication_failed` (`28000`, `28P01`); a permission failure after connecting rejects with `database.admin_read_failed`                                                      |
| Role may not read `pg_stat_user_tables` rows of a schema       | Those tables are absent from the list; the list does not claim to be complete (`isTruncated` speaks only of the limit and of a scan the adapter cut, §10.5, never of rows the server hides)                                                               |
| SQLSTATE `42501` on any common read other than slow operations | `not_available` / `insufficient_privilege`                                                                                                                                                                                                                |

### 14.3 PostgreSQL Version Differences

The supported majors are 15, 16, 17, 18 and 19 (§19.3). The statements of §11 use only columns
present, under the same name, in all of them:

- `pg_stat_statements`: `dbid`, `queryid`, `query`, `calls`, `total_exec_time`, `rows` exist in 15
  through 19. Columns renamed or added later (`shared_blk_read_time` replaced `blk_read_time`;
  `stats_since`, `minmax_stats_since`, the parallel-worker and plan-count columns) are **not** used,
  so no statement is version-conditional.
- `pg_stat_statements_info` (`dealloc`, `stats_reset`) exists in 15 through 19.
- `pg_stat_user_tables` and `pg_stat_database`: the columns used are in the documentation of every
  supported version; columns added later (`total_vacuum_time`, `parallel_workers_launched`,
  `last_seq_scan`) are not used.
- Operation text differs by version (utility commands keep their constants on 15; lists of
  constants carry a marker comment on 18 and 19). No statement and no branch depends on it: the
  constant check judges every text by its content (§11.5).
- The catalogs and functions of §11.7 (`pg_roles`, `pg_namespace`, `pg_class`, the privilege inquiry
  functions) are in the documentation of every supported version; a check whose predefined roles a
  server does not have yields `null`.
- `pg_stat_activity.state` gained the value `starting` in a recent version; an unknown value maps to
  `other`, so a value added by a future version cannot break the read.
- A server older than 15 is not refused at boot (the pool works on any server `pg` supports). The
  admin reads are unproven there; `describeConfig().serverVersion` and `postgres.server` report the
  version and the README states the supported range.

If a future version renames a column these statements use, the fix is a second constant selected by
`server_version_num`, read once per connection and cached; the mechanism is specified here so that
it is not improvised: selection among constants, never string assembly.

### 14.4 Pool Exhausted

| Case                                                    | Behaviour                                                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Every application connection is checked out             | The next caller waits up to `acquireTimeoutMs`, then the driver's error is classified `pool_exhausted` |
| The application pool is exhausted and a read arrives    | The read succeeds: it uses the admin pool                                                              |
| The admin pool is exhausted                             | The read waits up to `readTimeoutMs`, then `database.admin_busy`. The application is unaffected        |
| The server refuses a new connection (`53300`)           | `database.unavailable`, reason `too_many_connections`                                                  |
| Readiness probe while the application pool is exhausted | `down` after its own timeout (§9.1)                                                                    |
| `waiting` in the snapshot                               | The number of queued callers, live                                                                     |

### 14.5 Failover, Restart and Network Loss

| Case                                            | Behaviour                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| The server restarts while connections are idle  | Each idle connection fails; the adapter's listener reports `idle_error`; the pool discards them; no unhandled error |
| The server restarts during a query              | The query rejects; classified `connection_lost` or `server_unavailable`                                             |
| The server is starting up (`57P03`)             | `server_unavailable`                                                                                                |
| A failover promotes a standby                   | New connections reach the new primary when the address does (the library resolves nothing itself)                   |
| A write reaches a standby (`25006`)             | `read_only`                                                                                                         |
| The database is down at boot                    | The boot fails with `database.unavailable`, unless the connection is `isLazy`                                       |
| The database is down at boot, `isLazy: true`    | The boot succeeds; the first use fails with `database.unavailable`; readiness is `down`                             |
| The database is down at shutdown                | `close` resolves; nothing is left open; shutdown does not hang past `shutdownTimeoutMs`                             |
| The library does not reconnect a pool by itself | It has no need to: `pg` opens a new connection on the next checkout                                                 |

`maxLifetimeMs` is the lever for a managed service that rotates servers behind one address: a
connection older than it is replaced at its next return to the pool.

### 14.6 Read Replicas

- A replica is registered as its own named connection with its own adapter instance. The library
  routes nothing between connections (N8).
- Statistics are per server: `pg_stat_statements`, `pg_stat_database` and `pg_stat_user_tables` on a
  replica describe the replica. A dashboard that shows both names both.
- `postgres.server.isInRecovery` tells a replica from a primary.
- The admin envelope works on a replica: it is a read-only transaction and changes no setting
  outside it.
- A replica may cancel a long read that conflicts with recovery; that surfaces as SQLSTATE class
  `40` and is reported as `database.admin_read_failed` (retrying is the dashboard's next refresh).

### 14.7 TLS

- `ssl` is passed to the driver, which hands it to Node's TLS layer. The library adds no default and
  removes none.
- The library never sets `rejectUnauthorized: false` and has no option that does it on the
  application's behalf.
- `describe().isTlsEnabled` is `true` when `ssl` is `true` or an object, `false` when it is `false`,
  and `null` when it is absent or when a connection string, the application's or the admin's,
  carries `ssl`, `sslmode`, `sslcert`, `sslkey`, `sslrootcert` or `sslnegotiation`: the driver lets
  such a parameter replace `ssl` entirely, so the options cannot say what the connection does. The
  adapter reads only the names of the parameters, never their values. When neither the options nor
  the URL say, the driver's environment (`PGSSLMODE`) applies.
- Certificates and keys given in `ssl` are never copied into a description, an error or an event.

### 14.8 A Pooler in Transaction Mode (PgBouncer)

PgBouncer's feature table states that under transaction pooling `SET`/`RESET`, `LISTEN`, session
advisory locks and SQL-level `PREPARE` are never supported, and that protocol-level prepared
statements need `max_prepared_statements` set.

| What the library does                                                                              | Under transaction pooling                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin envelope: `set_config(…, true)` inside a transaction                                         | Safe: the setting is transaction-local and the transaction holds one server connection                                                                                                                                |
| Admin reads: unnamed statements with bind parameters                                               | Safe: no named prepared statement is created                                                                                                                                                                          |
| `statementTimeoutMs`, `lockTimeoutMs`, `idleInTransactionSessionTimeoutMs` of the application pool | These are sent by `pg` as startup parameters. A pooler tracks only a fixed list of startup parameters by default, so they may be ignored or refused; the README says to set them on the role or in the pooler instead |
| `applicationName`                                                                                  | Tracked by PgBouncer as a startup parameter                                                                                                                                                                           |
| Sessions read                                                                                      | Counts the pooler's server connections, not the application's clients; `byClient` shows the pooler's address. Documented, not worked around                                                                           |
| Pool figures                                                                                       | Describe the application's pool to the pooler, which is what the application can saturate                                                                                                                             |
| `pool.max`                                                                                         | Should not exceed what the pooler admits for the role; the library cannot see that limit                                                                                                                              |

The same reasoning covers any proxy that multiplexes sessions. The library has no "pooler mode"
option because it needs none.

### 14.9 Shutdown

| Case                                              | Behaviour                                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Requests in flight when a signal arrives          | They finish: pools close at `OnApplicationShutdown`, after the HTTP server stopped |
| A connection is still checked out at the deadline | It is destroyed; `shutdown_timeout` is reported with the count; shutdown completes |
| A read is running at shutdown                     | Its connection is destroyed at the deadline; the caller gets `database.not_ready`  |
| `handle()` after shutdown began                   | `database.not_ready`, `reason: 'closed'`                                           |
| The application ends the pool itself              | The adapter's own `close` finds it ended and resolves gracefully                   |
| `close` called twice                              | The second call returns the first result                                           |

### 14.10 Input and Concurrency

| Case                                                          | Behaviour                                                                                                        |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `limit: '10'` (a string)                                      | `database.invalid_query`; no coercion                                                                            |
| `limit: 10.5`, `0`, `-1`, `NaN`, `Infinity`                   | `database.invalid_query`                                                                                         |
| `limit` above `maxLimit`                                      | `database.limit_exceeded`; never clamped silently                                                                |
| A `sortBy` outside the engine's keys                          | `database.invalid_query`                                                                                         |
| An extra property (`{ limit: 5, where: '1=1' }`)              | `database.invalid_query`                                                                                         |
| A section id with a path, a quote or a semicolon              | `database.unknown_section`; the id is compared, never interpreted                                                |
| The caller's `signal` is already aborted                      | The read rejects before a connection is taken                                                                    |
| The caller's `signal` aborts mid-read                         | A cancel request stops the statement on the server, the connection is destroyed, the read rejects with the abort |
| Two reads at once on one connection name, `maxConnections: 2` | Both run                                                                                                         |
| A third at the same time                                      | Waits for a connection up to `readTimeoutMs`, then `database.admin_busy`                                         |
| `shouldBypassCache: 'true'` (a string)                        | `database.invalid_query`; no coercion                                                                            |

### 14.11 Operation Text

| Case                                                                              | Behaviour                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SELECT id FROM orders WHERE id = $1`                                             | Returned                                                                                                                                                                                                  |
| `SELECT "Order"."id" FROM "Order" WHERE "Order"."tenantId" = $1`                  | Returned: quoted identifiers are names                                                                                                                                                                    |
| `SELECT a::numeric(10, 2), b::varchar(255) FROM t WHERE c = $1`                   | `text: null`, `possible_literal`: a type modifier is spelled as a function-style cast (§11.5)                                                                                                             |
| `SELECT numeric(123456789)`, `SELECT varchar(4111111111111111)`                   | `text: null`, `possible_literal`                                                                                                                                                                          |
| `SELECT * FROM t WHERE a IN ($1 /*, ... */)`                                      | Returned: the server's own list marker                                                                                                                                                                    |
| `SELECT * FROM users WHERE email = 'ada@example.com'`                             | `text: null`, `possible_literal`                                                                                                                                                                          |
| A text with `E'…'`, `U&'…'`, `B'…'`, `X'…'`, `$$…$$` or `$tag$…$tag$`             | `text: null`, `possible_literal`                                                                                                                                                                          |
| `SELECT * FROM orders WHERE total > 100`, `… LIMIT 10`, `… ORDER BY 1`            | `text: null`, `possible_literal`                                                                                                                                                                          |
| `SELECT 1 /* tenant=acme */`, `SELECT 1 -- note`                                  | `text: null`, `possible_literal`                                                                                                                                                                          |
| `ALTER ROLE app PASSWORD 'x'` recorded by a version 15 server                     | `text: null`, `possible_literal` (rule 3 decides before rule 4)                                                                                                                                           |
| `SET ROLE app`, `GRANT SELECT ON t TO app`, `ALTER ROLE app SET search_path = $1` | `text: null`, `sensitive_pattern`: the text names a role                                                                                                                                                  |
| `UPDATE users SET password_hash = $1 WHERE id = $2`                               | `text: null`, `sensitive_pattern`                                                                                                                                                                         |
| A text containing a word of `additionalSensitivePatterns`, in any letter case     | `text: null`, `sensitive_pattern`                                                                                                                                                                         |
| A clean text longer than the cap                                                  | Returned, cut at the cap, `isTextTruncated: true`, unless its cut ends as §11.5 rejects                                                                                                                   |
| A text whose only constant lies beyond the cap                                    | Returned, cut at the cap, `isTextTruncated: true`: what is returned holds no constant. Withheld as `possible_literal` when the cut ends in a `$`, in a parameter symbol or inside the list marker (§11.5) |
| A text cut in the middle of a string or of a number                               | `text: null`, `possible_literal`: the constant's first character (a quote, a digit) is before the cut. A dollar-quoted string cut right after its opening `$` is withheld by the cut endings of §11.5     |
| Any of the withheld cases                                                         | The row keeps `id`, `calls`, `totalTimeMs`, `meanTimeMs` and `records`                                                                                                                                    |
| Every row of a result withheld as `possible_literal`                              | `ok` with the rows and their figures; it is not `not_available`                                                                                                                                           |

### 14.12 The Result Cache

| Case                                                                       | Behaviour                                                                                   |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| The same read twice within `cacheTtlMs`                                    | The second sends no statement; `isCached: true`, the first read's `readAt` and `durationMs` |
| The same read after `cacheTtlMs`                                           | A new server read; `isCached: false`                                                        |
| `listDatasets()` and `listDatasets({ limit: 20 })` with `defaultLimit: 20` | One entry: the key is built after defaults                                                  |
| `listDatasets({ limit: 20 })` and `listDatasets({ limit: 21 })`            | Two entries                                                                                 |
| The same read on two connections                                           | Two entries                                                                                 |
| Two identical reads at the same instant                                    | One server read; the caller that joined receives `isCached: true`                           |
| A read rejects                                                             | Nothing is stored; the next identical read goes to the server                               |
| A read rejects while a valid entry exists (`shouldBypassCache`)            | The rejection is returned; the entry stays until its own time is up                         |
| A read resolves `not_available`                                            | Stored, like `ok`                                                                           |
| `shouldBypassCache: true`                                                  | A server read; the entry is replaced                                                        |
| `cacheTtlMs: 0`                                                            | Every call is a server read; `isCached` is always `false`                                   |
| The 129th distinct read                                                    | The entry with the oldest `readAt` is dropped                                               |
| A caller mutates a returned result                                         | It cannot: a cached result is deeply frozen                                                 |
| `describeConfig()` while the server is down                                | `isReachable: false`, `serverVersion: null`, not stored                                     |
| `describeConfig()` whose server-version read rejects                       | `serverVersion: null`, the rest returned, not stored (§10.4)                                |
| `describeConfig()` on an engine that reports no version                    | `serverVersion: null`, stored like any finished result                                      |
| The application shuts down                                                 | The cache is emptied; a read after that rejects with `database.not_ready`                   |

### 14.13 Automatic Outage Translation

| Case                                                                               | Behaviour                                                                                 |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| A route handler's query fails with `ECONNREFUSED`                                  | The request answers 503 `database.unavailable`; the driver's error is on `cause`          |
| The same, and the application wrapped the call in `guard`                          | The same answer; one `unavailable` event, not two                                         |
| A route handler throws `NotFoundException`                                         | Untouched                                                                                 |
| A route handler throws an `HttpException` whose `cause` is a driver's outage error | Untouched: the application chose that answer                                              |
| A route handler fails with a syntax error from the server (`42601`)                | Untouched: a defect stays a 500                                                           |
| An authentication guard's session lookup fails with `ECONNREFUSED`                 | Not translated by the interceptor (a guard runs before it); translated if it used `guard` |
| Two connections on one engine, and a handler's query on the second one fails       | 503 `database.unavailable`; `details.connection` is absent                                |
| One connection                                                                     | `details.connection` names it                                                             |
| `isOutageTranslationEnabled: false`                                                | The global interceptor passes every error through; `guard` still translates               |
| A handler returns an `Observable` that errors with an outage                       | Translated the same way                                                                   |
| The handler succeeds                                                               | The result is passed through, unchanged                                                   |

---

## 15. Planned Adapters — the Contract Validated Against MongoDB and MySQL

The MongoDB and MySQL adapters are **out of scope for the first version**. This section exists to
prove that the contract of §6 is not PostgreSQL-shaped: every member of it is mapped to a documented
facility of two other engines, and the places where the mapping forced a change to the contract are
named.

Facts in this section were read in each engine's and each driver's official documentation and
source (Appendix C): PostgreSQL 19 and `pg` 8.23; MongoDB server manual 9.0 and the Node.js driver
7.x; MySQL 8.4 (with samples checked on 9.7) and `mysql2` 3.26. Items that could not be confirmed
are marked **UNVERIFIED**.

### 15.1 Pooling Model

| Neutral option     | PostgreSQL (`pg`)             | MongoDB (`mongodb` driver)                                        | MySQL (`mysql2`)                                                                                             |
| ------------------ | ----------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `max`              | `max` (10)                    | `maxPoolSize` (100)                                               | `connectionLimit` (10)                                                                                       |
| `min`              | `min` (0)                     | `minPoolSize` (0)                                                 | No floor; `maxIdle` caps idle connections (default: the limit)                                               |
| `acquireTimeoutMs` | `connectionTimeoutMillis` (0) | `waitQueueTimeoutMS` (0, no timeout)                              | None in the driver: `queueLimit` bounds the queue length, not the wait. The adapter enforces the wait itself |
| `idleTimeoutMs`    | `idleTimeoutMillis` (10000)   | `maxIdleTimeMS` (0, no limit)                                     | `idleTimeout` (60000)                                                                                        |
| `maxLifetimeMs`    | `maxLifetimeSeconds` (0)      | None documented. **Not supported** by the adapter                 | None documented. **Not supported** by the adapter                                                            |
| Pool scope         | One pool per `Pool` object    | One pool **per server** of the topology, inside one `MongoClient` | One pool per `Pool` object                                                                                   |
| Native handle      | `pg.Pool`                     | `MongoClient`                                                     | `mysql2` `Pool`                                                                                              |

Consequences for the contract:

- The library's defaults (10 / 0 / 10000 / 10000 / 0) are its own and are applied by every adapter,
  so that a connection behaves alike whatever engine is behind it. The parenthesised values above
  are the drivers' defaults, shown to make the difference visible.
- An adapter that cannot honour a neutral option must **refuse** a non-default value for it
  (`database.invalid_options`) instead of ignoring it. `maxLifetimeMs` on MongoDB and MySQL is the
  case in point. `validatePoolOptions` accepts a list of unsupported option names for this:

  ```typescript
  /**
   * Applies the library's defaults and bounds to the neutral pool options.
   * Throws `database.invalid_options` naming the option, never its value. An option listed in
   * `unsupported` is refused when it is given a value other than its default.
   */
  export function validatePoolOptions(
    options: DatabasePoolOptions | undefined,
    constraints?: { unsupported?: readonly (keyof DatabasePoolOptions)[] }
  ): ResolvedDatabasePoolOptions
  ```

- MongoDB keeps a pool per server. `limit` is then `maxPoolSize` times the number of known servers,
  and `open`, `inUse` and `idle` are sums. The figures stay truthful: each is of the pool or
  pools behind the handle.

### 15.2 Pool Figures and Acquire Timing

| Need                 | PostgreSQL (`pg`)                                  | MongoDB                                                                                                                              | MySQL (`mysql2`)                                                                                                                                                |
| -------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open / idle / in use | Public getters `totalCount`, `idleCount`           | No public count. Derived from the pool events `connectionCreated`, `connectionClosed`, `connectionCheckedOut`, `connectionCheckedIn` | No public count (the counts are private fields). Derived from the pool events `connection`, `acquire`, `release`                                                |
| Waiting              | Public getter `waitingCount`                       | Derived: `connectionCheckOutStarted` minus (`connectionCheckedOut` + `connectionCheckOutFailed`)                                     | Derived from `enqueue` and `acquire`. `release` is not emitted when a queued caller takes the connection, so the derivation needs care; `waiting` may be `null` |
| Acquire duration     | Not reported. Measured by a `Pool` subclass (§7.5) | Reported: `connectionCheckedOut.durationMS` and `connectionCheckOutFailed.durationMS` (driver 6.9 and later)                         | Not reported. Measured by wrapping `getConnection`                                                                                                              |
| Acquire outcome      | By the driver's error                              | `connectionCheckOutFailed.reason`: `timeout`, `connectionError`, `poolClosed`                                                        | By the driver's error                                                                                                                                           |

Consequences for the contract:

- `poolSnapshot()` is "the counts the adapter holds", not "the counts the driver exposes": two of
  three drivers expose none.
- `DatabasePoolFigures.waiting` is `number | null`, and the `waiting` gauge is absent when it is
  `null`. Had the model been drawn from `pg` alone it would have been a `number`.
- The observer takes a **duration**, not a start and an end, because one driver reports the duration
  itself.
- An adapter must not read a driver's private field to obtain a count. Private fields are not a
  contract, and a count that silently becomes `undefined` after a driver upgrade is a fabricated
  value.

### 15.3 Outage Error Classes

| Reason                 | PostgreSQL (`pg`)                                           | MongoDB (driver)                                                                                               | MySQL (`mysql2`)                                               |
| ---------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `unreachable`          | Node socket codes (`ECONNREFUSED`, `ENOTFOUND`, …)          | `MongoServerSelectionError`; `MongoNetworkError`                                                               | Node socket codes                                              |
| `timeout`              | `ETIMEDOUT`; the driver's connect-timeout messages          | `MongoNetworkTimeoutError`; server code 89 (`NetworkTimeout`)                                                  | `code: 'ETIMEDOUT'` (message `connect ETIMEDOUT`)              |
| `pool_exhausted`       | Message `timeout exceeded when trying to connect`           | An error whose `name` is `MongoWaitQueueTimeoutError`                                                          | Message `Queue limit reached.`; the adapter's own wait timeout |
| `connection_lost`      | `ECONNRESET`, `EPIPE`, SQLSTATE class `08`, driver messages | An error whose `name` is `MongoPoolClearedError`; server codes 6, 7, 9001                                      | `code: 'PROTOCOL_CONNECTION_LOST'`                             |
| `server_unavailable`   | SQLSTATE `57P01`, `57P02`, `57P03`                          | Server codes 91 (`ShutdownInProgress`), 11600 (`InterruptedAtShutdown`), 189, 11602 (step-down)                | `ER_SERVER_SHUTDOWN` (1053); `ER_SERVER_OFFLINE_MODE` (3032)   |
| `too_many_connections` | SQLSTATE `53300`                                            | None as an error class (the server closes the socket) → `connection_lost`. **UNVERIFIED** as a distinct signal | `ER_CON_COUNT_ERROR` (1040)                                    |
| `read_only`            | SQLSTATE `25006`                                            | Server codes 10107 (`NotWritablePrimary`), 13435, 13436                                                        | `ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION` (1792)              |
| `closed`               | The driver's "pool ended" messages                          | `MongoTopologyClosedError`, `MongoClientClosedError`, name `MongoPoolClosedError`                              | Message `Pool is closed.`                                      |

Consequences for the contract:

- `classifyError` returns a **reason**, and the core never inspects a driver's error. The three
  drivers identify the same condition by a SQLSTATE, by a class, by a `name` string and by a message
  with no code; no neutral rule could be written above them.
- The MongoDB pool errors are not exported classes: they can be recognised only by `error.name`. The
  MySQL pool errors carry no `code`: they can be recognised only by message. Both are recorded here
  so that the future adapters do not rediscover it, and both are the same kind of fragility as the
  `pg` messages (§23, R4).
- `read_only` was added to the set because all three engines have a distinct, documented signal for
  it and a failover is exactly when an operator needs the right word.

### 15.4 The Common Admin Reads

**Store size.**

| Field        | PostgreSQL                             | MongoDB                              | MySQL                                                                                           |
| ------------ | -------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Facility     | `pg_database_size(current_database())` | The `dbStats` command                | `information_schema.TABLES`, summed for the schema                                              |
| `totalBytes` | The function's result                  | `totalSize`                          | `SUM(DATA_LENGTH + INDEX_LENGTH)`                                                               |
| `dataBytes`  | `null` (no split for a whole database) | `storageSize`                        | `SUM(DATA_LENGTH)`                                                                              |
| `indexBytes` | `null`                                 | `indexSize`                          | `SUM(INDEX_LENGTH)`                                                                             |
| Caveat       | Exact                                  | Exact for the storage engine's files | Approximate for InnoDB, and cached: `information_schema_stats_expiry` defaults to 86400 seconds |

The split is nullable because PostgreSQL does not report it for a database; a PostgreSQL-only model
would have had `totalBytes` and nothing else, and a MongoDB-first one would have made the split
mandatory.

**Datasets.**

| Field             | PostgreSQL                               | MongoDB                                                                                                   | MySQL                                                                                                     |
| ----------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Facility          | `pg_stat_user_tables` + size functions   | `listCollections`, then the `$collStats` stage (`storageStats`) per collection                            | `information_schema.TABLES` where `TABLE_TYPE = 'BASE TABLE'`                                             |
| `kind`            | `table`                                  | `collection`                                                                                              | `table`                                                                                                   |
| `namespace`       | The schema                               | `null` (collections are not grouped below the database)                                                   | `null` (the schema **is** the store)                                                                      |
| `totalBytes`      | `pg_total_relation_size`                 | `storageStats.totalSize`                                                                                  | `DATA_LENGTH + INDEX_LENGTH`                                                                              |
| `dataBytes`       | `pg_table_size`                          | `storageStats.storageSize`                                                                                | `DATA_LENGTH`                                                                                             |
| `indexBytes`      | `pg_indexes_size`                        | `storageStats.totalIndexSize`                                                                             | `INDEX_LENGTH`                                                                                            |
| `recordEstimate`  | `n_live_tup` (an estimate)               | `storageStats.count` (from metadata; can be inaccurate after an unclean shutdown or on a sharded cluster) | `TABLE_ROWS` (for InnoDB "an approximation, and may vary from the actual value by as much as 40% to 50%") |
| Sorting and limit | In the statement                         | **Not in one command**: `$collStats` must be the first stage and reads one collection                     | In the statement                                                                                          |
| `isScanTruncated` | `false`: the statement ranks every table | `true` when the store holds more collections than the adapter examines                                    | `false`: the statement ranks every table                                                                  |

Consequences for the contract:

- `recordEstimate` is named an estimate because it is one in all three engines, for three different
  reasons.
- MongoDB has no single bounded "top N collections by size" command. Its adapter must list the
  collections and read `$collStats` for each, which is a read whose cost grows with the number of
  collections. The contract therefore lets an adapter bound the **scan** and say so: the MongoDB
  adapter examines at most a fixed number of collections (a constant of the adapter) and, when the
  store has more, resolves `ok` with the items it ranked and `isScanTruncated: true`, which the
  service reports as `isTruncated: true` whatever the number of items (§10.5). That is decided in
  principle (**DECISION**, D30); the constant and the order of the scan are settled when that
  adapter is specified (§25.1, Q10). It is why the reader returns `RawDatasets`, a list with its
  scan flag, instead of a "complete ranking": the extra row alone cannot say that a scan stopped
  short, because a cut scan can yield fewer than `limit` items.
- The other reads have no such gap. No read lists indexes: index bytes are a figure
  of a dataset. The slow-operation read ranks its whole source in each engine (the PostgreSQL
  view, the MongoDB profiler's capped collection, the MySQL digest table); what a source discards
  for lack of room is `evictions`, and what it hides is `hasHiddenOperations`. The session read
  groups every session the server lists, and its own cut, on client addresses, is reported by
  `hasExactCounts` (§13.5). The PostgreSQL admin-access scans are cut at
  `POSTGRES_PRIVILEGE_SCAN_LIMIT`, and the cut reaches the result as `null` (§11.7). Only the
  dataset read needs a scan flag.
- `datasetNamespaceKind` exists because the grouping level differs: a schema inside a database in
  PostgreSQL, nothing in MongoDB, and in MySQL the schema is the store itself.
- The deprecated `collStats` **command** (deprecated since MongoDB 6.2) must not be used; the
  `$collStats` stage is its replacement.

**Sessions.**

| Field                 | PostgreSQL                                                                    | MongoDB                                                                                                | MySQL                                                                                               |
| --------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Facility              | `pg_stat_activity`                                                            | `serverStatus().connections`; the `$currentOp` stage for detail                                        | `performance_schema.processlist`; status variables                                                  |
| `total`               | Rows for this database                                                        | `connections.current` (the whole server, not one database)                                             | Rows of the processlist for this schema, or `Threads_connected` for the server                      |
| `limit`               | `max_connections`                                                             | `connections.current + connections.available`                                                          | `max_connections` (default 151)                                                                     |
| `active`              | `state` `active`                                                              | `connections.active`                                                                                   | `COMMAND` other than `Sleep`; `Threads_running`                                                     |
| `idle`                | `state` `idle`                                                                | `current - active`                                                                                     | `COMMAND` `Sleep`                                                                                   |
| `idle_in_transaction` | `state` `idle in transaction`                                                 | Not reported by `serverStatus`. **Not in `sessionStates`** for this adapter                            | Not a processlist state. **Not in `sessionStates`** for this adapter                                |
| `waitingOnLock`       | `wait_event_type = 'Lock'`                                                    | `$currentOp` with `waitingForLock: true` (needs the `inprog` privilege)                                | `null` in the first design (the lock tables are a separate read)                                    |
| `byClient`            | `client_addr`, one row per distinct address, at most `clientAddressLimit + 1` | `$currentOp` field `client` (address and port), grouped by address in a `$group` stage with a `$limit` | `HOST` of the processlist (visible for other accounts only with `PROCESS`), grouped, with a `LIMIT` |
| Scope caveat          | One database                                                                  | The whole `mongod`, not one database                                                                   | The whole server unless filtered by `DB`                                                            |

Consequences for the contract:

- `sessionStates` is a capability, and `idle_in_transaction` is not a universal state. An engine
  reports the states it can tell apart and no others; a state it cannot see is absent, never zero.
- `SessionsByState.total` is the sessions the read could attribute to this store, or of the whole
  server when the engine cannot attribute them. MongoDB's is the whole server.
- `INFORMATION_SCHEMA.PROCESSLIST` is deprecated in MySQL; the adapter must use
  `performance_schema.processlist`.

**Slow operations.**

| Aspect                | PostgreSQL                                                                                                                                             | MongoDB                                                                                                                                    | MySQL                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Source                | `pg_stat_statements` (extension)                                                                                                                       | The database profiler (`system.profile`); `$currentOp` for operations still running                                                        | `performance_schema.events_statements_summary_by_digest`                                                                                         |
| `isAggregated`        | `true`                                                                                                                                                 | `false`: one document per operation that crossed `slowms`                                                                                  | `true`                                                                                                                                           |
| `id`                  | `queryid`                                                                                                                                              | `queryShapeHash` (8.0 and later) or `planCacheShapeHash`                                                                                   | `DIGEST`                                                                                                                                         |
| `text`                | `query`, constants usually replaced by `$n`; the documentation says constants "may be observed"                                                        | `command`, a document **with its literal values**                                                                                          | `DIGEST_TEXT`: "Literal values are converted to parameter markers", "Comments are removed and whitespace is adjusted", the marker is `?`         |
| Constant check        | `hasPostgresConstant` (§11.5)                                                                                                                          | None needed: the adapter builds the shape itself and puts no value in it                                                                   | A function for MySQL's syntax, specified with that adapter; the digest page does not say that every literal is always replaced                   |
| `calls`               | `calls`                                                                                                                                                | `1` per document                                                                                                                           | `COUNT_STAR`                                                                                                                                     |
| `totalTimeMs`         | `total_exec_time` (ms)                                                                                                                                 | `millis`                                                                                                                                   | `SUM_TIMER_WAIT`, in picoseconds, divided by 10⁹                                                                                                 |
| `meanTimeMs`          | computed                                                                                                                                               | `millis`                                                                                                                                   | `AVG_TIMER_WAIT` / 10⁹                                                                                                                           |
| `records`             | `rows`                                                                                                                                                 | `nreturned`                                                                                                                                | `SUM_ROWS_SENT` (**UNVERIFIED** on the summary table's own page; the page gives the generic `SUM_xxx` rule)                                      |
| `target`              | `null`                                                                                                                                                 | `ns` (database and collection)                                                                                                             | `SCHEMA_NAME`                                                                                                                                    |
| `since`               | `pg_stat_statements_info.stats_reset`                                                                                                                  | The oldest `ts` still in the capped collection                                                                                             | `FIRST_SEEN` of the oldest row; a truncate resets it                                                                                             |
| `evictions`           | `pg_stat_statements_info.dealloc`                                                                                                                      | `null` (a capped collection overwrites silently)                                                                                           | The status variable `Performance_schema_digest_lost`                                                                                             |
| `hasHiddenOperations` | Another role's entry has a `NULL` `queryid` and the text `<insufficient privilege>` without `pg_read_all_stats`; counted in the same statement (§11.5) | `false` if reading `system.profile` is all or nothing for an account (**UNVERIFIED**); `null` until the adapter's specification settles it | `false` if the digest table shows every row to an account that may read it (**UNVERIFIED**); `null` until the adapter's specification settles it |
| Sort keys             | `total_time`, `mean_time`, `calls`                                                                                                                     | `total_time` only (each row is one execution)                                                                                              | `total_time`, `mean_time`, `calls`                                                                                                               |
| Text length limit     | None in the source; capped by the library                                                                                                              | The document's size; capped by the library                                                                                                 | `max_digest_length` (1024 bytes by default); a longer text ends in `...`                                                                         |
| Server setup          | Preload the library, restart, `CREATE EXTENSION`                                                                                                       | Enable the profiler per database at run time (level 1); it is **off by default**                                                           | None: the Performance Schema and the `statements_digest` consumer are on by default                                                              |
| Cost                  | Shared memory and a small per-statement overhead                                                                                                       | "The database profiler can degrade MongoDB performance"; a 1 MB capped collection per database                                             | The Performance Schema's own overhead                                                                                                            |
| Not available when    | Not installed / not loaded / no privilege                                                                                                              | Profiling level 0; the server is a `mongos` (profiling cannot be enabled there)                                                            | `performance_schema` is `OFF` (needs a restart to enable)                                                                                        |

Consequences for the contract:

- `isAggregated` exists because MongoDB's profiler is a log of individual operations, not a table of
  shapes. `calls` is `1` there and only `total_time` sorts meaningfully, which is why sort keys are a
  capability.
- **MongoDB's `command` carries literal values.** It is not normalised by the server. A MongoDB
  adapter must not return it as `text`: it returns a shape the adapter derives (the operation type,
  the collection and the names of the top-level filter keys, never a value), or `text: null` with
  `textWithheldReason: 'possible_literal'`.
- **A server's normalisation is evidence, not proof.** PostgreSQL documents that a normalised text
  may still show constants; MySQL's digest page promises that literal values are converted and does
  not address exceptions. The rule that falls out, and that §6.7 makes general: an adapter returns
  operation text only when its own deterministic check of the returned text finds no constant, and
  withholds it with `possible_literal` otherwise. Each adapter writes that check for its engine's
  syntax; the reason is one neutral member of a closed set, so a dashboard needs no engine
  knowledge to explain an absent text.
- `$queryStats` would be the aggregated, normalised MongoDB source. Its documentation states it is
  enabled on Atlas M10 and larger and is "unsupported and … not guaranteed to be stable"; it is
  noted as a future alternative source and not designed for.
- `AdminUnavailableReason` has `source_disabled` because of MongoDB (the profiler is present and
  switched off at run time), and `source_not_loaded` because of PostgreSQL (present, needs a
  restart). One engine alone would have produced one of the two.
- Times arrive in milliseconds, in milliseconds per document, and in picoseconds. The neutral unit
  is milliseconds as a `number`, converted by the adapter.
- `hasHiddenOperations` exists because of PostgreSQL, whose source shows another role's statistics
  and hides that statement's identifier and text, so a ranking can be silently partial. It is
  nullable so that an engine that cannot tell whether its source hides operations says so instead
  of answering `false`.

**Admin access.**

| Field         | PostgreSQL                                             | MongoDB                                                                                                                              | MySQL                                                                                                                                       |
| ------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Facility      | `pg_roles` and the privilege inquiry functions (§11.7) | The `connectionStatus` command with `showPrivileges: true`                                                                           | `information_schema.USER_PRIVILEGES`, `SCHEMA_PRIVILEGES` and `TABLE_PRIVILEGES`, for the account `CURRENT_USER()` returns                  |
| `isSuperuser` | `rolsuper`                                             | The role `root` ("full privileges on all resources") among `authInfo.authenticatedUserRoles`                                         | `null`: the engine has no single attribute for it (`SUPER` is deprecated and is one privilege among many)                                   |
| `canWrite`    | The conditions of §11.7                                | An `insert`, `update` or `remove` action in `authInfo.authenticatedUserPrivileges` ("the actions granted to the current connection") | A row whose `PRIVILEGE_TYPE` is `INSERT`, `UPDATE`, `DELETE`, `CREATE`, `DROP` or `ALTER` at the global, schema or table level              |
| Bound         | A scan limit on schemas and tables                     | One command; the privilege list is the account's own                                                                                 | A `LIMIT` on each table read                                                                                                                |
| Caveat        | `null` when the scan was cut and found nothing         | The page states no required access for the command. **UNVERIFIED** that an account with only `clusterMonitor` may run it             | The pages do not say which rows an account sees. **UNVERIFIED** that an account sees its own rows without a privilege on the `mysql` schema |

Consequences for the contract:

- `AdminAccess.isSuperuser` is nullable because one of the three engines has no such attribute, and
  `canWrite` is "as the adapter defines it for its engine" because the three engines grant writing
  through three unlike mechanisms (role attributes and grants, role documents, privilege tables).
- `admin_access` is a member of `commonReads`, so an adapter that cannot answer says
  `not_supported` and `describeConfig().adminAccess` is `null`.

**Server version** (`readServerVersion`, published as `describeConfig().serverVersion`).

| Aspect    | PostgreSQL                                                                                     | MongoDB                                                                                 | MySQL                                                                                                                                     |
| --------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Facility  | `SELECT current_setting('server_version')` (§11.8)                                             | `serverStatus()`, field `version`: "The MongoDB version of the current MongoDB process" | `SELECT VERSION()`: "the three-part compatibility version of MySQL Server", which "might have a suffix in addition to the version number" |
| Bound     | One row by its shape, in the read envelope                                                     | One command with `maxTimeMS`                                                            | One row by its shape, with the `MAX_EXECUTION_TIME` hint, in a read-only transaction                                                      |
| Privilege | Not stated by the documentation (**UNVERIFIED**, §25.3, U26); `pg_monitor` reads every setting | The `serverStatus` action, which `clusterMonitor` grants (§15.7)                        | The function's page states none. **UNVERIFIED** that any account may call it                                                              |
| `null`    | Never: the setting exists on every server                                                      | Never, when the command answers                                                         | Never, when the statement answers                                                                                                         |

Consequences for the contract:

- `describe().driver.version` is the client driver's version and cannot stand in for the server's;
  every engine reports its own version through a documented read, so the version is a reader
  method of its own and not a section.
- It is not a member of `commonReads`: the three engines answer it, and an engine that does not
  resolves `null`, which `describeConfig()` reports as such (§10.4).

### 15.5 Engine-specific Sections

| Engine     | Section id                   | Reports                                                                         | Facility                                                                                                                                                            |
| ---------- | ---------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL | `postgres.vacuum`            | Dead rows and vacuum history per table                                          | `pg_stat_user_tables` (§11.6)                                                                                                                                       |
| PostgreSQL | `postgres.buffer_cache`      | Shared-buffer hit ratio                                                         | `pg_stat_database.blks_hit`, `blks_read`                                                                                                                            |
| PostgreSQL | `postgres.database_activity` | Commits, rollbacks, deadlocks, temporary files                                  | `pg_stat_database`                                                                                                                                                  |
| PostgreSQL | `postgres.server`            | Version, recovery state, start time, the admin role's privileges check by check | `current_setting`, `pg_is_in_recovery()`, `pg_postmaster_start_time()`, the statements of §11.7                                                                     |
| MongoDB    | `mongodb.wiredtiger_cache`   | Bytes in the cache, the configured maximum, dirty bytes                         | `serverStatus().wiredTiger.cache`: `bytes currently in the cache`, `maximum bytes configured`, `tracked dirty bytes in the cache`                                   |
| MongoDB    | `mongodb.replica_set`        | The set's name, this member's state, each member's state and health             | `replSetGetStatus`: `set`, `myState`, `members[].stateStr`, `members[].health`, `members[].optimeDate`; `not_available` / `not_a_member` on a standalone            |
| MongoDB    | `mongodb.server`             | Version and uptime                                                              | `serverStatus()`                                                                                                                                                    |
| MySQL      | `mysql.innodb_buffer_pool`   | Logical reads, reads that went to disk, the hit ratio, pages                    | `performance_schema.global_status`: `Innodb_buffer_pool_read_requests`, `Innodb_buffer_pool_reads`, `Innodb_buffer_pool_pages_total`, `_pages_free`, `_pages_dirty` |
| MySQL      | `mysql.replication`          | The state of the connection to the source and of the applier                    | `performance_schema.replication_connection_status`, `replication_applier_status`                                                                                    |
| MySQL      | `mysql.server`               | Version and uptime                                                              | Status and system variables                                                                                                                                         |

Dead rows and vacuum, a WiredTiger cache and an InnoDB buffer pool have no common shape, and a
"cache hit ratio" field shared by all three would be three different measurements under one name.
They are sections, each typed by its adapter. `not_a_member` is in `AdminUnavailableReason` because
of `mongodb.replica_set`.

### 15.6 Bounding a Read

| Bound                   | PostgreSQL                                              | MongoDB                                                                     | MySQL                                                                                                              |
| ----------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Rows                    | `LIMIT $n`                                              | `$limit` stage / `limit` option                                             | `LIMIT ?`                                                                                                          |
| Server-side time        | `statement_timeout`, transaction-local via `set_config` | The `maxTimeMS` option of the operation (error code 50, `MaxTimeMSExpired`) | The `MAX_EXECUTION_TIME(n)` optimizer hint, in milliseconds, for read-only `SELECT`; error 3024 `ER_QUERY_TIMEOUT` |
| Read-only on the server | `BEGIN TRANSACTION READ ONLY`                           | No read-only transaction mode; the guarantee is the role's privileges       | `START TRANSACTION READ ONLY` (error 1792 on a write)                                                              |
| Client deadline         | Send a cancel on a separate connection, then destroy it | Abort the operation                                                         | Destroy the connection                                                                                             |

Consequences for the contract:

- `DatabaseReadContext.timeoutMs` is the one neutral input; each engine has a documented way to
  apply it on the server.
- The server-side read-only guarantee is engine-specific (MongoDB has no read-only transaction), so
  the contract's rule is the outcome, "a reader issues no write" (§6.7), proved per adapter by
  running the conformance kit under an account that cannot write.
- The MySQL hint is part of the statement text and takes a number. The adapter writes it from
  `timeoutMs` after checking it is an integer within bounds; it is a value the core produced, not a
  caller's. This is the MySQL counterpart of PostgreSQL's quoted schema name: one audited place
  where a non-caller value completes a statement.
- A client deadline that destroys the connection does not by itself stop the statement on the
  server. An adapter that asks the server to stop it reports `onCancelNotSent` (§6.2) when no such
  request could be sent.
- The driver-level `timeoutMS` option of the MongoDB driver is deprecated and has no effect since
  driver 7.8; the adapter must not rely on it.

### 15.7 Required Privileges and Setup Cost

| Aspect                       | PostgreSQL                                                       | MongoDB                                                                                                                        | MySQL                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Monitoring account           | A role in `pg_monitor`                                           | A user with the `clusterMonitor` role                                                                                          | An account with `PROCESS` and `SELECT` on `performance_schema.*`                                         |
| What that grants             | The statistics views, all sessions, statement text               | `serverStatus`, `replSetGetStatus`, `inprog`, `dbStats` and `collStats` on all databases, and `find` on every `system.profile` | Other accounts' threads; the Performance Schema tables                                                   |
| Extra for dataset figures    | None                                                             | None beyond `clusterMonitor`                                                                                                   | Some privilege on the application's tables, or their rows are not visible in `information_schema.TABLES` |
| Extra for replication        | None                                                             | None                                                                                                                           | `REPLICATION CLIENT` for the `SHOW` forms; **UNVERIFIED** whether the `replication_*` tables need it     |
| Slow-operation source setup  | Edit `shared_preload_libraries`, **restart**, `CREATE EXTENSION` | `db.setProfilingLevel(1, { slowms })` per database, at run time, no restart; needs the `enableProfiler` action                 | Nothing on a default installation                                                                        |
| Setup the library can detect | Not installed / not loaded / no privilege                        | Profiling level (the `profile` command with `-1` reads it)                                                                     | Whether `performance_schema` is on                                                                       |
| What the library never does  | Create the extension, change a setting                           | Enable the profiler                                                                                                            | Change a consumer or a setting                                                                           |

In every engine the library **reports** the setup state and **never performs** the setup: enabling a
profiler or creating an extension is a change to the server, and the admin surface is read-only.

### 15.8 Verdict

What the two paper validations changed in the contract, relative to a design drawn from PostgreSQL
alone:

1. `DatabasePoolFigures.waiting` became nullable, and "counts the adapter holds" replaced "counts
   the driver exposes".
2. The observer takes a duration.
3. `classifyError` returns a reason; the core owns no driver knowledge.
4. `read_only` joined the outage reasons.
5. `StoreSize.dataBytes` / `indexBytes` and every optional dataset figure became nullable and
   declared by capability.
6. `namespace` became nullable with a declared kind.
7. Session states, sort keys and client grouping became capabilities.
8. `isAggregated` was added, and the rule that text is returned only when the adapter has proved it
   free of constants, with one neutral reason for a text withheld on that ground.
9. `source_disabled` and `not_a_member` joined the unavailable reasons.
10. Engine internals (vacuum, cache, replication) moved out of the common model into sections.
11. An adapter refuses a neutral option it cannot honour.
12. `AdminAccess.isSuperuser` became nullable, and `canWrite` is defined per engine.
13. The dataset read returns `RawDatasets` with `isScanTruncated`, because MongoDB has no bounded
    ranking and its adapter cuts its own scan.

No member of the contract remains that only PostgreSQL can implement. Some points are left to the
adapters themselves: bounding MongoDB's per-collection statistics (decided in principle, §25.1,
Q10), deriving MySQL's `waiting` count from events, and the unverified access rules of the
admin reads.

---

## 16. Writing a New Adapter

An adapter may live in this package (on a reserved subpath) or in a package of its own. The steps
and the tests are the same.

### 16.1 Checklist

1. **Choose the engine name.** One of `DATABASE_ENGINES`, or a new lowercase name for an engine the
   package does not list. It becomes a metric label and the prefix of section ids.
2. **Declare the driver as an optional peer dependency** and import it only inside the adapter.
   Importing it at the top of the adapter's entry is acceptable; reaching it from any other subpath
   is not.
3. **Write the options type**: the connection fields of the engine, the neutral `pool`
   (`DatabasePoolOptions`), and an `admin` block with `maxConnections` and optional credentials.
   Validate with `validatePoolOptions`, passing the neutral options the driver cannot honour so that
   a non-default value is refused.
4. **Implement `IDatabaseAdapter`** (§6.1): `open` builds two pools and opens no socket; `handle`
   returns the driver's own object; `close` honours the deadline and never rejects.
5. **Report pool figures truthfully** (§15.2): from public counters where the driver has them, from
   its documented events where it does not, and `waiting: null` where neither gives it. Never from a
   private field.
6. **Report acquisition** to the observer, with a duration and an outcome, for the application pool
   and the admin pool.
7. **Implement `classifyError`** from the driver's and the server's documented error identifiers.
   Match exactly (a code, a class, a name, a whole message), never by substring. Return
   `authentication_failed` for a refused login and `store_not_found` for "no such database", and
   `null` for a permission error.
8. **Declare capabilities honestly.** A read the engine cannot answer is `false` in `commonReads`; a
   figure it does not report is `false` in `datasetFigures`; a state it cannot tell apart is absent
   from `sessionStates`.
9. **Implement `IDatabaseAdminReader`** on the admin pool: a row limit and the server-side time
   limit on every read, the `signal` honoured, every statement or command static (§10.7). Return
   client addresses raw and at most `clientAddressLimit + 1` of them; answer `readAdminAccess` from
   the engine's own catalogs, or declare `commonReads.admin_access` `false`; answer
   `readServerVersion` from the server, never from the driver, or resolve `null`. Never drop in
   silence what the engine hides from the account: a session whose kind is hidden is counted under
   `unknown`, and an operation hidden entirely sets `hasHiddenOperations` (§6.5). Never drop in
   silence what your own bound cut: a dataset scan stopped at the adapter's ceiling sets
   `isScanTruncated`.
10. **Return operation text only when you have proved it free of constants** (§13.4, §15.4). Write
    the check as a pure, linear function over the returned text and whether it was cut, for the engine's syntax; treat what
    it cannot classify as a constant; withhold with `possible_literal`. Where the engine does not
    normalise at all, return a derived shape with no value in it, or `null`.
11. **Declare engine-specific sections** with ids prefixed by the engine name, export a typed key
    and a documented type for each.
12. **Write the setup section** for the README: the monitoring account, the privileges, the
    slow-operation source and each `remedy` code the adapter returns.
13. **Run the conformance kit** against a real container of the engine, pinned by digest, on the
    oldest and the newest server version the adapter claims.
14. **Add the mapping column** for the engine to §15 of this document, with the source of each fact.

### 16.2 The Conformance Kit (`./testing`)

The core ships the tests; an adapter runs them. They are the same cases for every engine.

```typescript
export interface AdapterConformanceHarness<THandle = unknown> {
  /** A fresh, unopened adapter pointing at a real server. Called once per case. */
  createAdapter(overrides?: {
    poolMax?: number
    acquireTimeoutMs?: number
  }): IDatabaseAdapter<THandle>
  /** A fresh adapter whose admin pool uses an account that cannot write. */
  createAdapterWithReadOnlyAdmin(): IDatabaseAdapter<THandle>
  /** A fresh adapter pointing at an address where nothing listens. */
  createUnreachableAdapter(): IDatabaseAdapter<THandle>
  /** Holds one application connection until the returned function is called. */
  holdConnection(adapter: IDatabaseAdapter<THandle>): Promise<() => Promise<void>>
  /** Creates a dataset with `records` records and returns its name. */
  seedDataset(records: number): Promise<string>
  /** Runs, through the application handle, an operation the slow-operation source will record. */
  runRecordedOperation(adapter: IDatabaseAdapter<THandle>, marker: string): Promise<void>
  /**
   * Runs an operation the source will record and in whose text `marker` is written as an inline
   * constant, not passed as a parameter.
   */
  runOperationWithInlineConstant(adapter: IDatabaseAdapter<THandle>, marker: string): Promise<void>
  /** Stops the server; the returned function starts it again. */
  stopServer(): Promise<() => Promise<void>>
  /** Every secret the harness configured (passwords, the connection string, the host). */
  secrets: readonly string[]
}

export interface AdapterConformanceCase {
  /** A stable id, e.g. 'pool.snapshot-identity'. */
  id: string
  title: string
  /** The capability a case needs; a case whose capability is absent asserts the refusal instead. */
  run(harness: AdapterConformanceHarness): Promise<void>
}

/** Every case, in a fixed order. Framework-neutral: each `run` throws on failure (`node:assert`). */
export const ADAPTER_CONFORMANCE_CASES: readonly AdapterConformanceCase[]
```

An adapter's end-to-end suite is then a loop:

```typescript
for (const conformanceCase of ADAPTER_CONFORMANCE_CASES) {
  it(conformanceCase.title, async () => {
    await conformanceCase.run(harness)
  })
}
```

The kit depends on no test framework and no container library: the harness is where the adapter's
author provides the server. The kit also exports `createFakeAdapter(options)`, an in-memory
`IDatabaseAdapter` with scriptable outcomes, which is what the core's own unit tests and an
application's unit tests use in place of a database. Every reader method can be scripted to
resolve or reject, `readServerVersion` with a string or `null` and `readDatasets` with either value
of `isScanTruncated`, so the service's handling of each can be tested without a server.

**The cases.** Each is one assertion about the contract.

| Group        | Case                                                                                                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lifecycle    | `handle()` before `open` rejects with `database.not_ready`                                                                                                                                                                      |
| Lifecycle    | `open` opens no socket: the server reports no new session until the first use                                                                                                                                                   |
| Lifecycle    | `close` with connections idle is graceful and leaves no session on the server                                                                                                                                                   |
| Lifecycle    | `close` with a connection held past the deadline destroys it, resolves, and reports the count                                                                                                                                   |
| Lifecycle    | `close` twice returns the same result; `close` on an adapter never opened resolves                                                                                                                                              |
| Lifecycle    | Every read after `close` rejects with `database.not_ready`                                                                                                                                                                      |
| Pool         | `poolSnapshot()` satisfies `open === inUse + idle` at rest, while holding a connection, and after releasing it                                                                                                                  |
| Pool         | `limit` equals the configured budget; `open` never exceeds it under 4 × `max` concurrent callers                                                                                                                                |
| Pool         | With every connection held, one more caller is refused after `acquireTimeoutMs` and the error classifies as `pool_exhausted`                                                                                                    |
| Pool         | The observer receives one `acquire` per checkout with a finite, non-negative duration, and `timeout` for the refused caller                                                                                                     |
| Pool         | A non-default value of an unsupported neutral option is refused by the factory                                                                                                                                                  |
| Outage       | `classifyError` returns `null` and does not throw for `null`, `undefined`, a string, a number, `{}`, a frozen object, an object with a throwing getter and a Proxy that throws on every trap                                    |
| Outage       | Pinging an unreachable address rejects with an error that classifies as `unreachable` or `timeout`                                                                                                                              |
| Outage       | Stopping the server during a held connection makes its next use reject with a classified reason                                                                                                                                 |
| Outage       | Stopping the server with idle connections raises no unhandled error and reports `idle_error`                                                                                                                                    |
| Outage       | A syntax or permission error from the server classifies as `null`                                                                                                                                                               |
| Outage       | After the server starts again, a ping succeeds on the same adapter without reopening it                                                                                                                                         |
| Capabilities | `describeCapabilities()` is callable before `open`, returns the same value twice, and every section id is prefixed by the engine name                                                                                           |
| Admin budget | With every application connection held, every supported read still resolves                                                                                                                                                     |
| Admin budget | No read changes the application pool's `inUse`                                                                                                                                                                                  |
| Admin budget | The admin pool never opens more than `admin.maxConnections` sessions under concurrent reads                                                                                                                                     |
| Admin reads  | Each read whose capability is `true` resolves `ok` with a value of the declared shape; each whose capability is `false` resolves `not_supported`                                                                                |
| Admin reads  | `readDatasets({ limit: n })` returns at most `n + 1` items and a boolean `isScanTruncated`, `false` on the harness's store; the seeded dataset is present; no figure is negative; an unsupported figure is `null` and never `0` |
| Admin reads  | `readDatasets` returns the same order on two consecutive reads of an unchanged store                                                                                                                                            |
| Admin reads  | `readSessions` reports at least the session the read itself uses, and only states listed in `sessionStates`                                                                                                                     |
| Admin reads  | `readSlowOperations` after `runRecordedOperation` contains an item for it when the source is available; the item's text does not contain the marker value passed as a parameter                                                 |
| Admin reads  | No returned text is longer than `textMaxLength + 1` units                                                                                                                                                                       |
| Admin reads  | After `runOperationWithInlineConstant`, no item's text contains the marker: the item for it has a placeholder in its place, or `text: null` with `textWithheldReason: 'possible_literal'`, and keeps its figures                |
| Admin reads  | Every item with `text: null` has a `textWithheldReason` from the closed set, and every item with a text has `textWithheldReason: null`                                                                                          |
| Admin reads  | `readSessions({ clientAddressLimit: 0 })` returns `byClient: null`; with a limit `n` it returns at most `n + 1` entries, most sessions first, when `hasSessionClients` is `true`                                                |
| Admin reads  | `readAdminAccess` resolves `ok` with two members that are each `true`, `false` or `null` when `commonReads.admin_access` is `true`, and `not_supported` otherwise; under the read-only account `canWrite` is not `true`         |
| Admin reads  | `readServerVersion` resolves a non-empty string or `null`, the same value on two consecutive reads, under the read-only account as under the other                                                                              |
| Admin reads  | A read with `timeoutMs` shorter than the read can take rejects, and the connection it used is not returned to the pool in an unknown state (the next read succeeds)                                                             |
| Admin reads  | A read whose `signal` is already aborted rejects without opening a session                                                                                                                                                      |
| Read-only    | Under an account that cannot write, every supported read still resolves `ok`                                                                                                                                                    |
| Read-only    | After the whole reader has run, the store's contents and the server's statistics-reset time are unchanged                                                                                                                       |
| Secrets      | None of `harness.secrets` appears in `describe()`, in `describeCapabilities()`, in any read's result, in any section, in the message or `details` of any rejection, or in any event payload other than the raw `error` object   |
| Sections     | Every declared section resolves `ok` or `not_available` with a reason; none rejects on a healthy server                                                                                                                         |

A case that an adapter cannot pass is not skipped: the adapter is not conformant until the contract
or the adapter changes.

### 16.3 What Else an Adapter Owes

Beyond the kit, which checks the contract, an adapter in this package owes the family's gates on its
own source: 100% coverage, 100% mutation score, the read-only and static-statement build gates
extended to its statements, and an end-to-end suite for what is specific to the engine (each
`not_available` reason produced for real, each section against known data).

### 16.4 What an Adapter May Not Do

§6.7 states the rules. Their reasons, for a reviewer:

| Rule                                                   | Why                                                                                                                    |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| No free-form query parameter                           | Any text that reaches a statement is an injection surface, and the admin role can read statistics about every tenant   |
| No connection string in any output                     | It is a credential. A host alone is reconnaissance                                                                     |
| No unbounded read                                      | The reads run against production during incidents, which is when an unbounded read hurts most                          |
| No write, no signal                                    | A dashboard that can cancel a session or reset statistics is an operator console and needs its own authorization model |
| No reader on the application pool                      | It would let a dashboard starve request handling                                                                       |
| No fabricated value                                    | `0` dead rows and "we could not read dead rows" lead to opposite decisions                                             |
| No private driver field                                | It breaks silently on a driver upgrade and turns into a fabricated value                                               |
| No operation text that is not proved free of constants | A text with a constant carries the application's data, and a server's normalisation is documented as not guaranteed    |
| No section that repeats a common read                  | Two names for one figure will drift                                                                                    |
| No raw address or text in a section                    | The core masks and caps two known fields; a third place would escape both                                              |
| No setup performed by the adapter                      | Creating an extension or enabling a profiler changes the server, and its cost is the operator's decision               |
| No environment read, no logger                         | The application supplies configuration and decides the logging stack                                                   |

---

## 17. Setup Guide (PostgreSQL)

The pool needs nothing but a reachable database. What follows is for the admin reads.

### 17.1 The Monitoring Role

```sql
CREATE ROLE app_monitor LOGIN PASSWORD '<generated>';
GRANT CONNECT ON DATABASE app TO app_monitor;
GRANT pg_monitor TO app_monitor;
ALTER ROLE app_monitor SET default_transaction_read_only = on;
ALTER ROLE app_monitor CONNECTION LIMIT 5;
```

- `pg_monitor` is a member of `pg_read_all_settings`, `pg_read_all_stats` and `pg_stat_scan_tables`.
- `pg_read_all_stats` lets the role see other roles' sessions and statements. Without it,
  the session read counts every row it may not inspect under `unknown`, and the slow-operation read
  can be partial (`hasHiddenOperations: true`) or `not_available` / `insufficient_privilege` (§11.4,
  §11.5). With it, `hasHiddenOperations` is `false`.
- Grant nothing on the application's schemas.
- The connection limit caps what a misconfigured dashboard can open; keep it at or above
  `admin.maxConnections` times the number of application instances.
- Pass the role's credentials in `admin` (§7.2).
- `describeConfig().adminAccess` should then read `{ isSuperuser: false, canWrite: false }`. A
  `true` in either member means the role holds more than this guide grants; `postgres.server` says
  which check answered (§11.7). On a database upgraded from version 14 or earlier, revoke `CREATE`
  on the schema `public` from `PUBLIC`, or `canWrite` is `true` for every role.

### 17.2 `pg_stat_statements`

1. Add the library to `shared_preload_libraries` in `postgresql.conf`:

   ```
   shared_preload_libraries = 'pg_stat_statements'
   ```

   If the setting already lists other libraries, append to the list; do not replace it.

2. **Restart the server.** "A server restart is needed to add or remove the module", because it
   needs shared memory. A reload is not enough.
3. Create the extension in the application's database, as a superuser or the database owner:

   ```sql
   CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
   ```

4. Query identifier calculation must be enabled: it is, automatically, when `compute_query_id` is
   `auto` (the default) or `on`.

On a managed service the first two steps are a parameter-group or configuration-panel setting and a
restart the provider performs; the third is the same statement.

Settings worth knowing (defaults from the documentation):

| Setting                             | Default | Effect                                                                                                                                                                                                                                            |
| ----------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pg_stat_statements.max`            | `5000`  | Distinct statements tracked; the least-executed are dropped beyond it (counted in `evictions`). A high rate of such drops is when the documentation says constants may show in the text: raising it reduces the texts the library has to withhold |
| `pg_stat_statements.track`          | `top`   | `top`, `all` or `none`. With `none` the view is empty                                                                                                                                                                                             |
| `pg_stat_statements.track_utility`  | `on`    | Whether utility commands are tracked. On version 15 their text keeps its constants; the library withholds such a text (§11.5). Turning the setting `off` keeps statements such as `ALTER ROLE … PASSWORD` out of the view altogether              |
| `pg_stat_statements.track_planning` | `off`   | Planning time; not used by this library                                                                                                                                                                                                           |
| `pg_stat_statements.save`           | `on`    | Whether statistics survive a restart                                                                                                                                                                                                              |

The module uses shared memory "whenever the module is loaded, even if `pg_stat_statements.track` is
set to `none`".

### 17.3 Timeouts

Do not set `statement_timeout` in `postgresql.conf`: the documentation advises against it "because
it would affect all sessions". The library sets it per admin read, inside the read's transaction.
For the application pool use `statementTimeoutMs`, or set it on the application's role.

### 17.3.1 Adopting the Library

The library applies no default to the application pool's `statementTimeoutMs`, `lockTimeoutMs` or
`idleInTransactionSessionTimeoutMs`, and none to `ssl`. An application or a template that adopts it
sets the three timeouts (or sets them on the application's role), sets `ssl` explicitly for every
remote host, and gives `./admin` a dedicated role that is a member of `pg_monitor` and holds no
privilege on application schemas (§17.1). It registers `BymaxDatabaseModule` once, with every
connection under `connections`; a second `forRoot` is not supported.

Catalog identifiers (schema, table and index names) and `serverVersion` are returned exactly as the
server spells them. The host encodes them for the medium that shows them.

### 17.4 Remedy Codes

`not_available` carries a `remedy` code. A dashboard maps each to its own instructions; the README
carries the English text.

| Remedy code                 | Meaning                                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------------------- |
| `postgres.create_extension` | Run `CREATE EXTENSION pg_stat_statements` in this database (§17.2, step 3)                      |
| `postgres.preload_library`  | Add the library to `shared_preload_libraries` and restart (§17.2, steps 1–2)                    |
| `postgres.grant_pg_monitor` | Grant `pg_monitor` to the admin role (§17.1). The same grant clears `hasHiddenOperations: true` |

---

## 18. Testing Strategy and Quality Gates

### 18.1 Gates

| Gate                     | Rule                                                                                                                                                                                                                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coverage                 | 100% statements, branches, functions and lines. No per-directory tier, no exclusion                                                                                                                                                                                                    |
| Mutation                 | Stryker, `break: 100`, `ignoreStatic: false`. A mutant no test can kill carries an inline reason; none is disabled that a test could kill                                                                                                                                              |
| Types                    | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`. Zero `any`                                                                                                                                                                                   |
| Suppressions             | No `@ts-ignore`, `@ts-expect-error`, `eslint-disable` or `istanbul ignore`                                                                                                                                                                                                             |
| Documentation            | JSDoc on every exported symbol and on every member of an exported result type                                                                                                                                                                                                          |
| Comments                 | Timeless: a comment states a constraint that still holds; it never narrates history or names a phase                                                                                                                                                                                   |
| Dependencies             | `dependencies` is empty                                                                                                                                                                                                                                                                |
| `check:core-driver-free` | No file outside `src/postgres/` imports `pg`; `.`, `./admin`, `./observability`, `./testing` and `./shared` load with `pg` absent; no file outside `src/observability/` imports `@bymax-one/nest-core` or `@prometheus-io/client`; no file outside `src/server/outage/` imports `rxjs` |
| `check:sql-static`       | Every string passed to a driver query call in `src/postgres/` is a module-level constant or the result of the one audited completion (§11.5)                                                                                                                                           |
| `check:admin-readonly`   | §10.7                                                                                                                                                                                                                                                                                  |
| `check:exports`          | `attw --pack .` resolves every subpath under every module-resolution mode                                                                                                                                                                                                              |
| `size`                   | Every subpath within its budget, in bytes of brotli                                                                                                                                                                                                                                    |
| `check:api`              | The built declarations are compared with the previous release; a difference passes only with an "Apply to a consumer" note in the CHANGELOG                                                                                                                                            |

### 18.2 Unit Tests

- Co-located `*.spec.ts`, Arrange–Act–Assert, one behaviour per test, every `it` naming the scenario.
- The core is tested against `createFakeAdapter`; no unit test opens a socket.
- The PostgreSQL adapter's units are tested against a hand-written double of the two `pg` classes it
  touches; the double is itself checked against the real driver by an end-to-end test, so it cannot
  drift into describing a driver that does not exist.
- Every classifier row of §8.3 has a test for the match and a test for a near miss (a message that
  contains the text but is not equal to it).
- Every validation rule has a test on each side of its bound.
- Masking and the text cap have property-style tables: every IPv4 and IPv6 form of §13.5, a surrogate
  pair straddling the cap, an empty string, a string of exactly the cap.
- `hasPostgresConstant` has a table with one row per construct of §11.5, each in an accepting and a
  rejecting form: a plain string, `E'…'`, `U&'…'`, `B'…'`, `X'…'`, an empty `''`, `$$…$$`,
  `$tag$…$tag$`, a lone `$`; an integer, a decimal, `.5`, an exponent, `0x`, `0o` and `0b` forms, a
  number with underscores, a negative number; `$1` and `$12` against `$1a`; an identifier ending in
  digits, an identifier containing `$`, a quoted identifier holding a quote, a digit and a doubled
  `""`, `U&"…"`; type key words followed by a parenthesised list of integers (`varchar(255)`,
  `numeric(10, 2)`, `timestamp(3)`, `bit(8)`) and function-style casts (`numeric(123456789)`,
  `varchar(4111111111111111)`), every one of them rejected; the list marker exactly, with one
  character changed, and without a preceding parameter symbol; `--` and `/* */` comments. A second
  table proves the cut property on texts marked as cut: one ending in a `$`, in a parameter symbol,
  or inside the list marker is rejected, and every text rejected for another construct is rejected
  when cut two or more characters after that construct begins.
- Sensitive patterns: each built-in pattern in lower, upper and mixed case; an additional pattern;
  a text one character short of a pattern; every validation rule of `additionalSensitivePatterns` on
  each side of its bound, with an assertion that the rejected entry is absent from `details`.
- Client groups: fewer addresses than `clientAddressLimit` (`hasExactCounts: true`), exactly the
  limit, one more (`false`, and the extra one is not counted); fewer, exactly and more groups than
  `clientLimit`; two addresses that mask to one group; the ordering of equal counts.
- The cache, against a fake clock: each case of §14.12, the eviction order, the frozen value, and
  an assertion that no timer is left pending.
- The interceptor, against the fake adapter: each row of the table of §8.5 and each case of
  §14.13 that needs no server, with an assertion of identity where an error must pass through.
- `PostgresAdminRole` and `AdminAccess`: every combination of the scan table of §11.7, and the three
  outcomes of `canWrite` (`true` with one `true` among `null`s, `false`, `null`).
- The slow-operation reader, against the double: each row of the failure mapping of §11.5, with
  `hidden_entries` 0 and above, with ranked rows and with the single row whose `id` is `NULL`; a
  ranked row whose text is `<insufficient privilege>` (`server_withheld`).
- The session reader, against the double: a state of `NULL` counts under `unknown` and in `total`.
- The dataset list, against the fake adapter: fewer than `limit + 1` items with `isScanTruncated`
  `false` (`isTruncated: false`); `limit + 1` items (`true`, the extra one dropped);
  `isScanTruncated: true` with fewer than `limit` items, and with `limit + 1` (`true` in both). The
  PostgreSQL dataset reader, against the double, returns `isScanTruncated: false`.
- `describeConfig()`, against the fake adapter: `readServerVersion` resolving a string, resolving
  `null`, and rejecting with each code of §10.5; each row of the table of §10.4
  for `serverVersion`, what is stored and what `recordAdminRead` receives as `server_version`. The
  PostgreSQL reader, against the double, sends the constant of §11.8 inside the envelope of §11.1.

### 18.3 The Secrets Test

One test plants a sentinel in every credential-bearing option (the connection string, the password,
the admin password, a TLS key) and a sentinel host name, exercises every public method through
success and failure, and asserts that no sentinel appears in any returned value, any thrown
exception's message, `details` or response body, any event payload field other than the raw `error`,
any metric line, any health detail, or any entry of the admin cache. The same test plants a
sentinel as an additional sensitive pattern and asserts that it appears in no output either.

### 18.4 End-to-end Proof

Against a real PostgreSQL container, **pinned by digest**, started by the suite (Testcontainers).

| Suite                 | Proves                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conformance           | Every case of §16.2, on the oldest (15) and the newest (19) supported major                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Pool lifecycle        | A real `pg.Pool` is injected; a query through it works; shutdown leaves no session on the server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Outage                | Each reason of §8.3 that a container can produce is produced for real: stop, restart, pause (timeout), `max_connections` reached, a standby refusing a write                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Admin reads           | Each read against known data: a table of known size, a statement run a known number of times, a held transaction for `idle_in_transaction`, a lock wait. The dataset read reports `isScanTruncated: false`. `describeConfig().serverVersion` equals `postgres.server.version` and the container's `SHOW server_version`, read as the role of §17.1 and as a role without `pg_monitor`                                                                                                                                                                                                                                                                                                                                                                    |
| Extension absent      | A container without the extension: boot succeeds, the read is `source_not_installed`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Extension not loaded  | The extension created without the preload: `source_not_loaded`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Privilege             | A role without `pg_monitor`, while a second role holds an open session on the database: that session is counted under `unknown` and in `total`, and absent from `byClient`; with `pg_monitor` the same session is counted under its own state. Slow operations, after the suite resets the statistics as a superuser and the second role runs a statement `n` times: with `minCalls` above every count of the reading role's own statements, `not_available` / `insufficient_privilege` with the remedy `postgres.grant_pg_monitor` (only hidden); with `minCalls: 1`, `ok` with the reading role's own statements and `hasHiddenOperations: true` (mixed); with `pg_monitor`, `ok`, the second role's statement ranked and `hasHiddenOperations: false` |
| Admin access          | One role per condition of §11.7 (a superuser, `CREATEROLE`, `CREATEDB`, a member of `pg_write_all_data`, a member of `pg_write_server_files`, `CREATE` on the database, `CREATE` on a schema, `INSERT` on one table, `UPDATE` on one column) reports that member `true` and `canWrite: true`; the role of §17.1 reports every member `false`; a catalog the suite fills past the scan limit with empty schemas and no grant reports `null`                                                                                                                                                                                                                                                                                                               |
| Operation text        | On 15: a utility statement with a constant is in the view and is returned with `text: null` / `possible_literal`. On 19: a list of constants of varying length is returned with its marker. On both: a statement with a bound parameter is returned, and a statement with an inline constant never shows the constant. The suite reports the share of texts withheld on its workload                                                                                                                                                                                                                                                                                                                                                                     |
| Client addresses      | Sessions from more distinct addresses than a lowered `clientAddressLimit`: `hasExactCounts: false`; from fewer: `true`, and each count equals the sessions opened                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Cache                 | Two identical reads within the lifetime produce one statement in the server's log; a read after it produces a second                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Automatic translation | A real NestJS application with `@bymax-one/nest-core`'s envelope: with the server stopped, a route with no `guard` answers 503 with the code `database.unavailable` inside the envelope, no `details`, and the unexpected-error sink receives the exception with the driver's error on `cause`; a route that throws its own `HttpException` is unchanged                                                                                                                                                                                                                                                                                                                                                                                                 |
| Read-only role        | The whole admin API as a role with `default_transaction_read_only` and no write privilege                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Write refusal         | A statement that writes, sent through the admin envelope by the test, is refused by the server with `25006`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Time limit            | A read made slow on purpose is cancelled by the server at `readTimeoutMs` and reported as `database.read_timeout`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Budget                | With the application pool fully held, admin reads still answer; with the admin pool held, the application is unaffected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Injection             | A quote, a backslash, a newline, a NUL, `'; DROP TABLE x; --` and a 10,000-character string passed through every parameter are refused by validation; with statement logging on, the server's log shows only the constant texts of §11                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Pooler                | The admin reads through PgBouncer in transaction mode                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Module                | `forRoot` and `forRootAsync`, two named connections, `isLazy`, the boot failure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Observability         | The indicator and the metrics through the real `@bymax-one/nest-core` modules and `@prometheus-io/client`; a scrape shows every series                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Published artifact    | A dogfood smoke test installs the packed tarball in a scratch project, in ESM and in CommonJS, and resolves every subpath                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Mutation testing does not run per pull request; it runs after merge on `main` and in a weekly cold
run, and before a release.

---

## 19. Dependencies and Compatibility

### 19.1 `dependencies` — Empty

```json
{ "dependencies": {} }
```

Zero transitive dependencies; everything is a peer or a `node:` builtin.

### 19.2 `peerDependencies`

```json
{
  "peerDependencies": {
    "@bymax-one/nest-core": "^1.8.3",
    "@nestjs/common": "^12.6.0",
    "@nestjs/core": "^12.6.0",
    "@prometheus-io/client": "^0.16.1",
    "pg": "^8.23.0",
    "reflect-metadata": "^0.2.0",
    "rxjs": "^7.0.0"
  },
  "peerDependenciesMeta": {
    "@bymax-one/nest-core": { "optional": true },
    "@prometheus-io/client": { "optional": true },
    "pg": { "optional": true }
  }
}
```

| Peer                    | Version   | Optional | Needed by                    | Why                                                                 |
| ----------------------- | --------- | -------- | ---------------------------- | ------------------------------------------------------------------- |
| `@nestjs/common`        | `^12.6.0` | No       | every subpath but `./shared` | Decorators, `HttpException`, `NestInterceptor`, lifecycle hooks     |
| `@nestjs/core`          | `^12.6.0` | No       | `.`                          | `APP_INTERCEPTOR`; the NestJS runtime                               |
| `reflect-metadata`      | `^0.2.0`  | No       | —                            | NestJS decorators                                                   |
| `rxjs`                  | `^7.0.0`  | No       | `.`                          | `catchError` and `throwError` in `DatabaseOutageInterceptor` (§8.5) |
| `pg`                    | `^8.23.0` | Yes      | `./postgres`                 | The PostgreSQL driver                                               |
| `@bymax-one/nest-core`  | `^1.8.3`  | Yes      | `./observability`            | The health-indicator and metrics-contributor contracts              |
| `@prometheus-io/client` | `^0.16.1` | Yes      | `./observability`            | The collectors the contributor registers                            |

The NestJS peers are **not** optional: package managers do not install optional peers, and a missing
NestJS peer breaks resolution of the server subpath in a consumer. Each driver **is** optional: that
is the mechanism by which a consumer installs only the driver it uses.

A missing driver is detected when the adapter opens and reported as `database.driver_missing` with
the engine in `details`, not as a `MODULE_NOT_FOUND` stack.

**DECISION (D21).** The library launches on the platform line of `@bymax-one/nest-core` 1.8.0 and
`@bymax-one/nest-config` 1.4.0. Every range above is the one those two packages declare in their
own `package.json`: `@nestjs/common` and `@nestjs/core` `^12.6.0`, `reflect-metadata` `^0.2.0`,
`rxjs` `^7.0.0`, `@prometheus-io/client` `^0.16.1`, and `engines.node` `>=26.0.0`. NestJS 11,
Node.js 24 and `prom-client` are not supported.

- `@bymax-one/nest-core` `^1.8.0` is the first release whose `MetricsRegistry` is the `Registry` of
  `@prometheus-io/client`. An earlier release hands a `prom-client` registry to the contributor,
  and a collector of one client registered on the registry of the other is not scraped.
- The floor is `^1.8.3` and not `^1.8.0`: GHSA-f5r7-rg7p-wrrc (low; `>=1.0.1 <=1.8.2`, patched in
  1.8.3) lets a credential in a readiness failure message reach the health log line and the
  transition sink of `@bymax-one/nest-core`, and `./observability` plugs into that readiness path.
  The indicator of this library never puts a secret in a failure message, so the exposure is
  `@bymax-one/nest-core`'s own handling; a range that admits 1.8.0 to 1.8.2 still declares a
  vulnerable install supported. Nothing from 1.8.3 to 1.9.0 changes a contract this library
  consumes.
- The application, this library and `@bymax-one/nest-core` must resolve **one** copy of
  `@prometheus-io/client`; that is what declaring it a peer, and never a dependency, ensures.
- `rxjs` is a peer of NestJS itself (`^7.1.0` in `@nestjs/common` 12.6), so it is present in every
  consumer; the range here is the family's.
- `@bymax-one/nest-core` 1.8.0 and `@bymax-one/nest-config` 1.4.0 are published as ECMAScript
  modules only. This library's CommonJS build loads them with `require`, which Node.js 26 supports
  for a module of that kind. Whether this library also drops its CommonJS build is the one question
  left to the owner (§25.1, Q18).

`pg` `^8.23.0` is the version the driver facts in this document were read against. Whether an older
8.x honours every pool option used (`min`, `maxLifetimeSeconds`, `maxUses`) was not established; the
floor is conservative and can be lowered with proof (§25.3).

`devDependencies` of note: `pg`, `@types/pg`, `testcontainers`, `@bymax-one/nest-core`,
`@prometheus-io/client`, `rxjs`, `@nestjs/testing`, `@nestjs/platform-express`.

### 19.3 Compatibility Matrix

| Component               | Supported                                      | Proved in CI on                      | Note                                                                     |
| ----------------------- | ---------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------ |
| Node.js                 | `>= 26.0.0`                                    | 26 and the current release line      | `engines.node`                                                           |
| NestJS                  | 12 (`^12.6.0`)                                 | The floor and the latest 12          | NestJS 11 is not supported                                               |
| `@bymax-one/nest-core`  | `^1.8.3`                                       | The floor and the latest 1.x         | Optional; needed by `./observability` only                               |
| `@prometheus-io/client` | `^0.16.1`                                      | The floor and the latest 0.16        | Optional; `prom-client` is not supported                                 |
| `rxjs`                  | `^7.0.0`                                       | The version NestJS 12 installs       |                                                                          |
| TypeScript (consumers)  | 5.x and later                                  | The version the repository builds on | Declarations use no syntax newer than 5.0                                |
| `pg`                    | `^8.23.0`                                      | The floor and the latest 8           |                                                                          |
| PostgreSQL              | 15, 16, 17, 18, 19                             | 15 and 19, images pinned by digest   | The versions the PostgreSQL project supports at the time of writing      |
| PostgreSQL < 15         | Pool: works. Admin reads: unproven             | —                                    | Not refused; not tested                                                  |
| `pg_stat_statements`    | The version shipped with each supported server | 15 and 19                            | Optional: absent means a typed `not_available`                           |
| PgBouncer               | Session and transaction pooling                | Transaction pooling                  | §14.8                                                                    |
| Module formats          | ESM and CommonJS                               | Both, by the dogfood smoke test      | Dual build, `types` per condition; see §25.1, Q18                        |
| `pg-native`             | Not supported                                  | —                                    | The pure-JavaScript client only; the native binding has a different pool |

### 19.4 `engines` and `packageManager`

```json
{
  "packageManager": "pnpm@12.30.1",
  "engines": { "node": ">=26.0.0" }
}
```

---

## 20. What is NOT in the Package

| Feature                                                       | Why                                                                                       | Where it lives                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------- |
| ORM, query builder, repositories                              | The library owns connectivity, not data access                                            | The application, on top of the native handle        |
| Migrations and schema management                              | A deployment concern with its own tooling                                                 | The application's ORM or migration tool             |
| Transactions helper, unit of work                             | Tied to the query layer                                                                   | The application or its ORM                          |
| Admin HTTP controller and guard                               | Authorization is the application's; the library ships the service                         | A thin controller in the application (§24.4)        |
| Operator actions (cancel a session, vacuum, reset statistics) | A write surface needs its own authorization and audit model                               | A future, separate subpath                          |
| Free-form SQL or a query console                              | It is the injection surface this design removes                                           | A database client, outside the application          |
| Time series of any figure                                     | The metrics pipeline already stores them                                                  | The application's metrics stack                     |
| Per-statement query metrics or tracing                        | Wrapping every query belongs to the driver's instrumentation                              | OpenTelemetry's `pg` instrumentation                |
| Retry and circuit breaking                                    | Policy varies by operation                                                                | The application                                     |
| An exception filter                                           | Exactly one filter answers a request, and the family's envelope filter is that one (§8.5) | `@bymax-one/nest-core`, or the application's own    |
| A shared or persistent admin cache                            | The cache bounds one process's reads; sharing it would need a store and a dependency      | Not offered                                         |
| Read/write splitting, sharding                                | Routing is a data-access decision                                                         | The application, across named connections           |
| Pools created per tenant at run time                          | Needs eviction and a global budget; a different design                                    | Not offered                                         |
| Embedded logger                                               | The library does not choose the logging stack                                             | `events.onEvent` (plug in `@bymax-one/nest-logger`) |
| MongoDB and MySQL adapters                                    | Planned; the contract is validated for them (§15)                                         | Reserved subpaths `./mongodb`, `./mysql`            |
| Creating the extension or the monitoring role                 | Changing the server is the operator's decision                                            | The setup guide (§17)                               |

**General rule:** `@bymax-one/nest-database` owns the connection and what can be read about it.
Queries, policy and authorization stay outside.

---

## 21. Versioning and Release

- **Version numbers.** The family's policy applies: while the API is pre-stable, breaking changes
  ship in minor and patch releases, and the number carries no compatibility information. The
  **Apply to a consumer** note in `CHANGELOG.md` is the compatibility contract.
- **First release.** `0.1.0` once the PostgreSQL adapter, the admin service and the conformance kit
  pass their gates; `1.0.0` after one consuming application has replaced its local pool code with
  the library in production.
- **Published files.** `dist`, `LICENSE`, `README.md`, `CHANGELOG.md`. Because `README.md` and
  `CHANGELOG.md` ship, a correction to either is a patch release.
- **Stability of names.** Error codes are append-only. Metric names, label names, log event codes,
  section ids and remedy codes are public contracts: a rename is a breaking change with a CHANGELOG
  note, whatever the version number.
- **The adapter contract** has its own version, `DATABASE_ADAPTER_CONTRACT_VERSION`. It is raised
  only when an adapter written for the previous one would be wrong. A release that raises it says so
  at the top of its CHANGELOG entry, and every in-package adapter moves in the same release.
- **Adding an adapter** is a minor release: a new subpath, a new optional peer, a new column in §15.
  It changes nothing for a consumer who does not use it.
- **Release mechanics.** As in the sibling libraries: a tag on `main`, a workflow that runs the full
  gate set including the API-surface comparison, and `npm publish --provenance` through OIDC trusted
  publishing. No long-lived token.

---

## 22. Delivery Order

This section orders the work; the phased plan with its tasks is a separate document, written after
this specification is approved.

| Step | Delivers                                                                                                                                                    | Exit criterion                                                                    |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1    | Repository tooling and CI, copied from the sibling and adapted; `./shared`                                                                                  | An empty package builds, lints and publishes a dry run                            |
| 2    | Core: module, options, validation, `DatabaseService` with its tally, `DatabaseOutageInterceptor`, `DatabaseException`, the contract types, the fake adapter | The core is at 100% coverage and mutation against the fake adapter                |
| 3    | PostgreSQL adapter: pools, handle, providers, ping, figures, acquisition timing, classifier                                                                 | A real pool is injected and disposed against a container; the outage suite passes |
| 4    | `./observability`: indicator and metrics                                                                                                                    | A scrape and a readiness probe through the real `nest-core` modules               |
| 5    | `./admin` with its cache and sensitive patterns, and the PostgreSQL reader with the constant check and the admin-access read, with the build gates          | Every admin end-to-end suite of §18.4 passes                                      |
| 6    | `./testing`: the conformance kit, run by the PostgreSQL adapter on two server versions                                                                      | Every case passes on PostgreSQL 15 and 19                                         |
| 7    | README, CHANGELOG, size budgets, the dogfood smoke test, the first release                                                                                  | The acceptance criteria of §26                                                    |

Steps 4 and 5 are independent of each other and both depend on 3. The conformance kit is written
alongside steps 3 and 5 and finished in 6; writing it last would let the PostgreSQL adapter define
the contract by accident.

---

## 23. Risks and Known Limitations

### 23.1 Risks

| #   | Risk                                                                                                     | Level  | Mitigation                                                                                                                                                                                                                                                                                                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | The neutral model fits PostgreSQL and is wrong for the second engine                                     | HIGH   | The paper validation of §15 and the changes listed in §15.8; the conformance kit; the contract version for what remains                                                                                                                                                                                                                                                       |
| R2  | The library launches on NestJS 12 and Node.js 26, and an application still on NestJS 11 cannot adopt it  | MEDIUM | Decided (D21): the library follows the line `nest-core` and `nest-config` publish on; an application migrates the family together                                                                                                                                                                                                                                             |
| R3  | Statement text exposes data despite normalisation                                                        | MEDIUM | Fail-closed: the constant check withholds any text not proved clean (§11.5), then the cap, the sensitive patterns, `statementTextMaxLength: 0` and an operator-only surface (§13.4)                                                                                                                                                                                           |
| R4  | Outage classification relies on driver messages that are not a documented contract                       | MEDIUM | Exact-match constants, each with a test against the real driver in the end-to-end suite, so a driver upgrade that changes one fails CI                                                                                                                                                                                                                                        |
| R5  | Subclassing `pg.Pool` to time acquisition breaks on a driver change                                      | MEDIUM | The subclass overrides one documented method; an end-to-end test asserts both call forms and `pool.query` are measured                                                                                                                                                                                                                                                        |
| R6  | An admin read is slow on a very large catalog and times out every time                                   | MEDIUM | The server time limit bounds the cost; the read reports `database.read_timeout`; raising `readTimeoutMs` is the operator's choice                                                                                                                                                                                                                                             |
| R7  | An application mounts the admin controller without a guard                                               | MEDIUM | Outside the library by design; the README's example carries the guard and "does not authenticate" is stated                                                                                                                                                                                                                                                                   |
| R8  | A readiness probe on the application pool removes every instance from rotation during saturation         | MEDIUM | Decided (D25); `isRequiredForReadiness` per connection                                                                                                                                                                                                                                                                                                                        |
| R11 | The constant check withholds so many texts that the slow-operation screen is of little use               | MEDIUM | The figures and the identifier are always returned; the check accepts parameter symbols and list markers (§11.5); the end-to-end suite measures the share withheld on a realistic workload, and a form found to be common and provably value-free is added to the function with its tests; a type modifier is not one, because it is spelled as a function-style cast (§11.5) |
| R12 | The interceptor does not cover database work in a guard or a middleware, and a developer assumes it does | MEDIUM | Stated in §8.5 and in the README; `guard` covers those places                                                                                                                                                                                                                                                                                                                 |
| R13 | A cached result is read as live during an incident                                                       | LOW    | `isCached` and `readAt` on every result; rejections are never cached; `shouldBypassCache`; five seconds by default                                                                                                                                                                                                                                                            |
| R14 | The admin-access scan is cut on a very large catalog and reports `null`                                  | LOW    | `null` is the honest answer; the wide grants (superuser, `pg_write_all_data`, `CREATE` on the database) do not depend on the scan                                                                                                                                                                                                                                             |
| R9  | Two pools per connection double the sessions a small server sees                                         | LOW    | The admin pool is lazy, keeps no idle connection and is capped at 5                                                                                                                                                                                                                                                                                                           |
| R10 | 100% mutation score on SQL constants is costly (string mutants)                                          | LOW    | Each statement is asserted by text in a unit test and by behaviour end-to-end; `ignoreStatic` stays off, as in the family                                                                                                                                                                                                                                                     |

### 23.2 Known Limitations

1. **L1 — One adapter.** Only PostgreSQL in the first version.
2. **L2 — Estimates.** Record counts are the server's estimates and can be far from exact on a table
   that has not been analysed.
3. **L3 — The dataset read is linear in the number of tables.** Sizes are computed for every user
   table before sorting.
4. **L4 — Lifetime averages.** The buffer-cache ratio and the statement statistics accumulate since
   a reset; they do not describe the last minute. Rates belong to the metrics pipeline.
5. **L5 — One database per connection.** The admin reads describe the database the connection
   addresses, not the whole cluster.
6. **L6 — No hot reload.** Changing an option requires a restart.
7. **L7 — Behind a pooler, sessions are the pooler's.** §14.8.
8. **L8 — Automatic outage translation stops at the interceptor's reach.** Database work in a
   guard, a middleware, a worker or a job is translated only where the application calls `guard`
   (§8.5).
9. **L9 — Partitioned tables and materialized views.** Whether and how they appear in
   `pg_stat_user_tables` was not established from the documentation; the end-to-end suite settles it
   and the README states the result (§25.3).
10. **L10 — `max_connections` is the server's ceiling**, shared by every database and role; the
    library cannot know the share available to one application.
11. **L11 — Some harmless texts are withheld.** A statement with a number, a type modifier
    (`varchar(255)`) or a comment the server left in place is returned without its text (§11.5).
12. **L12 — The cache is per process.** Each instance of an application keeps its own; ten instances
    behind a load balancer cost the server up to ten reads per lifetime, not one.
13. **L13 — `canWrite: false` is not a proof.** It means none of the conditions of §11.7 holds; it
    does not examine functions, sequences or large objects.
14. **L14 — Client groups can be floors.** Beyond `clientAddressLimit` distinct addresses a count is
    a lower bound, and the result says so (§13.5).
15. **L15 — The role closure is not bounded by the scan limit.** On PostgreSQL 16+ the roles the
    current role can become are followed to a fixed point, and the cost grows with the depth of an
    unbroken ADMIN/SET chain, quadratically. Measured on PostgreSQL 19.0: a chain 3000 roles deep
    takes 5.9 s, and about 1700 deep passes the default 2 s read timeout. The read then ends with
    SQLSTATE `57014` and returns no value, so nothing is fabricated. Only a database operator can
    build such a chain.

---

## 24. Example Integration

### 24.1 Wiring

```typescript
// database.module.ts
import { Module } from '@nestjs/common'
import { BymaxDatabaseModule } from '@bymax-one/nest-database'
import { BymaxDatabaseAdminModule } from '@bymax-one/nest-database/admin'
import {
  DatabaseHealthIndicator,
  DatabasePoolMetrics
} from '@bymax-one/nest-database/observability'
import { postgresAdapter, providePostgresPool } from '@bymax-one/nest-database/postgres'

@Module({
  imports: [
    BymaxDatabaseModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        connections: [
          {
            adapter: postgresAdapter({
              connectionString: config.databaseUrl,
              applicationName: 'orders-api',
              pool: { max: 20, min: 10 },
              admin: { connectionString: config.databaseMonitorUrl }
            })
          }
        ]
      })
    }),
    BymaxDatabaseAdminModule.forRoot({
      maxLimit: 50,
      additionalSensitivePatterns: ['ssn', 'card_number']
    })
  ],
  providers: [providePostgresPool(), DatabaseHealthIndicator, DatabasePoolMetrics],
  exports: [providePostgresPool(), BymaxDatabaseAdminModule]
})
export class DatabaseModule {}
```

### 24.2 Handing the Pool to an ORM

```typescript
@Injectable()
export class OrmClient implements OnModuleInit {
  private client!: SomeOrmClient

  constructor(@InjectPostgresPool() private readonly pool: Pool) {}

  onModuleInit(): void {
    // The ORM's driver adapter receives the pool this library built and must not end it:
    // disposal belongs to the library.
    this.client = new SomeOrmClient({ adapter: new SomeOrmPgAdapter(this.pool) })
  }
}
```

### 24.3 Outage Translation

A route handler needs nothing. The module registers `DatabaseOutageInterceptor`, so a handler that
reaches the database while it is down answers 503 `database.unavailable`:

```typescript
@Controller('orders')
export class OrdersController {
  constructor(@Inject(OrdersRepository) private readonly orders: OrdersRepository) {}

  @Get(':id')
  findOne(@Param('id') id: string): Promise<Order | null> {
    return this.orders.findById(id) // no try/catch, no guard()
  }
}
```

Code that no interceptor wraps asks for the translation, once, where its data access is funnelled:

```typescript
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(SessionStore) private readonly sessions: SessionStore
  ) {}

  /** A guard runs before interceptors, so its database work is wrapped explicitly. */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const token = readToken(context)
    return this.database.guard(() => this.sessions.isValid(token))
  }
}
```

An ORM that wraps the driver's error in a class of its own, without keeping it on `cause`, is
covered by an `outageClassifiers` entry written once in the wiring; the interceptor and `guard`
both use it.

### 24.4 The Admin Controller (the Application's)

```typescript
@Controller('admin/database')
@UseGuards(PlatformAdminGuard) // the application's own guard; the library ships none
export class DatabaseAdminController {
  constructor(@Inject(DatabaseAdminService) private readonly admin: DatabaseAdminService) {}

  @Get('config')
  config(): Promise<DatabaseAdminConfig> {
    return this.admin.describeConfig()
  }

  @Get('sessions')
  sessions(@Query() query: RefreshQueryDto): Promise<AdminReadEnvelope<SessionsByState>> {
    // `refresh=true` is the dashboard's reload button: read the server now, not the cache.
    return this.admin.getSessionsByState({ shouldBypassCache: query.refresh })
  }

  @Get('datasets')
  datasets(@Query() query: DatasetQueryDto): Promise<AdminReadEnvelope<DatasetListResult>> {
    return this.admin.listDatasets({ limit: query.limit, sortBy: query.sortBy })
  }

  @Get('slow-operations')
  slowOperations(
    @Query() query: SlowOperationQueryDto
  ): Promise<AdminReadEnvelope<SlowOperationListResult>> {
    return this.admin.listSlowOperations({ limit: query.limit, sortBy: query.sortBy })
  }

  @Get('sections/:id')
  section(@Param('id') id: string): Promise<AdminReadEnvelope<unknown>> {
    return this.admin.getEngineSection(this.admin.resolveEngineSection(undefined, id))
  }
}
```

The controller parses and forwards. It holds no rule: the bounds, the validation, the masking, the
cache and the error codes are the library's. A rejected read needs no handling here either: it is a
`DatabaseException`, and the application's exception filter renders it.

### 24.5 Two Connections

```typescript
BymaxDatabaseModule.forRoot({
  connections: [
    { name: 'default', adapter: postgresAdapter({ connectionString: primaryUrl }) },
    {
      name: 'reporting',
      adapter: postgresAdapter({ connectionString: replicaUrl, pool: { max: 5 } }),
      isRequiredForReadiness: false
    }
  ]
})

// providers: [providePostgresPool(), providePostgresPool('reporting')]
// constructor(@InjectPostgresPool('reporting') private readonly reporting: Pool) {}
// admin.listDatasets({ connection: 'reporting' })
```

---

## 25. Open Questions and Decisions for the Owner

### 25.1 Open Questions, Each With a Recommendation

The seventeen questions this design raised are answered by the owner; each answer is in the body
of the document and in §25.2 (D21 to D37). Two points remain.

| #   | Question                                                                                                                                                                                                                                                                                                                                                          | Recommendation                                                                                                                                                                                                                                                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q10 | **The MongoDB dataset read has no single bounded command (§15.4).** Decided in principle (D30): a bounded scan that reports `isScanTruncated`, shown as `isTruncated`, not `not_supported`. What remains for the specification of that adapter is the number of collections examined and the order in which they are taken. It does not affect the first version. | Settle both when the MongoDB adapter is specified, with a measurement on a store of several thousand collections.                                                                                                                                                                              |
| Q18 | **Dual build, or ECMAScript modules only?** The two packages that define the platform line (D21) dropped their CommonJS build in the same release that moved them to NestJS 12 and Node.js 26. This document specifies a dual build (§3.2, §19.3), which works on that line.                                                                                      | Follow the family and publish ECMAScript modules only: Node.js 26 loads them with `require`, the dual-package hazard of §3.2 disappears, and `check:exports` runs the `esm-only` profile the siblings use. It changes each section that names the dual build; the owner decides before step 1. |

Q1 to Q9 and Q11 to Q17 keep their numbers in §25.2 so that a reference to one of them still
resolves.

### 25.2 Decisions Taken in Place of a Question

D1 to D20 were points where the specification process would have stopped to ask; the choice made
is stated with what it rejected. D21 to D37 are **the owner's decisions** on the questions this
document asked (the question's number is given), and D38 follows from what the documentation of
the slow-operation source states. All of them are stated in the body of the document as the design.

| #   | Decision                                                                                                                                                                                                                                                    | Rejected alternative, and why                                                                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | The document follows the sibling's specification layout and depth, in `docs/technical_specification.md`                                                                                                                                                     | A three-page summary: the implementation needs the exact statements, shapes and bounds, and they have to be reviewable in one place                                                                                                                                                            |
| D2  | Engine-neutral core, adapters on subpaths, drivers as optional peers                                                                                                                                                                                        | A PostgreSQL-only library: a second engine would then need a second library and a second dashboard contract                                                                                                                                                                                    |
| D3  | The neutral words are **store**, **dataset**, **operation** and **session**                                                                                                                                                                                 | "table" (wrong for MongoDB), "collection" (wrong for SQL), "container" (collides with the containers the tests run in)                                                                                                                                                                         |
| D4  | Several named connections, at most eight, fixed at registration                                                                                                                                                                                             | A single connection (forces a second module instance with clashing tokens); dynamic pools (a different design)                                                                                                                                                                                 |
| D5  | Two pools per connection; admin reads never touch the application pool                                                                                                                                                                                      | A semaphore on the shared pool: it bounds concurrency but still takes the application's connections                                                                                                                                                                                            |
| D6  | "Not supported" and "not available" are result states, not errors                                                                                                                                                                                           | HTTP errors: every dashboard would special-case two codes that are not failures                                                                                                                                                                                                                |
| D7  | Engine-specific data through typed section keys exported by each adapter                                                                                                                                                                                    | A union type in the core (the core would know every engine); module augmentation (fragile across a dual ESM/CommonJS build)                                                                                                                                                                    |
| D8  | No cursor on admin lists; `limit` and `isTruncated` instead                                                                                                                                                                                                 | An opaque cursor: a ranking that changes between reads cannot be paged consistently                                                                                                                                                                                                            |
| D9  | Capabilities are static; server state is read by `describeConfig()`                                                                                                                                                                                         | Capabilities that query the server: they would need a connection and could fail                                                                                                                                                                                                                |
| D10 | Admin reads run in a read-only transaction with transaction-local time limits                                                                                                                                                                               | Session-level `SET`: wrong behind a transaction-mode pooler. A dedicated connection string option only: no protection when it is not set                                                                                                                                                       |
| D11 | Acquisition is timed by a subclass of the driver's pool                                                                                                                                                                                                     | Requiring the application to call the library to obtain a connection: an ORM would bypass it                                                                                                                                                                                                   |
| D12 | The readiness probe uses the application pool                                                                                                                                                                                                               | The admin pool or a reserved connection: readiness would stay green while requests cannot get a connection                                                                                                                                                                                     |
| D13 | Authentication and permission failures are not outages                                                                                                                                                                                                      | Folding them into `database.unavailable`: a misconfiguration would look transient                                                                                                                                                                                                              |
| D14 | The slow-statement read is restricted to the connection's own database                                                                                                                                                                                      | All databases the monitoring role can see: an operator of one application would read another's statements                                                                                                                                                                                      |
| D15 | Statistics of the same statement under several roles are added into one row                                                                                                                                                                                 | One row per role: it would expose role names and split the ranking                                                                                                                                                                                                                             |
| D16 | The library never creates the extension, the role, or changes a server setting                                                                                                                                                                              | A "setup" helper: a write through a read-only surface, and a restart the library cannot perform anyway                                                                                                                                                                                         |
| D17 | A conformance kit with no test-framework or container dependency                                                                                                                                                                                            | A Jest-specific suite: it would force a framework on an external adapter's author                                                                                                                                                                                                              |
| D18 | The MongoDB and MySQL topics are not added to the repository until those adapters exist                                                                                                                                                                     | Listing them now: a visitor would expect adapters that are not there                                                                                                                                                                                                                           |
| D19 | Without `admin` credentials the admin pool falls back to the connection's own, and `describeConfig()` says so                                                                                                                                               | Refusing every admin read until a dedicated role is configured: safer by default, but it makes the common reads unavailable on the first day; the fallback is still bounded and read-only inside a read-only transaction                                                                       |
| D20 | The first version is reads only                                                                                                                                                                                                                             | Shipping reset and cancel actions with it: a write surface with a different threat model would delay the reads and blur the read-only guarantee                                                                                                                                                |
| D21 | **Owner, Q1.** The platform line is NestJS 12 (`^12.6.0`), Node.js `>=26.0.0` and `@prometheus-io/client` `^0.16.1`, with `@bymax-one/nest-core` `^1.8.0` (§19)                                                                                             | NestJS 11, Node.js 24 and `prom-client`, the line most siblings were on: the library would launch on a line the family's foundation packages do not publish on, and need a breaking release to follow them                                                                                     |
| D22 | **Owner, Q2.** One package with one subpath per adapter                                                                                                                                                                                                     | One package per adapter (`@bymax-one/nest-database-postgres`): optional peers already give "install only your driver", and one repository keeps the contract, the kit and the adapters in one review and one release                                                                           |
| D23 | **Owner, Q3.** At most 8 named connections, as the constant `MAX_DATABASE_CONNECTIONS` (§2.5)                                                                                                                                                               | A higher ceiling or an option: the number bounds a metric label and the sockets one misconfiguration can open                                                                                                                                                                                  |
| D24 | **Owner, Q4.** The admin pool opens at most 2 connections by default, and at most 5 (§2.4, §7.2)                                                                                                                                                            | A default of 1: a dashboard issues several reads per refresh, and with one connection the slowest read delays the rest                                                                                                                                                                         |
| D25 | **Owner, Q5.** An exhausted application pool fails readiness (§9.1)                                                                                                                                                                                         | Probing on a reserved connection: readiness would stay green while requests cannot get a connection                                                                                                                                                                                            |
| D26 | **Owner, Q6.** One `./observability` subpath for readiness and metrics (§9)                                                                                                                                                                                 | `./metrics` and `./observability` as in `@bymax-one/nest-cache`: that split has a history there and nothing to stay compatible with here                                                                                                                                                       |
| D27 | **Owner, Q7.** Outage translation is automatic for every route handler: the core registers its interceptor under `APP_INTERCEPTOR`, on by default, and `rxjs` is a required peer (§8.5)                                                                     | Shipping `guard` alone: every application would write the same catch. An exception filter: exactly one filter answers a request, and it would compete with the envelope filter of `@bymax-one/nest-core`. A separate subpath: "automatic" would then begin with a line of wiring               |
| D28 | **Owner, Q8.** Sensitive-pattern withholding is on by default and cannot be turned off; the application extends the list with `additionalSensitivePatterns` (at most 50 literal strings of 3 to 64 units) and cannot shorten it (§13.4)                     | A fixed list: an application's own sensitive column names would stay visible. Regular expressions: a pattern could backtrack and could not be reviewed at a glance. An option to disable: the default would stop being a guarantee                                                             |
| D29 | **Owner, Q9.** `describeConfig()` never reports the name of the store (§10.4)                                                                                                                                                                               | Reporting it: `StoreSize.store` already returns it to an operator who asks for the size, and a configuration read is fetched far more often                                                                                                                                                    |
| D30 | **Owner, Q10.** The planned MongoDB dataset read is a bounded scan that reports `isScanTruncated`, shown as `isTruncated` (§15.4)                                                                                                                           | `not_supported`: the dashboard's main list would be empty on that engine although a truthful, bounded answer exists                                                                                                                                                                            |
| D31 | **Owner, Q11.** The admin service caches a result for a short time: in memory, per connection, read and parameters, 5000 ms by default (0 to 60000), at most 128 entries, rejections never stored, every result marked with `isCached` and `readAt` (§10.8) | No cache: the admin pool bounds concurrency, not the number of reads, and several dashboards multiply it. A cache library or a shared store: a dependency, against the first rule of the package                                                                                               |
| D32 | **Owner, Q12.** No typed `DatabaseHandleMap`; the typed route to a handle is the adapter's provider (§7.4)                                                                                                                                                  | A global type map: it needs module augmentation in every application and is fragile across the two module formats                                                                                                                                                                              |
| D33 | **Owner, Q13.** `describeConfig()` reports in the first version whether the admin account is a superuser or holds a write privilege (`adminAccess`), and `postgres.server` reports the checks one by one (§10.4, §11.7)                                     | Reporting `hasDedicatedAdminCredentials` only: a dedicated role can still be over-privileged, and the server's catalogs can say so for the price of three bounded reads                                                                                                                        |
| D34 | **Owner, Q14.** `pool.min` defaults to `0`; the warm floor is documented next to the option and used in examples (§4.1)                                                                                                                                     | A floor such as `min(10, max)` by default: it differs between engines and holds connections a small server may not have to spare                                                                                                                                                               |
| D35 | **Owner, Q15.** Operator actions (reset statistics, cancel a session) are out of the first version (N3, §20)                                                                                                                                                | Shipping them: they are writes, need an audit sink and another authorization level, and belong on a subpath designed on its own                                                                                                                                                                |
| D36 | **Owner, Q16.** The client-address read takes up to `clientAddressLimit` (1000) distinct raw addresses and flags a cut with `hasExactCounts`, separately from `clientLimit` and `isTruncated` (§13.5)                                                       | Reading only the `clientLimit` busiest addresses: every group's count would be a floor with nothing saying so, and a network of many quiet addresses would be undercounted or absent                                                                                                           |
| D37 | **Owner, Q17.** `DatabaseService` carries `tallySnapshot()` and `recordAdminRead()`, exported in §3.3; `observeAcquisitions()` is added beside them because the metrics client's histogram takes observations one at a time (§5.3, §9.2)                    | An internal token shared between subpaths: a second, undocumented contract. Buckets in the tally: the client offers no way to publish a histogram from totals                                                                                                                                  |
| D38 | Operation text is returned only when the adapter's deterministic check finds no constant in it; otherwise it is withheld as `possible_literal` (§11.5, §13.4)                                                                                               | Trusting the server's normalisation: the PostgreSQL documentation states that normalised queries "may be observed with constant values", and version 15 does not normalise utility commands. A sensitive-word filter alone: it does not see an e-mail address in a statement with no such word |

### 25.3 Facts Not Confirmed in Official Documentation

| #   | Statement in this document                                                                                                                                                                                                                                                                                                                                                                                            | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1  | `pg_stat_statements` returns, for another role's statement the reader may not see, a `NULL` `queryid` and the text `<insufficient privilege>` together, with `userid`, `dbid` and every counter shown, so the entries with a `NULL` `queryid` are exactly the hidden ones                                                                                                                                             | The documentation states that only superusers and roles with the privileges of `pg_read_all_stats` "are allowed to see the SQL text and `queryid` of queries executed by other users" and that others "can see the statistics". The `NULL`, the marker text and that both are set in one branch were read in the extension's source (`pg_stat_statements_internal`, `REL_15_STABLE` and `REL_18_STABLE`). The end-to-end suite asserts the outcomes (§18.4, Privilege)                                                           |
| U2  | The view raises SQLSTATE `55000` with "must be loaded via shared_preload_libraries" when created but not preloaded                                                                                                                                                                                                                                                                                                    | Read in the extension's source; the documentation states the requirement, not the error                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| U3  | The driver's error messages used by the classifier (§8.3)                                                                                                                                                                                                                                                                                                                                                             | Read in the driver's source (`pg` and `pg-pool`); they are not part of its documented API                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| U4  | `pool.query` obtains its client through `connect`; the pool exposes `expiredCount`                                                                                                                                                                                                                                                                                                                                    | Read in the driver's source; the documentation lists `totalCount`, `idleCount` and `waitingCount` only                                                                                                                                                                                                                                                                                                                                                                                                                           |
| U5  | The `release` event of the pool is emitted with `(err, client)`                                                                                                                                                                                                                                                                                                                                                       | As documented and as in the source; not used by this design                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| U6  | Which `pg` 8.x release introduced the `min` pool option                                                                                                                                                                                                                                                                                                                                                               | Not established; the peer floor is the version the facts were read against                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| U7  | `quote_ident`, `left`, `host`, the `FILTER` clause, `pg_namespace.nspname`, `current_setting('max_connections')` readable by any role, `ALTER ROLE … CONNECTION LIMIT`                                                                                                                                                                                                                                                | Standard PostgreSQL, used from knowledge; their documentation pages were not read for this document. The end-to-end suite exercises each                                                                                                                                                                                                                                                                                                                                                                                         |
| U8  | `compute_query_id` defaults to `auto`                                                                                                                                                                                                                                                                                                                                                                                 | The extension's page says identifiers are computed "automatically if `compute_query_id` is set to `auto` or `on`"; the default itself was not read                                                                                                                                                                                                                                                                                                                                                                               |
| U9  | Whether partitioned parents and materialized views appear in `pg_stat_user_tables`                                                                                                                                                                                                                                                                                                                                    | Not established (L9)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| U10 | A read cancelled by a recovery conflict on a standby reports SQLSTATE class `40`                                                                                                                                                                                                                                                                                                                                      | From knowledge; not read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| U11 | Which PostgreSQL version introduced the `starting` session state                                                                                                                                                                                                                                                                                                                                                      | Present in the version 19 documentation; the introducing version was not checked. The mapping does not depend on it                                                                                                                                                                                                                                                                                                                                                                                                              |
| U12 | MongoDB: a "too many connections" condition as a distinct error; the meaning of the driver's error labels; `MaxTimeMSExpired` tied to `maxTimeMS` on the option's own page; the privilege statements of individual command pages (taken from the privilege-actions and built-in-roles pages); whether `system.profile` shows every document to an account that may read it                                            | Marked UNVERIFIED in §15                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| U13 | MySQL: `SUM_ROWS_SENT` on the digest summary table's own page; whether the `replication_*` tables need `REPLICATION CLIENT`; the version that introduced `performance_schema.processlist`; the server error reference for 9.x (8.4 was read); whether the digest summary table shows every row to an account that may read it; whether `VERSION()` needs a privilege                                                  | Marked UNVERIFIED in §15                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| U14 | What the privilege inquiry functions return for an OID that no longer exists (a table dropped between the scan and the call)                                                                                                                                                                                                                                                                                          | Not stated on the functions page. Statements B and C aggregate with `bool_or`, which a `NULL` does not affect; if the server raises an error instead, the read fails and `adminAccess` is `null`                                                                                                                                                                                                                                                                                                                                 |
| U15 | That the privilege inquiry functions count a privilege held through `PUBLIC`, through role membership or through ownership, and answer `true` for a superuser                                                                                                                                                                                                                                                         | Not stated on the functions page. `isSuperuser` is read from `rolsuper` and does not depend on it; the end-to-end suite grants through each route and asserts the answer                                                                                                                                                                                                                                                                                                                                                         |
| U16 | The versions that introduced `pg_write_server_files` and `pg_execute_server_program`                                                                                                                                                                                                                                                                                                                                  | Not checked. Statement A looks the roles up by name, so a check whose roles are all absent yields `null`                                                                                                                                                                                                                                                                                                                                                                                                                         |
| U17 | NestJS 12: guards run before interceptors and pipes after them; a provider under `APP_INTERCEPTOR` applies to every handler whichever module declares it                                                                                                                                                                                                                                                              | The order was read in the source of `@nestjs/core` 12.6.3 (`router-execution-context`); the NestJS documentation pages were not read for version 12. The end-to-end suite asserts both                                                                                                                                                                                                                                                                                                                                           |
| U18 | `@prometheus-io/client`: a `Histogram` accepts observations only; `collect`, `registers`, `reset` and `inc` with a value exist on the collectors                                                                                                                                                                                                                                                                      | Read in the typings shipped with 0.16.1, not in its documentation                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| U19 | Whether `pg_stat_statements` keeps the comments of the original statement in the representative text                                                                                                                                                                                                                                                                                                                  | Not stated. The constant check withholds a text with any comment other than the list marker, so the answer cannot cause a disclosure                                                                                                                                                                                                                                                                                                                                                                                             |
| U20 | Whether `pg_stat_statements` replaces `TRUE`, `FALSE` and `NULL`                                                                                                                                                                                                                                                                                                                                                      | Not stated; the page says "values of literal constants". The check accepts the three key words either way                                                                                                                                                                                                                                                                                                                                                                                                                        |
| U21 | That a version 15 server can show constants in the text of a plannable query                                                                                                                                                                                                                                                                                                                                          | The warning is on the pages of versions 16 to 19 and absent from the version 15 page. The check is applied on every version                                                                                                                                                                                                                                                                                                                                                                                                      |
| U22 | Which constructs a server leaves as numbers in a normalised text (an ordinal in `ORDER BY`, a type modifier such as `varchar(255)`), and how often a text is withheld for one                                                                                                                                                                                                                                         | Not documented. Measured by the end-to-end suite (§23, R11)                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| U23 | MongoDB: the access `connectionStatus` requires. MySQL: which rows of the three `information_schema` privilege tables an account sees                                                                                                                                                                                                                                                                                 | Marked UNVERIFIED in §15.4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| U24 | `bool_or`, `coalesce`, `count(*)` over a subquery with `ORDER BY … LIMIT`, the cast `::text` of `current_database()`, and `LEFT JOIN … ON true` with an `ORDER BY … LIMIT` over the joined rows                                                                                                                                                                                                                       | Standard PostgreSQL, used from knowledge, like the items of U7. The end-to-end suite exercises each                                                                                                                                                                                                                                                                                                                                                                                                                              |
| U25 | For a row of `pg_stat_activity` the reader may not inspect, the server keeps `datid` (so `datname`), `pid`, `usesysid` and `application_name`, and sets `state`, `wait_event_type`, `client_addr` and `backend_type` to `NULL`; an autovacuum worker records no role, so a reader without `pg_read_all_stats` cannot inspect it; a background worker whose type the server cannot look up has a `NULL` `backend_type` | The documentation states that "many columns will be null" and that "the existence of a session and its general properties such as its sessions user and database are visible to all users"; it does not list the columns. The columns were read in the server's source (`pg_stat_get_activity` in `pgstatfuncs.c`, the view in `system_views.sql`, `pgstat_bestart` (15) and `pgstat_bestart_final` (18) in `backend_status.c`, `REL_15_STABLE` and `REL_18_STABLE`). The end-to-end suite asserts the counts (§18.4, Privilege) |
| U26 | `current_setting('server_version')` can be read by every role, the monitoring role of §17.1 and a role without `pg_monitor` alike, and returns the version the server was built with, any text a build appends included                                                                                                                                                                                               | The documentation describes `server_version` as a preset parameter that "Reports the version number of the server", determined by `PG_VERSION` at build time, and `SHOW` lists it; neither page says which roles may read it. `pg_read_all_settings`, held through `pg_monitor`, "allows reading all configuration variables, even those normally visible only to superusers". The end-to-end suite reads it under both roles (§18.4, Admin reads)                                                                               |
| U27 | Whether `has_table_privilege`, `has_any_column_privilege` and `has_sequence_privilege` reflect the privileges of a predefined role such as `pg_write_all_data`, for a table, a view, a foreign table and a sequence; the page of the functions names none of them, and the page of the predefined roles does not name foreign tables                                                                                  | Measured on PostgreSQL 15.20 and 19.0 (end-to-end suite, §11.7): they do, for a member that inherits the role, and answer `false` for a member that does not (`pg_has_role(…, 'MEMBER')` is `true` for it).                                                                                                                                                                                                                                                                                                                      |
| U28 | Whether, before PostgreSQL 16, which has no `SET` option for `pg_has_role`, membership in a role is the ability to `SET ROLE` to it                                                                                                                                                                                                                                                                                   | The documentation of 15 describes `MEMBER` as direct or indirect membership; it does not say that membership permits `SET ROLE` (a `NOINHERIT` member can). Statements A and D take it so on 15; the end-to-end suite proves that the check answers for a `NOINHERIT` member, not that `SET ROLE` succeeds.                                                                                                                                                                                                                      |

Every item above that the first version depends on has an end-to-end
test in §18.4 that would fail if the statement were false.

---

## 26. Acceptance Criteria

**Package and surface**

- [ ] `dependencies` is `{}`; `pg`, `@bymax-one/nest-core` and `@prometheus-io/client` are optional peers; `rxjs` and the NestJS packages are required peers
- [ ] The peer ranges and `engines.node` are those of §19.2 and §19.4 (NestJS `^12.6.0`, Node.js `>=26.0.0`)
- [ ] The six subpaths of §3.2 build to ESM, CommonJS and declarations, and `attw --pack .` passes under every resolution mode
- [ ] `.`, `./admin`, `./observability`, `./testing` and `./shared` load with `pg` not installed (a test proves it)
- [ ] Every export listed in §3.3 exists, carries JSDoc, and nothing else is exported
- [ ] `./mongodb` and `./mysql` are not exported

**Core**

- [ ] `forRoot` and `forRootAsync` (factory, class, existing) register one to eight named connections
- [ ] Every rule of §4.6 is refused with the stated code, and no option value appears in `details`
- [ ] An adapter with another `contractVersion` is refused with `database.adapter_incompatible`
- [ ] Pools open at provider construction and close at application shutdown, after the HTTP server, in reverse order, within `shutdownTimeoutMs`
- [ ] `DatabaseService` implements every method of §5.2 with the stated errors
- [ ] `guard` rethrows a non-outage error unchanged, by identity
- [ ] The core module binds a factory under `APP_INTERCEPTOR`, with explicit tokens and no request scope, that returns `DatabaseOutageInterceptor` unless translation is disabled; an application that registers nothing gets a 503 `database.unavailable` from a route handler whose query fails with an outage
- [ ] Every row of the table of §8.5 and every case of §14.13 behaves as stated; a `DatabaseException` and any other `HttpException` pass through by identity
- [ ] Through the envelope filter of `@bymax-one/nest-core` the response carries the code `database.unavailable` once, and the unexpected-error sink receives the driver's error on `cause`
- [ ] `isOutageTranslationEnabled: false` makes the global interceptor a pass-through
- [ ] `tallySnapshot()`, `recordAdminRead()` and `observeAcquisitions()` behave as in §5.3; a value outside a closed set never reaches the tally

**PostgreSQL adapter**

- [ ] Every option of §7.2 is validated as in §7.3; `acquireTimeoutMs: 0` is refused
- [ ] The injected handle is the `pg.Pool` the adapter built, and the library disposes it
- [ ] Acquisition is timed for the promise form, the callback form and `pool.query`
- [ ] Every row of §8.3 classifies as stated, and every "deliberately not classified" code returns `null`
- [ ] An idle-connection error during a server restart raises no unhandled error

**Observability**

- [ ] `DatabaseHealthIndicator` is discovered by `@bymax-one/nest-core`, is `down` when a required connection fails, and its details carry no message
- [ ] The metrics are registered through `@prometheus-io/client` on the registry `@bymax-one/nest-core` `^1.8.3` hands over, and on no default registry
- [ ] The seven metrics of §9.2 appear on a scrape with the stated names, types, labels and buckets, and a sample exists for every label combination from the first scrape
- [ ] A scrape performs no I/O

**Admin**

- [ ] Wiring `BymaxDatabaseAdminModule` never fails because of the server's state
- [ ] Every method of §10.3 exists with the stated parameters; every rule of the parameter table is refused with the stated code; an unknown property is refused
- [ ] `describeConfig()` returns the bounds, the capabilities, the live state of the slow-operation source and the server version from `readServerVersion`, and never rejects because the server is down
- [ ] A rejected server-version read leaves `serverVersion` `null`, does not fail `describeConfig()`, is never stored, and is counted as `server_version` with its outcome (§10.4); on PostgreSQL `serverVersion` equals `postgres.server.version`
- [ ] `listDatasets` reports `isTruncated: true` when the adapter returned `limit + 1` items or reported `isScanTruncated`, and only then; the PostgreSQL reader reports `isScanTruncated: false`
- [ ] The statements executed are exactly those of §11 (asserted by text)
- [ ] Each case of §14.1 and §14.2 produces the stated outcome against a real server
- [ ] An admin read succeeds while the application pool is fully held
- [ ] A read is cancelled by the server at `readTimeoutMs`
- [ ] No text longer than `statementTextMaxLength` is returned; a surrogate pair is never split
- [ ] A statement matching a built-in or an additional sensitive pattern is returned with `text: null`, `sensitive_pattern` and its figures; no option disables the check or removes a built-in pattern
- [ ] Every rule of `additionalSensitivePatterns` (§10.2) is refused with `database.invalid_options`, and the refused entry is in no output
- [ ] No pattern reaches a statement, a bind parameter or the server's log
- [ ] `hasPostgresConstant` gives the verdict of §11.5 for every construct of its table and satisfies the cut property; every case of §14.11 behaves as stated
- [ ] A text with a constant is returned as `text: null` with `possible_literal`, and its row keeps `id` and every figure; on PostgreSQL 15 a recorded utility statement with a constant is withheld
- [ ] The session read keeps the rows whose backend type is `NULL`: under a role without `pg_read_all_stats`, another role's session is counted under `unknown` and in `total`
- [ ] `listSlowOperations` resolves `not_available` / `insufficient_privilege` when nothing visible ranks and the source hides another role's statements, `ok` with `hasHiddenOperations: true` when some rank and some are hidden, and `hasHiddenOperations: false` when nothing is hidden; the slow-operation statement is one round trip
- [ ] A text with a type modifier (`varchar(255)`, `numeric(10, 2)`) or a function-style cast is returned as `text: null` with `possible_literal`
- [ ] Every client address in a result is masked; masking precedes grouping
- [ ] The session read takes at most `clientAddressLimit + 1` addresses in one statement; `hasExactCounts` and `isTruncated` are set as in §13.5, and with `hasExactCounts: true` a count is exact for the sessions whose address the admin account can see
- [ ] `describeConfig()` returns `adminAccess`; each condition of §11.7 makes `canWrite` `true`; a check that was not answered is `null`, never `false`; `postgres.server.adminRole` carries every member
- [ ] `describeConfig()` has no member that carries the store's name, a host or a role name
- [ ] Every case of §14.12 holds: a repeated read within `cacheTtlMs` sends no statement and is marked `isCached` with the original `readAt`; a rejection is never stored; the cache never exceeds `MAX_ADMIN_CACHE_ENTRIES` and starts no timer
- [ ] The cache holds finished results only: no raw address and no withheld text is reachable through it
- [ ] `pnpm check:admin-readonly` and `pnpm check:sql-static` exist and fail on a planted violation
- [ ] The whole admin API passes under a role that cannot write, and a planted write is refused by the server

**Contract and kit**

- [ ] `IDatabaseAdapter` and `IDatabaseAdminReader` are exported exactly as in §6
- [ ] `ADAPTER_CONFORMANCE_CASES` contains every case of §16.2, the inline-constant and admin-access cases included, and depends on no test framework
- [ ] The PostgreSQL adapter passes every case on PostgreSQL 15 and 19, images pinned by digest
- [ ] `createFakeAdapter` passes every case that does not need a server

**Security**

- [ ] The secrets test of §18.3 passes
- [ ] No method of any subpath accepts statement text, a filter, an identifier or a connection string
- [ ] No metric label is drawn from an open set
- [ ] Each threat of §13.2 has a test that would fail if its mitigation were removed

**Quality and documentation**

- [ ] 100% coverage on statements, branches, functions and lines
- [ ] 100% mutation score
- [ ] No `any`, no suppression directive
- [ ] Comments are timeless
- [ ] The README documents: the status, every subpath, every option with its default, the bounds, the error codes, the metrics, the security model, the setup guide, the platform line, the automatic outage translation and what it does not reach, the warm floor of `pool.min` next to the option, the cache and its two markers, the withholding reasons, a controller example behind a guard, "What This Library Does NOT Do" (it does not authenticate, does not write, does not accept a query) and the planned adapters
- [ ] `CHANGELOG.md` has the first release's entry
- [ ] §15 of this document is still true of the contract as built

---

## Appendix A — Glossary

| Term                     | Meaning                                                                                                                             |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Adapter**              | The code that implements the contract for one engine and is the only code that imports its driver                                   |
| **Admin pool**           | The small pool, separate from the application's, on which admin reads run                                                           |
| **Application pool**     | The pool the application queries through, by the native handle                                                                      |
| **Capability**           | A static statement of what an engine can answer                                                                                     |
| **Conformance kit**      | The tests the core ships and every adapter runs against a real server                                                               |
| **Connection**           | A named registration: one adapter and its two pools. Not a socket                                                                   |
| **Dataset**              | The engine's unit of stored records: a table or a collection                                                                        |
| **Engine**               | A database product: PostgreSQL, MongoDB, MySQL                                                                                      |
| **Native handle**        | The driver's own pool or client object, handed to the application                                                                   |
| **Normalised text**      | Statement text in which the server replaced literal values by placeholders. Evidence that a text holds no constant, not proof of it |
| **Constant check**       | The adapter's deterministic function that establishes whether a returned operation text carries a constant                          |
| **Admin access**         | What the account of the admin pool may do beyond reading: superuser, and a write privilege                                          |
| **Admin cache**          | The bounded in-memory store of finished admin results, reused for `cacheTtlMs`                                                      |
| **Sensitive pattern**    | A literal word whose presence in an operation text withholds that text                                                              |
| **Tally**                | The core's in-memory counts of pool and admin-read observations, read through `DatabaseService`                                     |
| **Operation**            | One unit of work the server ran: a statement or a command                                                                           |
| **Outage**               | Any condition in which the database cannot be reached or does not answer                                                            |
| **`pg_monitor`**         | A PostgreSQL predefined role for reading monitoring views and functions                                                             |
| **`pg_stat_statements`** | The PostgreSQL extension that tracks statistics of executed statements                                                              |
| **Section**              | An engine-specific admin read, declared through capabilities                                                                        |
| **Session**              | A client connection as the server sees it                                                                                           |
| **SQLSTATE**             | The five-character error code of the SQL standard that PostgreSQL attaches to every error                                           |
| **Store**                | The database a connection addresses                                                                                                 |
| **Transaction pooling**  | A pooler mode in which a server connection is assigned to a client for one transaction only                                         |

---

## Appendix B — Architectural Decisions (ADRs)

| ADR | Decision                                                                              | Justification                                                                                                                   |
| --- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 001 | Engine-neutral core; one adapter per engine on its own subpath                        | A second engine is an adapter, not a second library                                                                             |
| 002 | The core imports no driver; drivers are optional peers                                | A consumer installs only the driver it uses; the core loads anywhere                                                            |
| 003 | The adapter is passed as an object, never selected by a string                        | No dynamic `require` of an engine; an unused driver is never loaded                                                             |
| 004 | The application receives the driver's native handle                                   | ORM-agnostic: anything that runs on the driver runs on the library's pool                                                       |
| 005 | Two pools per connection                                                              | A dashboard cannot starve request handling                                                                                      |
| 006 | One outage error with a closed set of reasons                                         | One code for clients; one word for operators; no driver text in a response                                                      |
| 007 | Authentication and permission errors are not outages                                  | A misconfiguration must not look transient                                                                                      |
| 008 | The admin surface is a service; no controller, no guard                               | Authorization is the application's                                                                                              |
| 009 | No statement text, filter or identifier is accepted                                   | It removes the injection surface instead of defending it                                                                        |
| 010 | Every admin statement is a module-level constant, with one audited completion (§11.5) | Reviewable, greppable, and checkable by a build gate                                                                            |
| 011 | Read-only transaction and transaction-local time limits per read                      | Enforced by the server; correct behind a transaction-mode pooler                                                                |
| 012 | "Not supported" and "not available" are result states                                 | A dashboard renders them; they are not failures                                                                                 |
| 013 | Engine internals are sections with typed keys, outside the common model               | Vacuum, a WiredTiger cache and an InnoDB buffer pool have no common shape                                                       |
| 014 | Capabilities are static                                                               | They need no connection and cannot fail                                                                                         |
| 015 | The core re-applies the limit, the cap, the masking and the deadline                  | An adapter's defect cannot break a guarantee                                                                                    |
| 016 | Named connections, at most eight, fixed at registration                               | Bounded label cardinality and socket count                                                                                      |
| 017 | Pools close at `OnApplicationShutdown`                                                | Requests in flight keep their connection                                                                                        |
| 018 | The conformance kit is framework-neutral and shipped                                  | An external adapter is held to the same tests                                                                                   |
| 019 | The library reports setup state and never performs setup                              | The admin surface is read-only, and a restart is not the library's to perform                                                   |
| 020 | Events callback instead of an embedded logger                                         | Zero dependencies; the application plugs in its logger                                                                          |
| 021 | Outage translation is applied by a global interceptor the core registers              | Every route handler is covered with nothing to wire, and the exception filter the application chose still renders the answer    |
| 022 | No exception filter is shipped                                                        | Exactly one filter answers a request; a second catch-all would compete with the envelope filter                                 |
| 023 | Operation text is returned only when a deterministic check finds no constant in it    | The server's normalisation is documented as not guaranteed; a wrongly hidden text costs a label, a wrongly shown one costs data |
| 024 | Sensitive patterns are literal strings, extensible and never removable                | Reviewable at a glance, no backtracking, and the default stays a guarantee                                                      |
| 025 | The admin service caches finished results in memory, bounded in time and in entries   | Several dashboards cost one read; nothing is cached that a result would not return; no dependency                               |
| 026 | Rejections are never cached                                                           | A stale outage on the screen built for incidents is worse than a repeated probe                                                 |
| 027 | The admin account's privileges are read from the server's catalogs and reported       | An over-privileged monitoring role is found by the dashboard, not by an audit                                                   |
| 028 | Raw client addresses are read up to their own bound, apart from the bound on groups   | A count of visible sessions is exact unless the result says it is a floor                                                       |
| 029 | The tally is read and fed through `DatabaseService`                                   | `./observability` and `./admin` need no internal token and no second contract                                                   |

---

## Appendix C — References

**PostgreSQL** (documentation of version 19, the current version at the time of writing; the
`pg_stat_statements` page of version 15 was read for the oldest supported version)

- `pg_stat_statements` — <https://www.postgresql.org/docs/current/pgstatstatements.html>, <https://www.postgresql.org/docs/18/pgstatstatements.html>, <https://www.postgresql.org/docs/17/pgstatstatements.html>, <https://www.postgresql.org/docs/16/pgstatstatements.html>, <https://www.postgresql.org/docs/15/pgstatstatements.html>
- Release notes (what `pg_stat_statements` normalises, by version; `pg_write_all_data`; the `public` schema) — <https://www.postgresql.org/docs/18/release-18.html>, <https://www.postgresql.org/docs/17/release-17.html>, <https://www.postgresql.org/docs/16/release-16.html>, <https://www.postgresql.org/docs/15/release-15.html>, <https://www.postgresql.org/docs/14/release-14.html>
- Lexical structure (constants, identifiers, parameter symbols, comments) — <https://www.postgresql.org/docs/current/sql-syntax-lexical.html>
- `pg_roles` and `pg_authid` — <https://www.postgresql.org/docs/current/view-pg-roles.html>, <https://www.postgresql.org/docs/current/catalog-pg-authid.html>
- `pg_class` (`relkind`) — <https://www.postgresql.org/docs/current/catalog-pg-class.html>
- Schemas (reserved names, the `public` schema) — <https://www.postgresql.org/docs/current/ddl-schemas.html>
- Predefined roles (`pg_monitor`, `pg_read_all_stats`, `pg_write_all_data`, `pg_write_server_files`, `pg_execute_server_program`) — <https://www.postgresql.org/docs/current/predefined-roles.html>, <https://www.postgresql.org/docs/15/predefined-roles.html>
- The cumulative statistics system (`pg_stat_activity`, `pg_stat_database`, `pg_stat_all_tables`) — <https://www.postgresql.org/docs/current/monitoring-stats.html>
- System administration functions (`pg_database_size`, `pg_total_relation_size`, `set_config`, `current_setting`, `pg_is_in_recovery`) — <https://www.postgresql.org/docs/current/functions-admin.html>
- System information functions (`pg_has_role`, the access privilege inquiry functions, `current_user`, `current_database`, `pg_postmaster_start_time`) — <https://www.postgresql.org/docs/current/functions-info.html>
- Client connection defaults (`statement_timeout`, `lock_timeout`, `default_transaction_read_only`) — <https://www.postgresql.org/docs/current/runtime-config-client.html>
- Preset options (`server_version`, `server_version_num`) and `SHOW` (`SERVER_VERSION`) — <https://www.postgresql.org/docs/current/runtime-config-preset.html>, <https://www.postgresql.org/docs/current/sql-show.html>
- Error codes — <https://www.postgresql.org/docs/current/errcodes-appendix.html>
- `pg_extension` — <https://www.postgresql.org/docs/current/catalog-pg-extension.html>
- Versioning policy — <https://www.postgresql.org/support/versioning/>
- `pg_stat_statements.c` (source) — <https://github.com/postgres/postgres/blob/REL_18_STABLE/contrib/pg_stat_statements/pg_stat_statements.c>
- Value expressions (the function-like cast syntax) — <https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-TYPE-CASTS>
- `WITH` queries (evaluation once, `MATERIALIZED`) — <https://www.postgresql.org/docs/current/queries-with.html>
- `pg_stat_statements_internal` hides `queryid` and text together (source) — <https://github.com/postgres/postgres/blob/REL_18_STABLE/contrib/pg_stat_statements/pg_stat_statements.c#L1821-L1872>, <https://github.com/postgres/postgres/blob/REL_15_STABLE/contrib/pg_stat_statements/pg_stat_statements.c>
- `pg_stat_get_activity`, the columns a reader without privilege sees (source) — <https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/utils/adt/pgstatfuncs.c#L361-L676>, <https://github.com/postgres/postgres/blob/REL_15_STABLE/src/backend/utils/adt/pgstatfuncs.c>
- The `pg_stat_activity` view definition (source) — <https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/catalog/system_views.sql>
- Which processes record a role (`pgstat_bestart_final`, source) — <https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/utils/activity/backend_status.c>

**node-postgres**

- Pool — <https://node-postgres.com/apis/pool>
- Client — <https://node-postgres.com/apis/client>
- `pg-pool` and `pg` sources — <https://github.com/brianc/node-postgres>

**PgBouncer**

- Features by pooling mode — <https://www.pgbouncer.org/features.html>

**MongoDB** (server manual 9.0; Node.js driver 7.x)

- Connection options and pool — <https://www.mongodb.com/docs/drivers/node/current/connect/connection-options/>
- Monitoring (pool events) — <https://www.mongodb.com/docs/drivers/node/current/monitoring-and-logging/monitoring/>
- Driver sources (errors, pool events) — <https://github.com/mongodb/node-mongodb-native>
- `dbStats` — <https://www.mongodb.com/docs/manual/reference/command/dbStats/>
- `$collStats` — <https://www.mongodb.com/docs/manual/reference/operator/aggregation/collStats/>
- Database profiler — <https://www.mongodb.com/docs/manual/tutorial/manage-the-database-profiler/>, <https://www.mongodb.com/docs/manual/reference/database-profiler/>
- `$currentOp` — <https://www.mongodb.com/docs/manual/reference/operator/aggregation/currentOp/>
- `$queryStats` — <https://www.mongodb.com/docs/manual/reference/operator/aggregation/queryStats/>
- `connectionStatus` — <https://www.mongodb.com/docs/manual/reference/command/connectionStatus/>
- Privilege actions — <https://www.mongodb.com/docs/manual/reference/privilege-actions/>
- `serverStatus` — <https://www.mongodb.com/docs/manual/reference/command/serverStatus/>
- `replSetGetStatus` — <https://www.mongodb.com/docs/manual/reference/command/replSetGetStatus/>
- Built-in roles — <https://www.mongodb.com/docs/manual/reference/built-in-roles/>
- Error codes — <https://www.mongodb.com/docs/manual/reference/error-codes/>

**MySQL** (reference manual 8.4; `mysql2` 3.26)

- `information_schema.TABLES` — <https://dev.mysql.com/doc/refman/8.4/en/information-schema-tables-table.html>
- Statement summary tables — <https://dev.mysql.com/doc/refman/8.4/en/performance-schema-statement-summary-tables.html>
- Statement digests — <https://dev.mysql.com/doc/refman/8.4/en/performance-schema-statement-digests.html>
- `performance_schema.processlist` — <https://dev.mysql.com/doc/refman/8.4/en/performance-schema-processlist-table.html>
- Server status variables — <https://dev.mysql.com/doc/refman/8.4/en/server-status-variables.html>
- Optimizer hints (`MAX_EXECUTION_TIME`) — <https://dev.mysql.com/doc/refman/8.4/en/optimizer-hints.html>
- Privileges — <https://dev.mysql.com/doc/refman/8.4/en/privileges-provided.html>
- `information_schema` privilege tables — <https://dev.mysql.com/doc/refman/8.4/en/information-schema-user-privileges-table.html>, <https://dev.mysql.com/doc/refman/8.4/en/information-schema-schema-privileges-table.html>, <https://dev.mysql.com/doc/refman/8.4/en/information-schema-table-privileges-table.html>
- `CURRENT_USER()`, `VERSION()` — <https://dev.mysql.com/doc/refman/8.4/en/information-functions.html>
- Server error reference — <https://dev.mysql.com/doc/mysql-errors/8.4/en/server-error-reference.html>
- `mysql2` — <https://sidorares.github.io/node-mysql2/docs>, <https://github.com/sidorares/node-mysql2>

**Family**

- `@bymax-one/nest-cache` — <https://github.com/bymaxone/nest-cache>
- `@bymax-one/nest-core` (health and metrics contracts, the error envelope; `package.json`, README and CHANGELOG of 1.8.0) — <https://github.com/bymaxone/nest-core>, <https://www.npmjs.com/package/@bymax-one/nest-core>
- `@bymax-one/nest-config` (`package.json` and CHANGELOG of 1.4.0) — <https://github.com/bymaxone/nest-config>, <https://www.npmjs.com/package/@bymax-one/nest-config>

**Platform**

- NestJS 12 (`@nestjs/common` and `@nestjs/core` 12.6.3: `package.json`, `constants`, `router/router-execution-context`) — <https://github.com/nestjs/nest>
- `@prometheus-io/client` 0.16.1 (`package.json` and typings) — <https://www.npmjs.com/package/@prometheus-io/client>, <https://github.com/prometheus/client_js>
