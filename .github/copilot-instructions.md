# nest-database — Repository Instructions

`@bymax-one/nest-database` is a public npm library: database connectivity for NestJS 12, with an engine-neutral core and one adapter per engine (PostgreSQL first; MongoDB and MySQL planned). Runtime: Node 26+. Package manager: pnpm.

**Status:** specification stage. The repository holds the design in `docs/technical_specification.md` and no source code. The rules below bind the implementation from its first commit.

## Commands

There is no package tooling yet. The only check is the formatter over the Markdown:

```bash
npx prettier --check README.md CHANGELOG.md CONTRIBUTING.md SECURITY.md docs
```

## Planned source layout

```
src/
  core/           →  exported as "."                (NestJS module, DatabaseService, errors, the adapter contract)
  admin/          →  exported as "./admin"          (read-only admin service)
  observability/  →  exported as "./observability"  (readiness indicator, pool metrics)
  postgres/       →  exported as "./postgres"       (PostgreSQL adapter; the only directory that imports `pg`)
  testing/        →  exported as "./testing"        (adapter conformance kit, fake adapter)
  shared/         →  exported as "./shared"         (zero-dependency types + constants)
```

## Non-negotiable rules

1. **`package.json → "dependencies"` must remain empty** — every runtime requirement is a peer; every database driver is an optional peer.
2. **The core imports no driver** and names no engine's catalog, command or error code.
3. **No method accepts a query.** No SQL, command, filter, identifier or connection string from a caller; every statement is a module-level constant, except the one audited completion the specification names for an adapter.
4. **`./admin` is read-only and bounded** — a row limit, a server-side time limit and the admin pool on every read.
5. **No secret in any output** — results, error `details`, event fields, metric labels, health details.
6. **Error codes are namespaced `database.*`** via `DATABASE_ERROR_CODES` (append-only). Throw `DatabaseException`, never raw errors.
7. **DI tokens are `Symbol`** (`BYMAX_DATABASE_*`) and **`@Inject(TOKEN)` is explicit** on every provider.
8. **No `console.*` in `src/`** — diagnostics go through the `events.onEvent` callback.
9. **JSDoc on every export**; comments state a constraint that still holds, never history.
10. **Conventional Commits**, in English, with no authorship attribution of any kind.

## Architecture context

- An adapter implements `IDatabaseAdapter` for one engine and hands the application the driver's native handle.
- Each named connection (at most eight) has an application pool and a separate admin pool.
- The common admin read model uses neutral names: **store**, **dataset**, **operation**, **session**. Engine-specific data is a section declared through `describeCapabilities()`.
- A read an engine cannot answer resolves `not_supported`; a figure it does not report is `null`.
