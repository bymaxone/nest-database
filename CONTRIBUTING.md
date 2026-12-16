# Contributing to @bymax-one/nest-database

Thank you for your interest in contributing! This document describes the workflow
and quality gates for this library. By participating, you agree to abide by our
[Code of Conduct](./CODE_OF_CONDUCT.md).

## Reporting security issues

**Do not open public issues for security vulnerabilities.** Follow the private
reporting process described in [SECURITY.md](./SECURITY.md).

## Prerequisites

- Node.js >= 26
- Corepack, to run the pinned package manager: `corepack enable`, then `pnpm install --frozen-lockfile`
  (`pnpm@12.28.0`)
- Docker, for the end-to-end suites

## The gates: `pnpm verify`

`pnpm verify` is the single local gate, and CI runs the same command. In order, it runs:

| Script                        | What it holds                                                                                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`           | Prettier: single quotes, no semicolons, 2 spaces, 100 columns                                                                                                                                 |
| `pnpm lint`                   | ESLint with zero warnings; no `any`, no suppression directive                                                                                                                                 |
| `pnpm typecheck`              | Strict TypeScript with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`                                                                                                            |
| `pnpm check:hygiene`          | No `any`, no suppression directive and no comment that narrates history or names a phase or a task                                                                                            |
| `pnpm check:mutants`          | Every `Stryker disable` names its mutator and a reason                                                                                                                                        |
| `pnpm test:cov`               | Jest unit tests with 100% statements, branches, functions and lines                                                                                                                           |
| `pnpm test:types`             | The public types compile for a consumer                                                                                                                                                       |
| `pnpm build`                  | tsup: ECMAScript modules and declarations for the six subpaths                                                                                                                                |
| `pnpm check:api`              | The built declarations of each subpath against the committed API report under `etc/api/`; a difference passes only when the topmost `CHANGELOG.md` entry has an "Apply to a consumer" section |
| `pnpm smoke`                  | The packed tarball, installed in scratch projects, loads by `import` and by `require()`, with and without `pg`                                                                                |
| `pnpm check:surface`          | The exports of each subpath are the listed ones, every export and member is documented, no parameter takes free-form text, the packed manifest has no dependency                              |
| `pnpm check:exports`          | `attw --pack . --profile esm-only`: the types resolve for an ECMAScript-modules-only package                                                                                                  |
| `pnpm size`                   | The brotli size of each subpath against its budget                                                                                                                                            |
| `pnpm check:core-driver-free` | No driver import outside `src/postgres/`, and the core entries load with `pg` unresolvable                                                                                                    |
| `pnpm check:sql-static`       | Every `query` call under `src/postgres/` takes a module-level constant, never assembled text                                                                                                  |
| `pnpm check:admin-readonly`   | No statement under `src/postgres/sql/` writes, signals a session or changes a setting                                                                                                         |

Outside `verify`:

- `pnpm test:e2e` runs the end-to-end suites against real PostgreSQL 15 and 19 servers and through
  PgBouncer. It needs Docker, and the images are pinned by digest.
- `pnpm mutation` runs Stryker incrementally; the score must be 100. `pnpm mutation:full` discards
  the incremental file first. CI runs it on `main`, never on a pull request.
- `pnpm check:threats` proves that each threat of the specification has a test that fails once its
  mitigation is removed in a temporary copy. CI runs it on every pull request.
- `pnpm api:update` rewrites the API reports under `etc/api/` after an intended change to a public
  declaration (see below).
- `pnpm release:dry-run` runs the release gates and `npm publish --dry-run`.
- `pnpm release` publishes from the working tree. npm runs `prepublishOnly` first, which runs
  `pnpm verify` and `pnpm check:threats`. Provenance is generated only on a CI runner, so a
  publish from a developer machine adds `--provenance=false`. A release from the tag runs the
  release workflow instead.
- `pnpm release --dry-run` fails: npm hands `--dry-run` to `prepublishOnly` as
  `npm_config_dry_run`, and the gates that pack or install then write nothing. To rehearse a
  publish, run the gates first and then the dry run without lifecycle scripts:

  ```bash
  pnpm verify && pnpm check:threats
  npm publish --dry-run --ignore-scripts --provenance=false
  ```

  `pnpm release:dry-run` does the same with the end-to-end suites and the full mutation run.

