# Changelog

All notable changes to `@bymax-one/nest-database` will be documented in this file. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Versioning is **not** strict [SemVer](https://semver.org/spec/v2.0.0.html) while this API is pre-stable: breaking changes ship in minor and patch releases by explicit `@bymax-one` policy, so a version number carries no compatibility information. The **Apply to a consumer** note, on the entries that carry one, is the compatibility contract — read it, not the number.

## [1.2.0] - 2026-12-19

The boot check of `PostgresAdminOptions.shouldRefuseWritableRole` now translates an outage into `database.unavailable`, a **breaking change** for an application that catches the raw driver error from `open()`; it ships in a minor release by the policy above. **Apply to a consumer** below.

### Fixed

- With `shouldRefuseWritableRole: true`, the boot reads the admin role before the module is ready. When that read failed on an outage, `open()` rethrew the driver's own error: its message names the host, the user or the database, and it carried no `database.*` code. The adapter now throws `database.unavailable` with the closed `reason` and the driver's error only on `cause`, as every other outage already does. A read that fails for any other reason still rethrows the error it raised. The pools are closed before either error is thrown.
- `SECURITY.md` listed `0.1.x` as the supported version; it lists `1.2.x`.

### Changed

- The `./postgres` size budget is raised for the translation above.

### Apply to a consumer

- An application that catches the error `open()` throws when the admin role check cannot connect must read `err.cause.code` (the driver's code, such as `ECONNREFUSED`) where it read `err.code`, and may match `err.code === 'database.unavailable'` and `err.details.reason` instead. An application that does not set `shouldRefuseWritableRole`, or that only lets the boot fail, has nothing to change.

## [1.1.0] - 2026-12-19

The `@bymax-one/nest-core` peer range starts at 1.8.3, a **breaking change** for an application that has 1.8.0, 1.8.1 or 1.8.2 installed; it ships in a minor release by the policy above. The library's own code and its API are unchanged: **Apply to a consumer** below.

### Security

- The peer range of `@bymax-one/nest-core` is `^1.8.3` (was `^1.8.0`), so it no longer admits 1.8.0 to 1.8.2, which carry GHSA-f5r7-rg7p-wrrc (low): a credential in a readiness failure message can reach the health log line and the transition sink. `./observability` plugs into that readiness path. The indicator of this library never puts a secret in a failure message, so the exposure was in `@bymax-one/nest-core`'s own handling.

### Apply to a consumer

- An application that has `@bymax-one/nest-core` 1.8.0, 1.8.1 or 1.8.2 installed must upgrade it to 1.8.3 or later: the peer range of this package no longer accepts those releases. An application without `@bymax-one/nest-core` installed has nothing to change.

## [1.0.2] - 2026-12-18

Hardening of the PostgreSQL adapter, of the boot path and of the admin reads. Additions to a closed set, one new option and a stricter validation and session: **Apply to a consumer** below.

### Added

- `PostgresAdminRole` gains `canWriteSequence`, `canSwitchToPrivilegedRole` and `canSwitchToWritingRole` (each `boolean | null`), and the `postgres.server` section reports them. `canWrite` is `true` when any member is. The switch checks read the roles the current role can `SET ROLE` to (`pg_has_role(…, 'SET')` from PostgreSQL 16, membership on 15, which has no `SET` option), bounded by the same scan limit as the table scan; a scan cut at its limit that found nothing answers `null`.
- `authentication_failed` and `store_not_found` join `DATABASE_OUTAGE_REASONS`. A refused login (SQLSTATE `28P01`, `28000`) and a database that does not exist (`3D000`) are now `database.unavailable` (HTTP 503) with that reason, the driver's error only on `cause`. The driver's message names the user or the database; it no longer reaches a response, an error's `details` or a log line other than the raw `error` of the event.
- `details.reason` of `database.admin_read_failed` is `server_version_unsupported` when the admin version read finds a server older than PostgreSQL 15, instead of a bare failure. The boot is not refused.
- `PostgresAdminOptions.shouldRefuseWritableRole`: when `true`, the boot reads the admin role's access and is refused with `database.invalid_options` if the role is a superuser or can write. The pools are closed before the error is thrown. Only a `true` answer refuses: an answer that is `null`, or refused for privilege, does not, and neither does a scan of schemas or tables that was cut at its limit and found nothing. A role read that throws does refuse the boot, with the error the read raised. The check does not see `EXECUTE` on a `SECURITY DEFINER` function, or `rolbypassrls`.

- `PostgresAdminRole` gains `hasOwnedObject` and `canSwitchToOwningRole` (each `boolean | null`), and `canWrite` is `true` when either is. An owner can drop, alter or truncate what it owns and grant itself its privileges back, so the owner of a table, partitioned table, view, foreign table, materialized view, sequence, schema or function outside the system schemas counts, whether the role owns it or inherits from the owner, and so does a role that can `SET ROLE` to such an owner or to a role that inherits from it. The owned scans are bounded by the same scan limit; a scan cut at its limit that found nothing answers `null`. The scans skip the schemas `pg_*` and `information_schema`: a privilege a superuser deliberately granted on an object of `pg_catalog` is not seen.

- `cancel_not_sent`, a pool event and a hook event (`DATABASE_LOG_EVENTS`: `DATABASE_CANCEL_NOT_SENT`), joins `DATABASE_POOL_EVENT_NAMES` and `DATABASE_EVENT_NAMES`. It fires on the admin pool when a read the caller aborted, or that passed its deadline, had no cancel request sent for it, so the statement keeps running on the server. Its `data` carries `connection`, `engine`, `pool` and `reason`, one of the new `DATABASE_CANCEL_NOT_SENT_REASONS`, and nothing else; a sent cancel emits nothing. `bymax_database_pool_events_total` gains the `cancel_not_sent` value of its `event` label. `IDatabaseAdapterObserver.event` accepts the new event and an optional `reason`; `DatabaseReadContext` gains an optional `onCancelNotSent`, which an adapter sets for its own reads.

### Changed

- `describe().isTlsEnabled` is `null` when a connection URL (the application's or the admin's) carries `ssl`, `sslmode`, `sslcert`, `sslkey`, `sslrootcert` or `sslnegotiation`: the driver lets those replace `ssl`, so the options cannot say. The URL wins; `PGSSLMODE` applies only when neither the options nor the URL say.
- Every built-in function in the statements is schema-qualified (`pg_catalog.…`), so a schema earlier on the session's `search_path` cannot substitute one.
- `applicationName` is validated: a string of at most 57 UTF-8 bytes without control characters, so the name and the `:admin` suffix fit the 63 bytes the server keeps. The admin sort key is looked up as an own member of the statement map.
- Every admin session starts with `default_transaction_read_only = on` (the `options` startup parameter), in addition to the read-only transaction of each read.
- A read aborted by the caller's `signal`, or past its deadline, sends the server a cancel request, so the statement stops on the server and not only on the client. The request goes over a connection with the session's TLS settings. Destroying the socket alone left the statement running.
- The read envelope pins `search_path` to `pg_catalog` for the transaction, so a schema earlier on a role's `search_path` cannot change what an operator inside a read means.
- The adapter returns statement text for query statements only (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `WITH`, `VALUES`, `TABLE`, and `EXPLAIN` of one of them). Every utility statement, and every text whose first word it does not read (a quoted or `U&"..."` word, a parenthesised start), is withheld with `textWithheldReason: 'sensitive_pattern'`, whether or not it names a role.

### Fixed

- `canWrite` is `true` for a role that holds a write privilege on a view, a foreign table or a sequence (`UPDATE`), and for a member of `pg_write_all_data`, `pg_write_server_files` or `pg_execute_server_program` that does not inherit the role's privileges (the check is now `USAGE` or `SET` from PostgreSQL 16, and `MEMBER` before it, not `USAGE` alone). It is also `true` for a role that can `SET ROLE` to a role that is a superuser, can create roles or databases, holds `CREATE` on the database, inherits `pg_write_all_data`, `pg_write_server_files` or `pg_execute_server_program`, writes a table, view, foreign table or sequence, or itself owns an object; a role that does not inherit another's privileges holds none of them and can still switch to it. Before, each of these read `canWrite: false`, which a dashboard or `shouldRefuseWritableRole` took as safe.
- `check:sql-static` scans every TypeScript source extension (`.ts`, `.tsx`, `.mts`, `.cts`) under `src`, and fails a `query` member outside `src/postgres/`; before, it read only `.ts` files under `src/postgres/`.
- A boot ping that fails now closes every pool the boot opened before the error is thrown; before, a failed start left them open because no shutdown hook runs.

### Documentation

- Adoption notes for an application or a template (README section 4, specification 17.3.1). Catalog identifiers and versions are returned verbatim and the host encodes them. A cancel that fails after the adapter has closed is not reported. `SECURITY.md` cites Node's security policy for the same-process trust statement. Threat T21 (a role-naming statement) joins the matrix.

### Apply to a consumer

- A handler that matched a wrong password or a missing database by the driver's error (`28P01`, `3D000`) now receives `DatabaseException` `database.unavailable` with `details.reason` `authentication_failed` or `store_not_found`; the driver's error is on `cause`. A boot with such a misconfiguration fails with the same exception.
- A `switch` over `DatabaseOutageReason` that must be exhaustive needs the two new members; a metric or alert keyed on the reason sees two new values.
- An `applicationName` that has a control character or exceeds 57 bytes is refused at boot with `database.invalid_options`; shorten it.
- Code that read `isTlsEnabled` as `true` or `false` while the URL carried a TLS parameter now reads `null`.
- An admin connection URL that carries its own `options` parameter replaces the library's `options`, so that connection does not get the session default; the read transaction still applies.
- A pooler that refuses the `options` startup parameter refuses the admin connection; PgBouncer 1.26.1 in transaction mode accepts it (end-to-end suite). List `options` in `ignore_startup_parameters` otherwise.
- A consumer that read the statement text of a utility statement (`SET`, `ALTER`, `CREATE`, `GRANT`, `COMMENT`, `DO`, `CALL`, `COPY`, ...), or of a text whose first word is quoted or parenthesised, from `listSlowOperations` now receives `null` text with `sensitive_pattern`; the text of a `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `WITH`, `VALUES`, `TABLE` or `EXPLAIN` of one of them is returned as before. A `textMaxLength` too small to hold the first word withholds the text.
- A client-side driver error without a SQLSTATE (a failed SASL/SCRAM exchange) is not classified as an outage and surfaces raw.
- A role that read `canWrite: false` can now read `true`, and `describeConfig().adminAccess.canWrite` with it; `shouldRefuseWritableRole: true` can now refuse a boot that it let through. Grant the monitoring role no write on a view, foreign table or sequence, and no membership of `pg_write_all_data`, a server-file role or a role that writes, then read `adminAccess` again. A consumer that builds a `PostgresAdminRole` by hand (a test double) or `switch`es over its keys needs the new members. The admin read runs one more statement on the admin pool, bounded by the existing row and time limits.
- A role that read `canWrite: false` and owns, or inherits from a role that owns, a table, view, sequence, materialized view, schema or function outside the system schemas, or can `SET ROLE` to a role that does, now reads `true`, and `shouldRefuseWritableRole: true` can refuse a boot that it let through. Move the ownership to an owner that is not the monitoring role, a role it inherits from or a role it can switch to (`ALTER … OWNER TO`). A consumer that builds a `PostgresAdminRole` by hand needs the two new members.
- On PostgreSQL 16 and later, a grant of `pg_write_all_data`, `pg_write_server_files` or `pg_execute_server_program` `WITH INHERIT FALSE, SET FALSE` no longer reads `true` for `canWriteAllData` and `canWriteServerFiles`; the member inherits nothing and cannot switch to it. A grant that also carries `ADMIN` still reads `true`: the member can grant the role to itself `WITH INHERIT TRUE, SET TRUE`, and so a role it holds `ADMIN` on, directly or through a role it inherits or can switch to, counts as one it can switch to (`canSwitchToPrivilegedRole`, `canSwitchToWritingRole`, `canSwitchToOwningRole`). A membership that inherits or can `SET` still reads `true`, and before 16 any membership still does.
- A `switch` over `DatabaseEventName` or `DatabasePoolEventName` that must be exhaustive needs the new `cancel_not_sent` member, and so does a `Record` keyed by either; `DATABASE_LOG_EVENTS` has its entry. A custom adapter may report it through `observer.event({ pool: 'admin', event: 'cancel_not_sent', reason })` and may set `onCancelNotSent` on the context of its own reads; the core fills neither. A dashboard or alert on `bymax_database_pool_events_total` sees a new `event` value: `cancel_not_sent` means an admin read was cut short and the server was not told to stop it.

## [1.0.1] - 2026-12-17

The public API and the behaviour are those of `1.0.0`: no export, option, error code, metric, section or remedy changed, and the published `dist` is built from the same source.

### Fixed

- The `1.0.0` entry carries the date that version was published, 2026-12-17.

## [1.0.0] - 2026-12-17

The first version published by the release workflow, with an npm provenance attestation. The public API and the behaviour are those of `0.1.0`: no export, option, error code, metric, section or remedy changed, and the published `dist` is built from the same source.

### Changed

- The version is `1.0.0`. The versioning policy above still applies: the number carries no compatibility information while the API is pre-stable.

## [0.1.0] - 2026-12-16

First release: the engine-neutral core, the PostgreSQL adapter, the read-only admin service, readiness and pool metrics, and the adapter conformance kit. The package is published as ECMAScript modules only, with `"dependencies": {}`; every other package is a peer.

### Added

#### `@bymax-one/nest-database` (core)

- `BymaxDatabaseModule` with `forRoot()` and `forRootAsync()` (factory, class and existing provider), global by default, registering one to eight named connections. A malformed option stops the boot with `database.invalid_options` naming the option and never its value; an adapter built for another contract version is refused with `database.adapter_incompatible`.
- `DatabaseService`: the connection registry, the native `handle()`, `ping()` and `isHealthy()`, `poolSnapshot()`, the outage rule (`isUnavailableError()`, `toUnavailable()`, `translateOutage()`, `guard()`) and the tally the metrics read (`tallySnapshot()`, `recordAdminRead()`, `observeAcquisitions()`).
- `DatabaseOutageInterceptor`, bound by the module under `APP_INTERCEPTOR`: a route handler whose query reaches a database that is down answers 503 `database.unavailable`, the original error on `cause`. `isOutageTranslationEnabled: false` makes the global interceptor a pass-through. The library ships no exception filter.
- The adapter contract: `IDatabaseAdapter`, `IDatabaseAdminReader`, `IDatabaseAdapterObserver`, `DatabaseCapabilities`, `DatabaseEngineSectionDescriptor`, `DatabaseReadContext`, `DatabaseCloseResult`, `DatabaseOutageClassifier`, `DATABASE_ADAPTER_CONTRACT_VERSION` and `validatePoolOptions`; the option types, `IDatabaseEvents` and the tokens `BYMAX_DATABASE_OPTIONS` and `BYMAX_DATABASE_EVENTS`.
- `DatabaseException`, `DATABASE_ERROR_CODES` and `DATABASE_ERROR_MESSAGES`. Error codes: `database.invalid_options`, `database.adapter_incompatible`, `database.driver_missing`, `database.connection_not_found`, `database.not_ready`, `database.unavailable`, `database.invalid_query`, `database.limit_exceeded`, `database.unknown_section`, `database.read_timeout`, `database.admin_busy`, `database.admin_read_failed` and `database.shutdown_timeout`.
- Outage reasons: `unreachable`, `timeout`, `pool_exhausted`, `connection_lost`, `server_unavailable`, `too_many_connections`, `read_only` and `closed`.

#### `@bymax-one/nest-database/admin`

- `BymaxDatabaseAdminModule` and `DatabaseAdminService`: `listConnections()`, `describeCapabilities()`, `describeConfig()`, `getPoolFigures()`, `getStoreSize()`, `listDatasets()`, `getSessionsByState()`, `listSlowOperations()`, `getEngineSection()` and `resolveEngineSection()`. Every read is bounded (row limit, server-side time limit, client deadline, capped text), takes no free-form input and writes nothing.
- A result cache of finished results (default 5 seconds, 128 entries): every envelope carries `readAt` and `isCached`, `shouldBypassCache` reads the server now, and a rejection is never stored.
- Operation text is returned only when the adapter's constant check finds no constant in it and it matches no sensitive pattern; otherwise it is `null` with `textWithheldReason` set to `server_withheld`, `not_recorded`, `possible_literal` or `sensitive_pattern`. The built-in patterns (`BUILT_IN_SENSITIVE_PATTERNS`) can be extended with `additionalSensitivePatterns` and never removed.
- Client addresses are masked before they are grouped, with `hasExactCounts` and `isTruncated` describing the counts.
- `not_supported` and `not_available` answers; `not_available` carries a reason (`source_not_installed`, `source_not_loaded`, `source_disabled`, `insufficient_privilege`, `not_a_member`) and a remedy code.
- `engineSectionKey`, `EngineSectionKey`, the parameter and result types, `BYMAX_DATABASE_ADMIN_OPTIONS`, `MAX_ADDITIONAL_SENSITIVE_PATTERNS` and `MAX_ADMIN_CACHE_ENTRIES`.

#### `@bymax-one/nest-database/observability`

- `DatabaseHealthIndicator` (name `database`), discovered by `@bymax-one/nest-core`, and `DatabasePoolMetrics`, registered on the registry `@bymax-one/nest-core` hands over.
- Metrics: `bymax_database_pool_connections`, `bymax_database_pool_waiting`, `bymax_database_pool_limit`, `bymax_database_pool_acquire_duration_seconds`, `bymax_database_pool_events_total`, `bymax_database_admin_reads_total` and `bymax_database_admin_cache_hits_total`, with the exported name constants. Every label is a member of a closed set.
- `DATABASE_LOG_EVENTS`: one stable code per event (`DATABASE_POOL_OPENED`, `DATABASE_READY`, `DATABASE_CONNECTION_OPENED`, `DATABASE_CONNECTION_CLOSED`, `DATABASE_IDLE_ERROR`, `DATABASE_UNAVAILABLE`, `DATABASE_CLOSING`, `DATABASE_CLOSED`, `DATABASE_SHUTDOWN_TIMEOUT` and `DATABASE_HOOK_FAILED`).

#### `@bymax-one/nest-database/postgres`

- `postgresAdapter`, with an application pool and a separate admin pool, optional dedicated monitoring credentials and the PostgreSQL outage classifier; `providePostgresPool`, `InjectPostgresPool` and `getPostgresPoolToken` hand the `pg.Pool` to an ORM; `parsePoolParametersFromUrl` reads `connection_limit`, `pool_min`, `pool_timeout` and `pool_idle_timeout` (both timeouts in whole seconds) from a connection URL.
- The PostgreSQL admin reads over `pg_database_size`, `pg_stat_user_tables`, `pg_stat_activity`, `pg_stat_statements` and the role catalogs, supported on PostgreSQL 15 to 19.
- Engine sections `postgres.vacuum`, `postgres.buffer_cache`, `postgres.database_activity` and `postgres.server`, with typed keys in `POSTGRES_SECTIONS`.
- Remedy codes `postgres.create_extension`, `postgres.preload_library` and `postgres.grant_pg_monitor`.

#### `@bymax-one/nest-database/testing`

- `ADAPTER_CONFORMANCE_CASES`, the framework-free cases every adapter passes against a real server, and `createFakeAdapter`, a scriptable adapter for tests that need no server.

#### `@bymax-one/nest-database/shared`

- The closed sets (`DATABASE_ENGINES`, `DATABASE_ERROR_CODES`, `DATABASE_OUTAGE_REASONS`, `DATABASE_EVENT_NAMES`, `OPERATION_TEXT_WITHHELD_REASONS`, `SESSION_STATES`, `DATASET_KINDS` and the tally sets) and the read-model and result types, with no dependency, for a dashboard client.

### Security

- No method of any subpath accepts a query, a command, a filter, an identifier or a connection string: every statement is a module-level constant, caller values are bind parameters and sort keys select among constants.
- `./admin` is read-only, proved by a build gate over every statement, a read-only transaction on the server and an end-to-end run under a role that cannot write.
- No connection string, password, user name, host or TLS key appears in a result, an error, an event field other than the raw `error`, a metric label or a health detail.

### Apply to a consumer

This is the first release: there is nothing to migrate. To adopt the library:

1. Use Node.js 26 and NestJS 12 (`^12.6.0`). Install the required peers (`@nestjs/common`, `@nestjs/core`, `reflect-metadata`, `rxjs`) and, for the subpaths you use, the optional ones: `pg` for `./postgres`, `@bymax-one/nest-core` (`^1.8.0`) and `@prometheus-io/client` (`^0.16.1`) for `./observability`. Node.js 24, NestJS 11 and `prom-client` are not supported.
2. Import the package as an ECMAScript module (a CommonJS application on Node.js 26 loads it with `require()`).
3. Register `BymaxDatabaseModule.forRoot()` or `forRootAsync()` with `postgresAdapter({ ... })` and a pool budget; set `pool.min` to a warm floor for a busy service (its default is `0`).
4. Replace local pool code with `providePostgresPool()` and `@InjectPostgresPool()`, and hand the pool to your ORM without ending it: the library disposes it.
5. Wrap database work in a guard, a middleware, a worker or a job in `DatabaseService.guard()`; route handlers are translated automatically.
6. To use the admin reads, import `BymaxDatabaseAdminModule`, write a controller behind your platform-administrator guard, create a monitoring role with `pg_monitor` and pass its credentials in `admin`, and set up `pg_stat_statements` (`shared_preload_libraries`, a restart and `CREATE EXTENSION`) for the slow-operation read.
7. Behind PgBouncer in transaction mode, set the server limits on the role or in the pooler instead of `statementTimeoutMs`, `lockTimeoutMs` and `idleInTransactionSessionTimeoutMs`.
