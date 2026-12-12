# Review instructions

`@bymax-one/nest-database` is a public npm library for NestJS: an engine-neutral core plus one
adapter per database engine, with a read-only admin service. `docs/technical_specification.md`
is the authoritative design, and some pull requests change nothing but that document.

## What Important means here

Reserve 🔴 Important for findings that would break behavior, leak data or break a consumer:
incorrect logic, a caller value reaching a statement, a secret in an output, a write on the
admin path, a breaking change to a public export or to an error code. In a change to the
specification, Important is a contradiction between two parts of the document, or between the
document and a rule below. Style, naming, wording and refactoring suggestions are Nit at most,
with the exceptions listed under "Escalations".

## Escalations

Treat these as 🔴 Important even though they look stylistic:

- Any new suppression: `eslint-disable` (any form), `@ts-ignore`, `@ts-expect-error`,
  `@ts-nocheck`, `istanbul ignore`, `as any`, or `as unknown as <T>` used to silence a real
  type error. The type `any` anywhere.
- A hardcoded credential, key, token or connection string anywhere, including test fixtures
  and documentation examples.
- `--no-verify` or `--skip-checks` added to any script or hook.
- An entry added under `dependencies` in `package.json`. Everything is a peer dependency or a
  `node:` builtin, and every database driver is an optional peer.
- An injection token that is a string instead of a `Symbol`, or a provider that relies on
  implicit injection instead of an explicit `@Inject(TOKEN)`. The build strips decorator
  metadata, so implicit injection fails in the published package.
- A subpath that imports the core by a relative path instead of the package specifier
  `@bymax-one/nest-database`. The published bundles would carry two copies of the classes and
  tokens.

## Always check

- **Engine-neutral core.** No file outside an adapter's directory imports a driver or names an
  engine's catalog, command or error code. `table`, `schema`, `statement`, `vacuum` and
  `SQLSTATE` belong to an adapter; the core says dataset, namespace, operation, session, store.
  The core never selects an adapter by a string.
- **No free-form query.** No method accepts SQL, a command, a filter, an identifier or a
  connection string. Every statement is a module-level constant, caller values are bind
  parameters, and a sort key selects among constants. The one exception is the audited
  completion the specification names for an adapter, where a value that is not a caller's
  completes a constant. A `string` parameter on an admin method is allowed only for a
  connection name or a section id, compared against a closed set and never interpolated.
- **Read-only, bounded admin.** No admin statement writes, signals a session or changes a
  setting. Every admin read runs on the admin pool, never the application pool, with a row
  limit and a server-side time limit. A setting applied by an admin read is transaction-local,
  never session-level.
- **No secret in any output.** A connection string, password, user name, host or TLS key never
  appears in a result, an error `details`, an event field other than the raw `error`, a metric
  label or a health detail. A new output field has a line in the sentinel test.
- **Operation text.** Text is returned only when the adapter's deterministic check finds no
  constant in it; a server's normalisation alone is not proof. No option disables that check or
  the sensitive-pattern check, and a pattern never reaches a statement.
- **Admin cache.** It stores finished results only, never a rejection, a raw address or a
  withheld text, and it is bounded in time and in entries.
- **No fabricated figure.** A figure the engine does not report is `null`, and a read the
  engine cannot answer returns `not_supported`. Never `0` or a guess.
- **Closed sets.** A metric label value is a member of a closed set. Error codes are namespaced
  `database.*` and append-only: renaming or removing one is a breaking change.
- **Driver access.** A driver's error is matched by code, class, name or whole message, never
  by substring. A driver's private field is never read.
- **Lifecycle.** No `Scope.REQUEST`. Pools are built while the module's providers are
  constructed, checked at `OnModuleInit` and closed at `OnApplicationShutdown`. The outage
  interceptor rethrows and never writes a response; the library ships no exception filter.
- **Language and comments.** Code, comments, JSDoc, identifiers and documents are in English.
  Every public export has JSDoc. A comment states a constraint that still holds, never history,
  a phase or a task number. Nothing is copied from a consuming application: no name, path or
  comment of one appears in this repository.
- **Specification changes.** A database or driver fact is taken from the official documentation
  or the driver's source and its source is linked in the pull request description. A new
  statement appears with its exact text and its row limit. A change to the common read model or
  to the adapter contract updates the mapping onto the planned adapters in the same pull
  request.
- A behavior claim in a finding cites a file and a line in the source or in the specification,
  not an inference from a name.

## Cap the nits

Report at most 5 Nits per review; if you found more, say "plus N similar items" in the summary.
After the first review round on a pull request, suppress new nits and post Important findings
only. Lead the summary with the finding counts per severity.

## Do not report

- Anything CI already enforces: lint, formatting, type errors.
- Generated files, lockfiles (`pnpm-lock.yaml`) and build output (`dist/`, `coverage/`,
  `reports/`).
- Test-only code that intentionally violates a production rule, except a hardcoded real
  credential.
- Missing test coverage or a surviving mutant: both are separate hard gates.
- An alternative design for a question the specification lists as open in its section on open
  questions and decisions for the owner.
- A database fact you cannot check from the diff. Say that it needs a source rather than
  asserting it is wrong.
