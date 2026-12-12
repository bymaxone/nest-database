# Autopilot Config — @bymax-one/nest-database

> Per-project parameters for `/bymax-workflow:autopilot`. Reviewed and approved by the operator
> before the first run. The planning docs own WHAT to build; this file owns HOW the chain runs.

## Identity

- **Project root**: the repository root (the directory that holds `docs/`)
- **GitHub repo**: bymaxone/nest-database (visibility: public)
- **Default branch**: main
- **Product summary**: `@bymax-one/nest-database` is a public, MIT, zero-dependency npm library
  (not an application) that owns database connectivity for NestJS 12 on Node.js 26: an
  engine-neutral core with one adapter per engine (PostgreSQL through `pg` in the first version),
  a read-only admin service, readiness and pool metrics, and a conformance kit. Built with pnpm,
  TypeScript strict, tsup (dual ESM and CommonJS as the specification's body states, subject to
  the owner's answer to Q18), Jest and Stryker. The defining constraint: the core never names an
  engine, no method accepts a query, `./admin` never writes, and no secret reaches any output —
  under 100% coverage and a 100% mutation score.
- **Roadmap file**: docs/plans/nest-database-plan.md
- **Tasks index**: docs/tasks/README.md
- **Specification**: docs/technical_specification.md (the source of truth; never edited by the
  chain)
- **Phases**: 19 phases / 86 tasks (phase files `docs/tasks/phase-00-*.md` to
  `docs/tasks/phase-18-*.md`)
- **Status legend**: 📋 ToDo · 🔄 In Progress · 👀 Review · ✅ Done · ⛔ Blocked · 🟡 Partial

## External preconditions

| Applies to | Check (exit 0 = OK)                                                                                                           | On failure                                                                                                                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| launch     | `node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 26 ? 0 : 1)"`                                           | STOP — operator installs Node.js 26 or later                                                                                                                                                                        |
| launch     | `npm view pnpm@12.28.0 version`                                                                                               | STOP — the pinned package manager is not resolvable                                                                                                                                                                 |
| launch     | `npm view @nestjs/core@12.6.0 version && npm view @nestjs/common@12.6.0 version`                                              | STOP — the platform line of §19.2 is not resolvable                                                                                                                                                                 |
| launch     | `grep -qxF -e '- **Q18 answer**: dual build' -e '- **Q18 answer**: ECMAScript modules only' docs/plans/nest-database-plan.md` | STOP — the owner decides Q18 (§25.1) before P0 and records the answer in the roadmap § "Open questions of §25.1"; an answer of ECMAScript modules only comes with the revision of every statement reading G15 lists |
| phase 10   | `npm view @bymax-one/nest-core@1.8.0 version && npm view @prometheus-io/client@0.16.1 version`                                | mark P10 ⛔ blocked on publication, park it                                                                                                                                                                         |
| phase 11   | `npm view pg@8.23.0 version`                                                                                                  | mark P11 ⛔ blocked on publication, park it                                                                                                                                                                         |
| phase 15+  | `docker info`                                                                                                                 | STOP — operator starts Docker (P15 and P16 run real containers)                                                                                                                                                     |

`docs/technical_specification.md` is on `main` beside these planning documents, and every task
prompt reads it. Before launch, confirm the file exists on `main`; if it does not, STOP and ask the
operator.

## Model policy

`inherit` is the orchestrator's model. Fix sub-agents always escalate to `inherit` when a phase
stalls on review or CI findings.

| Phase | Model   | Rationale                                                                                                   |
| ----- | ------- | ----------------------------------------------------------------------------------------------------------- |
| 0     | inherit | Gate scripts with planted violations and Node.js 26 module hooks; a weak gate weakens every later phase     |
| 1     | sonnet  | Types and closed sets copied verbatim from the specification                                                |
| 2     | inherit | The adapter contract and the exception's details allowlist are security surface (§12.1, §6)                 |
| 3     | inherit | Lifecycle ordering, shutdown deadline and hook absorption are subtle concurrency                            |
| 4     | inherit | Outage classification walk and identity pass-through; first contact with NestJS 12 module builder           |
| 5     | sonnet  | One interceptor on established wiring, fully tabulated in §8.5                                              |
| 6     | inherit | The conformance kit defines the contract every adapter is held to                                           |
| 7     | inherit | Input validation, client-address masking and the read pipeline are security-sensitive                       |
| 8     | inherit | Text cap and sensitive-pattern withholding guard secret leakage (T-matrix)                                  |
| 9     | inherit | Cache sharing, aborts and in-flight joins are concurrency-sensitive and hold finished results only          |
| 10    | inherit | First contact with `@bymax-one/nest-core` 1.8 and `@prometheus-io/client` 0.16 — invented APIs are the risk |
| 11    | inherit | First contact with `pg` 8.23; classifier must match driver messages exactly                                 |
| 12    | inherit | Read-only SQL envelope, bind parameters and privilege reads                                                 |
| 13    | inherit | `hasPostgresConstant` and the one audited completion are the core of the no-free-form-query guarantee       |
| 14    | inherit | Driver loading, credential handling and the no-secret `describe()`                                          |
| 15    | inherit | Real containers, digest pinning and facts the specification could not confirm (U3, U4, U10, U17)            |
| 16    | inherit | Privilege, text-rule and read-only proofs against a real server; most U-items are settled here              |
| 17    | inherit | Final security hardening and audit                                                                          |
| 18    | sonnet  | Documentation and release workflow on a finished, audited surface                                           |

**Heavy phases** (silent-death watch widened to ~120 min): 0, 6, 11, 12, 13, 15, 16, 17 — they
run Stryker on large modules or pull and start database containers.

## Gates

The aggregate `pnpm verify` grows by phase; each phase appends its own gates to it, so running
`pnpm verify` always runs every gate active at that point.

| Gate (local command)                                                                                                                                                                            | Active from |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `pnpm verify` = `format:check`, `lint`, `typecheck`, `check:hygiene`, `check:mutants`, `test:cov` (100% on four axes), `test:types`, `build`, `check:exports`, `size`, `check:core-driver-free` | phase 0     |
| `pnpm mutation` (Stryker incremental, break 100) on the phase's files before the pull request                                                                                                   | phase 1     |
| `pnpm check:sql-static` and `pnpm check:admin-readonly` (appended to `pnpm verify`)                                                                                                             | phase 11    |
| `pnpm test:e2e` (needs Docker; PostgreSQL 15 and 19 pinned by digest; one suite at a time)                                                                                                      | phase 15    |
| `pnpm check:surface` (appended to `pnpm verify`)                                                                                                                                                | phase 17    |
| `pnpm check:threats` (a step of the CI verify job, outside `pnpm verify`)                                                                                                                       | phase 17    |
| `pnpm check:api` (appended to `pnpm verify`)                                                                                                                                                    | phase 18    |
| `pnpm smoke` (packed tarball loaded in ESM and CommonJS; appended to `pnpm verify`)                                                                                                             | phase 18    |

**Required CI check**: the aggregate job `CI passed` from `.github/workflows/ci.yml` (task 0.6).
Mutation in CI runs only on `main` after merge and weekly (`.github/workflows/mutation.yml`); a
red mutation run on `main` after a merge is fixed by the next phase before its own work.

**Expected-skip CI checks**: none.

## Invariant greps

Each command must print nothing. They run in every implementer's phase-wide gate run, from the
phase where `src/` exists.

```bash
# A driver is imported only inside its adapter's directory.
grep -rnE "from '(pg|pg-[a-z-]+|mongodb|mysql2)'|require\('(pg|mongodb|mysql2)'\)" src --include='*.ts' | grep -v '^src/postgres/'
# nest-core and the metrics client only under ./observability; rxjs only in the outage interceptor.
grep -rnE "from '(@bymax-one/nest-core|@prometheus-io/client)" src --include='*.ts' | grep -v '^src/observability/'
grep -rnE "from 'rxjs" src --include='*.ts' | grep -v '^src/server/outage/'
# No suppression directive in source or tests. `pnpm check:hygiene` covers `scripts`, where the
# gate's own scanner, tests and fixtures hold these strings by design.
grep -rnE '@ts-ignore|@ts-expect-error|eslint-disable|istanbul ignore|c8 ignore' src test --include='*.ts' --include='*.mjs'
# No explicit any.
grep -rnE ':\s*any(\[\])?\s*[,;)=>|]|<any>|\bas any\b' src --include='*.ts'
# No environment read and no request scope in library source.
grep -rnE 'process\.env|Scope\.REQUEST' src --include='*.ts'
# A subpath imports the core by package specifier, never relatively.
grep -rnE "from '(\.\./)+server" src/admin src/observability src/postgres src/testing --include='*.ts'
# No placeholder files outside installed packages, the hygiene gate's fixtures and agent worktrees.
find . -name .gitkeep -not -path '*/node_modules/*' -not -path './scripts/__fixtures__/*' -not -path './.claude/*'
# Comments are timeless: no phase or task numbers in source.
grep -rnE '//.*\b([Pp]hase|[Tt]ask) ?[0-9]|\*.*\b([Pp]hase|[Tt]ask) ?[0-9]' src --include='*.ts'
```

## Security invariants & review focus

- **No free-form query.** No public method accepts SQL, a command, a filter, an identifier or a
  connection string. Every statement is a module-level constant; caller values are bind
  parameters; sort keys select among constants. The single audited exception is the
  `pg_stat_statements` schema completion of §11.5 (a value read from the server, never from a
  caller). `check:sql-static` enforces it from phase 11.
- **`./admin` is read-only.** Every admin read runs on the admin pool inside the envelope of §11.1
  (`BEGIN TRANSACTION READ ONLY`, transaction-local `statement_timeout`, `lock_timeout`,
  `idle_in_transaction_session_timeout`), with a row limit and a server-side time limit; no
  statement writes, signals a session or changes a setting. `check:admin-readonly` enforces it.
- **No secret in any output.** A connection string, password, user name, host, port or TLS key
  never appears in a result, an exception's `details`, an event field other than the raw `error`,
  a metric label, a health detail, `describe()` or `describeConfig()`. `details` keys come only
  from the allowlist of §12.1 (roadmap reading G7).
- **Operation text** leaves the library only when the server normalised it, the adapter proved it
  free of constants (`hasPostgresConstant`), it passed every built-in and additional sensitive
  pattern, and it is capped without splitting a surrogate pair. Withholding removes a text, never
  a row.
- **Client addresses** are masked before grouping; at most `clientAddressLimit + 1` addresses are
  read in one statement.
- **Metric labels** are members of closed sets; no collector registers on a default registry; a
  scrape performs no I/O.
- **The core is engine-neutral**: no file outside `src/postgres/` imports a driver or names an
  engine's catalog, command or error code; a non-outage error leaves the library by identity.
- **Injection**: `Symbol` tokens only, explicit `@Inject(TOKEN)` on every constructor parameter
  (decorator metadata is not emitted), no `Scope.REQUEST`.

**Per-phase review focus**:

| Phase  | Focus                                                                                                       |
| ------ | ----------------------------------------------------------------------------------------------------------- |
| 0      | Gates cannot be bypassed: each fails on its planted violation; coverage has no exclusion                    |
| 2      | `details` allowlist; contract interfaces exactly as §6; `validatePoolOptions` names options, never values   |
| 3, 4   | Shutdown never rejects; reverse close order; hook failures absorbed; identity of non-outage errors          |
| 7, 8   | Parameter validation refuses unknown properties without coercion; masking precedes grouping; text rules     |
| 9      | The cache never stores a rejection or an unmasked value; aborts do not cancel a shared read                 |
| 11–14  | Bind parameters only; the envelope on every read; credentials absent from every output; exact message match |
| 15, 16 | Images pinned by digest; a planted write refused with SQLSTATE `25006`; server log shows only constants     |
| 17     | Secrets test across every subpath; each threat T1–T19 has a test that fails without its mitigation          |

## Review bot

- **Reviewer**: `chatgpt-codex-connector[bot]` (Codex). Request a review with a pull-request
  comment: `gh pr comment <PR#> --body "@codex review"`. If automatic reviews are enabled for the
  repository, the comment is still harmless; the bot answers once per request.
- **Review-bot timeout**: 15 minutes — a request pending this long with no review submitted is
  treated as bot-unresponsive: a factual PR comment records it and the gate proceeds CI-only
  (the orchestrator's dual review already ran before the PR opened). Codex is requested by a
  comment, not as a requested reviewer, so there is no request to remove.
- The operator should confirm the bot slug and the request command against the repository's
  installed Codex integration before the first run.

## Merge policy

- **Method**: squash (delete branch on merge — always)
- **Grace window**: 5 minutes since last push
- **Review-bot timeout**: 15 minutes (see Review bot above)
- **Stall limit**: 3 full fix cycles on the same phase → 🟡/⛔ + notify + STOP

## Custom conventions

- The specification (`docs/technical_specification.md`) is never edited by the chain. A
  contradiction met during implementation is resolved by the roadmap's readings (G1–G60 and the
  phase-local R4-a, R7-a to R7-f and R9-a); a new one is recorded in the phase's pull request and in the
  roadmap's readings table, and raised to the owner, never fixed in the specification.
- Every database or driver fact used in code is taken from the official documentation or the
  driver's source for the version it applies to, and cited in the pull request description. Facts
  the specification lists as unconfirmed (§25.3) are settled by the tasks the roadmap names, and
  each finding is written in the pull request with its evidence.
- Each phase's task prompts carry an **Owns** line; a task defines only the public names it owns
  (`docs/tasks/README.md` § Ownership register) and never redefines another task's.
- Subpaths `./admin`, `./observability`, `./postgres` and `./testing` import the core by the
  package specifier `@bymax-one/nest-database`, never by a relative path into `src/server/`.
- `./mongodb` and `./mysql` stay reserved: nothing is exported or built for them in this roadmap.
- Docs in English; Conventional Commits; no attribution trailers in commits, pull requests or
  comments.
- The release phase (P18) prepares the release workflow and audits §26; it never creates a tag and
  never publishes. Tagging `0.1.0` is the owner's act.
