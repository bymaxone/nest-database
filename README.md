<p align="center">
  <img src="https://img.shields.io/badge/%40bymax--one-nest--database-000000?style=for-the-badge&logo=nestjs&logoColor=E0234E" alt="@bymax-one/nest-database" />
</p>

<h1 align="center">@bymax-one/nest-database</h1>

<p align="center">
  <strong>Database connectivity for NestJS</strong><br />
  <sub>Engine-Neutral Core · Adapters · Managed Pools · Typed Outage Error · Readiness · Pool Metrics · Read-Only Admin · Zero Runtime Dependencies</sub>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bymax-one/nest-database"><img src="https://img.shields.io/npm/v/@bymax-one/nest-database?style=flat-square&colorA=000000&colorB=000000" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@bymax-one/nest-database"><img src="https://img.shields.io/npm/dm/@bymax-one/nest-database?style=flat-square&colorA=000000&colorB=000000" alt="npm downloads" /></a>
  <a href="https://github.com/bymaxone/nest-database/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/bymaxone/nest-database/ci.yml?branch=main&style=flat-square&colorA=000000&label=CI" alt="CI status" /></a>
  <a href="https://github.com/bymaxone/nest-database/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/coverage-100%25-brightgreen?style=flat-square&colorA=000000" alt="coverage" /></a>
  <a href="https://github.com/bymaxone/nest-database/actions/workflows/mutation.yml"><img src="https://img.shields.io/badge/mutation-100%25-brightgreen?style=flat-square&colorA=000000" alt="mutation score" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/bymaxone/nest-database"><img src="https://api.scorecard.dev/projects/github.com/bymaxone/nest-database/badge?style=flat-square" alt="OpenSSF Scorecard" /></a>
  <a href="https://www.bestpractices.dev/projects/18265"><img src="https://www.bestpractices.dev/projects/18265/badge" alt="OpenSSF Best Practices" /></a>
  <a href="https://github.com/bymaxone/nest-database/blob/main/LICENSE"><img src="https://img.shields.io/github/license/bymaxone/nest-database?style=flat-square&colorA=000000&colorB=000000" alt="license" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-26%2B-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" /></a>
</p>

<p align="center">
  <a href="https://github.com/bymaxone/nest-database">GitHub</a> ·
  <a href="https://github.com/bymaxone/nest-database/issues">Issues</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-api-reference">API Reference</a> ·
  <a href="https://github.com/bymaxone/nest-database/blob/main/docs/technical_specification.md">Technical Specification</a>
</p>

---

## ✨ Overview

