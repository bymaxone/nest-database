# @bymax-one/nest-database — Agent Quick Reference

> **Type:** npm public library (NOT an application)
> **Package:** `@bymax-one/nest-database` — database connectivity for NestJS: an engine-neutral core with one adapter per engine (PostgreSQL first; MongoDB and MySQL planned)
> **Runtime:** Node.js 26+ | NestJS 12 | Zero direct dependencies (functionality via peer deps)
> **Status:** Implemented, version `0.1.0`, not yet published. Every rule below binds every change.

---

## Critical Rules

**1. npm Library — Not an App** (uses pnpm)

- Zero direct dependencies (`"dependencies": {}`). Everything is `peerDependency` or `node:` builtin.
- Every database driver is an **optional** peer, imported only inside its adapter's directory.
- Export public API from `src/{subpath}/index.ts`. Use `export type` for interfaces/types, `export` for classes/constants.

**2. English Only**

- All code, comments, JSDoc, variable names, and docs in English. JSDoc on every public export.
- Library error codes are namespaced `database.*` (see `DATABASE_ERROR_CODES`), append-only.
- Comments are timeless: they state a constraint that still holds, never history, a phase or a task number.

**3. TypeScript — Zero `any`, zero suppressions**

- Never `any`. Use `unknown` and narrow it, or a generic.
- `strict: true` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` — no exceptions.
- No `@ts-ignore`, `@ts-expect-error`, `eslint-disable` or `istanbul ignore`.

**4. The core is engine-neutral**

- No file outside an adapter's directory imports a driver or names an engine's catalog, command or error code.
- The core never selects an adapter by a string: the application passes the adapter object.
- A figure every engine can answer belongs to the common read model, under a neutral name (**store**, **dataset**, **operation**, **session**). A figure only one engine has is a section declared through capabilities.
- A read an engine cannot answer returns `not_supported`; a figure it does not report is `null`. Never a fabricated value.

**5. Security — Non-Negotiable**

- **No free-form query.** No method accepts SQL, a command, a filter, an identifier or a connection string. Every statement is a module-level constant; caller values are bind parameters; sort keys select among constants. The one exception is the audited completion the specification names for an adapter, where a value that is not a caller's completes a constant.
- **`./admin` is read-only.** No statement that writes, signals a session or changes a setting. Every read runs on the admin pool, never the application pool, with a row limit and a server-side time limit.
- **No secret in any output.** A connection string, password, user name, host or TLS key never appears in a result, an error `details`, an event field other than the raw `error`, a metric label or a health detail.
- **Statement text** is returned only when the adapter's deterministic check finds no constant in it (the server's normalisation is not trusted), capped, and withheld on a sensitive pattern. The pattern check cannot be disabled; the list is extended, never shortened. **Client addresses** are masked before grouping.
- **The admin cache** holds finished results only: nothing a result would not return, and never a rejection.
- **Metric labels** are members of closed sets.

**6. NestJS Patterns**

- Injection tokens: `Symbol()` — never strings (`BYMAX_DATABASE_*`).
- `@Inject(TOKEN)` must be explicit on every provider (the build strips decorator metadata — implicit DI breaks in the published package).
- Dynamic module via `ConfigurableModuleBuilder` — `forRoot()` and `forRootAsync()`. Global by default through `setExtras`.
- Outage translation is automatic for route handlers: the core binds its interceptor under `APP_INTERCEPTOR`. It rethrows and never renders a response; the library ships no exception filter. `guard()` covers code outside interceptors.
- No `Scope.REQUEST`. Pools are built while the module's providers are constructed, checked at `OnModuleInit` and closed at `OnApplicationShutdown`.
- A subpath imports the core by **package specifier** (`@bymax-one/nest-database`), never relatively, so the published bundles share one copy of the classes and tokens.

**7. Code Style**

- Single quotes, no semicolons, 2-space indent. kebab-case files, PascalCase classes.
- Boolean identifiers are prefixed `is` / `has` / `should` / `can`.
- Import order: `node:` → external → internal → relative → types. One concern per file.

**8. Testing — 100% coverage and 100% mutation score (hard gates)**

- Co-located unit tests (`*.spec.ts`), AAA. The core is tested against the fake adapter; no unit test opens a socket.
- End-to-end tests run against a real database container **pinned by digest**.
- Every adapter passes the conformance kit shipped in `./testing`.

---

## Subpaths

| Subpath           | Purpose                                                                                | Peer deps                                                      |
| ----------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `.` (core)        | NestJS module, `DatabaseService`, the outage interceptor, errors, the adapter contract | NestJS 12, reflect-metadata, rxjs                              |
| `./admin`         | Read-only admin service, its result cache and its result types                         | The core entry                                                 |
| `./observability` | Readiness indicator and pool metrics                                                   | Optional peers `@bymax-one/nest-core`, `@prometheus-io/client` |
| `./postgres`      | PostgreSQL adapter and pool providers                                                  | Optional peer `pg`                                             |
| `./testing`       | Adapter conformance kit and a fake adapter                                             | The core entry                                                 |
| `./shared`        | Types and constants (zero deps)                                                        | None                                                           |

Reserved, not exported yet: `./mongodb`, `./mysql`.

---

## Verification — Run Before Completing Any Task

```bash
pnpm verify
```

`pnpm verify` is the single local gate and CI runs the same command. In order, it runs:
`format:check`, `lint`, `typecheck`, `check:hygiene`, `check:mutants` (every `Stryker disable`
names its mutator and a reason), `test:cov` (100% on statements, branches, functions and lines),
`test:types`, `build`, `check:api` (the built declarations of each subpath against the committed report
under `etc/api/`; a difference needs an "Apply to a consumer" note in the topmost `CHANGELOG.md` entry),
`smoke` (the packed tarball loads by `import` and by `require()`, with and without `pg`),
`check:surface` (the exports of each subpath are the listed ones, every
export and member is documented, no parameter takes free-form text, and the packed manifest has no
dependency), `check:exports`, `size` (brotli budget per subpath),
`check:core-driver-free` (no driver import outside `src/postgres/`, and the core entries load
with `pg` unresolvable), `check:sql-static` (every `query` call under `src/postgres/` takes a
module-level constant of `src/postgres/sql/`, or an element of a frozen map of such constants,
never assembled text) and `check:admin-readonly` (no statement under `src/postgres/sql/` writes,
signals a session or changes a setting).

Also, outside `verify`:

```bash
pnpm test:e2e     # needs Docker; the end-to-end suites on real servers pinned by digest
pnpm mutation     # Stryker, incremental; the score must be 100 (CI runs it on main, never on a PR)
pnpm check:threats  # each threat of the specification has a test that fails once its mitigation is removed in a temporary copy (CI runs it on every PR)
```

Jest runs through `node --experimental-vm-modules --disable-warning=ExperimentalWarning
node_modules/jest/bin/jest.js` (the package scripts do this), because NestJS 12 ships
ECMAScript modules only. Never start Jest or Stryker another way.

---

## Docs — Load Only What You Need

| Doc                               | Load when...                                                           |
| --------------------------------- | ---------------------------------------------------------------------- |
| `docs/technical_specification.md` | Understanding the API, the adapter contract, the exact SQL, the bounds |
| `AGENTS.md`                       | Architecture and working agreement                                     |

`docs/technical_specification.md` is the authoritative design. A database or driver fact written
into it is taken from the official documentation or the driver's source, never from memory;
section 25.3 lists what could not be confirmed.
