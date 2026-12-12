# @bymax-one/nest-database — Complete Technical Specification

> **Version:** 0.1.0 (specification)
> **Status:** 📝 Draft — awaiting owner review. No source code exists and nothing is published.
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
- **Decisions taken in place of a question** are marked **DECISION** and collected in §25 with the
  alternative that was not chosen. The owner may overturn any of them in review.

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
  typed outage error, a readiness indicator, pool metrics, and a bounded read-only admin service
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

| Aspect            | Detail                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| Registry          | Public npm (`@bymax-one/nest-database`)                                                                   |
| License           | MIT                                                                                                       |
| Runtime           | Node.js 24+                                                                                               |
| Framework         | NestJS 11+                                                                                                |
| Subpaths          | `.` (core) + `./admin` + `./observability` + `./postgres` + `./testing` + `./shared`                      |
| Reserved subpaths | `./mongodb`, `./mysql` (planned adapters; not exported in the first version)                              |
| Peer dependencies | NestJS required; `pg`, `@bymax-one/nest-core` and `prom-client` optional, each needed by one subpath only |
| Dependencies      | None                                                                                                      |

### 1.5 Design Principles

1. **Neutral core, thin adapters.** Anything every engine can answer is named and shaped by the
   core. Anything only one engine has is declared by that engine's adapter through capabilities.
2. **No driver in the core.** The core subpaths resolve and load with no database driver installed.
3. **Configuration over convention.** Everything goes through `forRoot` / `forRootAsync`. The
   library reads no environment variable.
4. **One pool per budget.** The application's pool and the admin reads never share connections, so
   a dashboard cannot starve request handling.
5. **Correct lifecycle.** Pools open at module initialisation and close at application shutdown,
   after the HTTP server has stopped, with a time limit.
6. **One outage error.** Every way a database can be unreachable becomes `database.unavailable`
   (HTTP 503) with a reason from a closed set and the driver's error on `cause`.
7. **Bounded reads only.** Every admin read has a row limit, a server-side time limit and a
   client-side deadline, and the bounds are published by `describeConfig()`.
8. **No statement text crosses the boundary inward.** No method accepts SQL, a filter document, a
   query language or a connection string.
9. **No fabricated values.** A figure the engine did not report is `null` or a typed refusal, never
   `0`.
10. **Zero direct dependencies.**

### 1.6 Goals and Non-goals

**Goals (first version).**

- G1. Build, own and dispose the pools of one or more named connections from validated options.
- G2. Give the application the driver's native handle, so any ORM or query layer can run on it.
- G3. Translate connection and pool failures into one typed outage error.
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

**Future, not excluded by this design.** The MongoDB adapter, then the MySQL adapter; a per-request
interceptor that applies outage translation automatically (§25.1, Q7); operator actions as a
separate, explicitly write-capable subpath.

### 1.7 Scenarios

1. _As an application developer_ I register one PostgreSQL connection, inject the `pg.Pool`, and hand
   it to my ORM's driver adapter. I write no pool, no shutdown hook and no error classifier.
2. _As an application developer_ I stop the database and every route that needs it answers 503 with
   `database.unavailable`, not an opaque 500, and the response carries no host name.
3. _As a platform engineer_ I see the pool's in-use, idle and waiting counts and the time callers
   wait for a connection on my metrics endpoint, and the readiness probe fails when the database
   does.
4. _As an operator_ I open the database screen of the dashboard and see the store size, the twenty
   largest tables, connections by state and the slowest statements. When `pg_stat_statements` is not
   installed the screen says so and tells me what to do; nothing throws.
5. _As an operator_ I leave the dashboard open on auto-refresh during an incident and it cannot take
   a connection away from request handling or run a statement for longer than its time limit.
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

| Concern                                                   | Owner                              |
| --------------------------------------------------------- | ---------------------------------- |
| Module, DI tokens, named connections, lifecycle ordering  | Core                               |
| Validation of the neutral pool options and admin bounds   | Core                               |
| Building the driver's pool, mapping neutral options to it | Adapter                            |
| The native handle the application queries through         | Adapter (typed by the adapter)     |
| Deciding whether an error means "unreachable"             | Adapter (driver errors) + Core     |
| The exception, its code, status and response body         | Core                               |
| Readiness indicator and metric names                      | Core                               |
| Pool counts and acquire timing                            | Adapter reports, Core publishes    |
| Admin parameters, bounds, deadlines, masking, text cap    | Core                               |
| The statement or command an admin read runs               | Adapter                            |
| The shape of a common admin result                        | Core                               |
| The shape of an engine-specific section                   | Adapter, declared via capabilities |
| HTTP routes, guards, authentication, OpenAPI decorators   | Application                        |
| Schema, migrations, queries, transactions                 | Application                        |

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

**DECISION.** One application may register up to 8 connections, each with a unique name and its own
adapter instance. Different connections may use different engines.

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
│   └── check-sql-static.mjs                # every statement text is a module-level constant
├── src/
│   ├── server/                             # Subpath '.'  (core)
│   │   ├── index.ts
│   │   ├── bymax-database.module.ts
│   │   ├── bymax-database.constants.ts     # Injection tokens (Symbol), limits
│   │   ├── interfaces/                     # module options, events, adapter contract
│   │   ├── config/                         # default-options, validate-options, resolved-options
│   │   ├── connection/                     # connection registry, lifecycle
│   │   ├── services/                       # database.service.ts
│   │   ├── outage/                         # classify, cause chain walk
│   │   └── errors/                         # database.exception.ts, database-error-codes.ts
│   ├── admin/                              # Subpath './admin'
│   │   ├── index.ts
│   │   ├── bymax-database-admin.module.ts
│   │   ├── bymax-database-admin.constants.ts
│   │   ├── config/                         # bounds validation
│   │   ├── services/                       # database-admin.service.ts
│   │   ├── types/                          # result shapes
│   │   └── utils/                          # mask-client-address, cap-text, deadline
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

| Subpath           | Entry point                    | Description                                             | Peer deps                                                             |
| ----------------- | ------------------------------ | ------------------------------------------------------- | --------------------------------------------------------------------- |
| `.` (core)        | `dist/server/index.mjs`        | Module, `DatabaseService`, errors, the adapter contract | `@nestjs/common`, `@nestjs/core`, `reflect-metadata`                  |
| `./admin`         | `dist/admin/index.mjs`         | Read-only admin service and its result types            | The core entry                                                        |
| `./observability` | `dist/observability/index.mjs` | Readiness indicator and pool metrics                    | The core entry, `@bymax-one/nest-core`, `prom-client` (both optional) |
| `./postgres`      | `dist/postgres/index.mjs`      | PostgreSQL adapter, pool providers, PostgreSQL sections | The core entry, `pg` (optional)                                       |
| `./testing`       | `dist/testing/index.mjs`       | Adapter conformance kit and a fake adapter              | The core entry                                                        |
| `./shared`        | `dist/shared/index.mjs`        | Types, constants and error codes for a dashboard client | None                                                                  |
| `./mongodb`       | —                              | Reserved. Not exported in the first version             | (`mongodb`, optional)                                                 |
| `./mysql`         | —                              | Reserved. Not exported in the first version             | (`mysql2`, optional)                                                  |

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
export { DATABASE_ENGINES, DATABASE_EVENT_NAMES, DATABASE_OUTAGE_REASONS } from '../shared'
export type {
  AdminReadOutcome,
  DatabaseConnectionName,
  DatabaseEngine,
  DatabaseEventName,
  DatabaseOutageReason,
  DatabasePoolFigures,
  DatabasePoolName,
  DatabasePoolSnapshot,
  DatasetStats,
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
export { BYMAX_DATABASE_ADMIN_OPTIONS } from './bymax-database-admin.constants'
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
`DATASET_KINDS` and their union types. It imports nothing, so a browser dashboard can depend on it.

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
   * Default: true. For `forRootAsync` the flag is decided before the factory resolves: pass
   * `isGlobal` at the `forRootAsync({ isGlobal, ... })` call site.
   */
  isGlobal?: boolean
}
```

The pool budget itself (`DatabasePoolOptions`) is not a field of the module options: it belongs to
the adapter's own options, because that is where the driver is. It is defined by the core so that
every adapter names the same five things the same way and validates them with the same function.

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
uses an explicit `@Inject(TOKEN)`, because the build emits no decorator metadata.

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
4. answers a liveness question (`ping`) without the caller knowing the engine.

It runs no query of the application's and exposes no query method.

### 5.2 Method Table

| Method                             | Returns                     | Purpose                                                                          |
| ---------------------------------- | --------------------------- | -------------------------------------------------------------------------------- |
| `connectionNames()`                | `readonly string[]`         | Registered names, in declaration order                                           |
| `hasConnection(name)`              | `boolean`                   | Whether a name is registered                                                     |
| `engineOf(name?)`                  | `DatabaseEngine`            | The engine of a connection                                                       |
| `handle<THandle>(name?)`           | `THandle`                   | The driver's native handle (a `pg.Pool` for PostgreSQL)                          |
| `adapter(name?)`                   | `IDatabaseAdapter`          | The adapter itself, for library code that needs the contract                     |
| `ping(options?)`                   | `Promise<void>`             | One round trip on the application pool; rejects with `database.unavailable`      |
| `isHealthy(options?)`              | `Promise<boolean>`          | `ping` that never rejects                                                        |
| `poolSnapshot(name?)`              | `DatabasePoolSnapshot`      | Counts of both pools, read synchronously                                         |
| `isUnavailableError(error, name?)` | `boolean`                   | Whether a thrown value means the database could not be reached                   |
| `toUnavailable(error, name?)`      | `DatabaseException \| null` | The outage exception for an unreachable error, `null` for anything else          |
| `guard<T>(work, name?)`            | `Promise<T>`                | Runs `work`; rethrows an unreachable error as the outage exception, others as is |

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

### 5.5 Usage Example

```typescript
@Injectable()
export class OrdersRepository {
  constructor(
    @InjectPostgresPool() private readonly pool: Pool,
    @Inject(DatabaseService) private readonly database: DatabaseService
  ) {}

  async findById(id: string): Promise<Order | null> {
    return this.database.guard(async () => {
      const result = await this.pool.query<OrderRow>('SELECT id, total FROM orders WHERE id = $1', [
        id
      ])
      return result.rows[0] === undefined ? null : toOrder(result.rows[0])
    })
  }
}
```

With an ORM, the pool is passed to the ORM's driver adapter once, and `guard` wraps the calls in the
one place every repository shares (§24).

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
    event: 'connection_opened' | 'connection_closed' | 'idle_error'
    /** Present for `idle_error`. Reported to `events.onEvent`, never rethrown. */
    error?: unknown
  }): void
}

/** The context of one read: how long it may take and who may cancel it. */
export interface DatabaseReadContext {
  /** Server-side and client-side time limit of the read, in milliseconds. */
  timeoutMs: number
  /** Aborted when the caller stops waiting. The adapter must stop the read and free the connection. */
  signal: AbortSignal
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
  'closed' // the pool was used after shutdown began
] as const
export type DatabaseOutageReason = (typeof DATABASE_OUTAGE_REASONS)[number]
```

Authentication failure, a missing database and a permission error are **not** outage reasons. They
are defects of configuration, and reporting them as "try again later" would hide them.

### 6.3 Capabilities