`@bymax-one/nest-database` owns **database connectivity** for a NestJS backend assembled from
`@bymax-one/*` libraries, the way [`@bymax-one/nest-cache`](https://github.com/bymaxone/nest-cache)
owns Redis.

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

---

## 🔥 Features

### 🏊 Pools and Lifecycle

- **Validated options** — A malformed option stops the boot with one typed error that names the option and never echoes its value
- **Managed lifecycle** — Pools open at provider construction and close at application shutdown, after the HTTP server, within a time limit
- **Native handle** — The application injects the driver's own object (a `pg.Pool` for PostgreSQL); nothing is wrapped
- **Two pools per connection** — The admin reads have a small pool of their own and can never take a connection from request handling
- **Named connections** — Up to eight per application, each with its own adapter, addressed by name everywhere

### 🚨 Outage Translation

- **One typed error** — `database.unavailable`, HTTP 503, with a reason: `unreachable`, `timeout`, `pool_exhausted`, `connection_lost`, `server_unavailable`, `too_many_connections`, `read_only`, `closed`, `authentication_failed`, `store_not_found`
- **Automatic for every route handler** — The module registers a global interceptor, so a handler whose query hits a database that is down answers 503 with nothing to wire; `guard()` covers the code no interceptor wraps
- **Original error on `cause`** — Your logger reads it; the HTTP serializer never writes it
- **A refused connection is named, not leaked** — A wrong password and "no such database" are `database.unavailable` too, with the reason `authentication_failed` or `store_not_found`, so the driver's message (which names the user or the database) stays on `cause`; a permission error stays what it is
- **ORM-aware by extension** — Your own classifiers cover the error classes an ORM wraps around the driver's

### 📊 Observability

- **Readiness indicator** — For the `@bymax-one/nest-core` health contract: one round trip on the application pool, nothing written, no detail leaked
- **Pool metrics** — Gauges for in-use, idle, waiting and limit, a histogram of acquire duration, counters of pool events and admin reads
- **Closed label sets** — No host, database name, statement or message is ever a label
- **Events hook** — Lifecycle and pool events through one callback; no embedded logger

### 🧑‍💼 Read-Only Admin

- **Common reads on every engine** — Store size, largest datasets, sessions by state, slowest operations, pool figures
- **Engine-specific sections** — Dead rows and vacuum, buffer-cache ratio and server state for PostgreSQL, declared through `describeCapabilities()`
- **Bounded by construction** — Row limit, server-side time limit, client deadline, capped text, a published `describeConfig()`
- **Short-lived result cache** — An identical read within 5 seconds sends no statement; every result says `isCached` and when it was read; a failure is never cached
- **Over-privilege report** — `describeConfig()` says whether the admin role is a superuser or holds a write privilege, read from the server's own catalogs
- **Honest about absence** — A missing extension or privilege is a typed `not_available` with a remedy, never a throw at boot

### 🛡️ Security

- **No free-form query** — No method accepts SQL, a filter, an identifier or a connection string
- **Read-only three times over** — A build gate on every statement, a read-only transaction on the server, and a proof under a role that cannot write
- **Secrets never returned** — The connection string, hosts and credentials appear in no result, error, event field or metric
- **Statement text proved free of constants** — Returned only for query statements, and only when a deterministic check finds no literal in it, capped, and withheld when it matches a sensitive pattern; utility statements are withheld; the pattern list is extensible and cannot be turned off
- **Masked client addresses** — `203.0.113.x`, masked before grouping, with a flag when a count is a floor

### 🧩 Developer Experience

- **Dynamic module** — `forRoot()` and `forRootAsync()` via `ConfigurableModuleBuilder`, global by default
- **Adapter contract and conformance kit** — One interface to implement, one suite to pass against a real server
- **Structured errors** — Every failure is a `DatabaseException` with a stable `database.*` code
- **No runtime dependencies** — Everything is a peer dependency

---

## 📥 Installation

The platform line is **Node.js 26**, **NestJS 12** (`^12.6.0`), `@prometheus-io/client` 0.16 and
`@bymax-one/nest-core` 1.8, the line `@bymax-one/nest-core` and `@bymax-one/nest-config` publish on.
Node.js 24, NestJS 11 and `prom-client` are not supported.

```bash
# Using pnpm (recommended)
pnpm add @bymax-one/nest-database

# Using npm
npm install @bymax-one/nest-database

# Using yarn
yarn add @bymax-one/nest-database
```

The package has no runtime dependency (`"dependencies": {}`). Everything it uses is a peer, and
**you install only the peers of the subpaths you use**:

| Peer                    | Range     | Needed by                                                      |
| ----------------------- | --------- | -------------------------------------------------------------- |
| `@nestjs/common`        | `^12.6.0` | Required                                                       |
| `@nestjs/core`          | `^12.6.0` | Required                                                       |
| `reflect-metadata`      | `^0.2.0`  | Required                                                       |
| `rxjs`                  | `^7.0.0`  | Required (the outage interceptor returns an `Observable`)      |
| `pg`                    | `^8.23.0` | Optional: the `./postgres` adapter. Install `@types/pg` too    |
| `@bymax-one/nest-core`  | `^1.8.3`  | Optional: `./observability` only                               |
| `@prometheus-io/client` | `^0.16.1` | Optional: `./observability` only. `prom-client` is unsupported |

```bash
# Core (required)
pnpm add @nestjs/common @nestjs/core reflect-metadata rxjs

# PostgreSQL adapter
pnpm add pg
pnpm add -D @types/pg

# Observability subpath (optional)
pnpm add @bymax-one/nest-core @prometheus-io/client
```

A driver that is not installed is never loaded: the core, `./admin`, `./observability`,
`./testing` and `./shared` load with `pg` absent, and booting a module with `postgresAdapter` and no
`pg` fails with `database.driver_missing` and `details.engine: 'postgres'`.

The package is published as ECMAScript modules only; its types ship as `.d.ts`. A CommonJS
application on Node.js 26 loads it with `require()`.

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

Reserved for planned adapters and **not exported**: `./mongodb`, `./mysql`.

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

### 1. Register the Module

```typescript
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

`DatabaseHealthIndicator` and `DatabasePoolMetrics` are discovered by `@bymax-one/nest-core`; leave
them out when you do not use `./observability`.

### 2. Use the Pool

```typescript
import { InjectPostgresPool } from '@bymax-one/nest-database/postgres'
import type { Pool } from 'pg'

@Injectable()
export class OrdersRepository {
  constructor(@InjectPostgresPool() private readonly pool: Pool) {}
}
```

### 3. Hand the Pool to an ORM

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

### 4. Mount the Admin Reads Behind Your Own Guard

The library ships the **service**. The controller and the guard are yours; see
[Admin Reads](#-admin-reads) for the controller.

### 5. Two Connections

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

## ⚙️ Configuration

All options are passed through `forRoot()` / `forRootAsync()`. The library reads no environment
variable. For `forRootAsync`, pass `isGlobal` at the `forRootAsync({ isGlobal, ... })` call site: the
flag is decided before the factory resolves.

### Module options

| Option                                 | Purpose                                                                                                                 | Default     |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------- |
| `connections`                          | One to eight connections with unique names (**required**)                                                               | —           |
| `connections[].name`                   | The name every service, metric and admin read addresses it by; `^[a-z][a-z0-9_]{0,31}$`                                 | `'default'` |
| `connections[].adapter`                | The engine adapter, e.g. `postgresAdapter({...})` (**required**)                                                        | —           |
| `connections[].isLazy`                 | Skip the boot-time ping; with `false` an unreachable database stops the boot                                            | `false`     |
| `connections[].isRequiredForReadiness` | Count the connection in the readiness probe                                                                             | `true`      |
| `connections[].outageClassifiers`      | Extra classifiers for errors that wrap the driver's                                                                     | none        |
| `shutdownTimeoutMs`                    | Time limit for closing every pool at shutdown; 100 to 2147483647                                                        | `5000`      |
| `events.onEvent`                       | Lifecycle and pool events                                                                                               | —           |
| `isOutageTranslationEnabled`           | Whether the global interceptor translates outages for every route handler; with `false` it passes every error untouched | `true`      |
| `isGlobal`                             | Register the module globally                                                                                            | `true`      |

### Pool budget

The same five names on every engine; each adapter maps them onto its driver. They are fields of the
adapter's `pool` option, not of the module options.

| Option                  | Purpose                                                   | Default | Bounds                         |
| ----------------------- | --------------------------------------------------------- | ------- | ------------------------------ |
| `pool.max`              | Most connections the application pool opens               | `10`    | integer, 1 to 1000             |
| `pool.min`              | Connections kept open through idle spells (a warm floor)  | `0`     | integer, 0 to `max`            |
| `pool.acquireTimeoutMs` | How long a caller waits for a connection; `0` is refused  | `10000` | 100 to 2147483647              |
| `pool.idleTimeoutMs`    | How long an idle connection above `min` is kept           | `10000` | 0 (never reaped) to 2147483647 |
| `pool.maxLifetimeMs`    | Age after which a connection is replaced; `0` is no limit | `0`     | 0 to 2147483647                |

> [!IMPORTANT]
> **`pool.min` defaults to `0`, and a busy service should raise it.** With `min: 0` an idle spell
> longer than `pool.idleTimeoutMs` reaps the pool to nothing, and the next burst pays for opening
> every connection it needs (a TCP and TLS handshake and an authentication each) while requests
> queue. A warm floor, for example `min: 10` on a pool of `max: 20`, keeps those connections open
> through the idle spell. The default stays `0` because it is the same on every engine and the least
> surprising on a small server. `pg` does not open the floor ahead of use: it stops reaping below it.

### PostgreSQL adapter options

`postgresAdapter(options)` throws `database.invalid_options` for a malformed option. Neither
`connectionString` nor `host` is a valid omission: one of them is required.

| Option                              | Purpose                                                                            | Default               |
| ----------------------------------- | ---------------------------------------------------------------------------------- | --------------------- |
| `connectionString`                  | A `postgres://` or `postgresql://` URL                                             | —                     |
| `host`                              | The server host, when no URL is given                                              | —                     |
| `port`                              | The server port                                                                    | the driver's (`5432`) |
| `user`                              | The role                                                                           | the driver's          |
| `password`                          | A string, or a function the driver resolves for each new connection (rotation)     | the driver's          |
| `database`                          | The database                                                                       | the driver's          |
| `ssl`                               | `true`, `false` or Node TLS options                                                | the driver's          |
| `applicationName`                   | Reported by the server in its session list                                         | unset                 |
| `pool`                              | The pool budget above                                                              | see above             |
| `maxUses`                           | Checkouts after which a connection is replaced; integer from 1                     | unset (no limit)      |
| `keepAlive`                         | TCP keep-alive on every connection                                                 | `true`                |
| `keepAliveInitialDelayMs`           | Delay before the first keep-alive probe; 0 to 2147483647                           | `10000`               |
| `statementTimeoutMs`                | Server-side limit for every statement of the **application** pool; 0 to 2147483647 | unset                 |
| `lockTimeoutMs`                     | Server-side limit for waiting on a lock; 0 to 2147483647                           | unset                 |
| `idleInTransactionSessionTimeoutMs` | Server-side limit for a session idle inside a transaction; 0 to 2147483647         | unset                 |
| `queryTimeoutMs`                    | Client-side limit for one query call; 0 to 2147483647                              | unset                 |
| `admin`                             | The admin pool (below)                                                             | the connection's own  |

The admin pool is configured through `admin`:

| Option                           | Purpose                                                              | Default              |
| -------------------------------- | -------------------------------------------------------------------- | -------------------- |
| `admin.connectionString`         | Credentials of a dedicated monitoring role                           | the connection's own |
| `admin.user`                     | The monitoring role, when no URL is given; requires `admin.password` | the connection's own |
| `admin.password`                 | A string or a function; requires `admin.user`                        | the connection's own |
| `admin.maxConnections`           | Most connections the admin pool opens; integer, 1 to 5               | `2`                  |
| `admin.shouldRefuseWritableRole` | Refuses the boot when the admin role is a superuser or can write     | `false`              |

`admin.shouldRefuseWritableRole` refuses only what it sees: a superuser, the role attributes that
create roles or databases, membership of `pg_write_all_data` or of a server-file role (from
PostgreSQL 16 a grant `WITH INHERIT FALSE, SET FALSE` counts for neither unless it carries `ADMIN`,
which lets the member grant the role to itself; before 16 any membership counts), the ownership of a table, view, sequence, materialized view, schema or function outside the
system schemas, the right to create in the database or a schema, a privilege to write on a table, a view or a
foreign table, `UPDATE` on a sequence, and the ability to `SET ROLE` to a role that holds or owns any of
these (the schemas, relations and roles examined are each bounded). It does not see `EXECUTE` on a
`SECURITY DEFINER` function, or `rolbypassrls`. A scan cut at its limit that found nothing answers `null` and does not refuse. A
role read that throws does refuse the boot: with `database.unavailable` (the closed `reason`, the driver's error on `cause`) when the
error is a recognised outage, with the error the read raised otherwise.

Every admin session starts with `default_transaction_read_only = on`, sent as the `options` startup
parameter. A connection URL that carries its own `options` parameter replaces it: the driver lets URL
parameters override the pool configuration. The read envelope stays read-only either way.

How the neutral pool budget reaches `pg`: `max` → `max`, `min` → `min`, `acquireTimeoutMs` →
`connectionTimeoutMillis` (the library refuses `0`, because a caller that waits for ever is an
outage nobody can see), `idleTimeoutMs` → `idleTimeoutMillis`, `maxLifetimeMs` →
`maxLifetimeSeconds` (rounded up to whole seconds), `maxUses` → `maxUses`.

The admin pool is built with `min: 0`, `idleTimeoutMillis: 10000` and `connectionTimeoutMillis:
30000`, and its sessions carry `application_name` set to your `applicationName` followed by
`:admin` (`nest-database:admin` when unset), so an operator can tell the library's own sessions
apart in the session list. `applicationName` must be a string of at most 57 bytes (UTF-8) without
control characters, so that the name and `:admin` fit the 63 bytes the server keeps; anything else is
refused at boot with `database.invalid_options`.

### Pool parameters in a connection URL

Several ORMs document pool parameters as query parameters of the connection URL, which `pg` does not
read. `parsePoolParametersFromUrl(connectionString)` returns a `pool` object from them. It is
opt-in: spread its result into `pool` if you want the URL to carry the budget.

| URL parameter       | Pool option        | Unit                                         |
| ------------------- | ------------------ | -------------------------------------------- |
| `connection_limit`  | `max`              | connections                                  |
| `pool_min`          | `min`              | connections                                  |
| `pool_timeout`      | `acquireTimeoutMs` | **whole seconds**, converted to milliseconds |
| `pool_idle_timeout` | `idleTimeoutMs`    | **whole seconds**, converted to milliseconds |

A value is accepted only when it is a run of decimal digits within the bounds above; anything else
is ignored, an unparseable string yields `{}`, and the function never throws and never repeats the
string.

### Admin module options

`BymaxDatabaseAdminModule.forRoot(options)` and `forRootAsync(options)`. Each numeric option must be
an integer inside its bounds, and `defaultLimit <= maxLimit`; a violation is
`database.invalid_options` and `details.option` names the path, never the value.

| Option                        | Purpose                                                                       | Default | Bounds                                |
| ----------------------------- | ----------------------------------------------------------------------------- | ------- | ------------------------------------- |
| `defaultLimit`                | Rows a list returns when the caller gives none                                | `20`    | 1 to `maxLimit`                       |
| `maxLimit`                    | Hard ceiling of `limit`; above it a request is refused, not clamped           | `100`   | 1 to 500                              |
| `readTimeoutMs`               | Server-side time limit of one read                                            | `2000`  | 100 to 30000                          |
| `deadlineGraceMs`             | How long past it the client waits before destroying the connection            | `500`   | 0 to 5000                             |
| `statementTextMaxLength`      | Most UTF-16 units of operation text returned; a surrogate pair is never split | `1000`  | 0 to 10000                            |
| `clientLimit`                 | Most masked client-address groups returned; `0` reads and returns none        | `10`    | 0 to 50                               |
| `clientAddressLimit`          | Most distinct raw addresses read from the server before masking               | `1000`  | 1 to 10000                            |
| `additionalSensitivePatterns` | Words added to the built-in sensitive patterns; none can be removed           | `[]`    | 0 to 50 entries of 3 to 64 characters |
| `cacheTtlMs`                  | How long a result is reused for an identical read; `0` turns the cache off    | `5000`  | 0 to 60000                            |
| `minCallsDefault`             | Default `minCalls` of the slow-operation read                                 | `1`     | 1 to 1000000                          |
| `isGlobal`                    | Register the module globally                                                  | `false` | —                                     |

How one read is bounded:

| Bound         | Mechanism                                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Rows          | A `LIMIT` of `limit + 1`, sent as a bind parameter                                                                      |
| Addresses     | A `LIMIT` of `clientAddressLimit + 1` distinct client addresses, sent as a bind parameter                               |
| Text          | The server is asked for at most `statementTextMaxLength + 1` units of each text                                         |
| Server time   | The engine's per-statement time limit, set to `readTimeoutMs` for that read only                                        |
| Client time   | A timer of `readTimeoutMs + deadlineGraceMs`, combined with the caller's own `signal`                                   |
| Connections   | The admin pool's `maxConnections`; a read that cannot get one within `readTimeoutMs` is refused (`database.admin_busy`) |
| Concurrency   | At most `maxConnections` reads run at once per connection                                                               |
| Response size | Follows from rows times the text cap, both of which `describeConfig()` publishes                                        |
| Server load   | An identical read within `cacheTtlMs` sends no statement; identical reads in flight share one                           |
| Memory        | At most 128 results are held (`MAX_ADMIN_CACHE_ENTRIES`), each no larger than the largest possible response             |

There is no time window: these are reads of current state and of counters the server accumulates,
not of a time series.

---

## 🚨 Outage Translation

A route handler needs nothing. `BymaxDatabaseModule` registers a factory provider under
`APP_INTERCEPTOR` that returns a `DatabaseOutageInterceptor`, so a handler whose query reaches a
database that is down answers **503 `database.unavailable`**, rendered by your exception filter:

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

The interceptor acts on the error path only and never writes a response:

| The handler failed with                             | The interceptor                                              |
| --------------------------------------------------- | ------------------------------------------------------------ |
| A `DatabaseException`, whatever its code            | Rethrows it, by identity                                     |
| Any other `HttpException`                           | Rethrows it, by identity, without inspecting its `cause`     |
| Anything else in which an outage is found           | Throws `database.unavailable`, the original error on `cause` |
| Anything else                                       | Rethrows it, by identity: a defect stays a 500               |
| Any error, with `isOutageTranslationEnabled: false` | Rethrows it, by identity                                     |

A raw driver error, an ORM error that keeps the driver's on `cause`, and an ORM error covered by an
`outageClassifiers` entry are all errors "in which an outage is found". An ORM that wraps the
driver's error in a class of its own, without keeping it on `cause`, needs one `outageClassifiers`
entry written once in the wiring; the interceptor and `guard` both use it.

A failure the driver raises on the client, with no SQLSTATE (a SASL/SCRAM exchange that fails, for
example), is not classified as an outage: it surfaces raw, as a defect does.

When an admin read is aborted by the caller's `signal` or outlives its deadline, the library sends the
server a cancel request on a separate connection, so the statement stops on the server and not only on
the client. It is the driver's own protocol message, built the way the driver builds its own cancel: from the
session's process id and secret key, over a connection that carries the session's TLS settings; when the session uses TLS, the request is
sent only once that connection is secure. A server that rejects it leaves the statement to its server-side time limit.

The 503 body is the exception's own response object:

```json
{
  "error": {
    "code": "database.unavailable",
    "message": "…",
    "details": { "connection": "default", "reason": "unreachable" }
  }
}
```

With the envelope filter of `@bymax-one/nest-core` the client receives the family's envelope with the
same `code` and `message`; for a status of 500 or above that filter omits `details` by default, and
the exception with its `cause` goes to your unexpected-error sink. Without it, NestJS's own filter
serializes the response object above. The library ships **no** exception filter: exactly one filter
answers a request, and yours is that one.

### What the interceptor does not reach

NestJS runs middleware and guards before interceptors, and exception filters after them. Database
work done in a middleware or a guard (a session lookup in an authentication guard is the usual
case) is outside the interceptor, as is everything that is not a request: a queue worker, a
scheduled job, a lifecycle hook. There, ask for the translation with `guard()`, once, where your
data access is funnelled:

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

`guard(work, name?)` runs `work`, rethrows an unreachable error as `database.unavailable` and
rethrows anything else unchanged. Using `guard` and the interceptor together is safe: `guard`
translates first and the interceptor passes a `DatabaseException` through. When a handler streams
and the database fails after the first byte, the status line is gone and no filter can change it;
the interceptor still translates the error the stream ends with.

To translate on some controllers only, set `isOutageTranslationEnabled: false` and bind
`DatabaseOutageInterceptor` yourself with `@UseInterceptors`: a bound instance translates whatever
the option says.

---

## 🔌 Engines and Adapters

| Engine     | Subpath      | Driver (optional peer) | Status                                   |
| ---------- | ------------ | ---------------------- | ---------------------------------------- |
| PostgreSQL | `./postgres` | `pg`                   | Available — the first adapter            |
| MongoDB    | `./mongodb`  | `mongodb`              | Planned — reserved subpath, not exported |
| MySQL      | `./mysql`    | `mysql2`               | Planned — reserved subpath, not exported |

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

Implement `IDatabaseAdapter`, declare your capabilities honestly, and run the conformance kit
(`ADAPTER_CONFORMANCE_CASES`) from `@bymax-one/nest-database/testing` against a real container of
your engine. The checklist, the cases and what an adapter may not do are in
[section 16 of the specification](./docs/technical_specification.md#16-writing-a-new-adapter).

---

## 🧑‍💼 Admin Reads

`@bymax-one/nest-database/admin` registers `DatabaseAdminService`. It is a separate subpath on
purpose: importing it is a reviewable act, and an application that does not wire it cannot resolve
it. Wiring it never fails because of the server's state.

| Method                                 | Reads                                                                  | Returns                                      |
| -------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| `listConnections()`                    | Nothing (in-memory): name and engine, nothing that identifies a server | `DatabaseConnectionSummary[]`                |
| `describeCapabilities(connection?)`    | Nothing (in-memory)                                                    | `DatabaseCapabilities`                       |
| `describeConfig(params?)`              | Source state, the admin role's access and the server version           | `DatabaseAdminConfig`                        |
| `getPoolFigures(connection?)`          | Nothing (in-memory counters)                                           | `DatabasePoolSnapshot`                       |
| `getStoreSize(params?)`                | Store size                                                             | `AdminReadEnvelope<StoreSize>`               |
| `listDatasets(params?)`                | The largest datasets, by `total_bytes` or `record_estimate`            | `AdminReadEnvelope<DatasetListResult>`       |
| `getSessionsByState(params?)`          | Sessions by state and by masked client                                 | `AdminReadEnvelope<SessionsByState>`         |
| `listSlowOperations(params?)`          | The slowest operations, by `total_time`, `mean_time` or `calls`        | `AdminReadEnvelope<SlowOperationListResult>` |
| `getEngineSection(key, params?)`       | One engine-specific section                                            | `AdminReadEnvelope<T>`                       |
| `resolveEngineSection(connection, id)` | Nothing (in-memory): turns a route parameter into a section key        | `EngineSectionKey<unknown>`                  |

Every method that reads from a server takes one parameter object: `connection` names the connection
(default `'default'`), `signal` lets a closed HTTP request cancel the read and `shouldBypassCache`
asks for a result read now. Every violation is `database.invalid_query`, except a `limit` above
`maxLimit` (`database.limit_exceeded`) and an unknown `connection`
(`database.connection_not_found`).

| Parameter           | On                                                  | Rule                                                                  |
| ------------------- | --------------------------------------------------- | --------------------------------------------------------------------- |
| `connection`        | all                                                 | A registered name                                                     |
| `signal`            | all reads                                           | An `AbortSignal`, optional                                            |
| `shouldBypassCache` | all reads                                           | A boolean, default `false`                                            |
| `limit`             | `listDatasets`, `listSlowOperations`, list sections | Integer, 1 to `maxLimit`; default `defaultLimit`                      |
| `sortBy`            | `listDatasets`                                      | One of `capabilities.datasetSortKeys`; default `'total_bytes'`        |
| `sortBy`            | `listSlowOperations`                                | One of `capabilities.slowOperations.sortKeys`; default `'total_time'` |
| `minCalls`          | `listSlowOperations`                                | Integer, 1 to 1000000; default `minCallsDefault`                      |

An unknown property on a parameter object is refused: a caller that passes `where`, `schema` or
`query` learns at once that no such parameter exists. A parameter is validated by type and value
before anything is sent; a string is never coerced to a number.

### Not supported, not available, and the remedy

Every server read resolves an envelope with one of three states:

| `status`        | Meaning                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------- |
| `ok`            | `data` holds the result                                                                        |
| `not_supported` | This engine cannot answer this read (a fact about the engine, known without asking the server) |
| `not_available` | The engine can, this server cannot today: `reason` and a `remedy` code say why and what to do  |

Neither of the last two is an error: render both as states. `reason` is one of
`source_not_installed`, `source_not_loaded`, `source_disabled`, `insufficient_privilege` and
`not_a_member`. The `remedy` code maps to the instruction below (`null` when none applies; a role
refused on a read other than slow operations carries no remedy):

| Remedy code                 | What to tell the operator                                                               |
| --------------------------- | --------------------------------------------------------------------------------------- |
| `postgres.create_extension` | Run `CREATE EXTENSION pg_stat_statements` in this database                              |
| `postgres.preload_library`  | Add `pg_stat_statements` to `shared_preload_libraries` in `postgresql.conf` and restart |
| `postgres.grant_pg_monitor` | Grant `pg_monitor` to the admin role. The same grant clears `hasHiddenOperations: true` |

### The result cache and its two markers

The service reuses a result for a short time, so that several dashboards open on the same screen,
or one that refreshes faster than the figures change, cost the server one read. The cache is in
memory, in the process, with no dependency.

Every envelope carries two markers:

- `readAt` — when the server read that produced the result finished (ISO 8601, by your clock). For a
  cached result it is the time of that earlier read, so `now - readAt` is the age. The library
  computes no age: it would be stale by the time it was rendered.
- `isCached` — `true` when this call sent no statement: the result was read for an earlier call
  within `cacheTtlMs`, or for a concurrent identical call.

`shouldBypassCache: true` skips the lookup, reads the server (or joins an identical read already in
flight) and replaces the entry; it is the dashboard's reload button. `cacheTtlMs: 0` stores
nothing and shares nothing.

| Aspect       | Rule                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| Lifetime     | `cacheTtlMs` (default 5000) counted from `readAt`; the cache starts no timer                                 |
| Size         | At most 128 entries for all connections together; the entry with the oldest `readAt` is dropped first        |
| Stored       | `ok` and `not_available` results                                                                             |
| Never stored | A rejection of any kind, and a `describeConfig()` result with `isReachable: false` or a rejected live member |
| Not stored   | `not_supported`: it is answered from the capabilities and never reaches a server                             |
| Holds        | Finished results only: no raw client address, no withheld text and no driver error is reachable through it   |

The cache is per process: each instance of an application keeps its own, so ten instances behind a
load balancer cost the server up to ten reads per lifetime, not one.

### Operation text and the four withholding reasons

Operation text is the one field of the admin surface that can carry your application's data, so the
rule is **fail-closed**: a text is returned when the library has established that it is safe to
return, and withheld in every other case. A text is `null` when it could not be returned, and
`textWithheldReason` says why. Four rules apply in this order and the first that withholds decides:

| `textWithheldReason` | Applied by | Meaning                                                                                   |
| -------------------- | ---------- | ----------------------------------------------------------------------------------------- |
| `server_withheld`    | Adapter    | The server did not show the text to the admin role                                        |
| `not_recorded`       | Adapter    | The source holds no text for the operation                                                |
| `possible_literal`   | Adapter    | The text is not proved free of constants (a string, a number, a type modifier, a comment) |
| `sensitive_pattern`  | Service    | The text contains a built-in or an additional sensitive pattern                           |

A row without its text keeps its identifier and every figure: withholding removes a text, never a
row.

- **The constant check.** A source that normalises statements is not taken on trust. The adapter
  checks the text it is about to return with a deterministic, pure function written for its engine's
  syntax, returns the text only when it finds no constant, and errs toward withholding. It has no
  switch. Some harmless texts are withheld as a result: a statement with a number, a type modifier
  (`varchar(255)`) or a comment the server left in place is returned without its text.
- **Sensitive patterns.** The service withholds the text of any operation that contains, without
  regard to case, one of the built-in patterns `password`, `passwd`, `secret`, `token`,
  `credential`, `authorization`, `private key`, `api key` and `apikey`. The check is on by default
  and **cannot be turned off**. Extend it with `additionalSensitivePatterns` for the words your
  schema uses (`ssn`, `iban`, `card_number`); nothing removes a built-in one. A pattern is a literal
  string, never a regular expression, and it is never sent to a server.
- **Length.** Capped at `statementTextMaxLength` (default 1000 UTF-16 units), on the server and again
  in the service. With **`statementTextMaxLength: 0`** each text the adapter returned becomes the
  empty string, marked `isTextTruncated: true`, with `textWithheldReason: null`; a text the adapter
  withheld stays `null` with its own reason. Use it where policy forbids statement text outside the
  database.
- **Hidden operations.** When the source hides some operations from the admin role altogether (on
  PostgreSQL, another role's statements without `pg_read_all_stats`), the list carries
  `hasHiddenOperations: true`; when nothing visible ranks and something is hidden, the read answers
  `not_available` with `insufficient_privilege`. `hasHiddenOperations` is `false` when nothing is
  hidden.
- **Out of scope.** A value your application writes into an identifier, an alias or a table name is
  not a constant to any parser and is returned with the identifier. That is the application's
  defect. A value written into a comment is withheld, with the whole text.

### Client addresses

Any client address that leaves the service is masked, and masked **before** it is grouped: two
sessions from `203.0.113.47` and `203.0.113.48` are one entry of 2.

| Input                 | Output          |
| --------------------- | --------------- |
| `203.0.113.47`        | `203.0.113.x`   |
| `2001:db8:12:3400::5` | `2001:db8:12:x` |
| `::ffff:203.0.113.47` | `203.0.113.x`   |
| anything unparseable  | `x`             |

Two flags describe the counts. `hasExactCounts` is `true` when every distinct raw address the admin
role can see was read (a count is exact for the sessions whose address the role can see) and
`false` beyond `clientAddressLimit` distinct addresses, where a count is a floor. `isTruncated` is
`true` when more than `clientLimit` masked groups existed; it says nothing about the counts.

### `describeConfig()` and `adminAccess`

`describeConfig()` returns the bounds, the adapter's own description (driver, pool budget, TLS,
never a host), the capabilities, `isReachable`, the live state of the slow-operation source, the
server version and `adminAccess`. It never rejects because the server is down, and it carries no
member for the name of the store, a host or a user name.

- `serverVersion` is the version string **as the server reports it**, copied unparsed. It is `null`
  when the server is unreachable, the read was rejected, or the engine reports none.
- `adminAccess` is `{ isSuperuser, canWrite }`, each `null` when the check was not answered. On a
  monitoring account `isSuperuser: true` or `canWrite: true` is a finding. `canWrite: false` is not
  a proof of read-only: it means none of the documented conditions holds, and it does not examine
  the privileges on functions, default privileges or large objects, and it does not see a privilege a superuser
  deliberately granted on an object of `pg_catalog`.

### Engine-specific sections

`describeCapabilities()` lists the sections an adapter declares; PostgreSQL declares four, whose
typed keys are in `POSTGRES_SECTIONS`:

| Section id                   | Key                                  | Content                                                                     |
| ---------------------------- | ------------------------------------ | --------------------------------------------------------------------------- |
| `postgres.vacuum`            | `POSTGRES_SECTIONS.vacuum`           | Dead rows and maintenance history per table (a list section)                |
| `postgres.buffer_cache`      | `POSTGRES_SECTIONS.bufferCache`      | The shared-buffer hit ratio of this database                                |
| `postgres.database_activity` | `POSTGRES_SECTIONS.databaseActivity` | The cumulative counters of this database                                    |
| `postgres.server`            | `POSTGRES_SECTIONS.server`           | What kind of server answered, and what the admin role may do beyond reading |

A section whose descriptor is a list takes `limit`. **`limit` is refused with
`database.invalid_query` on a section that is not a list.** An id received as a string (a route
parameter) goes through `resolveEngineSection(connection, id)`, which matches it against the
declared list and throws `database.unknown_section` otherwise.

### The controller is yours

The library ships the **service**. The controller and the guard are the application's: the
library does not authenticate and ships no route.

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
cache and the error codes are the library's. A rejected read needs no handling there either: it is a
`DatabaseException`, and your exception filter renders it.

---

## 📊 Observability

### Readiness

`DatabaseHealthIndicator` (name `database`) pings the application pool of every connection with
`isRequiredForReadiness: true`, in parallel, with a time limit of 2000 ms per connection and the
aggregator's `signal` passed through. It is `up` when every required connection answered and `down`
when any failed or timed out. It writes nothing. Its `details` are
`{ connections: { [name]: 'up' | 'down' } }` and, for a connection that is down, a `reasons` map from
the closed set of outage reasons (`unknown` when the failure was not an outage): never a message, a
host or a stack. A connection with `isRequiredForReadiness: false` is reported and does not decide
the status.

An exhausted application pool makes the probe time out and readiness go `down`: honest, and also how
one slow dependency removes every instance from rotation at once. If you prefer otherwise, set
`isRequiredForReadiness: false` on the connection and alert on the `waiting` gauge.

### Metrics

`DatabasePoolMetrics` registers on the registry `@bymax-one/nest-core` hands it, never on a default
registry. A scrape performs no I/O. Every label is a member of a closed set, and a sample exists for
each combination from the first scrape. `pool` is `application` or `admin`.

| Name                                           | Type      | Labels                                    | Meaning                                                                   |
| ---------------------------------------------- | --------- | ----------------------------------------- | ------------------------------------------------------------------------- |
| `bymax_database_pool_connections`              | gauge     | `connection`, `engine`, `pool`, `state`   | Open connections. `state`: `in_use`, `idle`                               |
| `bymax_database_pool_waiting`                  | gauge     | `connection`, `engine`, `pool`            | Callers queued for a connection; absent when the driver cannot report it  |
| `bymax_database_pool_limit`                    | gauge     | `connection`, `engine`, `pool`            | The most connections the pool may open                                    |
| `bymax_database_pool_acquire_duration_seconds` | histogram | `connection`, `engine`, `pool`, `outcome` | Time to obtain a connection. `outcome`: `acquired`, `timeout`, `error`    |
| `bymax_database_pool_events_total`             | counter   | `connection`, `engine`, `pool`, `event`   | `connection_opened`, `connection_closed`, `idle_error`, `cancel_not_sent` |
| `bymax_database_admin_reads_total`             | counter   | `connection`, `engine`, `read`, `outcome` | Admin reads not answered from the cache, by outcome                       |
| `bymax_database_admin_cache_hits_total`        | counter   | `connection`, `engine`, `read`            | Admin reads answered from the cache                                       |

- Histogram buckets, in seconds: `0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10`.
  The histogram counts the acquisitions that end after the metrics were registered.
- `read` is one of `store_size`, `datasets`, `sessions`, `slow_operations`, `admin_access`,
  `slow_operation_source`, `server_version` and `section`; `outcome` of an admin read is one of `ok`,
  `not_supported`, `not_available`, `timeout`, `busy`, `unavailable` and `error`.
- The ratio of the two admin counters is the cache's effect.

### Events and log codes

`events.onEvent(event, data)` receives lifecycle and pool events through one callback; the library
embeds no logger. Each event has a stable log code in `DATABASE_LOG_EVENTS`:

| Event               | Log code                     |
| ------------------- | ---------------------------- |
| `pool_opened`       | `DATABASE_POOL_OPENED`       |
| `ready`             | `DATABASE_READY`             |
| `connection_opened` | `DATABASE_CONNECTION_OPENED` |
| `connection_closed` | `DATABASE_CONNECTION_CLOSED` |
| `idle_error`        | `DATABASE_IDLE_ERROR`        |
| `cancel_not_sent`   | `DATABASE_CANCEL_NOT_SENT`   |
| `unavailable`       | `DATABASE_UNAVAILABLE`       |
| `closing`           | `DATABASE_CLOSING`           |
| `closed`            | `DATABASE_CLOSED`            |
| `shutdown_timeout`  | `DATABASE_SHUTDOWN_TIMEOUT`  |
| `hook_failed`       | `DATABASE_HOOK_FAILED`       |

---

## 🏗️ Architecture

The package runs **inside** your NestJS application as a dynamic module — not as a separate service:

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

### Trust boundaries

| Party                         | Trusted with                                                                 | Not trusted with                                                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| The application's own process | The credentials, the native handle, the original error on `cause` and events | —                                                                                                                     |
| An adapter                    | Everything the process is (it runs in it)                                    | Enforcing the admin bounds alone: the core re-applies them                                                            |
| A caller of `./admin`         | Typed parameters within the bounds                                           | Statement text, identifiers, hosts, unbounded reads                                                                   |
| A reader of an admin response | Aggregated figures, capped text proved free of constants, masked addresses   | Credentials, hosts, literal values, full addresses                                                                    |
| A reader of an error response | A code, a connection name, a reason from a closed set                        | Anything the driver or the server said                                                                                |
| The database server           | Returning rows                                                               | Choosing identifiers that reach statement text unquoted; having replaced every constant in a text it calls normalised |

### The admin surface is operator-only

Its reads describe a whole database, not one tenant's part of it. No parameter narrows a read to a
tenant, because the server holds no such attribution. Mount it behind your platform-administrator
guard, never behind a tenant-level one. The library does not know what a tenant is: tenant
isolation in the data (a `tenant_id` column, row-level security, a schema per tenant) is your
application's, on top of the handle. Statement text can carry a tenant's identifier in a
schema-per-tenant design, which is one more reason for the guard.

### A dedicated monitoring role

Give the admin pool the credentials of a role that can read statistics and nothing else (see the
[setup guide](#-setup-guide-postgresql)). Without it the admin pool falls back to the connection's
own credentials, still bounded and still inside a read-only transaction, and `describeConfig()`
reports which case is running (`adapter.hasDedicatedAdminCredentials`) and what the account may do
(`adminAccess`).

### Security Checklist

When integrating `@bymax-one/nest-database` in production, verify each of the following:

- The admin controller sits behind your platform-administrator guard
- The admin pool uses a dedicated role with `pg_monitor` and no privilege on application schemas
- TLS is configured through `ssl`; the library never disables certificate verification for you
- Your logger does not forward the raw `error` of an event to a client
- Your SQL binds values as parameters; a statement recorded with a literal is returned without its text
- A value your application writes into an identifier, alias or table name is your defect: the library cannot see it
- `describeConfig().adminAccess` reads `isSuperuser: false` and `canWrite: false` for the admin role
- A guard or a middleware that queries the database wraps that work in `guard()`
- `pg_stat_statements.track_utility` is `off` if utility statements must never be recorded

---

## 🛡️ Security Table

| Layer               | Implementation                                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Query surface       | None: every statement is a module-level constant (one audited completion per adapter aside); caller values are bind parameters                                                          |
| Read-only guarantee | Build gate over every statement, `READ ONLY` transaction, end-to-end proof under a role that cannot write                                                                               |
| Time limit          | `statement_timeout` set per read inside its transaction, plus a client deadline                                                                                                         |
| Connection budget   | A separate admin pool, 2 connections by default, 5 at most                                                                                                                              |
| Statement text      | Returned only when a deterministic check finds no constant in it; capped at 1000 characters; withheld on a built-in or an additional sensitive pattern                                  |
| Client addresses    | Masked (`203.0.113.x`) before grouping; a count of visible sessions is exact unless the result says it is a floor                                                                       |
| Result cache        | In memory, 5 seconds by default, 128 entries at most; holds finished results only, never a failure                                                                                      |
| Over-privilege      | `describeConfig()` reports whether the admin role is a superuser or holds a write privilege                                                                                             |
| Credentials         | Never in a result, an error, an event field or a metric; proved by a sentinel test                                                                                                      |
| Error responses     | A code, a connection name and a reason from a closed set; the original error stays on `cause`                                                                                           |
| Metric labels       | Closed sets only                                                                                                                                                                        |
| TLS                 | `ssl` goes to the driver unchanged; the library adds no default, never sets `rejectUnauthorized: false`, and never copies a certificate or key into a description, an error or an event |
| Supply chain        | `"dependencies": {}`: every package is a peer you pin. From `1.0.0` the release workflow publishes with npm provenance; `0.1.0` has a registry signature only                           |

---

## 🐘 Setup Guide (PostgreSQL)

The pool needs nothing but a reachable database. What follows is for the admin reads.

### 1. The monitoring role

```sql
CREATE ROLE app_monitor LOGIN PASSWORD '<generated>';
GRANT CONNECT ON DATABASE app TO app_monitor;
GRANT pg_monitor TO app_monitor;
ALTER ROLE app_monitor SET default_transaction_read_only = on;
ALTER ROLE app_monitor CONNECTION LIMIT 5;
```

- `pg_monitor` is a member of `pg_read_all_settings`, `pg_read_all_stats` and `pg_stat_scan_tables`.
- `pg_read_all_stats` lets the role see other roles' sessions and statements. Without it the session
  read counts every row it may not inspect under `unknown`, and the slow-operation read can be
  partial (`hasHiddenOperations: true`) or `not_available` / `insufficient_privilege`. With it,
  `hasHiddenOperations` is `false`.
- Grant nothing on the application's schemas.
- The connection limit caps what a misconfigured dashboard can open; keep it at or above
  `admin.maxConnections` times the number of application instances.
- Pass the role's credentials in `admin`.
- `describeConfig().adminAccess` should then read `{ isSuperuser: false, canWrite: false }`. A `true`
  in either member means the role holds more than this guide grants; the `postgres.server` section
  says which check answered. On a database upgraded from version 14 or earlier, revoke `CREATE` on
  the schema `public` from `PUBLIC`, or `canWrite` is `true` for every role.

### 2. `pg_stat_statements`

1. Add the library to `shared_preload_libraries` in `postgresql.conf`:

   ```
   shared_preload_libraries = 'pg_stat_statements'
   ```

   If the setting already lists other libraries, append to the list; do not replace it.

2. **Restart the server.** A reload is not enough: the module needs shared memory.
3. Create the extension in the application's database, as a superuser or the database owner:

   ```sql
   CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
   ```

4. Query identifier calculation must be enabled: it is, automatically, when `compute_query_id` is
   `auto` (the default) or `on`.

On a managed service the first two steps are a parameter-group or configuration-panel setting and a
restart the provider performs; the third is the same statement.

When any step is missing, nothing throws: the read answers `not_available` with the remedy
`postgres.preload_library`, `postgres.create_extension` or `postgres.grant_pg_monitor`.

| Setting                             | Default | Effect                                                                                                                                                                                             |
| ----------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pg_stat_statements.max`            | `5000`  | Distinct statements tracked; the least-executed are dropped beyond it. Raising it reduces the texts the library has to withhold                                                                    |
| `pg_stat_statements.track`          | `top`   | `top`, `all` or `none`. With `none` the view is empty                                                                                                                                              |
| `pg_stat_statements.track_utility`  | `on`    | Whether utility commands are tracked. On version 15 their text keeps its constants and the library withholds it; `off` keeps statements such as `ALTER ROLE … PASSWORD` out of the view altogether |
| `pg_stat_statements.track_planning` | `off`   | Planning time; not used by this library                                                                                                                                                            |
| `pg_stat_statements.save`           | `on`    | Whether statistics survive a restart                                                                                                                                                               |

### 3. Timeouts

Do not set `statement_timeout` in `postgresql.conf`: the documentation advises against it "because it
would affect all sessions". The library sets it per admin read, inside the read's transaction. For the
application pool use `statementTimeoutMs`, or set it on the application's role.

### 4. Adopting the library in an application or a template

- **Set the application pool's timeouts.** `statementTimeoutMs`, `lockTimeoutMs` and
  `idleInTransactionSessionTimeoutMs` have no default: left unset, a statement, a lock wait or an
  idle transaction is bounded only by the server's own setting. Choose values, or set them on the
  application's role (required behind a pooler, see [PgBouncer](#pgbouncer-in-transaction-mode)).
- **Set `ssl` explicitly for every remote host.** The library adds no default, so an absent `ssl`
  leaves the choice to the driver's environment. Use `ssl: true` or Node TLS options, and keep
  certificate verification on. Check `describe().isTlsEnabled`: `null` means the options do not decide.
- **Give `./admin` its own role.** Connect the admin pool as a dedicated monitoring role that is a
  member of `pg_monitor` and holds no privilege on application schemas (section 1 above), and do not
  give it the application's role.
- **Register the module once.** Declare every connection under `connections` of a single
  `BymaxDatabaseModule.forRoot()` or `forRootAsync()`. A second registration is not supported.

---

## 🛠️ Operating Notes

### PostgreSQL versions

The supported majors are **15, 16, 17, 18 and 19**; the end-to-end suites run on 15 and 19, with
images pinned by digest. The statements use only columns present, under the same name, in all of
them, so none is version-conditional. A server older than 15 is **not refused at boot**: the pool
works on any server `pg` supports, but the admin reads are unproven there. `describeConfig().serverVersion`
and the `postgres.server` section report the version.

### Partitioned tables and materialized views

The dataset list is read from `pg_stat_user_tables`. On PostgreSQL 15 and 19, for a partitioned table
with two partitions and a materialized view, the dataset read lists **a row for the partitioned
parent, a row for each partition and a row for the materialized view**. Every one is reported with
`kind: 'table'`; the parent holds no storage of its own, so it is listed as an empty table. A dashboard
that wants only leaf tables must filter the partitioned parents itself.

### PgBouncer in transaction mode

A pooler in transaction mode is supported, and the end-to-end suite proves the admin reads through
PgBouncer on PostgreSQL 19. PgBouncer's feature table states that under transaction pooling `SET` /
`RESET`, `LISTEN`, session advisory locks and SQL-level `PREPARE` are never supported.

| What the library does                                                                              | Under transaction pooling                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin envelope: `set_config(…, true)` inside a transaction                                         | Safe: the setting is transaction-local                                                                                                                                                                                                                                                                                                                                                                                      |
| Admin reads: unnamed statements with bind parameters                                               | Safe: no named prepared statement is created                                                                                                                                                                                                                                                                                                                                                                                |
| `statementTimeoutMs`, `lockTimeoutMs`, `idleInTransactionSessionTimeoutMs` of the application pool | Sent by `pg` as startup parameters. PgBouncer **refuses the connection** with an error naming `statement_timeout` unless the parameter is in `ignore_startup_parameters`; when it is listed, the connection opens and the server connection runs with the server's own setting, **not** the value the pool asked for (`0` in the test, against `7s` on a direct connection). Set these on the role or in the pooler instead |
| `applicationName`                                                                                  | Tracked by PgBouncer as a startup parameter                                                                                                                                                                                                                                                                                                                                                                                 |
| Sessions read                                                                                      | Counts the pooler's server connections, not your application's clients; `byClient` shows the pooler's address                                                                                                                                                                                                                                                                                                               |
| Pool figures                                                                                       | Describe the application's pool to the pooler, which is what the application can saturate                                                                                                                                                                                                                                                                                                                                   |
| `pool.max`                                                                                         | Should not exceed what the pooler admits for the role; the library cannot see that limit                                                                                                                                                                                                                                                                                                                                    |

The same reasoning covers any proxy that multiplexes sessions. There is no "pooler mode" option
because none is needed.

### Read replicas

Register a replica as its own named connection with its own adapter instance; the library routes
nothing between connections. Statistics are per server, so a dashboard that shows both names both.
`postgres.server` reports `isInRecovery`, which tells a replica from a primary. A replica may cancel
a long read that conflicts with recovery; that is reported as `database.admin_read_failed`, and the
dashboard's next refresh retries.

### TLS

`ssl` is passed to the driver, which hands it to Node's TLS layer. The library adds no default and
removes none, and it never sets `rejectUnauthorized: false`. `describe().isTlsEnabled` is `true` when
`ssl` is `true` or an object, `false` when it is `false`, and `null` when the options do not decide:
`ssl` is absent, or a connection string (the application's or the admin's) carries `ssl`, `sslmode`,
`sslcert`, `sslkey`, `sslrootcert` or `sslnegotiation`. The driver lets those URL parameters replace
`ssl` entirely, so `ssl: true` beside `sslmode=disable` connects in plaintext; the URL wins, and the
library does not claim a value it cannot prove. When neither the options nor the URL say, the
driver's environment applies (`PGSSLMODE`).

### Shutdown

Pools close at application shutdown, in reverse order of opening, after the HTTP server has stopped,
within `shutdownTimeoutMs`. A connection still checked out at the deadline is destroyed, and
`shutdown_timeout` is reported through `events.onEvent` with the count and never thrown.

---

## ⚠️ Known Limitations

1. **One adapter.** Only PostgreSQL in the first version.
2. **Estimates.** Record counts are the server's estimates and can be far from exact on a table that has not been analysed.
3. **The dataset read is linear in the number of tables.** Sizes are computed for every user table before sorting.
4. **Lifetime averages.** The buffer-cache ratio and the statement statistics accumulate since a reset; they do not describe the last minute. Rates belong to your metrics pipeline.
5. **One database per connection.** The admin reads describe the database the connection addresses, not the whole cluster.
6. **No hot reload.** Changing an option requires a restart.
7. **Behind a pooler, sessions are the pooler's.** See [PgBouncer](#pgbouncer-in-transaction-mode).
8. **Automatic outage translation stops at the interceptor's reach.** Database work in a guard, a middleware, a worker or a job is translated only where you call `guard()`.
9. **Partitioned tables and materialized views** are listed as described [above](#partitioned-tables-and-materialized-views).
10. **`max_connections` is the server's ceiling**, shared by every database and role; the library cannot know the share available to one application.
11. **Some harmless texts are withheld.** A statement with a number, a type modifier (`varchar(255)`) or a comment the server left in place is returned without its text.
12. **The cache is per process.** Each instance keeps its own.
13. **`canWrite: false` is not a proof.** It means none of the documented conditions holds; it does not examine the privileges on functions, default privileges or large objects, and for a role it can switch to it reads only that role's attributes, its `CREATE` on the database, its write privileges on tables, views, foreign tables and sequences, and what it owns. The scans skip the schemas `pg_*` and `information_schema`, so a privilege a superuser deliberately granted on an object of `pg_catalog` is not seen.
14. **A cancel that fails after the adapter has closed is not reported** (no channel remains).
15. **Catalog identifiers and versions are returned verbatim.** A schema, table or index name, and `serverVersion`, reach the response exactly as the server spelled them. The host encodes them for the medium it shows them in (HTML, a terminal, a log line).
16. **Client groups can be floors.** Beyond `clientAddressLimit` distinct addresses a count is a lower bound, and the result says so.
17. **The role closure is not bounded by the scan limit.** On PostgreSQL 16+ the roles the admin role can become are followed to a fixed point, and the cost grows with the depth of an unbroken `ADMIN`/`SET` chain. Measured on PostgreSQL 19.0, a chain 3000 roles deep takes 5.9 s and about 1700 deep passes the default 2 s read timeout; the read then fails with `57014` and returns no value, so nothing is fabricated. Only a database operator can build such a chain.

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

The library sits between an application and its data, so it is held to the family's bar — every
behaviour pinned so that a regression **fails a test**:

- **100% coverage** — statements, branches, functions and lines, as a release gate
- **100% mutation score** — [Stryker](https://stryker-mutator.io/) with a `break` threshold of 100
- **End-to-end proof on a real server** — PostgreSQL containers pinned by digest, on the oldest and the newest supported version, and through PgBouncer
- **A conformance kit every adapter passes** — the same cases, against a real container of each engine
- **No `any`, no suppression directive, JSDoc on every export, timeless comments**

> [!NOTE]
> Line coverage proves a line _executed_ under test; mutation testing proves a test _would fail_ if
> that line were wrong. The gates are listed in
> [section 18 of the specification](./docs/technical_specification.md#18-testing-strategy-and-quality-gates).

---

## 📖 API Reference

Signatures, parameter rules and return shapes are in the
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

### 🪪 Error Codes

Every failure the library raises is a `DatabaseException` with a stable code. The catalogue is
append-only: a code is never renamed or removed without a release that says so.

| Code                            | HTTP | When                                                                                                                                  |
| ------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `database.invalid_options`      | 500  | An option of the module, of an adapter or of the admin module is malformed (refused at registration); `details.option` names the path |
| `database.adapter_incompatible` | 500  | An adapter was built for another contract version                                                                                     |
| `database.driver_missing`       | 500  | The driver peer of the chosen adapter is not installed; `details.engine` names the engine                                             |
| `database.connection_not_found` | 404  | No connection is registered under the given name                                                                                      |
| `database.not_ready`            | 503  | Used before the connection was opened or after shutdown began                                                                         |
| `database.unavailable`          | 503  | The database could not be reached or did not answer; `details.reason` is one of the outage reasons; the original error is on `cause`  |
| `database.invalid_query`        | 400  | A parameter failed validation                                                                                                         |
| `database.limit_exceeded`       | 400  | `limit` is above `maxLimit`                                                                                                           |
| `database.unknown_section`      | 404  | The connection's adapter declares no such section                                                                                     |
| `database.read_timeout`         | 503  | An admin read reached its server-side time limit or its client deadline                                                               |
| `database.admin_busy`           | 503  | No connection of the admin pool became free within the read's time limit                                                              |
| `database.admin_read_failed`    | 500  | An admin read failed for a cause that is neither an outage nor a timeout                                                              |
| `database.shutdown_timeout`     | 500  | Closing the pools exceeded the time limit (reported through `events.onEvent`, never thrown)                                           |

"Not supported by this engine" and "not available on this server" are not error codes: they are
`status` values of a successful response.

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

> [!NOTE]
> **Version `1.0.1` — pre-stable.** While the API is pre-stable, breaking changes ship in minor and
> patch releases, so the version number carries no compatibility information. The **Apply to a
> consumer** note of each [`CHANGELOG.md`](./CHANGELOG.md) entry is the compatibility contract: read
> it before you upgrade. Error codes are append-only; metric names, label names, log event codes,
> section ids and remedy codes are public contracts.

| Component               | Supported                               | Proved in CI on                      | Note                                                               |
| ----------------------- | --------------------------------------- | ------------------------------------ | ------------------------------------------------------------------ |
| Node.js                 | `>= 26.0.0`                             | 26                                   | `engines.node`                                                     |
| NestJS                  | 12 (`^12.6.0`)                          | The floor and the latest 12          | NestJS 11 is not supported                                         |
| `@bymax-one/nest-core`  | `^1.8.3`                                | The floor and the latest 1.x         | Optional; needed by `./observability` only                         |
| `@prometheus-io/client` | `^0.16.1`                               | The floor and the latest 0.16        | Optional; `prom-client` is not supported                           |
| `rxjs`                  | `^7.0.0`                                | The version NestJS 12 installs       |                                                                    |
| TypeScript (consumers)  | 5.x and later                           | The version the repository builds on | Declarations use no syntax newer than 5.0                          |
| `pg`                    | `^8.23.0`                               | The floor and the latest 8           | The pure-JavaScript client; `pg-native` is not supported           |
| PostgreSQL              | 15, 16, 17, 18, 19                      | 15 and 19, images pinned by digest   |                                                                    |
| PostgreSQL < 15         | Pool: works. Admin reads: unproven      | —                                    | Not refused; not tested                                            |
| `pg_stat_statements`    | The version each supported server ships | 15 and 19                            | Optional: absent means a typed `not_available`                     |
| PgBouncer               | Session and transaction pooling         | Transaction pooling                  | See [PgBouncer](#pgbouncer-in-transaction-mode)                    |
| Modules                 | ESM only                                | By the packed-tarball smoke test     | Types ship as `.d.ts`; Node.js 26 `require()` loads the same files |

---

## 🚫 What This Library Does NOT Do

- **It does not authenticate.** `./admin` ships a service; the controller and the guard are yours.
- **It does not write through `./admin`.** No vacuum, no statistics reset, no session cancellation, no setting change.
- **It does not accept a query.** No SQL, no filter, no identifier, no connection string from a caller.
- **It does not model data.** No ORM, no query builder, no repositories, no migrations, no transactions helper.
- **It does not retry or break circuits.** It tells you the database is unreachable; the policy is yours.
- **It does not ship an exception filter.** The interceptor changes the error; the filter you chose renders it.
- **It does not translate outages outside route handlers by itself.** A guard, a middleware, a worker and a job call `guard()`.
- **It does not know tenants.** Admin reads are platform-wide; tenant isolation in the data is your application's. It creates no pool per tenant at run time.
- **It does not set up your server.** It reports that an extension or a privilege is missing; it never creates one.
- **It does not store time series.** Rates and latencies over time belong to your metrics pipeline.
- **It does not trace or measure each query.** Per-statement instrumentation belongs to the driver's own (OpenTelemetry's `pg` instrumentation).
- **It does not share its cache.** The admin cache is per process; there is no shared or persistent one.
- **It does not split reads and writes or shard.** Routing is a data-access decision, made across named connections.
- **It does not embed a logger.** Plug yours into `events.onEvent`.

---

## 🗓️ Planned Adapters

**MongoDB** (`./mongodb`) and **MySQL** (`./mysql`) are planned. Their subpaths are reserved and
**not exported**: nothing is built for them in this release. The adapter contract is written so that
they fit. Adding an adapter is a minor release: a new subpath and a new optional peer, with no change
for a consumer who does not use it.

---

## 🤝 Contributing

Contributions are welcome! Please read the [contributing guidelines](./CONTRIBUTING.md) before
submitting a pull request.

```bash
# Clone the repository
git clone https://github.com/bymaxone/nest-database.git
cd nest-database

# Install and run every gate
corepack enable
pnpm install --frozen-lockfile
pnpm verify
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
