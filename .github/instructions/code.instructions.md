---
applyTo: 'src/**/*.ts'
---

# TypeScript source code standards

## TypeScript compiler flags — practical implications

`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`. Review impact:

- **`noUncheckedIndexedAccess`**: `rows[0]` is `T | undefined`. Every index access must be guarded.
- **`exactOptionalPropertyTypes`**: `{ prop?: string }` ≠ `{ prop: string | undefined }`. Flag conflation.
- **`noImplicitOverride`**: a lifecycle hook that overrides a parent must have `override`.
- **`noImplicitReturns`**: every code path must return.

## Rules enforced as errors

- No `any`. Use `unknown` and narrow it, or a generic.
- No non-null assertion (`!`). Narrow the type instead.
- No suppression directive of any kind.
- Type-only imports use `import type { ... }`.
- Explicit return type on every function; explicit types on every exported parameter.
- No circular import.

## Types and interfaces

- **`interface`** for contracts a class implements (`IDatabaseAdapter`, `IDatabaseAdminReader`, `IDatabaseEvents`). The `I` prefix is reserved for these.
- **`type`** for unions, mapped types and aliases (`DatabaseOutageReason`, `AdminReadOutcome`).
- Boolean identifiers are prefixed `is` / `has` / `should` / `can`.

## NestJS patterns

- DI only — no `new ServiceClass()` outside tests.
- **Injection tokens are `Symbol()`**, never string literals.
- `forRoot(options)` and `forRootAsync({ useFactory, useClass, useExisting })`, built on `ConfigurableModuleBuilder`.
- Singletons only — no `Scope.REQUEST`.
- Pools are built while the module's providers are constructed, checked at `OnModuleInit` and closed at `OnApplicationShutdown`.
- A subpath imports the core by package specifier, never relatively.

## Engine neutrality

- Only an adapter's directory imports a driver.
- The core never inspects a driver's error: it asks the adapter's `classifyError`.
- A neutral option an adapter cannot honour is refused, never ignored.
- No private field of a driver is read.

## Statements

- Every statement or command is a module-level constant, except the one audited completion the
  specification names for an adapter.
- Caller values are bind parameters. A sort key selects among constants.
- Every admin read carries a row limit and the server-side time limit, and runs on the admin pool.
- No statement in `./admin` or in an adapter's reader writes, signals a session or changes a setting outside its own transaction.

## Security

- No connection string, password, user name, host or TLS key in a result, an error `details`, an event field other than the raw `error`, a metric label or a health detail.
- Operation text is returned only when the adapter's deterministic check finds no constant in it, and is capped. The sensitive-pattern check cannot be disabled.
- Client addresses are masked before grouping.
- Metric labels are members of closed sets.