Jest and Stryker run through `node --experimental-vm-modules
--disable-warning=ExperimentalWarning node_modules/jest/bin/jest.js` (the package scripts do this),
because NestJS 12 ships ECMAScript modules only. Never start them another way.

## Rules every change follows

- **Zero direct dependencies:** `dependencies` stays empty; everything is a `peerDependency` or a
  `node:` builtin. Every database driver is an optional peer imported only inside its adapter.
- **English only**, in code, comments, JSDoc, commits and documents. JSDoc on every public export.
  Comments state a constraint that still holds, never history, a phase or a task number.
- **The core is engine-neutral:** no file outside an adapter's directory imports a driver or names
  an engine's catalog, command or error code.
- **No free-form query:** every statement is a module-level constant, caller values are bind
  parameters, and `./admin` never writes.
- **A database or driver fact is cited.** Take it from the official documentation of the version it
  applies to, or from the driver's source, and link it in the pull request description. Nothing is
  written from memory.
- **A change to a public declaration** (a method, an option, an error code, a metric name, a
  section id or a remedy code) changes the API report: run `pnpm build && pnpm api:update`, commit
  the new `etc/api/*.api.md` and add an "Apply to a consumer" section to the topmost `CHANGELOG.md`
  entry. Error codes are append-only.
- **Tests:** every change to behaviour adds or updates tests. Unit tests are co-located `*.spec.ts`
  in the arrange-act-assert shape, each with a scenario comment. The core is tested against the fake
  adapter, and no unit test opens a socket.

## Proposing a new adapter

Read [section 16 of the specification](./docs/technical_specification.md#16-writing-a-new-adapter)
first. Open a feature request before writing one, so the mapping of the engine onto the contract is
reviewed on paper. In summary, an adapter:

1. Names its engine and declares its driver as an optional peer, imported only inside the adapter.
2. Validates its options, and the neutral pool budget with `validatePoolOptions`.
3. Implements `IDatabaseAdapter`: `open` builds two pools and opens no socket, `handle` returns the
   driver's own object, `close` honours the deadline and never rejects.
4. Reports pool figures truthfully (never from a private field) and acquisition to the observer.
5. Implements `classifyError` from documented identifiers, matching exactly and never by substring.
6. Declares its capabilities honestly and implements `IDatabaseAdminReader` with static statements,
   a row limit, a server-side time limit and an honoured `signal`.
7. Returns operation text only when a pure, linear check written for its syntax has proved it free
   of constants.
8. Declares its engine-specific sections with typed keys and writes its setup section.
9. Passes `ADAPTER_CONFORMANCE_CASES` from `./testing` against a real container pinned by digest, on
   the oldest and the newest server version it claims.

## Commits — Conventional Commits

```
<type>(<scope>): <subject>
```

Types: `feat | fix | docs | refactor | perf | test | build | ci | chore | revert`.

Commit messages, branch names, pull request titles and bodies are written in English. No commit,
pull request, comment or file attributes authorship to a tool.

## Pull requests

- Keep PRs focused and small.
- Record user-facing changes in `CHANGELOG.md`. A change to the specification alone needs no entry.
- Changes reach `main` through a pull request; `main` keeps a linear history.

## Release

A release is a tag on `main`. The release workflow runs the full gate set and publishes through npm
trusted publishing (OIDC) with provenance; no long-lived token exists.

1. In `CHANGELOG.md`, replace "Unreleased" in the heading of the release's entry with the date.
2. Confirm that `version` in `package.json` equals the version of that entry.
3. Merge to `main`.
4. Tag `vX.Y.Z` on `main` and push the tag.

The workflow refuses a tag whose commit is not on `main`, a `package.json` version that differs from
the tag, and a `CHANGELOG.md` entry still marked "Unreleased". Before the first release the package
must be configured as a trusted publisher on npm. A manual run of the workflow is always a dry run:
it runs the same gates and `npm publish --dry-run`.

## License

By contributing, you agree that your contributions will be licensed under the
[MIT License](./LICENSE).
