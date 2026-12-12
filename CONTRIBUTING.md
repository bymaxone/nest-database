# Contributing to @bymax-one/nest-database

Thank you for your interest in contributing! This document describes the workflow
and quality gates for this library. By participating, you agree to abide by our
[Code of Conduct](./CODE_OF_CONDUCT.md).

## Reporting security issues

**Do not open public issues for security vulnerabilities.** Follow the private
reporting process described in [SECURITY.md](./SECURITY.md).

## Prerequisites

- Node.js >= 26
- A Markdown formatter that honours the family's settings (100 columns, tables aligned);
  `npx prettier --check docs README.md` is enough until the package tooling exists

## Where the project stands

The library is at the specification stage. The repository holds its design,
[docs/technical_specification.md](./docs/technical_specification.md), and no source code. Until
the package is scaffolded, a contribution is a change to that document.

## Proposing a change to the specification

1. Create a branch from `main`.
2. Edit `docs/technical_specification.md`. Keep section numbers stable: other documents and
   review comments refer to them.
3. Back every fact about a database engine or a driver with its source. A column, a view, a
   command, a privilege, an option name or an error code is taken from the official documentation
   of the version it applies to, or from the driver's source, and the pull request description
   links it. Nothing is written from memory; what could not be confirmed is listed as unverified
   in section 25.3.
4. Keep the core engine-neutral. A change that makes the common read model fit one engine better
   is checked against the mapping tables of section 15 for the others.
5. State what the change does to the public surface (a method, an option, an error code, a metric
   name) in the pull request description.
6. Open a pull request.

## Quality gates the implementation will hold

These are the gates of the `@bymax-one/*` family. They are listed here so that a change to the
specification is written with them in mind; section 18 of the specification is the full list.

- **Zero direct dependencies** — `dependencies` stays empty; everything is a `peerDependency` or a
  `node:` builtin.
- **Typecheck** — strict TypeScript, zero `any`, zero suppression directives.
- **Coverage** — 100% statements / branches / functions / lines.
- **Mutation** — 100% mutation score.
- **JSDoc** on every exported symbol; comments state a constraint that still holds and never
  narrate history.
- **Admin read-only** — the `./admin` subpath issues no statement that writes, proved by a build
  gate and by an end-to-end suite that runs it as a role that cannot write.
- **Driver-free core** — no file outside an adapter imports a database driver.
- **End-to-end proof** against a real database container pinned by digest, and the adapter
  conformance kit passed by every adapter.

## Proposing a new adapter

Read [section 16 of the specification](./docs/technical_specification.md#16-writing-a-new-adapter)
first: the checklist, the conformance kit and what an adapter may not do. Open a feature request
before writing one, so the mapping of the engine onto the contract is reviewed on paper first.

## Commits — Conventional Commits

```
<type>(<scope>): <subject>
```

Types: `feat | fix | docs | refactor | perf | test | build | ci | chore | revert`.

Commit messages, branch names, pull request titles and bodies are written in English. No commit,
pull request, comment or file attributes authorship to a tool.

## Pull requests

- Keep PRs focused and small.
- Record user-facing changes in `CHANGELOG.md` once the package has a first release. A change to
  the specification alone needs no entry.
- Changes reach `main` through a pull request; `main` keeps a linear history.

## License

By contributing, you agree that your contributions will be licensed under the
[MIT License](./LICENSE).