```typescript
export type DatabaseCommonRead = 'store_size' | 'datasets' | 'sessions' | 'slow_operations'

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
`AdminReadOutcome<T>`. A method rejects with the driver's own error (the core translates it), with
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
   * most `limit + 1` rows; the extra row tells the core the list was truncated.
   */
  readDatasets(
    params: { limit: number; sortBy: DatasetSortKey },
    context: DatabaseReadContext
  ): Promise<AdminReadOutcome<readonly DatasetStats[]>>

  /**
   * Server sessions of this store by state, and optionally by client address. Addresses are
   * returned raw; the core masks them before anything leaves the service.
   */
  readSessions(
    params: { clientLimit: number },
    context: DatabaseReadContext
  ): Promise<AdminReadOutcome<RawSessions>>

  /** The state of the slow-operation source on this server. Never `not_supported` when
   *  `commonReads.slow_operations` is true. */
  readSlowOperationSource(context: DatabaseReadContext): Promise<SlowOperationSourceState>

  /**
   * The slowest operations. `textMaxLength` is the cap in UTF-16 units; the adapter asks the
   * server for no more than that (plus one unit to detect truncation) and never fetches a full
   * text to cut it locally.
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
  /** Sessions of this store, all states; of the whole server when the engine cannot tell. */
  total: number
  /** The server's ceiling for all stores and roles together, or `null` when not readable. */
  limit: number | null
  /** One entry per state in `capabilities.sessionStates`, zero included. */
  byState: readonly { state: SessionState; count: number }[]
  /** Sessions waiting on a lock, or `null` when the engine does not report it. */
  waitingOnLock: number | null
  /** The `clientLimit` raw client addresses with the most sessions, or `null` when unsupported. */
  byClient: readonly { address: string; count: number }[] | null
}

/** What the service returns: the same, with `byClient` masked and merged. */
export interface SessionsByState extends Omit<RawSessions, 'byClient'> {
  /**
   * Masked address groups. A count sums the raw addresses the adapter returned, so for a network
   * with more addresses than `clientLimit` it is a floor, not that network's total (§13.5).
   */
  byClient: readonly { address: string; count: number }[] | null
}

export type SlowOperationSortKey = 'total_time' | 'mean_time' | 'calls'

export interface SlowOperation {
  /** The engine's identifier of the operation shape, as a string. Opaque. */
  id: string
  /**
   * The NORMALISED text of the operation, capped. `null` when the server withheld it from the
   * role, when the engine has discarded it, or when the library withheld it (§13.4).
   */
  text: string | null
  /** True when `text` was cut at the cap. */
  isTextTruncated: boolean
  /** Why `text` is `null`: 'server_withheld' | 'not_recorded' | 'sensitive_pattern'. `null` otherwise. */
  textWithheldReason: 'server_withheld' | 'not_recorded' | 'sensitive_pattern' | null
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
11. **No operation text the server did not normalise.** Text that still carries literal values is
    never returned; the adapter returns a derived shape with no value in it, or `null`.
12. **No section that repeats a common read, and no raw client address or uncapped text in a
    section.** The core masks and caps the fields of the common model; a section must not open a
    second route around them.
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
session list. The wait for an admin connection is bounded per read, because the read's time limit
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

### 7.6 Ping

`SELECT 1` on a client checked out with `pool.connect`, raced against the context's deadline and
its `signal`. On success the client is released. On the deadline or an abort the adapter rejects
with a timeout error and releases the client with the destroy flag, so an unanswered ping never
keeps a connection of the application pool; a client that arrives after the deadline is released
at once. Nothing is read from the result.

### 7.7 Capabilities

| Capability                        | Value                                                                                               |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `commonReads`                     | all four `true`                                                                                     |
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

The response body carries the connection **name** and the reason, both from closed sets. The
driver's error travels on `cause`, which the application's logger reads and the HTTP serializer
never writes.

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

| Matched on                                                                                                                                                                            | Reason                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `code` `ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH`, `ENOTFOUND`, `EAI_AGAIN`                                                                                                        | `unreachable`          |
| `code` `ETIMEDOUT`; message `Connection terminated due to connection timeout`; message `timeout expired`                                                                              | `timeout`              |
| message `timeout exceeded when trying to connect`                                                                                                                                     | `pool_exhausted`       |
| `code` `ECONNRESET`, `EPIPE`; message `Connection terminated unexpectedly`; message `Connection terminated`; message `Client has encountered a connection error and is not queryable` | `connection_lost`      |
| SQLSTATE class `08` (`08000`, `08001`, `08003`, `08004`, `08006`, `08007`, `08P01`)                                                                                                   | `connection_lost`      |
| SQLSTATE `57P01` (admin_shutdown), `57P02` (crash_shutdown), `57P03` (cannot_connect_now)                                                                                             | `server_unavailable`   |
| SQLSTATE `53300` (too_many_connections)                                                                                                                                               | `too_many_connections` |
| SQLSTATE `25006` (read_only_sql_transaction)                                                                                                                                          | `read_only`            |
| message `Cannot use a pool after calling end on the pool`; message `Client was closed and is not queryable`                                                                           | `closed`               |

Deliberately **not** classified: `57014` (query_canceled — a statement timeout is the caller's slow
work, not an outage), `28000` / `28P01` (authentication), `3D000` (no such database), `42501`
(insufficient privilege), `53100` / `53200` (disk full, out of memory: real incidents, but retrying
the same request does not help and hiding them behind "unavailable" would), and anything
unrecognised. Those keep their original behaviour, so a real defect is still a 500.

A message is matched by equality against the driver's exact text, never by substring: a substring
match would classify an application error whose message happens to quote one.

### 8.4 What It Does Not Do

- It does not retry. A retry policy is the application's.
- It does not open a circuit breaker.
- It does not catch anything by itself. The application calls `guard` or `toUnavailable` where its
  data access is funnelled (§24.3). Automatic translation for a whole application is an open
  question (§25.1, Q7).

---

## 9. Observability (`./observability`)

The subpath publishes readiness and metrics through the two contracts of `@bymax-one/nest-core`:
`IHealthIndicator` marked with `@BymaxHealthIndicator()`, and `IMetricsContributor` marked with
`@BymaxMetricsContributor()`. `@bymax-one/nest-core` and `prom-client` are optional peers, and this
is the only entry that loads either.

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

**DECISION.** An exhausted application pool makes the probe time out and readiness go `down`. That
is honest (the process cannot serve database work) and it is also how one slow dependency removes
every instance from rotation at once. The alternative, probing on a reserved connection, would hide
exactly the saturation an operator needs to see. See §25.1, Q5.

### 9.2 Metrics — `DatabasePoolMetrics`

Registered on the registry the contributor contract hands it, never on a global default registry.
Gauges are read at scrape time from `poolSnapshot()` (a synchronous read of counters), so a scrape
performs no I/O and cannot hang.

| Name                                           | Type      | Labels                                    | Unit    | Meaning                                                                                                                                    |
| ---------------------------------------------- | --------- | ----------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `bymax_database_pool_connections`              | gauge     | `connection`, `engine`, `pool`, `state`   | count   | Open connections. `state`: `in_use`, `idle`                                                                                                |
| `bymax_database_pool_waiting`                  | gauge     | `connection`, `engine`, `pool`            | count   | Callers queued for a connection. Absent when the driver cannot report it                                                                   |
| `bymax_database_pool_limit`                    | gauge     | `connection`, `engine`, `pool`            | count   | The most connections the pool may open                                                                                                     |
| `bymax_database_pool_acquire_duration_seconds` | histogram | `connection`, `engine`, `pool`, `outcome` | seconds | Time from asking for a connection to the outcome. `outcome`: `acquired`, `timeout`, `error`                                                |
| `bymax_database_pool_events_total`             | counter   | `connection`, `engine`, `pool`, `event`   | count   | `event`: `connection_opened`, `connection_closed`, `idle_error`                                                                            |
| `bymax_database_admin_reads_total`             | counter   | `connection`, `engine`, `read`, `outcome` | count   | Admin reads. `read`: a common read name or `section`; `outcome`: `ok`, `not_supported`, `not_available`, `timeout`, `unavailable`, `error` |

- `pool` is `application` or `admin`.
- Histogram buckets, in seconds: `0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10`.
  The top bucket equals the default `acquireTimeoutMs`.
- Every label value is a member of a closed set: at most 8 connection names, 3 known engines (an
  external adapter adds its own one), 2 pools. No host, database name, user, statement, section id
  or error message is ever a label. A sample exists for every combination from the first scrape.
- The metric names are a public contract: dashboards and alerts are written against them, so they
  change only with a release that says so.

Timings and events are tallied by the core whether or not anything publishes them: the adapter
observer feeds an in-memory tally (integers and a fixed bucket array per connection and pool), and
`DatabasePoolMetrics` reads it. An application without `./observability` pays for the tally and
nothing else.

### 9.3 Events — `IDatabaseEvents`

```typescript
export const DATABASE_EVENT_NAMES = [
  'pool_opened', // open() resolved
  'ready', // the boot ping succeeded
  'connection_opened',
  'connection_closed',
  'idle_error', // an idle connection failed; the pool replaced it
  'unavailable', // an error was translated to database.unavailable
  'closing', // shutdown began
  'closed', // every connection closed
  'shutdown_timeout', // the deadline passed and connections were destroyed
  'hook_failed' // a previous call of onEvent threw
] as const
export type DatabaseEventName = (typeof DATABASE_EVENT_NAMES)[number]

export interface IDatabaseEvents {
  /**
   * @param event - The event name.
   * @param data - `connection` and `engine` always; `pool` for pool events; `reason` for
   *   `unavailable`; `error` (the original value) for `idle_error` and `unavailable`;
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

| Option                   | Type      | Default | Bounds          | Meaning                                                                                               |
| ------------------------ | --------- | ------- | --------------- | ----------------------------------------------------------------------------------------------------- |
| `defaultLimit`           | `number`  | `20`    | 1 to `maxLimit` | Rows a list returns when the caller gives no `limit`                                                  |
| `maxLimit`               | `number`  | `100`   | 1 to 500        | Hard ceiling of `limit`. A request above it is refused, not clamped                                   |
| `readTimeoutMs`          | `number`  | `2000`  | 100 to 30000    | Server-side time limit of one read                                                                    |
| `deadlineGraceMs`        | `number`  | `500`   | 0 to 5000       | How long past `readTimeoutMs` the client waits before it destroys the connection                      |
| `statementTextMaxLength` | `number`  | `1000`  | 0 to 10000      | Most UTF-16 units of operation text returned; a surrogate pair is never split. `0`: never return text |
| `clientLimit`            | `number`  | `10`    | 0 to 50         | Most client-address groups a session read returns. `0`: never return addresses                        |
| `minCallsDefault`        | `number`  | `1`     | 1 to 1000000    | Default `minCalls` of the slow-operation read                                                         |
| `isGlobal`               | `boolean` | `false` | —               | Register the module globally                                                                          |

Each numeric option must be an integer inside its bounds, and `defaultLimit <= maxLimit`. The
resolved options are frozen at wiring.

How one read is bounded:

| Bound         | Mechanism                                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Rows          | A `LIMIT` (or the engine's equivalent) of `limit + 1`, sent as a bind parameter                                         |
| Text          | The server is asked for at most `statementTextMaxLength + 1` units of each text                                         |
| Server time   | The engine's per-statement time limit, set to `readTimeoutMs` for that read only (§11.1)                                |
| Client time   | `AbortSignal.timeout(readTimeoutMs + deadlineGraceMs)`, combined with the caller's own `signal`                         |
| Connections   | The admin pool's `maxConnections`; a read that cannot get one within `readTimeoutMs` is refused (`database.admin_busy`) |
| Concurrency   | Follows from the admin pool: at most `maxConnections` reads run at once per connection                                  |
| Response size | Follows from rows × text cap; the largest possible response is published by `describeConfig()`                          |

There is no time window: these are reads of current state and of counters the server accumulates,
not of a time series (N5).

### 10.3 `DatabaseAdminService`

Every method that reads from a server takes one parameter object. `connection` names the connection
(default `'default'`); `signal` lets a closed HTTP request cancel the read.

| Method                                 | Reads                                  | Returns                                      |
| -------------------------------------- | -------------------------------------- | -------------------------------------------- |
| `listConnections()`                    | Nothing (in-memory)                    | `DatabaseConnectionSummary[]`                |
| `describeCapabilities(connection?)`    | Nothing (in-memory)                    | `DatabaseCapabilities`                       |
| `describeConfig(params?)`              | The state of the slow-operation source | `DatabaseAdminConfig`                        |
| `getPoolFigures(connection?)`          | Nothing (in-memory counters)           | `DatabasePoolSnapshot`                       |
| `getStoreSize(params?)`                | Store size                             | `AdminReadEnvelope<StoreSize>`               |
| `listDatasets(params?)`                | The largest datasets                   | `AdminReadEnvelope<DatasetListResult>`       |
| `getSessionsByState(params?)`          | Sessions by state and by masked client | `AdminReadEnvelope<SessionsByState>`         |
| `listSlowOperations(params?)`          | The slowest operations                 | `AdminReadEnvelope<SlowOperationListResult>` |
| `getEngineSection(key, params?)`       | One engine-specific section            | `AdminReadEnvelope<T>`                       |
| `resolveEngineSection(connection, id)` | Nothing (in-memory)                    | `EngineSectionKey<unknown>`                  |

```typescript
@Injectable()
export class DatabaseAdminService {
  /** Every registered connection: name, engine, and nothing that identifies a server. */
  listConnections(): readonly DatabaseConnectionSummary[]

  /** @throws DatabaseException `database.connection_not_found`. */
  describeCapabilities(connection?: string): DatabaseCapabilities

