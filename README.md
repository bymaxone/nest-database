<p align="center">
  <img src="https://img.shields.io/badge/%40bymax--one-nest--database-000000?style=for-the-badge&logo=nestjs&logoColor=E0234E" alt="@bymax-one/nest-database" />
</p>

<h1 align="center">@bymax-one/nest-database</h1>

<p align="center">
  <strong>Database connectivity for NestJS</strong><br />
  <sub>Engine-Neutral Core · Adapters · Managed Pools · Typed Outage Error · Readiness · Pool Metrics · Read-Only Admin · Zero Runtime Dependencies</sub>
</p>

<p align="center">
  <a href="https://github.com/bymaxone/nest-database/blob/main/docs/technical_specification.md"><img src="https://img.shields.io/badge/status-specification-orange?style=flat-square&colorA=000000" alt="status: specification" /></a>
  <a href="https://github.com/bymaxone/nest-database/blob/main/LICENSE"><img src="https://img.shields.io/github/license/bymaxone/nest-database?style=flat-square&colorA=000000&colorB=000000" alt="license" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-26%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" /></a>
</p>

<p align="center">
  <a href="https://github.com/bymaxone/nest-database">GitHub</a> ·
  <a href="https://github.com/bymaxone/nest-database/issues">Issues</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-api-reference">API Reference</a> ·
  <a href="./docs/technical_specification.md">Technical Specification</a>
</p>

---

> [!WARNING]
> **Specification stage. Not yet published.**
> This repository holds the design of `@bymax-one/nest-database`. There is no source code and no
> package on npm under this name: an install command fails today. Every API below is the **planned
> public surface**, described in full in the
> [technical specification](./docs/technical_specification.md), and it may change before the first
> release. Nothing here is available to install.

---

## ✨ Overview