  /**
   * Bounds, the adapter's description and the live state of the slow-operation source.
   * Never rejects because the server is down: `isReachable` reports it.
   *
   * @throws DatabaseException `database.connection_not_found`.
   */
  describeConfig(params?: {
    connection?: string
    signal?: AbortSignal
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

| Parameter    | On                                                  | Rule                                                                  |
| ------------ | --------------------------------------------------- | --------------------------------------------------------------------- |
| `connection` | all                                                 | A registered name; unknown → `database.connection_not_found`          |
| `signal`     | all reads                                           | An `AbortSignal`, optional                                            |
| `limit`      | `listDatasets`, `listSlowOperations`, list sections | Integer, 1 to `maxLimit`. Default `defaultLimit`                      |
| `sortBy`     | `listDatasets`                                      | One of `capabilities.datasetSortKeys`. Default `'total_bytes'`        |
| `sortBy`     | `listSlowOperations`                                | One of `capabilities.slowOperations.sortKeys`. Default `'total_time'` |
| `minCalls`   | `listSlowOperations`                                | Integer, 1 to 1000000. Default `minCallsDefault`                      |

An unknown property on a parameter object is refused (`database.invalid_query`): a caller that
passes `where`, `schema` or `query` learns at once that no such parameter exists. A parameter is
validated by type and value before anything is sent; a string is never coerced to a number.

### 10.4 Result Shapes

```typescript
/** What every server read returns. */
export type AdminReadEnvelope<T> = {
  connection: string
  engine: DatabaseEngine
  /** When the read finished, ISO 8601, by the application's clock. */
  readAt: string
  /** How long the read took, in milliseconds. */
  durationMs: number
} & (
  | { status: 'ok'; data: T }
  | { status: 'not_supported' }
  | { status: 'not_available'; reason: AdminUnavailableReason; remedy: string | null }
)

export interface DatasetListResult {
  items: readonly DatasetStats[]
  /** The limit that was applied. */
  limit: number
  /** True when more datasets exist than were returned. */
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
  /** The server's version as it reports it, or `null` when unreachable. */
  serverVersion: string | null
}
```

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
   sets `isTruncated`.
4. **Text cap**, again: whatever the adapter returned, a text longer than `statementTextMaxLength`
   is cut at the cap without splitting a surrogate pair and `isTextTruncated` is set. An adapter
   defect therefore cannot exceed the bound.
5. **Sensitive-pattern withholding** of operation text (§13.4).
6. **Client-address masking** and regrouping (§13.5).
7. **Error translation**: a `DatabaseException` the adapter raised (`database.not_ready`,
   `database.admin_busy`) passes through; an outage becomes `database.unavailable`; the server's
   time limit becomes `database.read_timeout`; anything else becomes `database.admin_read_failed`
   with the original on `cause` and nothing of it in the response.
8. **Counting** the read on `bymax_database_admin_reads_total`.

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
   `SELECT`, `BEGIN TRANSACTION READ ONLY`, `COMMIT` or `ROLLBACK` and contain none of a denylist of
   writing or signalling keywords and functions (`INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `VACUUM`,
   `ANALYZE`, `REINDEX`, `ALTER`, `CREATE`, `DROP`, `GRANT`, `REVOKE`, `COPY`, `CALL`, `DO`,
   `pg_stat_statements_reset`, `pg_stat_reset`, `pg_cancel_backend`, `pg_terminate_backend`,
   `pg_reload_conf`, `set_config` with a third argument other than `true`).
2. **The transaction is read-only on the server** (§11.1), so a statement that slipped past the gate
   is refused by PostgreSQL itself with `25006`.
3. **An end-to-end suite runs the whole admin API as a role that cannot write** (§18.4).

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

### 11.1 The Read Envelope

Every admin read runs on one connection of the admin pool as:

```sql
BEGIN TRANSACTION READ ONLY;

SELECT set_config('statement_timeout', $1, true),
       set_config('lock_timeout', $2, true),
       set_config('idle_in_transaction_session_timeout', $3, true);

-- the read itself

COMMIT;
```

- `$1` is `readTimeoutMs` as text; `$2` is the smaller of `readTimeoutMs` and 1000; `$3` is
  `readTimeoutMs + deadlineGraceMs`.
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
SELECT current_database() AS store,
       pg_database_size(current_database())::text AS total_bytes;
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
       pg_total_relation_size(s.relid)::text AS total_bytes,
       pg_table_size(s.relid)::text AS data_bytes,
       pg_indexes_size(s.relid)::text AS index_bytes,
       s.n_live_tup::text AS record_estimate
  FROM pg_catalog.pg_stat_user_tables AS s
 WHERE pg_total_relation_size(s.relid) IS NOT NULL
 ORDER BY pg_total_relation_size(s.relid) DESC, s.schemaname, s.relname
 LIMIT $1;
```

```sql
-- sortBy = 'record_estimate'
SELECT s.schemaname AS namespace,
       s.relname AS name,
       pg_total_relation_size(s.relid)::text AS total_bytes,
       pg_table_size(s.relid)::text AS data_bytes,
       pg_indexes_size(s.relid)::text AS index_bytes,
       s.n_live_tup::text AS record_estimate
  FROM pg_catalog.pg_stat_user_tables AS s
 WHERE pg_total_relation_size(s.relid) IS NOT NULL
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

### 11.4 Sessions

By state:

```sql
SELECT a.state AS state,
       count(*)::text AS sessions,
       count(*) FILTER (WHERE a.wait_event_type = 'Lock')::text AS waiting_on_lock
  FROM pg_catalog.pg_stat_activity AS a
 WHERE a.datname = current_database()
   AND a.backend_type = 'client backend'
 GROUP BY a.state;
```

The ceiling:

```sql
SELECT current_setting('max_connections') AS session_limit;
```

By client, with `$1` = `clientLimit` (skipped entirely when `clientLimit` is `0`):

```sql
SELECT host(a.client_addr) AS address,
       count(*)::text AS sessions
  FROM pg_catalog.pg_stat_activity AS a
 WHERE a.datname = current_database()
   AND a.backend_type = 'client backend'
   AND a.client_addr IS NOT NULL
 GROUP BY a.client_addr
 ORDER BY count(*) DESC, host(a.client_addr)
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

- The read counts client backends of this database only. Background workers and sessions of other
  databases are not the application's and are not counted.
- The library's own admin session is counted (it is a client backend); it is `active` while it runs
  this read.
- `client_addr` is null for a Unix-socket session; those are not listed under `byClient`.
- The `query` column of `pg_stat_activity` is **never selected**. It holds the last statement of
  each session with its literal values, not a normalised text.
- A role without the privileges of `pg_read_all_stats` sees other roles' rows with "many columns …
  null", `state` among them; those sessions are counted under `unknown`. The read still answers:
  the total is right and the split is honest about what it could not see.
- `max_connections` is the server's ceiling for all databases and roles together, and it is
  reported as such in the JSDoc of `limit`.

### 11.5 Slow Operations

**Step 1 — is the extension installed, and where.**

```sql
SELECT e.extversion AS version,
       quote_ident(n.nspname) AS quoted_schema,
       pg_catalog.pg_has_role(current_user, 'pg_read_all_stats', 'USAGE') AS can_read_all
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

`pg_has_role(..., 'USAGE')` tells "whether the privileges of the role are immediately available
without doing `SET ROLE`". A superuser satisfies it.

**Step 2 — the read.** Three constants, one per sort key, each with the placeholder `{schema}`
replaced by the quoted schema of step 1. `$1` is `limit + 1`, `$2` is `minCalls`, `$3` is
`statementTextMaxLength + 1`.

```sql
-- sortBy = 'total_time'
SELECT s.queryid::text AS id,
       left(min(s.query), $3) AS text,
       sum(s.calls)::text AS calls,
       sum(s.total_exec_time) AS total_time_ms,
       sum(s.total_exec_time) / sum(s.calls) AS mean_time_ms,
       sum(s.rows)::text AS records
  FROM {schema}.pg_stat_statements AS s
 WHERE s.dbid = (SELECT d.datid
                   FROM pg_catalog.pg_stat_database AS d
                  WHERE d.datname = current_database())
   AND s.queryid IS NOT NULL
 GROUP BY s.queryid
HAVING sum(s.calls) >= $2
 ORDER BY sum(s.total_exec_time) DESC, s.queryid
 LIMIT $1;
```

The other two differ only in `ORDER BY`: `sum(s.total_exec_time) / sum(s.calls) DESC, s.queryid` for
`mean_time`, and `sum(s.calls) DESC, s.queryid` for `calls`.

- `pg_stat_statements` has one row per (`userid`, `dbid`, `toplevel`, `queryid`). The read groups by
  `queryid`, so the same statement run by two roles is one row with the times added.
- `query` is the **normalised** text: "the constant is replaced by a parameter symbol, such as `$1`".
- `total_exec_time` and `mean_exec_time` are in milliseconds. The mean is recomputed from the sums
  because a mean of means would weigh every role equally.
- Only this database's statements are read (`dbid`). A monitoring role can see every database's; an
  operator of one application is shown that application's.
- `left(text, n)` counts characters; the service applies the UTF-16 cap again (§10.5).
- A text of exactly `<insufficient privilege>` is what the extension returns for another role's
  statement when the reader lacks `pg_read_all_stats` (read in the extension's source, not in its
  documentation — §25.3). It is returned as `text: null`, `textWithheldReason: 'server_withheld'`.
  With `can_read_all` false and every row withheld, the outcome is `not_available`, reason
  `insufficient_privilege`, instead of a list of rows with no text.
- `query` may be `NULL`: the extension "may choose to discard the query texts" when its text file
  grows too large. That is `text: null`, `textWithheldReason: 'not_recorded'`.
- `target` is `null`: the extension does not attribute a statement to a table.

**Step 3 — since when.** (Columns present in every supported version.)

```sql
SELECT i.stats_reset AS since, i.dealloc::text AS evictions
  FROM {schema}.pg_stat_statements_info AS i;
```

**Failure mapping for this read.**

| The server answers                                                            | Outcome                                    |
| ----------------------------------------------------------------------------- | ------------------------------------------ |
| No row in step 1                                                              | `not_available` / `source_not_installed`   |
| SQLSTATE `55000` from the view (installed, not in `shared_preload_libraries`) | `not_available` / `source_not_loaded`      |
| SQLSTATE `42501` (the role may not read the view)                             | `not_available` / `insufficient_privilege` |
| Every row's text withheld and `can_read_all` false                            | `not_available` / `insufficient_privilege` |
| SQLSTATE `57014`                                                              | rejects → `database.read_timeout`          |
| Rows                                                                          | `ok`                                       |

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
 WHERE d.datname = current_database();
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
 WHERE d.datname = current_database();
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
SELECT current_setting('server_version') AS version,
       current_setting('server_version_num') AS version_number,
       pg_is_in_recovery() AS is_in_recovery,
       pg_postmaster_start_time() AS started_at;
```

```typescript
export interface PostgresServerSection {
  /** `server_version`, e.g. '18.1'. */
  version: string
  /** `server_version_num`, e.g. 180001. */
  versionNumber: number
  /** True on a standby (a read replica); false on a primary. */
  isInRecovery: boolean
  /** When the server process started, ISO 8601. */
  startedAt: string
}
```

No section returns a host name, an address, a data directory, a configuration file path or a
setting's value beyond the two version settings.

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
`connection` (a registered name), `engine`, `reason` (a closed set), `option` (an option path),
`rule` (a fixed sentence), `parameter`, `limit`, `maxLimit`, `section` (an id the caller sent),
`expected` and `received` (contract versions). It never carries a connection string, a host, a port,
a user name, a database name, statement text, a server message or any part of the original error.
The original error is on `cause`, which a logger reads and the serializer does not write.

### 12.2 Code Table

| Code                            | HTTP | When                                                                                                                                               |
| ------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `database.invalid_options`      | 500  | An option of the module, of an adapter or of the admin module is malformed (refused at registration); `details.option` names the path              |
| `database.adapter_incompatible` | 500  | An adapter's `contractVersion` is not the core's                                                                                                   |
| `database.driver_missing`       | 500  | The driver peer of the chosen adapter is not installed; `details.engine` names the engine                                                          |
| `database.connection_not_found` | 404  | No connection is registered under the given name (or none is named `default` and no name was given)                                                |
| `database.not_ready`            | 503  | A handle, a ping or a read was requested before the connection was opened or after shutdown began (`reason: 'not_open'` or `'closed'`)             |
| `database.unavailable`          | 503  | The database could not be reached or did not answer: `details.reason` is one of `DATABASE_OUTAGE_REASONS` (§6.2); the original error is on `cause` |
| `database.invalid_query`        | 400  | A parameter failed validation: in `./admin` (type, range, unknown property, a sort key the engine does not support) and for `ping`'s `timeoutMs`   |
| `database.limit_exceeded`       | 400  | `./admin`: `limit` is above `maxLimit`; `details` carries both                                                                                     |
| `database.unknown_section`      | 404  | `./admin`: the connection's adapter declares no section with that id                                                                               |
| `database.read_timeout`         | 503  | `./admin`: the read reached its server-side time limit or its client deadline                                                                      |
| `database.admin_busy`           | 503  | `./admin`: no connection of the admin pool became free within the read's time limit                                                                |
| `database.admin_read_failed`    | 500  | `./admin`: the read failed for a cause that is neither an outage nor a timeout (a defect, or a value out of the safe integer range)                |
| `database.shutdown_timeout`     | 500  | Closing the pools exceeded `shutdownTimeoutMs`; handled internally by destroying the connections, reported through `events.onEvent`, never thrown  |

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

| Party                         | Trusted with                                                                 | Not trusted with                                           |
| ----------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| The application's own process | The credentials, the native handle, the original error on `cause` and events | —                                                          |
| An adapter                    | Everything the process is (it runs in it)                                    | Enforcing the admin bounds alone: the core re-applies them |
| A caller of `./admin`         | Typed parameters within the bounds                                           | Statement text, identifiers, hosts, unbounded reads        |
| A reader of an admin response | Aggregated figures, capped normalised text, masked addresses                 | Credentials, hosts, literal values, full addresses         |
| A reader of an error response | A code, a connection name, a reason from a closed set                        | Anything the driver or the server said                     |
| The database server           | Returning rows                                                               | Choosing identifiers that reach statement text unquoted    |

### 13.2 Threats and Mitigations

| #   | Threat                                                                                     | Mitigation                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | **SQL injection through an admin parameter**                                               | No parameter is text that reaches a statement. Statements are constants; values are bind parameters; sort keys select among constants (§11)                                                 |
| T2  | **A caller runs arbitrary SQL**                                                            | No method accepts SQL, a filter, a command or an identifier. An unknown property on a parameter object is refused                                                                           |
| T3  | **Credential disclosure** (connection string, password, host) in a response, log or metric | `details` allowlist (§12.1); `describe()` has no field for them; labels are closed sets; a test asserts that a sentinel password planted in the options appears in no output of the library |
| T4  | **Statement text leaks literal values**                                                    | Only the extension's normalised text is read; `pg_stat_activity.query` is never selected; text is capped; sensitive patterns are withheld (§13.4)                                           |
| T5  | **The dashboard starves the application of connections**                                   | A separate admin pool with its own budget; reader methods cannot use the application pool (§2.4)                                                                                            |
| T6  | **A slow statistics read holds a connection or loads the server**                          | Server-side `statement_timeout` per read, a client deadline, and destruction of the connection past it (§11.1)                                                                              |
| T7  | **The admin surface is used to change the database**                                       | Read-only transaction, a build gate over every statement, and a role that cannot write (§10.7, §17.1)                                                                                       |
| T8  | **The admin role reads application data**                                                  | The recommended role has `pg_monitor` and `CONNECT`, no `SELECT` on application tables; the library's statements touch statistics views and size functions only                             |
| T9  | **Client addresses of end users or of infrastructure are disclosed**                       | Masking in the core before anything leaves the service (§13.5); `clientLimit: 0` removes the field                                                                                          |
| T10 | **An unauthenticated caller reaches the reads**                                            | Out of the library's hands by design: it ships no route. The README and §24.4 show the controller behind a guard, and "does not authenticate" is in "What it does NOT do"                   |
| T11 | **A hostile schema name reaches statement text** (the schema of `pg_stat_statements`)      | The name is quoted by the server's `quote_ident` and must also match a strict pattern, else the read is refused (§11.5)                                                                     |
| T12 | **Error messages aid reconnaissance**                                                      | A response never carries a server message; the outage reason is one of eight words                                                                                                          |
| T13 | **Metric cardinality explosion**                                                           | Connection names are validated and at most eight; every other label is a closed set (§9.2)                                                                                                  |
| T14 | **A tenant sees platform-wide statistics**                                                 | The reads are platform-wide by nature and documented as operator-only (§13.6)                                                                                                               |
| T15 | **A third-party adapter breaks a guarantee**                                               | The core re-applies the row limit, the text cap, the masking and the deadline to whatever an adapter returns (§10.5); the conformance kit checks the rest                                   |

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
dashboard can show it.

### 13.4 Statement Text

What is returned is the **normalised** text of `pg_stat_statements`, in which constants are replaced
by parameter symbols. Three residual risks are handled:

1. **Length.** Capped at `statementTextMaxLength` (default 1000 UTF-16 units), on the server and
   again in the service.
2. **Statements whose text is the secret.** A utility statement such as `ALTER ROLE … PASSWORD '…'`
   is recorded when `pg_stat_statements.track_utility` is on (its default), and whether its
   constants are normalised depends on the server version. The service therefore withholds the text
   of any operation whose text matches, case-insensitively, one of a fixed list of words:
   `password`, `passwd`, `secret`, `token`, `credential`, `authorization`, `private key`,
   `api key`, `apikey`. Such a row keeps its figures and returns `text: null`,
   `textWithheldReason: 'sensitive_pattern'`. A false positive hides the text of a harmless query on
   a `password_resets` table; the figures stay visible, and that is the right side to err on
   (**DECISION**, §25.1, Q8).
3. **Literals the application wrote into its SQL.** A value concatenated into a statement instead of
   bound is, to the server, part of the statement's shape only if it is not a constant; a constant
   is normalised. A value placed in a comment or an identifier is not. This is the application's
   defect and is stated as out of scope in `SECURITY.md`.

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
`203.0.113.48` are one entry of 2. The adapter returned the `clientLimit` raw addresses with the
most sessions, so the list has at most `clientLimit` entries and an entry counts those addresses
only: for a network that holds more of them it is a floor, not the network's total (§25.1, Q16).
Parsing uses `node:net` (`isIPv4`, `isIPv6`); no dependency is added.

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

| Case                                                 | Behaviour                                                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `pg_stat_statements` not created in the database     | Boot succeeds. `listSlowOperations` resolves `not_available` / `source_not_installed`, remedy `postgres.create_extension` |
| Created, but not in `shared_preload_libraries`       | `not_available` / `source_not_loaded`, remedy `postgres.preload_library`                                                  |
| Loaded, role lacks `pg_read_all_stats`               | `not_available` / `insufficient_privilege`, remedy `postgres.grant_pg_monitor`                                            |
| Loaded, `pg_stat_statements.track = none`            | `ok` with no items (§11.5)                                                                                                |
| Loaded and readable, no statement reached `minCalls` | `ok` with no items                                                                                                        |
| Any of the above                                     | Every other read is unaffected; `describeConfig()` reports the state; nothing throws at boot                              |

### 14.2 Insufficient Privilege

| Case                                                           | Behaviour                                                                                                                                                                    |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Role without `pg_read_all_stats` reads sessions                | `ok`; other roles' sessions are counted under `unknown`; `byClient` lists only what was visible                                                                              |
| Role without `CONNECT` and without `pg_read_all_stats`         | Cannot connect at all: `database.unavailable` is **not** used (an authentication or permission failure is not an outage); the read rejects with `database.admin_read_failed` |
| Role may not read `pg_stat_user_tables` rows of a schema       | Those tables are absent from the list; the list does not claim to be complete (`isTruncated` speaks only of the limit)                                                       |
| SQLSTATE `42501` on any common read other than slow operations | `not_available` / `insufficient_privilege`                                                                                                                                   |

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
- `pg_stat_activity.state` gained the value `starting` in a recent version; an unknown value maps to
  `other`, so a value added by a future version cannot break the read.
- A server older than 15 is not refused at boot (the pool works on any server `pg` supports). The
  admin reads are unproven there; `postgres.server` reports the version and the README states the
  supported range.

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
  and `null` when it is absent and the decision is left to the connection string, which the adapter
  does not parse for it.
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

| Case                                                          | Behaviour                                                                |
| ------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `limit: '10'` (a string)                                      | `database.invalid_query`; no coercion                                    |
| `limit: 10.5`, `0`, `-1`, `NaN`, `Infinity`                   | `database.invalid_query`                                                 |
| `limit` above `maxLimit`                                      | `database.limit_exceeded`; never clamped silently                        |
| A `sortBy` outside the engine's keys                          | `database.invalid_query`                                                 |
| An extra property (`{ limit: 5, where: '1=1' }`)              | `database.invalid_query`                                                 |
| A section id with a path, a quote or a semicolon              | `database.unknown_section`; the id is compared, never interpreted        |
| The caller's `signal` is already aborted                      | The read rejects before a connection is taken                            |
| The caller's `signal` aborts mid-read                         | The connection is destroyed, the read rejects with the abort             |
| Two reads at once on one connection name, `maxConnections: 2` | Both run                                                                 |
| A third at the same time                                      | Waits for a connection up to `readTimeoutMs`, then `database.admin_busy` |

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

| Field             | PostgreSQL                             | MongoDB                                                                                                   | MySQL                                                                                                     |
| ----------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Facility          | `pg_stat_user_tables` + size functions | `listCollections`, then the `$collStats` stage (`storageStats`) per collection                            | `information_schema.TABLES` where `TABLE_TYPE = 'BASE TABLE'`                                             |
| `kind`            | `table`                                | `collection`                                                                                              | `table`                                                                                                   |
| `namespace`       | The schema                             | `null` (collections are not grouped below the database)                                                   | `null` (the schema **is** the store)                                                                      |
| `totalBytes`      | `pg_total_relation_size`               | `storageStats.totalSize`                                                                                  | `DATA_LENGTH + INDEX_LENGTH`                                                                              |
| `dataBytes`       | `pg_table_size`                        | `storageStats.storageSize`                                                                                | `DATA_LENGTH`                                                                                             |
| `indexBytes`      | `pg_indexes_size`                      | `storageStats.totalIndexSize`                                                                             | `INDEX_LENGTH`                                                                                            |
| `recordEstimate`  | `n_live_tup` (an estimate)             | `storageStats.count` (from metadata; can be inaccurate after an unclean shutdown or on a sharded cluster) | `TABLE_ROWS` (for InnoDB "an approximation, and may vary from the actual value by as much as 40% to 50%") |
| Sorting and limit | In the statement                       | **Not in one command**: `$collStats` must be the first stage and reads one collection                     | In the statement                                                                                          |

Consequences for the contract:

- `recordEstimate` is named an estimate because it is one in all three engines, for three different
  reasons.
- MongoDB has no single bounded "top N collections by size" command. Its adapter must list the
  collections and read `$collStats` for each, which is a read whose cost grows with the number of
  collections. The contract therefore lets an adapter bound the **scan** and say so: the MongoDB
  adapter would examine at most a fixed number of collections (a constant of the adapter) and, when
  the store has more, resolve `ok` with the items it ranked and `isTruncated: true`. This is
  recorded as an open design point for that adapter (§25.1, Q10), and it is why the reader returns a
  list and a truncation flag instead of a "complete ranking".
- `datasetNamespaceKind` exists because the grouping level differs: a schema inside a database in
  PostgreSQL, nothing in MongoDB, and in MySQL the schema is the store itself.
- The deprecated `collStats` **command** (deprecated since MongoDB 6.2) must not be used; the
  `$collStats` stage is its replacement.

**Sessions.**

| Field                 | PostgreSQL                    | MongoDB                                                                     | MySQL                                                                          |
| --------------------- | ----------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Facility              | `pg_stat_activity`            | `serverStatus().connections`; the `$currentOp` stage for detail             | `performance_schema.processlist`; status variables                             |
| `total`               | Rows for this database        | `connections.current` (the whole server, not one database)                  | Rows of the processlist for this schema, or `Threads_connected` for the server |
| `limit`               | `max_connections`             | `connections.current + connections.available`                               | `max_connections` (default 151)                                                |
| `active`              | `state` `active`              | `connections.active`                                                        | `COMMAND` other than `Sleep`; `Threads_running`                                |
| `idle`                | `state` `idle`                | `current - active`                                                          | `COMMAND` `Sleep`                                                              |
| `idle_in_transaction` | `state` `idle in transaction` | Not reported by `serverStatus`. **Not in `sessionStates`** for this adapter | Not a processlist state. **Not in `sessionStates`** for this adapter           |
| `waitingOnLock`       | `wait_event_type = 'Lock'`    | `$currentOp` with `waitingForLock: true` (needs the `inprog` privilege)     | `null` in the first design (the lock tables are a separate read)               |
| `byClient`            | `client_addr`                 | `$currentOp` field `client` (address and port)                              | `HOST` of the processlist (visible for other accounts only with `PROCESS`)     |
| Scope caveat          | One database                  | The whole `mongod`, not one database                                        | The whole server unless filtered by `DB`                                       |

Consequences for the contract:

- `sessionStates` is a capability, and `idle_in_transaction` is not a universal state. An engine
  reports the states it can tell apart and no others; a state it cannot see is absent, never zero.
- `SessionsByState.total` is the sessions the read could attribute to this store, or of the whole
  server when the engine cannot attribute them. MongoDB's is the whole server.
- `INFORMATION_SCHEMA.PROCESSLIST` is deprecated in MySQL; the adapter must use
  `performance_schema.processlist`.

**Slow operations.**

| Aspect             | PostgreSQL                                       | MongoDB                                                                                        | MySQL                                                                                                       |
| ------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Source             | `pg_stat_statements` (extension)                 | The database profiler (`system.profile`); `$currentOp` for operations still running            | `performance_schema.events_statements_summary_by_digest`                                                    |
| `isAggregated`     | `true`                                           | `false`: one document per operation that crossed `slowms`                                      | `true`                                                                                                      |
| `id`               | `queryid`                                        | `queryShapeHash` (8.0 and later) or `planCacheShapeHash`                                       | `DIGEST`                                                                                                    |
| `text`             | `query`, constants replaced by `$n`              | `command`, a document **with its literal values**                                              | `DIGEST_TEXT`, literals replaced by `?`                                                                     |
| `calls`            | `calls`                                          | `1` per document                                                                               | `COUNT_STAR`                                                                                                |
| `totalTimeMs`      | `total_exec_time` (ms)                           | `millis`                                                                                       | `SUM_TIMER_WAIT`, in picoseconds, divided by 10⁹                                                            |
| `meanTimeMs`       | computed                                         | `millis`                                                                                       | `AVG_TIMER_WAIT` / 10⁹                                                                                      |
| `records`          | `rows`                                           | `nreturned`                                                                                    | `SUM_ROWS_SENT` (**UNVERIFIED** on the summary table's own page; the page gives the generic `SUM_xxx` rule) |
| `target`           | `null`                                           | `ns` (database and collection)                                                                 | `SCHEMA_NAME`                                                                                               |
| `since`            | `pg_stat_statements_info.stats_reset`            | The oldest `ts` still in the capped collection                                                 | `FIRST_SEEN` of the oldest row; a truncate resets it                                                        |
| `evictions`        | `pg_stat_statements_info.dealloc`                | `null` (a capped collection overwrites silently)                                               | The status variable `Performance_schema_digest_lost`                                                        |
| Sort keys          | `total_time`, `mean_time`, `calls`               | `total_time` only (each row is one execution)                                                  | `total_time`, `mean_time`, `calls`                                                                          |
| Text length limit  | None in the source; capped by the library        | The document's size; capped by the library                                                     | `max_digest_length` (1024 bytes by default); a longer text ends in `...`                                    |
| Server setup       | Preload the library, restart, `CREATE EXTENSION` | Enable the profiler per database at run time (level 1); it is **off by default**               | None: the Performance Schema and the `statements_digest` consumer are on by default                         |
| Cost               | Shared memory and a small per-statement overhead | "The database profiler can degrade MongoDB performance"; a 1 MB capped collection per database | The Performance Schema's own overhead                                                                       |
| Not available when | Not installed / not loaded / no privilege        | Profiling level 0; the server is a `mongos` (profiling cannot be enabled there)                | `performance_schema` is `OFF` (needs a restart to enable)                                                   |

Consequences for the contract:

- `isAggregated` exists because MongoDB's profiler is a log of individual operations, not a table of
  shapes. `calls` is `1` there and only `total_time` sorts meaningfully, which is why sort keys are a
  capability.
- **MongoDB's `command` carries literal values.** It is not normalised by the server. A MongoDB
  adapter must not return it as `text`. The rule that falls out, and that §16.4 makes general: an
  adapter returns operation text only when the **server** normalised it; otherwise it returns a
  shape the adapter derives (the operation type, the collection and the names of the top-level
  filter keys, never a value), or `text: null` with `textWithheldReason: 'not_recorded'`.
- `$queryStats` would be the aggregated, normalised MongoDB source. Its documentation states it is
  enabled on Atlas M10 and larger and is "unsupported and … not guaranteed to be stable"; it is
  noted as a future alternative source and not designed for.
- `AdminUnavailableReason` has `source_disabled` because of MongoDB (the profiler is present and
  switched off at run time), and `source_not_loaded` because of PostgreSQL (present, needs a
  restart). One engine alone would have produced one of the two.
- Times arrive in milliseconds, in milliseconds per document, and in picoseconds. The neutral unit
  is milliseconds as a `number`, converted by the adapter.

### 15.5 Engine-specific Sections

| Engine     | Section id                   | Reports                                                             | Facility                                                                                                                                                            |
| ---------- | ---------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL | `postgres.vacuum`            | Dead rows and vacuum history per table                              | `pg_stat_user_tables` (§11.6)                                                                                                                                       |
| PostgreSQL | `postgres.buffer_cache`      | Shared-buffer hit ratio                                             | `pg_stat_database.blks_hit`, `blks_read`                                                                                                                            |
| PostgreSQL | `postgres.database_activity` | Commits, rollbacks, deadlocks, temporary files                      | `pg_stat_database`                                                                                                                                                  |
| PostgreSQL | `postgres.server`            | Version, recovery state, start time                                 | `current_setting`, `pg_is_in_recovery()`, `pg_postmaster_start_time()`                                                                                              |
| MongoDB    | `mongodb.wiredtiger_cache`   | Bytes in the cache, the configured maximum, dirty bytes             | `serverStatus().wiredTiger.cache`: `bytes currently in the cache`, `maximum bytes configured`, `tracked dirty bytes in the cache`                                   |
| MongoDB    | `mongodb.replica_set`        | The set's name, this member's state, each member's state and health | `replSetGetStatus`: `set`, `myState`, `members[].stateStr`, `members[].health`, `members[].optimeDate`; `not_available` / `not_a_member` on a standalone            |
| MongoDB    | `mongodb.server`             | Version and uptime                                                  | `serverStatus()`                                                                                                                                                    |
| MySQL      | `mysql.innodb_buffer_pool`   | Logical reads, reads that went to disk, the hit ratio, pages        | `performance_schema.global_status`: `Innodb_buffer_pool_read_requests`, `Innodb_buffer_pool_reads`, `Innodb_buffer_pool_pages_total`, `_pages_free`, `_pages_dirty` |
| MySQL      | `mysql.replication`          | The state of the connection to the source and of the applier        | `performance_schema.replication_connection_status`, `replication_applier_status`                                                                                    |
| MySQL      | `mysql.server`               | Version and uptime                                                  | Status and system variables                                                                                                                                         |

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
| Client deadline         | Destroy the connection                                  | Abort the operation                                                         | Destroy the connection                                                                                             |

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
8. `isAggregated` was added, and the rule that text is returned only when the server normalised it.
9. `source_disabled` and `not_a_member` joined the unavailable reasons.
10. Engine internals (vacuum, cache, replication) moved out of the common model into sections.
11. An adapter refuses a neutral option it cannot honour.

No member of the contract remains that only PostgreSQL can implement. Two points stay open for the
adapters themselves: bounding MongoDB's per-collection statistics (Q10) and deriving MySQL's
`waiting` count from events.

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
   Match exactly (a code, a class, a name, a whole message), never by substring. Return `null` for
   authentication, permission and "no such database".
8. **Declare capabilities honestly.** A read the engine cannot answer is `false` in `commonReads`; a
   figure it does not report is `false` in `datasetFigures`; a state it cannot tell apart is absent
   from `sessionStates`.
9. **Implement `IDatabaseAdminReader`** on the admin pool: a row limit and the server-side time
   limit on every read, the `signal` honoured, every statement or command a module-level constant.
10. **Return operation text only if the server normalised it** (§15.4). Otherwise return a derived
    shape with no value in it, or `null`.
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
application's unit tests use in place of a database.

**The cases.** Each is one assertion about the contract.

| Group        | Case                                                                                                                                                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lifecycle    | `handle()` before `open` rejects with `database.not_ready`                                                                                                                                                                    |
| Lifecycle    | `open` opens no socket: the server reports no new session until the first use                                                                                                                                                 |
| Lifecycle    | `close` with connections idle is graceful and leaves no session on the server                                                                                                                                                 |
| Lifecycle    | `close` with a connection held past the deadline destroys it, resolves, and reports the count                                                                                                                                 |
| Lifecycle    | `close` twice returns the same result; `close` on an adapter never opened resolves                                                                                                                                            |
| Lifecycle    | Every read after `close` rejects with `database.not_ready`                                                                                                                                                                    |
| Pool         | `poolSnapshot()` satisfies `open === inUse + idle` at rest, while holding a connection, and after releasing it                                                                                                                |
| Pool         | `limit` equals the configured budget; `open` never exceeds it under 4 × `max` concurrent callers                                                                                                                              |
| Pool         | With every connection held, one more caller is refused after `acquireTimeoutMs` and the error classifies as `pool_exhausted`                                                                                                  |
| Pool         | The observer receives one `acquire` per checkout with a finite, non-negative duration, and `timeout` for the refused caller                                                                                                   |
| Pool         | A non-default value of an unsupported neutral option is refused by the factory                                                                                                                                                |
| Outage       | `classifyError` returns `null` and does not throw for `null`, `undefined`, a string, a number, `{}`, a frozen object, an object with a throwing getter and a Proxy that throws on every trap                                  |
| Outage       | Pinging an unreachable address rejects with an error that classifies as `unreachable` or `timeout`                                                                                                                            |
| Outage       | Stopping the server during a held connection makes its next use reject with a classified reason                                                                                                                               |
| Outage       | Stopping the server with idle connections raises no unhandled error and reports `idle_error`                                                                                                                                  |
| Outage       | A syntax or permission error from the server classifies as `null`                                                                                                                                                             |
| Outage       | After the server starts again, a ping succeeds on the same adapter without reopening it                                                                                                                                       |
| Capabilities | `describeCapabilities()` is callable before `open`, returns the same value twice, and every section id is prefixed by the engine name                                                                                         |
| Admin budget | With every application connection held, every supported read still resolves                                                                                                                                                   |
| Admin budget | No read changes the application pool's `inUse`                                                                                                                                                                                |
| Admin budget | The admin pool never opens more than `admin.maxConnections` sessions under concurrent reads                                                                                                                                   |
| Admin reads  | Each read whose capability is `true` resolves `ok` with a value of the declared shape; each whose capability is `false` resolves `not_supported`                                                                              |
| Admin reads  | `readDatasets({ limit: n })` returns at most `n + 1` items; the seeded dataset is present; no figure is negative; an unsupported figure is `null` and never `0`                                                               |
| Admin reads  | `readDatasets` returns the same order on two consecutive reads of an unchanged store                                                                                                                                          |
| Admin reads  | `readSessions` reports at least the session the read itself uses, and only states listed in `sessionStates`                                                                                                                   |
| Admin reads  | `readSlowOperations` after `runRecordedOperation` contains an item for it when the source is available; the item's text does not contain the marker value passed as a parameter                                               |
| Admin reads  | No returned text is longer than `textMaxLength + 1` units                                                                                                                                                                     |
| Admin reads  | A read with `timeoutMs` shorter than the read can take rejects, and the connection it used is not returned to the pool in an unknown state (the next read succeeds)                                                           |
| Admin reads  | A read whose `signal` is already aborted rejects without opening a session                                                                                                                                                    |
| Read-only    | Under an account that cannot write, every supported read still resolves `ok`                                                                                                                                                  |
| Read-only    | After the whole reader has run, the store's contents and the server's statistics-reset time are unchanged                                                                                                                     |
| Secrets      | None of `harness.secrets` appears in `describe()`, in `describeCapabilities()`, in any read's result, in any section, in the message or `details` of any rejection, or in any event payload other than the raw `error` object |
| Sections     | Every declared section resolves `ok` or `not_available` with a reason; none rejects on a healthy server                                                                                                                       |

A case that an adapter cannot pass is not skipped: the adapter is not conformant until the contract
or the adapter changes.

### 16.3 What Else an Adapter Owes

Beyond the kit, which checks the contract, an adapter in this package owes the family's gates on its
own source: 100% coverage, 100% mutation score, the read-only and static-statement build gates
extended to its statements, and an end-to-end suite for what is specific to the engine (each
`not_available` reason produced for real, each section against known data).

### 16.4 What an Adapter May Not Do

§6.7 states the rules. Their reasons, for a reviewer:

| Rule                                           | Why                                                                                                                    |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| No free-form query parameter                   | Any text that reaches a statement is an injection surface, and the admin role can read statistics about every tenant   |
| No connection string in any output             | It is a credential. A host alone is reconnaissance                                                                     |
| No unbounded read                              | The reads run against production during incidents, which is when an unbounded read hurts most                          |
| No write, no signal                            | A dashboard that can cancel a session or reset statistics is an operator console and needs its own authorization model |
| No reader on the application pool              | It would let a dashboard starve request handling                                                                       |
| No fabricated value                            | `0` dead rows and "we could not read dead rows" lead to opposite decisions                                             |
| No private driver field                        | It breaks silently on a driver upgrade and turns into a fabricated value                                               |
| No operation text the server did not normalise | Un-normalised text carries the application's data                                                                      |
| No section that repeats a common read          | Two names for one figure will drift                                                                                    |
| No raw address or text in a section            | The core masks and caps two known fields; a third place would escape both                                              |
| No setup performed by the adapter              | Creating an extension or enabling a profiler changes the server, and its cost is the operator's decision               |
| No environment read, no logger                 | The application supplies configuration and decides the logging stack                                                   |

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
- Grant nothing on the application's schemas.
- The connection limit caps what a misconfigured dashboard can open; keep it at or above
  `admin.maxConnections` times the number of application instances.
- Pass the role's credentials in `admin` (§7.2).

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

| Setting                             | Default | Effect                                                                                                                             |
| ----------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `pg_stat_statements.max`            | `5000`  | Distinct statements tracked; the least-executed are dropped beyond it (counted in `evictions`)                                     |
| `pg_stat_statements.track`          | `top`   | `top`, `all` or `none`. With `none` the view is empty                                                                              |
| `pg_stat_statements.track_utility`  | `on`    | Whether utility commands are tracked. Turning it `off` keeps statements such as `ALTER ROLE … PASSWORD` out of the view altogether |
| `pg_stat_statements.track_planning` | `off`   | Planning time; not used by this library                                                                                            |
| `pg_stat_statements.save`           | `on`    | Whether statistics survive a restart                                                                                               |

The module uses shared memory "whenever the module is loaded, even if `pg_stat_statements.track` is
set to `none`".

### 17.3 Timeouts

Do not set `statement_timeout` in `postgresql.conf`: the documentation advises against it "because
it would affect all sessions". The library sets it per admin read, inside the read's transaction.
For the application pool use `statementTimeoutMs`, or set it on the application's role.

### 17.4 Remedy Codes

`not_available` carries a `remedy` code. A dashboard maps each to its own instructions; the README
carries the English text.

| Remedy code                 | Meaning                                                                      |
| --------------------------- | ---------------------------------------------------------------------------- |
| `postgres.create_extension` | Run `CREATE EXTENSION pg_stat_statements` in this database (§17.2, step 3)   |
| `postgres.preload_library`  | Add the library to `shared_preload_libraries` and restart (§17.2, steps 1–2) |
| `postgres.grant_pg_monitor` | Grant `pg_monitor` to the admin role (§17.1)                                 |

---

## 18. Testing Strategy and Quality Gates

### 18.1 Gates

| Gate                     | Rule                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Coverage                 | 100% statements, branches, functions and lines. No per-directory tier, no exclusion                                                          |
| Mutation                 | Stryker, `break: 100`, `ignoreStatic: false`. A mutant no test can kill carries an inline reason; none is disabled that a test could kill    |
| Types                    | `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`. Zero `any`                                         |
| Suppressions             | No `@ts-ignore`, `@ts-expect-error`, `eslint-disable` or `istanbul ignore`                                                                   |
| Documentation            | JSDoc on every exported symbol and on every member of an exported result type                                                                |
| Comments                 | Timeless: a comment states a constraint that still holds; it never narrates history or names a phase                                         |
| Dependencies             | `dependencies` is empty                                                                                                                      |
| `check:core-driver-free` | No file outside `src/postgres/` imports `pg`; `.`, `./admin`, `./observability`, `./testing` and `./shared` load with `pg` absent            |
| `check:sql-static`       | Every string passed to a driver query call in `src/postgres/` is a module-level constant or the result of the one audited completion (§11.5) |
| `check:admin-readonly`   | §10.7                                                                                                                                        |
| `check:exports`          | `attw --pack .` resolves every subpath under every module-resolution mode                                                                    |
| `size`                   | Every subpath within its budget, in KiB brotli                                                                                               |
| `check:api`              | The built declarations are compared with the previous release; a difference passes only with an "Apply to a consumer" note in the CHANGELOG  |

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

### 18.3 The Secrets Test

One test plants a sentinel in every credential-bearing option (the connection string, the password,
the admin password, a TLS key) and a sentinel host name, exercises every public method through
success and failure, and asserts that no sentinel appears in any returned value, any thrown
exception's message, `details` or response body, any event payload field other than the raw `error`,
any metric line, or any health detail.

### 18.4 End-to-end Proof

Against a real PostgreSQL container, **pinned by digest**, started by the suite (Testcontainers).

| Suite                | Proves                                                                                                                                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conformance          | Every case of §16.2, on the oldest (15) and the newest (19) supported major                                                                                                                                                            |
| Pool lifecycle       | A real `pg.Pool` is injected; a query through it works; shutdown leaves no session on the server                                                                                                                                       |
| Outage               | Each reason of §8.3 that a container can produce is produced for real: stop, restart, pause (timeout), `max_connections` reached, a standby refusing a write                                                                           |
| Admin reads          | Each read against known data: a table of known size, a statement run a known number of times, a held transaction for `idle_in_transaction`, a lock wait                                                                                |
| Extension absent     | A container without the extension: boot succeeds, the read is `source_not_installed`                                                                                                                                                   |
| Extension not loaded | The extension created without the preload: `source_not_loaded`                                                                                                                                                                         |
| Privilege            | A role without `pg_monitor`: `insufficient_privilege`; sessions counted as `unknown`                                                                                                                                                   |
| Read-only role       | The whole admin API as a role with `default_transaction_read_only` and no write privilege                                                                                                                                              |
| Write refusal        | A statement that writes, sent through the admin envelope by the test, is refused by the server with `25006`                                                                                                                            |
| Time limit           | A read made slow on purpose is cancelled by the server at `readTimeoutMs` and reported as `database.read_timeout`                                                                                                                      |
| Budget               | With the application pool fully held, admin reads still answer; with the admin pool held, the application is unaffected                                                                                                                |
| Injection            | A quote, a backslash, a newline, a NUL, `'; DROP TABLE x; --` and a 10,000-character string passed through every parameter are refused by validation; with statement logging on, the server's log shows only the constant texts of §11 |
| Pooler               | The admin reads through PgBouncer in transaction mode                                                                                                                                                                                  |
| Module               | `forRoot` and `forRootAsync`, two named connections, `isLazy`, the boot failure                                                                                                                                                        |
| Observability        | The indicator and the metrics through the real `@bymax-one/nest-core` modules; a scrape shows every series                                                                                                                             |
| Published artifact   | A dogfood smoke test installs the packed tarball in a scratch project, in ESM and in CommonJS, and resolves every subpath                                                                                                              |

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
    "@bymax-one/nest-core": ">=1.6.24 <1.8.0",
    "@nestjs/common": "^11.0.16",
    "@nestjs/core": "^11.1.18",
    "pg": "^8.23.0",
    "prom-client": "^15.0.0",
    "reflect-metadata": "^0.2.0"
  },
  "peerDependenciesMeta": {
    "@bymax-one/nest-core": { "optional": true },
    "pg": { "optional": true },
    "prom-client": { "optional": true }
  }
}
```

| Peer                   | Version           | Optional | Needed by                    | Why                                                    |
| ---------------------- | ----------------- | -------- | ---------------------------- | ------------------------------------------------------ |
| `@nestjs/common`       | `^11.0.16`        | No       | every subpath but `./shared` | Decorators, `HttpException`, lifecycle hooks           |
| `@nestjs/core`         | `^11.1.18`        | No       | —                            | NestJS runtime peer; not imported directly             |
| `reflect-metadata`     | `^0.2.0`          | No       | —                            | NestJS decorators                                      |
| `pg`                   | `^8.23.0`         | Yes      | `./postgres`                 | The PostgreSQL driver                                  |
| `@bymax-one/nest-core` | `>=1.6.24 <1.8.0` | Yes      | `./observability`            | The health-indicator and metrics-contributor contracts |
| `prom-client`          | `^15.0.0`         | Yes      | `./observability`            | The collectors the contributor registers               |

The NestJS peers are **not** optional: package managers do not install optional peers, and a missing
NestJS peer breaks resolution of the server subpath in a consumer. Each driver **is** optional: that
is the mechanism by which a consumer installs only the driver it uses.

A missing driver is detected when the adapter opens and reported as `database.driver_missing` with
the engine in `details`, not as a `MODULE_NOT_FOUND` stack.

The ranges above follow `@bymax-one/nest-cache` as published at the time of writing. Part of the
family has since moved to NestJS 12, Node.js 26 and a different metrics client; which line this
library launches on is an owner decision (§25.1, Q1) and must be settled before the package is
scaffolded.

`pg` `^8.23.0` is the version the driver facts in this document were read against. Whether an older
8.x honours every pool option used (`min`, `maxLifetimeSeconds`, `maxUses`) was not established; the
floor is conservative and can be lowered with proof (§25.3).

`devDependencies` of note: `pg`, `@types/pg`, `testcontainers`, `@bymax-one/nest-core`,
`prom-client`, `@nestjs/testing`.

### 19.3 Compatibility Matrix

| Component              | Supported                                      | Proved in CI on                      | Note                                                                     |
| ---------------------- | ---------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------ |
| Node.js                | `>= 24.0.0`                                    | 24 and the current release line      | `engines.node`                                                           |
| NestJS                 | 11 (`^11.0.16`)                                | The floor and the latest 11          |                                                                          |
| TypeScript (consumers) | 5.x and later                                  | The version the repository builds on | Declarations use no syntax newer than 5.0                                |
| `pg`                   | `^8.23.0`                                      | The floor and the latest 8           |                                                                          |
| PostgreSQL             | 15, 16, 17, 18, 19                             | 15 and 19, images pinned by digest   | The versions the PostgreSQL project supports at the time of writing      |
| PostgreSQL < 15        | Pool: works. Admin reads: unproven             | —                                    | Not refused; not tested                                                  |
| `pg_stat_statements`   | The version shipped with each supported server | 15 and 19                            | Optional: absent means a typed `not_available`                           |
| PgBouncer              | Session and transaction pooling                | Transaction pooling                  | §14.8                                                                    |
| Module formats         | ESM and CommonJS                               | Both, by the dogfood smoke test      | Dual build, `types` per condition                                        |
| `pg-native`            | Not supported                                  | —                                    | The pure-JavaScript client only; the native binding has a different pool |

### 19.4 `engines` and `packageManager`

```json
{
  "packageManager": "pnpm@11.20.0",
  "engines": { "node": ">=24.0.0" }
}
```

---

## 20. What is NOT in the Package

| Feature                                                       | Why                                                               | Where it lives                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------- |
| ORM, query builder, repositories                              | The library owns connectivity, not data access                    | The application, on top of the native handle        |
| Migrations and schema management                              | A deployment concern with its own tooling                         | The application's ORM or migration tool             |
| Transactions helper, unit of work                             | Tied to the query layer                                           | The application or its ORM                          |
| Admin HTTP controller and guard                               | Authorization is the application's; the library ships the service | A thin controller in the application (§24.4)        |
| Operator actions (cancel a session, vacuum, reset statistics) | A write surface needs its own authorization and audit model       | A future, separate subpath                          |
| Free-form SQL or a query console                              | It is the injection surface this design removes                   | A database client, outside the application          |
| Time series of any figure                                     | The metrics pipeline already stores them                          | The application's metrics stack                     |
| Per-statement query metrics or tracing                        | Wrapping every query belongs to the driver's instrumentation      | OpenTelemetry's `pg` instrumentation                |
| Retry and circuit breaking                                    | Policy varies by operation                                        | The application                                     |
| Read/write splitting, sharding                                | Routing is a data-access decision                                 | The application, across named connections           |
| Pools created per tenant at run time                          | Needs eviction and a global budget; a different design            | Not offered                                         |
| Embedded logger                                               | The library does not choose the logging stack                     | `events.onEvent` (plug in `@bymax-one/nest-logger`) |
| MongoDB and MySQL adapters                                    | Planned; the contract is validated for them (§15)                 | Reserved subpaths `./mongodb`, `./mysql`            |
| Creating the extension or the monitoring role                 | Changing the server is the operator's decision                    | The setup guide (§17)                               |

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

| Step | Delivers                                                                                                        | Exit criterion                                                                    |
| ---- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1    | Repository tooling and CI, copied from the sibling and adapted; `./shared`                                      | An empty package builds, lints and publishes a dry run                            |
| 2    | Core: module, options, validation, `DatabaseService`, `DatabaseException`, the contract types, the fake adapter | The core is at 100% coverage and mutation against the fake adapter                |
| 3    | PostgreSQL adapter: pools, handle, providers, ping, figures, acquisition timing, classifier                     | A real pool is injected and disposed against a container; the outage suite passes |
| 4    | `./observability`: indicator and metrics                                                                        | A scrape and a readiness probe through the real `nest-core` modules               |
| 5    | `./admin` and the PostgreSQL reader, with the build gates                                                       | Every admin end-to-end suite of §18.4 passes                                      |
| 6    | `./testing`: the conformance kit, run by the PostgreSQL adapter on two server versions                          | Every case passes on PostgreSQL 15 and 19                                         |
| 7    | README, CHANGELOG, size budgets, the dogfood smoke test, the first release                                      | The acceptance criteria of §26                                                    |

Steps 4 and 5 are independent of each other and both depend on 3. The conformance kit is written
alongside steps 3 and 5 and finished in 6; writing it last would let the PostgreSQL adapter define
the contract by accident.

---

## 23. Risks and Known Limitations

### 23.1 Risks

| #   | Risk                                                                                                 | Level  | Mitigation                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | The neutral model fits PostgreSQL and is wrong for the second engine                                 | HIGH   | The paper validation of §15, which already changed eleven points; the conformance kit; the contract version for what remains           |
| R2  | The family is split across two platform lines (NestJS 11 / 12), and this library picks the wrong one | MEDIUM | Q1: decided before scaffolding; the design depends on neither                                                                          |
| R3  | Statement text exposes data despite normalisation                                                    | MEDIUM | Cap, sensitive-pattern withholding, `statementTextMaxLength: 0`, operator-only surface, `track_utility` documented (§13.4)             |
| R4  | Outage classification relies on driver messages that are not a documented contract                   | MEDIUM | Exact-match constants, each with a test against the real driver in the end-to-end suite, so a driver upgrade that changes one fails CI |
| R5  | Subclassing `pg.Pool` to time acquisition breaks on a driver change                                  | MEDIUM | The subclass overrides one documented method; an end-to-end test asserts both call forms and `pool.query` are measured                 |
| R6  | An admin read is slow on a very large catalog and times out every time                               | MEDIUM | The server time limit bounds the cost; the read reports `database.read_timeout`; raising `readTimeoutMs` is the operator's choice      |
| R7  | An application mounts the admin controller without a guard                                           | MEDIUM | Outside the library by design; the README's example carries the guard and "does not authenticate" is stated                            |
| R8  | A readiness probe on the application pool removes every instance from rotation during saturation     | MEDIUM | Q5; `isRequiredForReadiness` per connection                                                                                            |
| R9  | Two pools per connection double the sessions a small server sees                                     | LOW    | The admin pool is lazy, keeps no idle connection and is capped at 5                                                                    |
| R10 | 100% mutation score on SQL constants is costly (string mutants)                                      | LOW    | Each statement is asserted by text in a unit test and by behaviour end-to-end; `ignoreStatic` stays off, as in the family              |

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
8. **L8 — No automatic outage translation.** The application calls `guard` (Q7).
9. **L9 — Partitioned tables and materialized views.** Whether and how they appear in
   `pg_stat_user_tables` was not established from the documentation; the end-to-end suite settles it
   and the README states the result (§25.3).
10. **L10 — `max_connections` is the server's ceiling**, shared by every database and role; the
    library cannot know the share available to one application.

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
    BymaxDatabaseAdminModule.forRoot({ maxLimit: 50 })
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

### 24.3 One Place for Outage Translation

```typescript
@Injectable()
export class DataAccess {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  /** Every repository runs its work through here, so no repository needs a catch of its own. */
  run<T>(work: () => Promise<T>): Promise<T> {
    return this.database.guard(work)
  }
}
```

An ORM that wraps the driver's error in a class of its own, without keeping it on `cause`, is
covered by an `outageClassifiers` entry written once in the wiring.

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

The controller parses and forwards. It holds no rule: the bounds, the validation, the masking and
the error codes are the library's.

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

| #   | Question                                                                                                                                                                                                                             | Recommendation                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | **Which platform line does the library launch on?** Most siblings declare NestJS `^11.0.16`, Node `>=24`, `prom-client`; the latest `nest-core` and `nest-config` declare NestJS `^12.6.0`, Node `>=26` and `@prometheus-io/client`. | Launch on the line the consuming applications run today (NestJS 11, Node 24, `prom-client`, `nest-core` `^1.6.24` capped below the release that changed the metrics client), and move with the family. Nothing in the design depends on the answer; only §19 does.  |
| Q2  | **One package with adapter subpaths, or one package per adapter** (`@bymax-one/nest-database-postgres`)?                                                                                                                             | One package. Optional peers already give "install only your driver"; one repository keeps the contract, the kit and the adapters in one review and one release. Split only if an adapter needs a release cadence of its own.                                        |
| Q3  | **Is 8 the right ceiling for named connections?**                                                                                                                                                                                    | Yes for the first version. It is a constant; raising it is a one-line change with a CHANGELOG note.                                                                                                                                                                 |
| Q4  | **Default size of the admin pool: 1 or 2?**                                                                                                                                                                                          | 2. A dashboard issues several reads per refresh; with 1 they queue and the slowest one delays the rest. Capped at 5.                                                                                                                                                |
| Q5  | **Should an exhausted application pool fail readiness?**                                                                                                                                                                             | Yes (§9.1). An application that prefers otherwise sets `isRequiredForReadiness: false` and alerts on the `waiting` gauge.                                                                                                                                           |
| Q6  | **`./observability` as one subpath, or `./metrics` and `./observability` as in `nest-cache`?**                                                                                                                                       | One. `nest-cache` has two for historical reasons; a new library has no consumer to keep compatible.                                                                                                                                                                 |
| Q7  | **Should the library ship an interceptor or a filter that applies outage translation to every request automatically?**                                                                                                               | Not in the first version. It needs `rxjs` as a peer and interacts with the error envelope `nest-core` owns. Ship `guard`, measure how applications use it, then decide.                                                                                             |
| Q8  | **Sensitive-pattern withholding of statement text: on by default, and is the word list right?**                                                                                                                                      | On by default with the list of §13.4, not configurable in the first version. An option to extend the list is cheap to add later; an option to disable it is a decision to make deliberately.                                                                        |
| Q9  | **Should `describeConfig()` be allowed to report the database name?**                                                                                                                                                                | No. `StoreSize.store` already returns it to an operator who asks for the size; a configuration read should not.                                                                                                                                                     |
| Q10 | **MongoDB dataset statistics have no single bounded command (§15.4). Bounded scan with `isTruncated`, or `not_supported`?**                                                                                                          | Bounded scan, decided when that adapter is specified. It does not affect the first version.                                                                                                                                                                         |
| Q11 | **Should the admin service cache a read for a short time** so that several dashboards do not multiply the load?                                                                                                                      | Not in the first version: the admin pool already bounds concurrency. Revisit with measurements.                                                                                                                                                                     |
| Q12 | **Should the library export a typed `DatabaseHandleMap`** so that `handle()` is typed by connection name without the caller's claim?                                                                                                 | No. The typed route is the adapter's provider (`providePostgresPool`); a global type map would need module augmentation in every application.                                                                                                                       |
| Q13 | **Should `describeConfig()` report whether the admin role is a superuser or holds a write privilege**, so a dashboard can warn about an over-privileged monitoring role?                                                             | Yes, as a later addition to the PostgreSQL adapter (a field of `postgres.server`), once the exact privilege checks are specified and proved. The first version reports `hasDedicatedAdminCredentials` only.                                                         |
| Q14 | **Default of `pool.min`: `0`, or a warm floor such as `min(10, max)`?** A consuming application measured that a pool reaped to zero opens its connections cold on the next burst, and that a floor removed the resulting stalls.     | Keep `0` as the default: it is the same for every engine and the least surprising on a small server. Document the warm floor prominently in the README with the reason, and use it in the examples (§4.5, §24.1 do). The owner may prefer the floor as the default. |
| Q15 | **Operator actions** (reset statement statistics, cancel a session) were considered for this surface. In or out?                                                                                                                     | Out of the first version (N3). They are writes, need an audit sink and a different authorization level, and belong on a separate subpath designed on its own.                                                                                                       |
| Q16 | **A client-address group counts only the `clientLimit` raw addresses with the most sessions (§13.5), so its count is a floor. Keep that, or have the reader return a larger bounded set of raw addresses and flag a cut?**           | Keep it for the first version: the read stays one bounded statement and still answers which networks hold the most sessions. A dashboard labels the count as a floor.                                                                                               |
| Q17 | **`DatabasePoolMetrics` reads the core's tally and the admin service counts its reads (§9.2, §10.5), but §3.3 lists no export that carries either. Which core export does?**                                                         | Add to `DatabaseService` a read-only snapshot of the tally and a method that records an admin read, and list both in §3.3. Nothing else in the design depends on their shape.                                                                                       |

### 25.2 Decisions Taken in Place of a Question

Each was a point where the specification process would have stopped to ask. The choice made is
stated with what it rejected.

| #   | Decision                                                                                                      | Rejected alternative, and why                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1  | The document follows the sibling's specification layout and depth, in `docs/technical_specification.md`       | A three-page summary: the implementation needs the exact statements, shapes and bounds, and they have to be reviewable in one place                                                                                      |
| D2  | Engine-neutral core, adapters on subpaths, drivers as optional peers                                          | A PostgreSQL-only library: a second engine would then need a second library and a second dashboard contract                                                                                                              |
| D3  | The neutral words are **store**, **dataset**, **operation** and **session**                                   | "table" (wrong for MongoDB), "collection" (wrong for SQL), "container" (collides with the containers the tests run in)                                                                                                   |
| D4  | Several named connections, at most eight, fixed at registration                                               | A single connection (forces a second module instance with clashing tokens); dynamic pools (a different design)                                                                                                           |
| D5  | Two pools per connection; admin reads never touch the application pool                                        | A semaphore on the shared pool: it bounds concurrency but still takes the application's connections                                                                                                                      |
| D6  | "Not supported" and "not available" are result states, not errors                                             | HTTP errors: every dashboard would special-case two codes that are not failures                                                                                                                                          |
| D7  | Engine-specific data through typed section keys exported by each adapter                                      | A union type in the core (the core would know every engine); module augmentation (fragile across a dual ESM/CommonJS build)                                                                                              |
| D8  | No cursor on admin lists; `limit` and `isTruncated` instead                                                   | An opaque cursor: a ranking that changes between reads cannot be paged consistently                                                                                                                                      |
| D9  | Capabilities are static; server state is read by `describeConfig()`                                           | Capabilities that query the server: they would need a connection and could fail                                                                                                                                          |
| D10 | Admin reads run in a read-only transaction with transaction-local time limits                                 | Session-level `SET`: wrong behind a transaction-mode pooler. A dedicated connection string option only: no protection when it is not set                                                                                 |
| D11 | Acquisition is timed by a subclass of the driver's pool                                                       | Requiring the application to call the library to obtain a connection: an ORM would bypass it                                                                                                                             |
| D12 | The readiness probe uses the application pool                                                                 | The admin pool or a reserved connection: readiness would stay green while requests cannot get a connection                                                                                                               |
| D13 | Authentication and permission failures are not outages                                                        | Folding them into `database.unavailable`: a misconfiguration would look transient                                                                                                                                        |
| D14 | The slow-statement read is restricted to the connection's own database                                        | All databases the monitoring role can see: an operator of one application would read another's statements                                                                                                                |
| D15 | Statistics of the same statement under several roles are added into one row                                   | One row per role: it would expose role names and split the ranking                                                                                                                                                       |
| D16 | The library never creates the extension, the role, or changes a server setting                                | A "setup" helper: a write through a read-only surface, and a restart the library cannot perform anyway                                                                                                                   |
| D17 | A conformance kit with no test-framework or container dependency                                              | A Jest-specific suite: it would force a framework on an external adapter's author                                                                                                                                        |
| D18 | The MongoDB and MySQL topics are not added to the repository until those adapters exist                       | Listing them now: a visitor would expect adapters that are not there                                                                                                                                                     |
| D19 | Without `admin` credentials the admin pool falls back to the connection's own, and `describeConfig()` says so | Refusing every admin read until a dedicated role is configured: safer by default, but it makes the common reads unavailable on the first day; the fallback is still bounded and read-only inside a read-only transaction |
| D20 | The first version is reads only                                                                               | Shipping reset and cancel actions with it: a write surface with a different threat model would delay the reads and blur the read-only guarantee                                                                          |

### 25.3 Facts Not Confirmed in Official Documentation

| #   | Statement in this document                                                                                                                                                                                                                                                                   | Status                                                                                                                                             |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1  | `pg_stat_statements` returns the text `<insufficient privilege>` for a statement the role may not see                                                                                                                                                                                        | Read in the extension's source (`pg_stat_statements.c`), not on its documentation page, which only states who may see the text                     |
| U2  | The view raises SQLSTATE `55000` with "must be loaded via shared_preload_libraries" when created but not preloaded                                                                                                                                                                           | Read in the extension's source; the documentation states the requirement, not the error                                                            |
| U3  | The driver's error messages used by the classifier (§8.3)                                                                                                                                                                                                                                    | Read in the driver's source (`pg` and `pg-pool`); they are not part of its documented API                                                          |
| U4  | `pool.query` obtains its client through `connect`; the pool exposes `expiredCount`                                                                                                                                                                                                           | Read in the driver's source; the documentation lists `totalCount`, `idleCount` and `waitingCount` only                                             |
| U5  | The `release` event of the pool is emitted with `(err, client)`                                                                                                                                                                                                                              | As documented and as in the source; not used by this design                                                                                        |
| U6  | Which `pg` 8.x release introduced the `min` pool option                                                                                                                                                                                                                                      | Not established; the peer floor is the version the facts were read against                                                                         |
| U7  | `quote_ident`, `left`, `host`, the `FILTER` clause, `pg_namespace.nspname`, `current_setting('max_connections')` readable by any role, `ALTER ROLE … CONNECTION LIMIT`                                                                                                                       | Standard PostgreSQL, used from knowledge; their documentation pages were not read for this document. The end-to-end suite exercises each           |
| U8  | `compute_query_id` defaults to `auto`                                                                                                                                                                                                                                                        | The extension's page says identifiers are computed "automatically if `compute_query_id` is set to `auto` or `on`"; the default itself was not read |
| U9  | Whether partitioned parents and materialized views appear in `pg_stat_user_tables`                                                                                                                                                                                                           | Not established (L9)                                                                                                                               |
| U10 | A read cancelled by a recovery conflict on a standby reports SQLSTATE class `40`                                                                                                                                                                                                             | From knowledge; not read                                                                                                                           |
| U11 | Which PostgreSQL version introduced the `starting` session state                                                                                                                                                                                                                             | Present in the version 19 documentation; the introducing version was not checked. The mapping does not depend on it                                |
| U12 | MongoDB: a "too many connections" condition as a distinct error; the meaning of the driver's error labels; `MaxTimeMSExpired` tied to `maxTimeMS` on the option's own page; the privilege statements of individual command pages (taken from the privilege-actions and built-in-roles pages) | Marked UNVERIFIED in §15                                                                                                                           |
| U13 | MySQL: `SUM_ROWS_SENT` on the digest summary table's own page; whether the `replication_*` tables need `REPLICATION CLIENT`; the version that introduced `performance_schema.processlist`; the server error reference for 9.x (8.4 was read)                                                 | Marked UNVERIFIED in §15                                                                                                                           |

Every item above that the first version depends on (U1 to U11) has an end-to-end test in §18.4 that
would fail if the statement were false.

---

## 26. Acceptance Criteria

**Package and surface**

- [ ] `dependencies` is `{}`; `pg`, `@bymax-one/nest-core` and `prom-client` are optional peers
- [ ] The six subpaths of §3.2 build to ESM, CommonJS and declarations, and `attw --pack .` passes under every resolution mode
- [ ] `.`, `./admin`, `./observability`, `./testing` and `./shared` load with `pg` not installed (a test proves it)
- [ ] Every export listed in §3.3 exists, carries JSDoc, and nothing else is exported
- [ ] `./mongodb` and `./mysql` are not exported

**Core**

- [ ] `forRoot` and `forRootAsync` (factory, class, existing) register one to eight named connections
- [ ] Every rule of §4.6 is refused with the stated code, and no option value appears in `details`
- [ ] An adapter with another `contractVersion` is refused with `database.adapter_incompatible`
- [ ] Pools open at module initialisation and close at application shutdown, after the HTTP server, in reverse order, within `shutdownTimeoutMs`
- [ ] `DatabaseService` implements every method of §5.2 with the stated errors
- [ ] `guard` rethrows a non-outage error unchanged, by identity

**PostgreSQL adapter**

- [ ] Every option of §7.2 is validated as in §7.3; `acquireTimeoutMs: 0` is refused
- [ ] The injected handle is the `pg.Pool` the adapter built, and the library disposes it
- [ ] Acquisition is timed for the promise form, the callback form and `pool.query`
- [ ] Every row of §8.3 classifies as stated, and every "deliberately not classified" code returns `null`
- [ ] An idle-connection error during a server restart raises no unhandled error

**Observability**

- [ ] `DatabaseHealthIndicator` is discovered by `@bymax-one/nest-core`, is `down` when a required connection fails, and its details carry no message
- [ ] The six metrics of §9.2 appear on a scrape with the stated names, types, labels and buckets, and a sample exists for every label combination from the first scrape
- [ ] A scrape performs no I/O

**Admin**

- [ ] Wiring `BymaxDatabaseAdminModule` never fails because of the server's state
- [ ] Every method of §10.3 exists with the stated parameters; every rule of the parameter table is refused with the stated code; an unknown property is refused
- [ ] `describeConfig()` returns the bounds, the capabilities and the live state of the slow-operation source, and never rejects because the server is down
- [ ] The statements executed are exactly those of §11 (asserted by text)
- [ ] Each case of §14.1 and §14.2 produces the stated outcome against a real server
- [ ] An admin read succeeds while the application pool is fully held
- [ ] A read is cancelled by the server at `readTimeoutMs`
- [ ] No text longer than `statementTextMaxLength` is returned; a surrogate pair is never split
- [ ] A statement matching a sensitive pattern is returned with `text: null` and its figures
- [ ] Every client address in a result is masked; masking precedes grouping
- [ ] `pnpm check:admin-readonly` and `pnpm check:sql-static` exist and fail on a planted violation
- [ ] The whole admin API passes under a role that cannot write, and a planted write is refused by the server

**Contract and kit**

- [ ] `IDatabaseAdapter` and `IDatabaseAdminReader` are exported exactly as in §6
- [ ] `ADAPTER_CONFORMANCE_CASES` contains every case of §16.2 and depends on no test framework
- [ ] The PostgreSQL adapter passes every case on PostgreSQL 15 and 19, images pinned by digest
- [ ] `createFakeAdapter` passes every case that does not need a server

**Security**

- [ ] The secrets test of §18.3 passes
- [ ] No method of any subpath accepts statement text, a filter, an identifier or a connection string
- [ ] No metric label is drawn from an open set

**Quality and documentation**

- [ ] 100% coverage on statements, branches, functions and lines
- [ ] 100% mutation score
- [ ] No `any`, no suppression directive
- [ ] Comments are timeless
- [ ] The README documents: the status, every subpath, every option with its default, the bounds, the error codes, the metrics, the security model, the setup guide, a controller example behind a guard, "What This Library Does NOT Do" (it does not authenticate, does not write, does not accept a query) and the planned adapters
- [ ] `CHANGELOG.md` has the first release's entry
- [ ] §15 of this document is still true of the contract as built

---

## Appendix A — Glossary

| Term                     | Meaning                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| **Adapter**              | The code that implements the contract for one engine and is the only code that imports its driver |
| **Admin pool**           | The small pool, separate from the application's, on which admin reads run                         |
| **Application pool**     | The pool the application queries through, by the native handle                                    |
| **Capability**           | A static statement of what an engine can answer                                                   |
| **Conformance kit**      | The tests the core ships and every adapter runs against a real server                             |
| **Connection**           | A named registration: one adapter and its two pools. Not a socket                                 |
| **Dataset**              | The engine's unit of stored records: a table or a collection                                      |
| **Engine**               | A database product: PostgreSQL, MongoDB, MySQL                                                    |
| **Native handle**        | The driver's own pool or client object, handed to the application                                 |
| **Normalised text**      | Statement text in which the server replaced literal values by placeholders                        |
| **Operation**            | One unit of work the server ran: a statement or a command                                         |
| **Outage**               | Any condition in which the database cannot be reached or does not answer                          |
| **`pg_monitor`**         | A PostgreSQL predefined role for reading monitoring views and functions                           |
| **`pg_stat_statements`** | The PostgreSQL extension that tracks statistics of executed statements                            |
| **Section**              | An engine-specific admin read, declared through capabilities                                      |
| **Session**              | A client connection as the server sees it                                                         |
| **SQLSTATE**             | The five-character error code of the SQL standard that PostgreSQL attaches to every error         |
| **Store**                | The database a connection addresses                                                               |
| **Transaction pooling**  | A pooler mode in which a server connection is assigned to a client for one transaction only       |

---

## Appendix B — Architectural Decisions (ADRs)

| ADR | Decision                                                                              | Justification                                                                 |
| --- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 001 | Engine-neutral core; one adapter per engine on its own subpath                        | A second engine is an adapter, not a second library                           |
| 002 | The core imports no driver; drivers are optional peers                                | A consumer installs only the driver it uses; the core loads anywhere          |
| 003 | The adapter is passed as an object, never selected by a string                        | No dynamic `require` of an engine; an unused driver is never loaded           |
| 004 | The application receives the driver's native handle                                   | ORM-agnostic: anything that runs on the driver runs on the library's pool     |
| 005 | Two pools per connection                                                              | A dashboard cannot starve request handling                                    |
| 006 | One outage error with a closed set of reasons                                         | One code for clients; one word for operators; no driver text in a response    |
| 007 | Authentication and permission errors are not outages                                  | A misconfiguration must not look transient                                    |
| 008 | The admin surface is a service; no controller, no guard                               | Authorization is the application's                                            |
| 009 | No statement text, filter or identifier is accepted                                   | It removes the injection surface instead of defending it                      |
| 010 | Every admin statement is a module-level constant, with one audited completion (§11.5) | Reviewable, greppable, and checkable by a build gate                          |
| 011 | Read-only transaction and transaction-local time limits per read                      | Enforced by the server; correct behind a transaction-mode pooler              |
| 012 | "Not supported" and "not available" are result states                                 | A dashboard renders them; they are not failures                               |
| 013 | Engine internals are sections with typed keys, outside the common model               | Vacuum, a WiredTiger cache and an InnoDB buffer pool have no common shape     |
| 014 | Capabilities are static                                                               | They need no connection and cannot fail                                       |
| 015 | The core re-applies the limit, the cap, the masking and the deadline                  | An adapter's defect cannot break a guarantee                                  |
| 016 | Named connections, at most eight, fixed at registration                               | Bounded label cardinality and socket count                                    |
| 017 | Pools close at `OnApplicationShutdown`                                                | Requests in flight keep their connection                                      |
| 018 | The conformance kit is framework-neutral and shipped                                  | An external adapter is held to the same tests                                 |
| 019 | The library reports setup state and never performs setup                              | The admin surface is read-only, and a restart is not the library's to perform |
| 020 | Events callback instead of an embedded logger                                         | Zero dependencies; the application plugs in its logger                        |

---

## Appendix C — References

**PostgreSQL** (documentation of version 19, the current version at the time of writing; the
`pg_stat_statements` page of version 15 was read for the oldest supported version)

- `pg_stat_statements` — <https://www.postgresql.org/docs/current/pgstatstatements.html>, <https://www.postgresql.org/docs/15/pgstatstatements.html>
- Predefined roles (`pg_monitor`, `pg_read_all_stats`) — <https://www.postgresql.org/docs/current/predefined-roles.html>
- The cumulative statistics system (`pg_stat_activity`, `pg_stat_database`, `pg_stat_all_tables`) — <https://www.postgresql.org/docs/current/monitoring-stats.html>
- System administration functions (`pg_database_size`, `pg_total_relation_size`, `set_config`, `current_setting`, `pg_is_in_recovery`) — <https://www.postgresql.org/docs/current/functions-admin.html>
- System information functions (`pg_has_role`, `current_database`, `pg_postmaster_start_time`) — <https://www.postgresql.org/docs/current/functions-info.html>
- Client connection defaults (`statement_timeout`, `lock_timeout`, `default_transaction_read_only`) — <https://www.postgresql.org/docs/current/runtime-config-client.html>
- Error codes — <https://www.postgresql.org/docs/current/errcodes-appendix.html>
- `pg_extension` — <https://www.postgresql.org/docs/current/catalog-pg-extension.html>
- Versioning policy — <https://www.postgresql.org/support/versioning/>
- `pg_stat_statements.c` (source) — <https://github.com/postgres/postgres/blob/REL_18_STABLE/contrib/pg_stat_statements/pg_stat_statements.c>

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
- Server error reference — <https://dev.mysql.com/doc/mysql-errors/8.4/en/server-error-reference.html>
- `mysql2` — <https://sidorares.github.io/node-mysql2/docs>, <https://github.com/sidorares/node-mysql2>

**Family**

- `@bymax-one/nest-cache` — <https://github.com/bymaxone/nest-cache>
- `@bymax-one/nest-core` (health and metrics contracts) — <https://github.com/bymaxone/nest-core>