`@bymax-one/nest-database` is the library that will own **database connectivity** for a NestJS
backend assembled from `@bymax-one/*` libraries, the way
[`@bymax-one/nest-cache`](https://github.com/bymaxone/nest-cache) owns Redis.

It has two layers. An **engine-neutral core** holds the module, the validated options, the lifecycle
of the pools, one typed outage error, a readiness indicator, pool metrics and a bounded read-only
admin service. **Adapters**, one per engine, hold everything that knows a driver. PostgreSQL is the
first adapter; MongoDB and MySQL are planned.

It is ORM-agnostic: the library builds the pool and hands the driver's own handle to whatever sits
on top.

### Why nest-database?

- **🎯 One place for the pool** — Construction, an idle-error listener and disposal after the HTTP server has stopped. Your ORM, query builder or plain SQL runs on the handle the library built.
- **🔌 Your engine, your driver** — The core imports no driver. Each adapter is its own subpath with its driver as an optional peer dependency, so you install only the one you use.
- **🚨 One outage error** — Every way a database can be unreachable becomes `database.unavailable` (HTTP 503) with a reason from a closed set, never an opaque 500 and never a host name in a response.
- **📊 Measurable by default** — In-use, idle and waiting connections and the time callers wait for one, on your own metrics registry, plus a readiness indicator.
- **🧑‍💼 An operator screen without a SQL console** — A read-only admin service: store size, largest tables or collections, sessions by state, slowest operations. Typed, validated, bounded. No method takes SQL.
- **🧩 Engine differences are declared, not hidden** — What every engine can answer has one neutral shape. What only one engine has is a section declared through capabilities. What an engine cannot answer is a typed "not supported", never a made-up value.

```
pnpm add @bymax-one/nest-database   # planned: the package is not published yet
```

---

## 🔥 Features

> 🟡 marks a feature that is **specified and not yet implemented**. Every item below is 🟡 today.

### 🏊 Pools and Lifecycle

- 🟡 **Validated options** — A malformed option stops the boot with one typed error that names the option and never echoes its value
- 🟡 **Managed lifecycle** — Pools open at provider construction and close at application shutdown, after the HTTP server, within a time limit
- 🟡 **Native handle** — The application injects the driver's own object (a `pg.Pool` for PostgreSQL); nothing is wrapped
- 🟡 **Two pools per connection** — The admin reads have a small pool of their own and can never take a connection from request handling
- 🟡 **Named connections** — Up to eight per application, each with its own adapter, addressed by name everywhere

### 🚨 Outage Translation

- 🟡 **One typed error** — `database.unavailable`, HTTP 503, with a reason: `unreachable`, `timeout`, `pool_exhausted`, `connection_lost`, `server_unavailable`, `too_many_connections`, `read_only`, `closed`
- 🟡 **Automatic for every route handler** — The module registers a global interceptor, so a handler whose query hits a database that is down answers 503 with nothing to wire; `guard()` covers the code no interceptor wraps
- 🟡 **Original error on `cause`** — Your logger reads it; the HTTP serializer never writes it
- 🟡 **Not everything is an outage** — Authentication, permission and "no such database" stay what they are, so a misconfiguration does not look transient
- 🟡 **ORM-aware by extension** — Your own classifiers cover the error classes an ORM wraps around the driver's

### 📊 Observability

- 🟡 **Readiness indicator** — For the `@bymax-one/nest-core` health contract: one round trip on the application pool, nothing written, no detail leaked
- 🟡 **Pool metrics** — Gauges for in-use, idle, waiting and limit, a histogram of acquire duration, counters of pool events
- 🟡 **Closed label sets** — No host, database name, statement or message is ever a label
- 🟡 **Events hook** — Lifecycle and pool events through one callback; no embedded logger

### 🧑‍💼 Read-Only Admin

- 🟡 **Common reads on every engine** — Store size, largest datasets, sessions by state, slowest operations, pool figures
- 🟡 **Engine-specific sections** — Dead rows and vacuum, buffer-cache ratio and server state for PostgreSQL, declared through `describeCapabilities()`
- 🟡 **Bounded by construction** — Row limit, server-side time limit, client deadline, capped text, a published `describeConfig()`
- 🟡 **Short-lived result cache** — An identical read within 5 seconds sends no statement; every result says `isCached` and when it was read; a failure is never cached
- 🟡 **Over-privilege report** — `describeConfig()` says whether the admin role is a superuser or holds a write privilege, read from the server's own catalogs
- 🟡 **Honest about absence** — A missing extension or privilege is a typed `not_available` with a remedy, never a throw at boot

### 🛡️ Security

- 🟡 **No free-form query** — No method accepts SQL, a filter, an identifier or a connection string
- 🟡 **Read-only three times over** — A build gate on every statement, a read-only transaction on the server, and a proof under a role that cannot write
- 🟡 **Secrets never returned** — The connection string, hosts and credentials appear in no result, error, event field or metric
- 🟡 **Statement text proved free of constants** — Returned only when a deterministic check finds no literal in it, capped, and withheld when it matches a sensitive pattern; the pattern list is extensible and cannot be turned off
- 🟡 **Masked client addresses** — `203.0.113.x`, masked before grouping, with a flag when a count is a floor

### 🧩 Developer Experience

- 🟡 **Dynamic module** — `forRoot()` and `forRootAsync()` via `ConfigurableModuleBuilder`, global by default
- 🟡 **Adapter contract and conformance kit** — One interface to implement, one suite to pass against a real server
- 🟡 **Structured errors** — Every failure is a `DatabaseException` with a stable `database.*` code
- 🟡 **No runtime dependencies** — Everything is a peer dependency

---

## 📦 Subpath Exports

One package, six entry points — import only what your app needs:

| Subpath           | Import                                   | Purpose                                                                                |                  Dependencies                   |
| ----------------- | ---------------------------------------- | -------------------------------------------------------------------------------------- | :---------------------------------------------: |
| **Core**          | `@bymax-one/nest-database`               | NestJS module, `DatabaseService`, the outage interceptor, errors, the adapter contract |                NestJS 12, `rxjs`                |
| **Admin**         | `@bymax-one/nest-database/admin`         | Read-only admin service, its result cache and its result types                         |                 The core entry                  |
| **Observability** | `@bymax-one/nest-database/observability` | Readiness indicator and pool metrics (optional)                                        | `@bymax-one/nest-core`, `@prometheus-io/client` |
| **PostgreSQL**    | `@bymax-one/nest-database/postgres`      | PostgreSQL adapter, pool providers, PostgreSQL sections                                |                      `pg`                       |
| **Testing**       | `@bymax-one/nest-database/testing`       | Adapter conformance kit and a fake adapter (test-time)                                 |                 The core entry                  |
| **Shared**        | `@bymax-one/nest-database/shared`        | Types, constants and error codes for a dashboard client                                |                      None                       |

Reserved for planned adapters, not exported in the first release: `./mongodb`, `./mysql`.

```
            shared (zero deps)
                  ↑
                core  ←──────────────┬───────────────┬──────────────┐
                  ↑                  ↑               ↑              ↑
               postgres            admin       observability     testing
              (pg, optional)
```

---

## 🚀 Quick Start

> [!NOTE]
> The steps below show the planned usage. They become runnable at the first release.

### 1. Install

```bash
# Using pnpm (recommended)
pnpm add @bymax-one/nest-database

# Using npm
npm install @bymax-one/nest-database

# Using yarn
yarn add @bymax-one/nest-database
```

> [!IMPORTANT]
> You will also install the **peer dependencies** for the subpaths you use:

```bash
# Core (required)
pnpm add @nestjs/common @nestjs/core reflect-metadata

# PostgreSQL adapter
pnpm add pg
pnpm add -D @types/pg

# Observability subpath (optional)
pnpm add @bymax-one/nest-core @prometheus-io/client
```

### 2. Register the Module

```typescript
import { BymaxDatabaseModule } from '@bymax-one/nest-database'
import { postgresAdapter, providePostgresPool } from '@bymax-one/nest-database/postgres'

@Module({
  imports: [
    BymaxDatabaseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connections: [
          {
            adapter: postgresAdapter({
              connectionString: config.getOrThrow<string>('DATABASE_URL'),
              applicationName: 'orders-api',
              pool: { max: 20, min: 10 }
            })
          }
        ]
      })
    })
  ],
  providers: [providePostgresPool()],
  exports: [providePostgresPool()]
})
export class DatabaseModule {}
```

### 3. Use the Pool

```typescript
import { InjectPostgresPool } from '@bymax-one/nest-database/postgres'
import type { Pool } from 'pg'

@Injectable()
export class OrdersRepository {
  constructor(@InjectPostgresPool() private readonly pool: Pool) {}
}
```

Hand the same pool to your ORM's driver adapter. The library disposes it; the ORM must not.

### 4. Outages Are Translated for You

A route handler needs nothing: the module registers `DatabaseOutageInterceptor`, and a handler whose
query reaches a database that is down answers 503 `database.unavailable`, rendered by your exception
filter (the envelope of `@bymax-one/nest-core`, if you use it).

A guard, a middleware, a queue worker and a scheduled job run outside interceptors. There, ask for
the translation where your data access is funnelled:

```typescript
@Injectable()
export class DataAccess {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  /** An unreachable database becomes `database.unavailable` (503); anything else is rethrown unchanged. */
  run<T>(work: () => Promise<T>): Promise<T> {
    return this.database.guard(work)
  }
}
```

### 5. Publish Readiness and Metrics

```typescript
import {
  DatabaseHealthIndicator,
  DatabasePoolMetrics
} from '@bymax-one/nest-database/observability'

@Module({
  providers: [DatabaseHealthIndicator, DatabasePoolMetrics] // discovered by @bymax-one/nest-core
})
export class ObservabilityModule {}
```

### 6. Mount the Admin Reads Behind Your Own Guard

The library ships the **service**. The controller and the guard are yours.

```typescript
import { DatabaseAdminService } from '@bymax-one/nest-database/admin'

@Controller('admin/database')
@UseGuards(PlatformAdminGuard) // your guard; the library ships none
export class DatabaseAdminController {
  constructor(@Inject(DatabaseAdminService) private readonly admin: DatabaseAdminService) {}

  @Get('slow-operations')
  slowOperations(@Query() query: SlowOperationQueryDto) {
    return this.admin.listSlowOperations({ limit: query.limit, sortBy: query.sortBy })
  }
}
```

---

## ⚙️ Configuration

All options are passed through `forRoot()` / `forRootAsync()`. The library reads no environment
variable.

**Module**

| Option                                 | Purpose                                                                   | Default     |
| -------------------------------------- | ------------------------------------------------------------------------- | ----------- |
| `connections`                          | One to eight connections with unique names (**required**)                 | —           |
| `connections[].name`                   | The name every service, metric and admin read addresses it by             | `'default'` |
| `connections[].adapter`                | The engine adapter, e.g. `postgresAdapter({...})` (**required**)          | —           |
| `connections[].isLazy`                 | Skip the boot-time ping                                                   | `false`     |
| `connections[].isRequiredForReadiness` | Count the connection in the readiness probe                               | `true`      |
| `connections[].outageClassifiers`      | Extra classifiers for errors that wrap the driver's                       | none        |
| `shutdownTimeoutMs`                    | Time limit for closing every pool at shutdown                             | `5000`      |
| `events.onEvent`                       | Lifecycle and pool events                                                 | —           |
| `isOutageTranslationEnabled`           | Whether the global interceptor translates outages for every route handler | `true`      |
| `isGlobal`                             | Register the module globally                                              | `true`      |

**Pool budget** (the same five names on every engine; each adapter maps them onto its driver)

| Option                  | Purpose                                                   | Default |
| ----------------------- | --------------------------------------------------------- | ------- |
| `pool.max`              | Most connections the application pool opens               | `10`    |
| `pool.min`              | Connections kept open through idle spells (a warm floor)  | `0`     |
| `pool.acquireTimeoutMs` | How long a caller waits for a connection; `0` is refused  | `10000` |
| `pool.idleTimeoutMs`    | How long an idle connection above `min` is kept           | `10000` |
| `pool.maxLifetimeMs`    | Age after which a connection is replaced; `0` is no limit | `0`     |

> [!IMPORTANT]
> **`pool.min` defaults to `0`, and a busy service should raise it.** With `min: 0` an idle spell
> longer than `pool.idleTimeoutMs` reaps the pool to nothing, and the next burst pays for opening
> every connection it needs while requests queue. A warm floor, for example `min: 10` on a pool of
> `max: 20`, keeps those connections open. The default stays `0` because it is the same on every
> engine and the least surprising on a small server.

**PostgreSQL adapter**

| Group             | Key options                                                                                  | Default                    |
| ----------------- | -------------------------------------------------------------------------------------------- | -------------------------- |
| **connection**    | `connectionString` or `host` (one required), `port`, `user`, `password`, `database`, `ssl`   | the driver's               |
| **identity**      | `applicationName`                                                                            | unset                      |
| **pool**          | the pool budget above, `maxUses`, `keepAlive`, `keepAliveInitialDelayMs`                     | see above, `true`, `10000` |
| **server limits** | `statementTimeoutMs`, `lockTimeoutMs`, `idleInTransactionSessionTimeoutMs`, `queryTimeoutMs` | unset                      |
| **admin**         | `connectionString` or `user` + `password` of a monitoring role, `maxConnections`             | the connection's own, `2`  |

**Admin module**

| Option                        | Purpose                                                                    | Default | Bounds                                |
| ----------------------------- | -------------------------------------------------------------------------- | ------- | ------------------------------------- |
| `defaultLimit`                | Rows a list returns when the caller gives none                             | `20`    | 1 to `maxLimit`                       |
| `maxLimit`                    | Hard ceiling of `limit`; above it a request is refused                     | `100`   | 1 to 500                              |
| `readTimeoutMs`               | Server-side time limit of one read                                         | `2000`  | 100 to 30000                          |
| `deadlineGraceMs`             | How long past it the client waits before destroying the connection         | `500`   | 0 to 5000                             |
| `statementTextMaxLength`      | Most characters of operation text returned; `0` returns none               | `1000`  | 0 to 10000                            |
| `clientLimit`                 | Most masked client-address groups returned; `0` reads and returns none     | `10`    | 0 to 50                               |
| `clientAddressLimit`          | Most distinct raw addresses read from the server before masking            | `1000`  | 1 to 10000                            |
| `additionalSensitivePatterns` | Words added to the built-in sensitive patterns; none can be removed        | `[]`    | 0 to 50 entries of 3 to 64 characters |
| `cacheTtlMs`                  | How long a result is reused for an identical read; `0` turns the cache off | `5000`  | 0 to 60000                            |
| `isGlobal`                    | Register the module globally                                               | `false` | —                                     |

The full reference, with validation rules, is in the
[specification](./docs/technical_specification.md#4-configuration-api).

---

## 🔌 Engines and Adapters

| Engine     | Subpath      | Driver (optional peer) | Status                                   |
| ---------- | ------------ | ---------------------- | ---------------------------------------- |
| PostgreSQL | `./postgres` | `pg`                   | 🟡 Specified — the first adapter         |
| MongoDB    | `./mongodb`  | `mongodb`              | 🗓️ Planned — contract validated on paper |
| MySQL      | `./mysql`    | `mysql2`               | 🗓️ Planned — contract validated on paper |

The core never imports an adapter and never selects one by a string: the application calls the
adapter's factory and passes the result, so a driver that is not installed is never loaded.

### What every engine answers, and what only one does

| Read                     | Neutral shape                                                                                             | PostgreSQL source                              |
| ------------------------ | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Store size               | `totalBytes`, and `dataBytes` / `indexBytes` when the engine splits them                                  | `pg_database_size`                             |
| Largest **datasets**     | `namespace`, `name`, `kind`, bytes, `recordEstimate`                                                      | `pg_stat_user_tables` + size functions         |
| **Sessions** by state    | `total`, `limit`, `byState`, `waitingOnLock`, masked `byClient` groups with `hasExactCounts`              | `pg_stat_activity`                             |
| Slowest **operations**   | `id`, capped `text` proved free of constants, `calls`, `totalTimeMs`, `meanTimeMs`; `hasHiddenOperations` | `pg_stat_statements`                           |
| Admin access             | `isSuperuser`, `canWrite`, each `null` when not answered                                                  | `pg_roles` and the privilege inquiry functions |
| Pool figures             | `limit`, `open`, `inUse`, `idle`, `waiting` for both pools                                                | the driver's counters                          |
| Engine-specific sections | Typed per adapter, declared by `describeCapabilities()`                                                   | vacuum, buffer cache, activity, server         |

A **dataset** is the engine's unit of stored records (a table or a collection); an **operation** is a
statement or a command; a **session** is a client connection as the server sees it.

### Writing a new adapter

Implement `IDatabaseAdapter`, declare your capabilities honestly, and run the conformance kit from
`@bymax-one/nest-database/testing` against a real container of your engine. The checklist, the
cases and what an adapter may not do are in
[section 16 of the specification](./docs/technical_specification.md#16-writing-a-new-adapter).

---

## 🧑‍💼 Admin Reads

`@bymax-one/nest-database/admin` registers `DatabaseAdminService`. It is a separate subpath on
purpose: importing it is a reviewable act, and an application that does not wire it cannot resolve
it.

| Method                              | Returns                                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| `listConnections()`                 | Registered connections: name and engine, nothing that identifies a server                          |
| `describeCapabilities(connection?)` | What the engine can answer, and the sections it offers                                             |
| `describeConfig(params?)`           | Bounds, the adapter's description, the state of the slow-operation source, the admin role's access |
| `getPoolFigures(connection?)`       | Counts of both pools                                                                               |
| `getStoreSize(params?)`             | Size of the store                                                                                  |
| `listDatasets(params?)`             | The largest datasets, by `total_bytes` or `record_estimate`                                        |
| `getSessionsByState(params?)`       | Sessions by state and by masked client                                                             |
| `listSlowOperations(params?)`       | The slowest operations, by `total_time`, `mean_time` or `calls`                                    |
| `getEngineSection(key, params?)`    | One engine-specific section                                                                        |

Every server read resolves an envelope with one of three states:

| `status`        | Meaning                                                                                       |
| --------------- | --------------------------------------------------------------------------------------------- |
| `ok`            | `data` holds the result                                                                       |
| `not_supported` | This engine cannot answer this read                                                           |
| `not_available` | The engine can, this server cannot today: `reason` and a `remedy` code say why and what to do |

Every envelope also carries `readAt` (when the server was read) and `isCached` (whether this call
reused a result read within `cacheTtlMs`). A rejected read is never cached, and
`shouldBypassCache: true` reads the server now.

An operation's `text` is `null` when it could not be returned, and `textWithheldReason` says why:

| `textWithheldReason` | Meaning                                                                  |
| -------------------- | ------------------------------------------------------------------------ |
| `server_withheld`    | The server did not show the text to the admin role                       |
| `not_recorded`       | The source holds no text for the operation                               |
| `possible_literal`   | The text is not proved free of constants (a string, a number, a comment) |
| `sensitive_pattern`  | The text contains a built-in or an additional sensitive pattern          |

A row without its text keeps its identifier and every figure. When the source hides some operations
from the admin role altogether (on PostgreSQL, other roles' statements without `pg_read_all_stats`),
the list carries `hasHiddenOperations: true`; when nothing visible ranks and something is hidden,
the read answers `not_available` with `insufficient_privilege`.

---

## 📊 Observability

### Metrics

Every label is a member of a closed set, and a sample exists for each combination from the first
scrape. `pool` is `application` or `admin`.

| Name                                           | Type      | Labels                                    | Meaning                                                                |
| ---------------------------------------------- | --------- | ----------------------------------------- | ---------------------------------------------------------------------- |
| `bymax_database_pool_connections`              | gauge     | `connection`, `engine`, `pool`, `state`   | Open connections. `state`: `in_use`, `idle`                            |
| `bymax_database_pool_waiting`                  | gauge     | `connection`, `engine`, `pool`            | Callers queued for a connection                                        |
| `bymax_database_pool_limit`                    | gauge     | `connection`, `engine`, `pool`            | The most connections the pool may open                                 |
| `bymax_database_pool_acquire_duration_seconds` | histogram | `connection`, `engine`, `pool`, `outcome` | Time to obtain a connection. `outcome`: `acquired`, `timeout`, `error` |
| `bymax_database_pool_events_total`             | counter   | `connection`, `engine`, `pool`, `event`   | `connection_opened`, `connection_closed`, `idle_error`                 |
| `bymax_database_admin_reads_total`             | counter   | `connection`, `engine`, `read`, `outcome` | Admin reads not answered from the cache, by outcome                    |
| `bymax_database_admin_cache_hits_total`        | counter   | `connection`, `engine`, `read`            | Admin reads answered from the cache                                    |

### Readiness

`DatabaseHealthIndicator` (name `database`) pings the application pool of every connection required
for readiness: one round trip, nothing written, and details that carry a state and a reason, never a
message.

### Events

`events.onEvent` receives `pool_opened`, `ready`, `connection_opened`, `connection_closed`,
`idle_error`, `unavailable`, `closing`, `closed`, `shutdown_timeout` and `hook_failed`. The library
embeds no logger.

---

## 🏗️ Architecture

The package will run **inside** your NestJS application as a dynamic module — not as a separate
service:

```
┌───────────────────────────────────────────────────────────┐
│                 Your NestJS Application                   │
│                                                           │
│   ORM / queries ◄── native handle        admin controller │
│                          ▲               (your guard)     │
│  ┌───────────────────────┴───────────────────┬─────────┐  │
│  │        @bymax-one/nest-database           ▼         │  │
│  │                                                     │  │
│  │  DatabaseService ── outage ──  DatabaseAdminService │  │
│  │        │                              │             │  │
│  │        └──────► IDatabaseAdapter ◄────┘             │  │
│  │                  (contract)                         │  │
│  └──────────────────────┬──────────────────────────────┘  │
│                         ▼                                 │
│        postgres adapter (pg)   mongodb · mysql (planned)  │
│        application pool │ admin pool                      │
└───────────────────────────────────────────────────────────┘
```

### Design Principles

| Principle                   | Description                                                                                        |
| --------------------------- | -------------------------------------------------------------------------------------------------- |
| **🧱 Neutral Core**         | Anything every engine can answer is named and shaped once; adapters carry only what knows a driver |
| **🔌 Driver-Free Core**     | The core loads with no database driver installed; each driver is an optional peer                  |
| **🪣 One Pool per Budget**  | Application queries and admin reads never share connections                                        |
| **⏱️ Bounded Reads**        | Row limit, server-side time limit and client deadline on every admin read                          |
| **🚫 No Query Crosses In**  | No SQL, filter, identifier or connection string is accepted from a caller                          |
| **🎯 No Fabricated Values** | A figure the engine did not report is `null` or a typed refusal, never `0`                         |
| **🪶 Zero Runtime Deps**    | `"dependencies": {}` — everything is a peer dependency or a `node:` builtin                        |

---

## 🔐 Security Model

### The admin surface is operator-only

Its reads describe a whole database, not one tenant's part of it. No parameter narrows a read to a
tenant, because the server holds no such attribution. Mount it behind your platform-administrator
guard, never behind a tenant-level one.

### A dedicated monitoring role

Give the admin pool the credentials of a role that can read statistics and nothing else:

```sql
CREATE ROLE app_monitor LOGIN PASSWORD '<generated>';
GRANT CONNECT ON DATABASE app TO app_monitor;
GRANT pg_monitor TO app_monitor;
ALTER ROLE app_monitor SET default_transaction_read_only = on;
```

Without it the admin pool falls back to the connection's own credentials, still bounded and still
inside a read-only transaction, and `describeConfig()` reports which case is running. It also
reports `adminAccess`: `isSuperuser` or `canWrite` set to `true` means the role in use holds more
than a monitoring role needs.

### Security Checklist

When integrating `@bymax-one/nest-database` in production, verify each of the following:

- The admin controller sits behind your platform-administrator guard
- The admin pool uses a dedicated role with `pg_monitor` and no privilege on application schemas
- TLS is configured through `ssl`; the library never disables certificate verification for you
- Your logger does not forward the raw `error` of an event to a client
- Your SQL binds values as parameters; a statement recorded with a literal is returned without its text
- `describeConfig().adminAccess` reads `isSuperuser: false` and `canWrite: false` for the admin role
- A guard or a middleware that queries the database wraps that work in `guard()`
- `pg_stat_statements.track_utility` is `off` if utility statements must never be recorded

---

## 🛡️ Security Table

| Layer               | Implementation                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Query surface       | None: every statement is a module-level constant (one audited completion per adapter aside); caller values are bind parameters                         |
| Read-only guarantee | Build gate over every statement, `READ ONLY` transaction, end-to-end proof under a role that cannot write                                              |
| Time limit          | `statement_timeout` set per read inside its transaction, plus a client deadline                                                                        |
| Connection budget   | A separate admin pool, 2 connections by default, 5 at most                                                                                             |
| Statement text      | Returned only when a deterministic check finds no constant in it; capped at 1000 characters; withheld on a built-in or an additional sensitive pattern |
| Client addresses    | Masked (`203.0.113.x`), masked before grouping; a count of visible sessions is exact unless the result says it is a floor                              |
| Result cache        | In memory, 5 seconds by default, 128 entries at most; holds finished results only, never a failure                                                     |
| Over-privilege      | `describeConfig()` reports whether the admin role is a superuser or holds a write privilege                                                            |
| Credentials         | Never in a result, an error, an event field or a metric; proved by a sentinel test                                                                     |
| Error responses     | A code, a connection name and a reason from a closed set; the original error stays on `cause`                                                          |
| Metric labels       | Closed sets only                                                                                                                                       |

---

## 🐘 PostgreSQL Setup

The pool needs nothing but a reachable database. The slow-operation read needs `pg_stat_statements`:

1. Add it to `shared_preload_libraries` in `postgresql.conf`.
2. **Restart** the server (a reload is not enough).
3. Run `CREATE EXTENSION IF NOT EXISTS pg_stat_statements;` in the application's database.

When any step is missing, nothing throws: the read answers `not_available` with the remedy
`postgres.preload_library`, `postgres.create_extension` or `postgres.grant_pg_monitor`. The full
guide is in
[section 17 of the specification](./docs/technical_specification.md#17-setup-guide-postgresql).

---

## 🧱 Tech Stack

<p>
  <img src="https://img.shields.io/badge/NestJS-12-E0234E?style=flat-square&logo=nestjs&logoColor=white" alt="NestJS" />
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Node.js-26%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/PostgreSQL-15%2B-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL" />
</p>

---

## 🧪 Testing & Quality

The library sits between an application and its data, so the implementation will be held to the
family's bar — every behaviour pinned so that a regression **fails a test**:

- 🟡 **100% coverage** — statements, branches, functions and lines, as a release gate
- 🟡 **100% mutation score** — [Stryker](https://stryker-mutator.io/) with a `break` threshold of 100
- 🟡 **End-to-end proof on a real server** — PostgreSQL containers pinned by digest, on the oldest and the newest supported version
- 🟡 **A conformance kit every adapter passes** — the same cases, against a real container of each engine
- 🟡 **No `any`, no suppression directive, JSDoc on every export, timeless comments**

> [!NOTE]
> Line coverage proves a line _executed_ under test; mutation testing proves a test _would fail_ if
> that line were wrong. The gates are listed in
> [section 18 of the specification](./docs/technical_specification.md#18-testing-strategy-and-quality-gates).

---

## 📖 API Reference

The planned surface. Signatures, parameter rules and return shapes are in the
[specification](./docs/technical_specification.md).

### `DatabaseService`

| Method                                                           | Purpose                                                                       |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `connectionNames()` / `hasConnection(name)`                      | The registered connections                                                    |
| `engineOf(name?)`                                                | The engine of a connection                                                    |
| `handle<THandle>(name?)`                                         | The driver's native handle                                                    |
| `ping(options?)` / `isHealthy(options?)`                         | One round trip on the application pool                                        |
| `poolSnapshot(name?)`                                            | Counts of both pools, read synchronously                                      |
| `isUnavailableError(error, name?)`                               | Whether a thrown value means the database could not be reached                |
| `toUnavailable(error, name?)`                                    | The outage exception, or `null`                                               |
| `guard(work, name?)`                                             | Runs `work` and rethrows an unreachable error as the outage exception         |
| `translateOutage(error)`                                         | The outage exception when any registered connection recognises one, or `null` |
| `tallySnapshot(name?)`                                           | A read-only copy of the pool and admin-read counts the metrics publish        |
| `recordAdminRead(observation)` / `observeAcquisitions(listener)` | How `./admin` and `./observability` feed and follow the tally                 |

### `DatabaseAdminService`

See [Admin Reads](#-admin-reads).

### One error envelope

Every failure the library raises answers with the same body:

```json
{
  "error": {
    "code": "database.unavailable",
    "message": "…",
    "details": { "connection": "default", "reason": "unreachable" }
  }
}
```

That is the exception's own response object. With the envelope filter of `@bymax-one/nest-core` the
client receives the family's envelope with the same `code` and `message`; for a 5xx that filter
omits `details`, and the exception with its `cause` goes to your unexpected-error sink.

### 🪪 Error Codes

| Code                            | HTTP | When                                                                     |
| ------------------------------- | ---- | ------------------------------------------------------------------------ |
| `database.invalid_options`      | 500  | An option is malformed (refused at registration)                         |
| `database.adapter_incompatible` | 500  | An adapter was built for another contract version                        |
| `database.driver_missing`       | 500  | The driver of the chosen adapter is not installed                        |
| `database.connection_not_found` | 404  | No connection is registered under the given name                         |
| `database.not_ready`            | 503  | Used before the connection was opened or after shutdown began            |
| `database.unavailable`          | 503  | The database could not be reached or did not answer                      |
| `database.invalid_query`        | 400  | An admin parameter failed validation                                     |
| `database.limit_exceeded`       | 400  | `limit` is above `maxLimit`                                              |
| `database.unknown_section`      | 404  | The connection's adapter declares no such section                        |
| `database.read_timeout`         | 503  | An admin read reached its time limit                                     |
| `database.admin_busy`           | 503  | No connection of the admin pool became free in time                      |
| `database.admin_read_failed`    | 500  | An admin read failed for a cause that is neither an outage nor a timeout |
| `database.shutdown_timeout`     | 500  | Closing the pools exceeded the time limit (reported, never thrown)       |

### Every other export

| Group            | Exports                                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Modules          | `BymaxDatabaseModule`, `BymaxDatabaseAdminModule`                                                                                   |
| Injection tokens | `BYMAX_DATABASE_OPTIONS`, `BYMAX_DATABASE_EVENTS`, `BYMAX_DATABASE_ADMIN_OPTIONS`, `getPostgresPoolToken()`                         |
| Adapter contract | `IDatabaseAdapter`, `IDatabaseAdminReader`, `IDatabaseAdapterObserver`, `DatabaseCapabilities`, `DATABASE_ADAPTER_CONTRACT_VERSION` |
| PostgreSQL       | `postgresAdapter`, `providePostgresPool`, `InjectPostgresPool`, `parsePoolParametersFromUrl`, `POSTGRES_SECTIONS`                   |
| Observability    | `DatabaseHealthIndicator`, `DatabasePoolMetrics`, the metric-name constants, `DATABASE_LOG_EVENTS`                                  |
| Testing          | `ADAPTER_CONFORMANCE_CASES`, `createFakeAdapter`                                                                                    |
| Error catalogue  | `DatabaseException`, `DATABASE_ERROR_CODES`, `DATABASE_ERROR_MESSAGES`, `DatabaseErrorCode`                                         |
| Result types     | `StoreSize`, `DatasetStats`, `SessionsByState`, `SlowOperation`, `DatabasePoolSnapshot`, `AdminReadEnvelope`, `DatabaseAdminConfig` |

---

## ✅ Compatibility

| Component               | Supported                    | Note                                                                  |
| ----------------------- | ---------------------------- | --------------------------------------------------------------------- |
| Node.js                 | `>= 26`                      |                                                                       |
| NestJS                  | 12 (`^12.6.0`)               | NestJS 11 is not supported                                            |
| `@bymax-one/nest-core`  | `^1.8.0`                     | Optional; needed by `./observability`                                 |
| `@prometheus-io/client` | `^0.16.1`                    | Optional; needed by `./observability`. `prom-client` is not supported |
| `pg`                    | `^8.23.0`                    | The pure-JavaScript client; `pg-native` is not supported              |
| PostgreSQL              | 15, 16, 17, 18, 19           | Proved on the oldest and the newest, images pinned by digest          |
| PgBouncer               | Session and transaction mode | Admin reads set nothing at session level                              |
| Modules                 | ESM and CommonJS             | Dual build with types for both                                        |

The platform line is the one `@bymax-one/nest-core` and `@bymax-one/nest-config` publish on. Whether
the package also keeps a CommonJS build is still open; see the
[open questions](./docs/technical_specification.md#25-open-questions-and-decisions-for-the-owner).

---

## 🚫 What This Library Does NOT Do

- **It does not authenticate.** `./admin` ships a service; the controller and the guard are yours.
- **It does not write through `./admin`.** No vacuum, no statistics reset, no session cancellation, no setting change.
- **It does not accept a query.** No SQL, no filter, no identifier, no connection string from a caller.
- **It does not model data.** No ORM, no query builder, no repositories, no migrations.
- **It does not retry or break circuits.** It tells you the database is unreachable; the policy is yours.
- **It does not ship an exception filter.** The interceptor changes the error; the filter you chose renders it.
- **It does not translate outages outside route handlers by itself.** A guard, a middleware, a worker and a job call `guard()`.
- **It does not know tenants.** Admin reads are platform-wide; tenant isolation in the data is your application's.
- **It does not set up your server.** It reports that an extension or a privilege is missing; it never creates one.
- **It does not ship MongoDB or MySQL adapters yet.** They are planned and the contract is validated for them.
- **It does not store time series.** Rates and latencies over time belong to your metrics pipeline.

---

## 🤝 Contributing

Contributions are welcome! The project is at the specification stage, so today a contribution is a
change to the design. Please read the [contributing guidelines](./CONTRIBUTING.md) before submitting
a pull request.

```bash
# Clone the repository
git clone https://github.com/bymaxone/nest-database.git
cd nest-database

# Read the design
open docs/technical_specification.md
```

---

## 🔒 Security Policy

If you discover a security vulnerability, please **do not** open a public issue. Instead, email us at **support@bymax.one** with details. We take security seriously and will respond promptly. See [SECURITY.md](./SECURITY.md).

---

## 📄 License

[MIT](./LICENSE) © [Bymax One](https://github.com/bymaxone)

---

<p align="center">
  <sub>Built with ❤️ by <a href="https://github.com/bymaxone">Bymax One</a></sub>
</p>
