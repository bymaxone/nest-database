# Phase 13 — postgres-constant-check-slow-operations-and-sections

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 4 / 4 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-13
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P13
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

Phases P11 and P12 are merged, and so is P8, whose `./admin` entry exports `engineSectionKey`
(roadmap G53). Under `src/postgres/` the repository holds the adapter options and their validation,
the instrumented `pg.Pool`
subclass, the outage classifier, the read envelope executor (one admin connection,
`BEGIN TRANSACTION READ ONLY`, the three transaction-local limits, `COMMIT`/`ROLLBACK`, destroy on
deadline, exact 64-bit conversion), the statement constants of §11.1–§11.4 and §11.7 under
`src/postgres/sql/`, and the reader functions `readStoreSize`, `readDatasets`, `readSessions` and
`readAdminAccess` with the folding of the three admin-access answers into `PostgresAdminRole` and
`AdminAccess`. The gates `pnpm check:sql-static` and `pnpm check:admin-readonly` exist and run
inside `pnpm verify`.

This phase adds the last kinds of PostgreSQL read: the pure constant check that decides whether
an operation text may be returned, the slow-operation source and the slow-operation read from
`pg_stat_statements` (with the one statement text completed at run time), the four engine-specific
sections, and the server-version read of §11.8, which reads the setting `postgres.server` reports.
Tasks 13.2 and 13.3 add the literals of their own statements to the read-only gate's allowlist;
the phase ends by auditing that list and both gates against every statement of §11. The factory
that assembles the reader into an adapter is P14; no real server is used before P15.

---

## Rules-of-phase

1. The schema completion of §11.5 is the only statement text completed at run time; every other
   statement is a module-level constant.
2. The constant check is pure, linear, has no switch and errs toward withholding.
3. A section repeats no common read and carries no raw address or operation text.
4. Every statement is asserted by text in a unit test; every caller value is a bind parameter; sort
   keys select among constants.
5. A figure the server did not report is `null`, never `0`; a 64-bit figure beyond
   `Number.MAX_SAFE_INTEGER` rejects the read.

---

## Reference docs

- `docs/technical_specification.md` §6.4, §6.5, §6.7, §10.6, §10.7, §11, §11.5, §11.6, §11.7,
  §11.8, §13.4, §14.1, §14.2, §14.3, §14.11, §17.4, §18.1, §18.2, §25.3
- `docs/plans/nest-database-plan.md` § Global conventions, § Readings (G2, G12, G17, G18, G20, G21, G46, G51, G52, G53)
- `CLAUDE.md` § Critical Rules 4, 5 and 8
- `/bymax-workflow:standards` skill

---

## Task index

| ID   | Task                                                            | Status  | Priority | Size | Depends on |
| ---- | --------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 13.1 | Implement `hasPostgresConstant`                                 | ✅ Done | P0       | L    | 12.4       |
| 13.2 | Implement the slow-operation source and the slow-operation read | ✅ Done | P0       | L    | 13.1       |
| 13.3 | Implement the four PostgreSQL sections and the server version   | ✅ Done | P0       | L    | 12.4, 8.4  |
| 13.4 | Extend the read-only gate to every statement of §11             | ✅ Done | P0       | S    | 13.2, 13.3 |

---

## Tasks

### Task 13.1 — Implement `hasPostgresConstant`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 12.4
- **Owns**: `hasPostgresConstant`

#### Description

Implement the pure function of §11.5 that decides, in one left-to-right pass with no regular
expression, whether a PostgreSQL operation text carries a constant, given the text and whether the
server cut it. It is internal to `./postgres` (§3.3 does not export it) and is the adapter's half of
the fail-closed text rule of §13.4.

#### Acceptance criteria

- [x] `hasPostgresConstant(text, isCut)` returns the verdict of the table of §11.5 for every
      construct: white space skipped; identifiers and key words (letters, `_`, any character above
      U+007F, then letters, digits, `_`, `$`) accepted; quoted identifiers (doubled `""`, `U&"…"`, an
      unterminated one closed by the end of the text) accepted; `$` followed by digits and then by
      no letter, `_` or `$` accepted; any other `$` a constant; `'` anywhere outside a quoted
      identifier a constant; a digit, or `.` followed by a digit, outside an identifier and outside a
      parameter symbol a constant; `--` and `/*` a constant except the list marker; any other
      character accepted (AC-40).
- [x] No construct that contains a digit outside an identifier or a parameter symbol is accepted:
      a type modifier (`varchar(255)`, `numeric(10, 2)`, `timestamp(3)`, `bit(8)`) and a
      function-style cast (`numeric(123456789)`, `varchar(4111111111111111)`) are constants, since
      the two are spelled the same way (AC-44).
- [x] The list marker `/*, ... */`, preceded by a parameter symbol and optional white space, is
      accepted; the same sequence with one character changed, or without a preceding parameter
      symbol, is a constant.
- [x] With `isCut: true`, a text that ends in a `$`, in a parameter symbol or inside the list marker
      is a constant; every text rejected for another construct is still
      rejected when cut two or more characters after that construct begins (the cut property)
      (AC-40).
- [x] The two unit tables of §18.2 exist row for row, each construct in an accepting and a rejecting
      form where it has one, plus every text of §14.11 that is decided by rule 3 (AC-40, AC-44).
- [x] The function is not exported from `src/postgres/index.ts`; it imports nothing; a test with a
      100,000-character input completes and the implementation has no nested rescan of the text.

#### Files to create / modify

- ✚ `src/postgres/postgres-text-check.ts`
- ✚ `src/postgres/postgres-text-check.spec.ts`

#### Agent prompt (EN)

```
You are a senior TypeScript engineer with a parser background working on the
@bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0.

CURRENT PHASE: 13 (postgres-constant-check-slow-operations-and-sections) — Task 13.1 of 4 (FIRST of
this phase)

PRECONDITIONS
- Phases P0–P12 are merged; `pnpm verify` passes.
- `src/postgres/` holds the options, the instrumented pool, the classifier, the read envelope
  executor, the statement constants of §11.1–§11.4 and §11.7, and the common reader functions.
- `src/postgres/postgres-text-check.ts` does not exist yet.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §11.5 "Slow Operations" (from "The constant check" to the end
  of "Truncation"), §13.4 "Statement Text", §6.7 "What an Adapter May Not Do" (rule 11),
  §14.11 "Operation Text", §18.2 "Unit Tests" (the `hasPostgresConstant` bullet), §25.3 "Facts Not
  Confirmed in Official Documentation" (U19, U20, U21, U22)
- `CLAUDE.md` § Critical Rules 3, 5 and 8

TASK
Write `hasPostgresConstant(text: string, isCut: boolean): boolean`, the deterministic, pure,
linear-time check of §11.5 that answers `true` when the text may carry a constant and `false` only
when it has established that it carries none.

DELIVERABLES

1. `src/postgres/postgres-text-check.ts`:
   - File-header JSDoc stating the constraint: the server's normalisation is not trusted, so an
     operation text is returned only when this function answers `false`; the check errs toward
     withholding and has no switch, no option and no server-version branch (§13.4, D38).
   - `export function hasPostgresConstant(text: string, isCut: boolean): boolean` with JSDoc that
     states the verdict semantics, the two parameters and the cut rule. It is exported from this
     file for the reader and its tests only; it is NOT added to `src/postgres/index.ts`.
   - Implementation: a single index advancing over UTF-16 units, one `while` loop with a small
     explicit state where needed (inside a quoted identifier, after a parameter symbol). No regular expression, no recursion, no backtracking: every unit is
     examined a bounded number of times. Classify a unit with small pure helpers (`isLetter` for
     ASCII letters, `_`, and any code unit above U+007F; `isDigit`; `isIdentifierPart` adds digits
     and `$`; `isWhiteSpace` for space, tab, CR, LF, FF, VT).
   - Rules, exactly as the table of §11.5 states them:
     - white space: skipped;
     - identifier or key word: a letter, `_` or a unit above U+007F, then any run of letters,
       digits, `_` and `$` — accepted;
     - `"` opens a quoted identifier up to the closing `"`; a doubled `""` is part of the name; the
       end of the text closes it — accepted. `U&"…"` is an identifier `U`, `&` punctuation, then a
       quoted identifier, and is therefore accepted by the same rules;
     - `$` followed by one or more digits and then by no letter, `_` or `$` — a parameter symbol,
       accepted. `$` followed by anything else (another `$`, a letter, nothing) opens a
       dollar-quoted string — constant;
     - `'` anywhere outside a quoted identifier — constant (covers `'…'`, `E'…'`, `U&'…'`, `B'…'`,
       `X'…'`: the prefix letter is read as an identifier and the quote decides);
     - a digit, or `.` followed by a digit, outside an identifier and outside a parameter symbol —
       constant;
     - `--` or `/*` — constant, except the list marker below;
     - any other character — punctuation, accepted.
   - No type-modifier exemption: a type modifier and a function-style cast are spelled the same
     way (`typename ( expression )`), so `varchar(255)`, `numeric(10, 2)` and
     `numeric(123456789)` are each a constant at their first digit, like any other digit outside an
     identifier or a parameter symbol. The function keeps no memory of the last identifier read.
   - List marker: the exact sequence `/*, ... */`, preceded by a parameter symbol and optional
     white space, is skipped as accepted. Any difference (one character changed, missing, or no
     preceding parameter symbol) makes it a comment, hence a constant.
   - Truncation (only when `isCut` is `true`): the text is a constant when it ends in a `$`, in a
     parameter symbol (the last construct read is a parameter symbol that reaches the end), or
     inside the list marker (a proper prefix of `/*, ... */` after a parameter symbol). A text that ends inside a quoted identifier
     ends inside a name and is accepted. Every other "constant" verdict is reached within the first
     two characters of its construct, so it needs no special case.
   - The function returns `true` at the first "constant" position and `false` at the end of the
     text otherwise. The empty string returns `false` for both values of `isCut`.

2. `src/postgres/postgres-text-check.spec.ts` (Arrange–Act–Assert, one behaviour per `it`, each
   `it` naming the scenario; use `it.each` tables):
   - Table one, one row per construct in an accepting and a rejecting form, at least: a plain
     string, `E'…'`, `U&'…'`, `B'…'`, `X'…'`, an empty `''`, `$$…$$`, `$tag$…$tag$`, a lone `$`;
     an integer, a decimal, `.5`, an exponent (`5e2`), `0x42f`, `0o17`, `0b101`, `1_000`, a
     negative number; `$1` and `$12` against `$1a`; an identifier ending in digits
     (`orders_2024`), an identifier containing `$`, a quoted identifier holding a quote (`""`), a
     digit and a doubled `""`, `U&"…"`; type key words followed by a parenthesised list of
     integers (`varchar(255)`, `numeric(10, 2)`, `timestamp(3)`, `bit(8)`) and function-style
     casts (`numeric(123456789)`, `varchar(4111111111111111)`), every one of them rejected; the
     list marker exactly, with one character changed, and without a preceding parameter symbol; a `--` comment
     and a `/* */` comment; `TRUE`, `FALSE`, `NULL` (accepted, U20); a non-ASCII identifier.
   - Table two, the cut property, with `isCut: true`: texts ending in `$`, in `$1`, inside
     `$1 /*, ..` are constants; for every text of table one rejected for a
     construct, the same text cut two or more characters after that construct begins is still a
     constant; a text cut inside a quoted identifier is accepted; the same texts with
     `isCut: false` keep their uncut verdict.
   - Every text of §14.11 decided by rule 3, with its stated verdict, including
     `ALTER ROLE app PASSWORD 'x'` (constant: a version 15 utility text, U21),
     `SELECT 1 /* tenant=acme */` (constant: a comment, U19) and
     `SELECT a::numeric(10, 2), b::varchar(255) FROM t WHERE c = $1` (constant: a type modifier).
   - A linear-time test: a 100,000-unit text of identifiers and parameter symbols answers `false`,
     and the same text with one `'` at the end answers `true`.

Constraints:
- No regular expression anywhere in the file (`RegExp`, `/…/` literals, `.match`, `.replace` with a
  pattern): the gate of linear time is part of the contract (§13.4).
- No import. No module-level mutable state. No option, flag or version parameter.
- 100% coverage and 100% mutation score on this file: every branch has a test on each side.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments. Comments are timeless.

Verification:
- `pnpm test src/postgres/postgres-text-check.spec.ts` — expected: every row passes
- `pnpm exec stryker run --mutate src/postgres/postgres-text-check.ts` — expected: 100% score
- `grep -n "RegExp\|\.match(\|\.replace(" src/postgres/postgres-text-check.ts` — expected: no output
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 13.1 to ✅ Done in
   `docs/tasks/phase-13-postgres-constant-check-slow-operations-and-sections.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P13 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 13.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(13.1)`, without attribution trailers.
```

---

### Task 13.2 — Implement the slow-operation source and the slow-operation read

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 13.1
- **Owns**: `sql:SLOW_OPERATION_SOURCE`, `sql:SLOW_OPERATION_SOURCE_PROBE`, `sql:SLOW_OPERATIONS_BY_TOTAL_TIME`, `sql:SLOW_OPERATIONS_BY_MEAN_TIME`, `sql:SLOW_OPERATIONS_BY_CALLS`, `sql:SLOW_OPERATIONS_INFO`, `postgres.create_extension`, `postgres.preload_library`, `postgres.grant_pg_monitor`

#### Description

Write the six statement constants of §11.5, the single audited completion of `{schema}` (and name it
in the static gate's `AUDITED_COMPLETION`), the three remedy codes of §17.4,
`readSlowOperationSource` and `readSlowOperations` with the failure mapping of §11.5 (hidden entries
included) and the text rules the adapter applies (§13.4 rules 1–3), and add the literal of the
§11.5 statements to the read-only gate's allowlist.

#### Acceptance criteria

- [x] The six statements are module-level constants whose text equals §11.5 (the `{schema}`
      placeholder in place), each asserted by text in a unit test; the sort key selects one of the
      three read constants and never edits a text (AC-32).
- [x] The schema returned by step 1 must match `^("[^"\u0000]+"|[a-z_][a-z0-9_$]*)$`; otherwise the
      read rejects with `database.admin_read_failed` and the schema appears in no message,
      `details` or event. The completion is one function, the only place statement text is
      completed at run time.
- [x] `scripts/check-sql-static.mjs` names that function in its `AUDITED_COMPLETION` constant
      (`{ file, name }`, left empty by task 11.4); `pnpm check:sql-static` accepts the reader's
      calls of it, whose first argument is a constant (form a) or an element of the frozen
      sort-key map of the three read constants (form c), and still refuses a call of any other
      function and a call of it on anything else, proved by planted tests.
- [x] `scripts/check-admin-readonly.mjs` adds exactly the literal of this task's statements,
      `'pg_stat_statements'`, to `ALLOWED_LITERALS`; `pnpm check:admin-readonly` passes on the six
      constants (AC-51).
- [x] `readSlowOperationSource` resolves `available` (with `extversion`), `source_not_installed`
      (remedy `postgres.create_extension`), `source_not_loaded` on SQLSTATE `55000` (remedy
      `postgres.preload_library`) and `insufficient_privilege` on `42501` (remedy
      `postgres.grant_pg_monitor`), each proved on the double (U2).
- [x] `readSlowOperations` answers the ranking and the count of hidden entries from one step 2
      statement and follows every row of the failure mapping of §11.5: no ranked row with
      `hidden_entries` above 0 is `not_available` / `insufficient_privilege` /
      `postgres.grant_pg_monitor`; ranked rows with `hidden_entries` above 0 are `ok` with
      `hasHiddenOperations: true`; `hidden_entries` 0 is `ok` with `hasHiddenOperations: false`,
      with or without items; the single row whose `id` is `NULL` yields no item (U1) (AC-43).
- [x] A ranked row whose text equals `<insufficient privilege>` is `server_withheld`; a `NULL` text
      is `not_recorded`; any other text is returned only when `hasPostgresConstant` answers `false`,
      else `possible_literal`; a withheld row keeps `id`, `calls`, `totalTimeMs`, `meanTimeMs` and
      `records` (AC-40, AC-41, AC-44).
- [x] No returned text exceeds `textMaxLength` UTF-16 units and a surrogate pair is never split;
      `isTextTruncated` is `false` whenever `text` is `null`.
- [x] `since` and `evictions` come from `pg_stat_statements_info`; `target` is always `null`; every
      64-bit figure is converted exactly and a value beyond `Number.MAX_SAFE_INTEGER` rejects.

#### Files to create / modify

- ✚ `src/postgres/sql/slow-operations.sql.ts`, `src/postgres/sql/slow-operations.sql.spec.ts`
- ✚ `src/postgres/remedy-codes.ts`
- ✚ `src/postgres/reads/slow-operation-source.read.ts`,
  `src/postgres/reads/slow-operation-source.read.spec.ts`
- ✚ `src/postgres/reads/slow-operations.read.ts`, `src/postgres/reads/slow-operations.read.spec.ts`
- ✎ `scripts/check-sql-static.mjs`, `scripts/__tests__/check-sql-static.spec.ts` — set
  `AUDITED_COMPLETION`
- ✎ `scripts/check-admin-readonly.mjs`, `scripts/__tests__/check-admin-readonly.spec.ts` — add
  `'pg_stat_statements'` to `ALLOWED_LITERALS`

#### Agent prompt (EN)

```
You are a senior TypeScript and PostgreSQL engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0.

CURRENT PHASE: 13 (postgres-constant-check-slow-operations-and-sections) — Task 13.2 of 4 (MIDDLE
of this phase)

PRECONDITIONS
- Task 13.1 is ✅ Done: `hasPostgresConstant` exists in `src/postgres/postgres-text-check.ts`.
- The read envelope executor of task 12.1 exists under `src/postgres/` (locate it with
  `grep -rln "READ_ENVELOPE_BEGIN" src/postgres`); it runs a callback on one admin connection
  inside `BEGIN TRANSACTION READ ONLY` with the limits of §11.1, rolls back on error and maps
  `57014` and the envelope's `55P03` to `database.read_timeout` (roadmap readings G18, G21). It also
  holds, or sits beside, the exact 64-bit text-to-number conversion.
- The statement constants of §11.1–§11.4 and §11.7 live in `src/postgres/sql/`; follow their file
  layout, naming and whether they keep the trailing semicolon.
- `scripts/check-sql-static.mjs` and `scripts/check-admin-readonly.mjs` exist (task 11.4). The
  static gate accepts three forms as the first argument of a query call: (a) an imported
  module-level constant of `src/postgres/sql/`; (b) a call of the one audited completion of §11.5,
  named by its single constant `AUDITED_COMPLETION = { file, name }`, whose first argument is
  itself of form (a) or (c); (c) an element access on a frozen map exported from
  `src/postgres/sql/` whose every value is a form (a) constant. `AUDITED_COMPLETION` is empty until
  this task sets it; while empty, no completion call passes. The read-only gate's
  `ALLOWED_LITERALS` holds the literals of §11.1, §11.4 and §11.7 only.
- The `pg` double of task 11.2 is `test/doubles/pg.double.ts`; it can script query results and
  errors carrying a SQLSTATE `code`.
- The common reads of phase 12 live one per file under `src/postgres/reads/` (`*.read.ts`, each
  with its spec); the reads of this task follow the same layout.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §11 "PostgreSQL Admin Reads — the Exact SQL" (the
  introduction), §11.1 "The Read Envelope", §11.5 "Slow Operations" (whole section),
  §6.4 "`IDatabaseAdminReader`" (`readSlowOperationSource`, `readSlowOperations`),
  §6.5 "The Common Read Model" (`SlowOperation`, `RawSlowOperations`, `SlowOperationSourceState`,
  Numbers), §13.4 "Statement Text", §14.1 "The Source of Slow Operations is Absent",
  §14.3 "PostgreSQL Version Differences", §17.4 "Remedy Codes", §25.3 "Facts Not Confirmed in
  Official Documentation" (U1, U2, U24)
- `docs/plans/nest-database-plan.md` § Readings: G2, G18, G21

TASK
Implement the slow-operation source probe and the slow-operation read of §11.5 on the admin pool,
inside the read envelope, with the one audited schema completion and the adapter's three text rules.

DELIVERABLES

1. `src/postgres/sql/slow-operations.sql.ts` — six exported module-level constants, named by the ids
   below, each with JSDoc saying what it reads and listing its bind parameters:
   - `SLOW_OPERATION_SOURCE` — step 1 of §11.5 (`e.extversion AS version`,
     `quote_ident(n.nspname) AS quoted_schema`), verbatim.
   - `SLOW_OPERATION_SOURCE_PROBE` — `SELECT 1 FROM {schema}.pg_stat_statements LIMIT 1`.
   - `SLOW_OPERATIONS_BY_TOTAL_TIME` — the step 2 statement verbatim, `{schema}` in place: it begins
     with `WITH s AS MATERIALIZED (` (one reading of the view, this database's entries only), then
     selects `hidden_entries`, `id`, `text`, `calls`, `total_time_ms`, `mean_time_ms` and `records`
     from the one-row count `h` (`WHERE s.queryid IS NULL`) `LEFT JOIN` the ranking `r` (grouped by
     `queryid`, `HAVING sum(s.calls) >= $2`) `ON true`, and ends
     `ORDER BY r.total_time_ms DESC, r.queryid` and `LIMIT $1`.
   - `SLOW_OPERATIONS_BY_MEAN_TIME` — identical except
     `ORDER BY r.total_time_ms / r.calls DESC, r.queryid`.
   - `SLOW_OPERATIONS_BY_CALLS` — identical except `ORDER BY r.calls DESC, r.queryid`.
   - `SLOW_OPERATIONS_INFO` — step 3 verbatim.
   - A frozen map from `SlowOperationSortKey` to the three read constants (selection among
     constants, never assembly), exported and built as form (c) of the static gate requires:
     `Object.freeze({ total_time: SLOW_OPERATIONS_BY_TOTAL_TIME, mean_time:
     SLOW_OPERATIONS_BY_MEAN_TIME, calls: SLOW_OPERATIONS_BY_CALLS })`, as task 12.2 built
     `DATASET_STATEMENTS`.
   - The audited completion: one function, for example
     `completeWithSchema(statement: string, quotedSchema: string): string`, that first checks
     `quotedSchema` against `^("[^"\u0000]+"|[a-z_][a-z0-9_$]*)$` and throws
     `new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)` (no `details`: the schema is a
     server value and must not travel) when it does not match, then replaces the single `{schema}`
     token. Its JSDoc states it is the single place statement text is completed at run time, that
     the value comes from the server's own catalog quoted by `quote_ident`, and that no caller value
     takes part. Deliverable 6 records its file and name in the gate's `AUDITED_COMPLETION`.
   - Comments shown in the specification's code blocks (`-- sortBy = …`) are not part of any
     constant.
   - `src/postgres/sql/slow-operations.sql.spec.ts`: asserts each constant's exact text against the
     specification, the sort-key map, and the completion on a valid unquoted schema, a valid quoted
     schema (`"My Schema"`), and refusals for a quoted schema with a doubled quote (`"a""b"`: the
     pattern of §11.5 excludes every interior quote, so a name `quote_ident` had to escape is
     refused, not completed), a schema with a NUL, an empty `""`, uppercase unquoted, a space, a
     `;` — asserting the thrown code and that the message and `details` do not
     contain the refused value.

2. `src/postgres/remedy-codes.ts` — `POSTGRES_REMEDY_CODES` as a frozen object of the three codes
   of §17.4: `postgres.create_extension`, `postgres.preload_library`, `postgres.grant_pg_monitor`,
   each with JSDoc carrying the meaning of §17.4. Internal to `./postgres` (§3.3 does not export
   it); the README task documents the codes.

3. `src/postgres/reads/slow-operation-source.read.ts` and `src/postgres/reads/slow-operations.read.ts`
   (one read per file, as in phase 12):
   - `readSlowOperationSource(pool, context)`, in `slow-operation-source.read.ts`: inside one
     envelope run `SLOW_OPERATION_SOURCE`. No row → `{ source: 'pg_stat_statements', state:
     'source_not_installed', version: null, remedy: 'postgres.create_extension' }`. A row → complete
     the probe with the row's `quoted_schema` and run it: success → `state: 'available'`, `version`
     = the row's `version` (the statement selects `e.extversion AS version`), `remedy: null`; SQLSTATE `55000` → `source_not_loaded`, remedy
     `postgres.preload_library`; SQLSTATE `42501` → `insufficient_privilege`, remedy
     `postgres.grant_pg_monitor`; keep the version from step 1 in both. Any other error propagates
     unchanged (the service translates it). Errors raised inside the transaction abort it: map them
     after the envelope rolled back.
   - `readSlowOperations(pool, params, context)`, in `slow-operations.read.ts`, with
     `params = { limit, sortBy, minCalls,
     textMaxLength }` (already validated by the service): inside one envelope, step 1 (no row →
     `not_available` / `source_not_installed` / `postgres.create_extension`), step 2 — the query
     call's first argument written as the completion of the map element,
     `completeWithSchema(<map>[params.sortBy], quotedSchema)` (form b over form c; the probe is
     `completeWithSchema(SLOW_OPERATION_SOURCE_PROBE, quotedSchema)`, form b over form a) — with
     `$1 = limit + 1`, `$2 = minCalls`, `$3 = textMaxLength + 1`, step 3; map `55000` →
     `not_available` / `source_not_loaded` / `postgres.preload_library`; `42501` → `not_available`
     / `insufficient_privilege` / `postgres.grant_pg_monitor`; `57014` → rejection
     `database.read_timeout` (from the executor). Return at most `limit + 1` items; the service
     drops the extra one.
   - Step 2 returns at least one row and at most `limit + 1`. `hidden_entries` (an exact integer
     from text) is the same on every row. A ranked row is a row with an `id`; when nothing ranks,
     the one row has `id` `NULL`, carries only `hidden_entries` and yields no item. The entries
     with a `NULL` `queryid` are exactly the entries the extension hides from the account (U1): they
     are counted, never listed, and their executions are added to no item.
   - Outcome, from the failure mapping of §11.5: no ranked row and `hidden_entries` above 0 →
     `not_available` / `insufficient_privilege` / `postgres.grant_pg_monitor`; ranked rows and
     `hidden_entries` above 0 → `ok` with `hasHiddenOperations: true`; `hidden_entries` 0 → `ok`
     with `hasHiddenOperations: false`, with the ranked rows or with no item (the `track = none` and
     `minCalls` cases of §14.1).
   - Per ranked row: `id` = the `id` column; `calls` and `records` exact integers from text;
     `totalTimeMs` and `meanTimeMs` from the double-precision columns (`number`); `target: null`.
   - Text rules, in this order (the first that withholds decides, §13.4):
     1. `server_withheld`: the text of a ranked row equals `<insufficient privilege>` exactly, so
        the marker is never presented as a statement. The extension hides the `queryid` of an entry
        it marks so, which step 2 counts in `hidden_entries` instead; the versions read produce no
        such ranked row (§11.5).
     2. `not_recorded`: the text is `NULL`.
     3. Cut, then check: compute `isCut` as "the text is longer than `textMaxLength` UTF-16
        units"; when cut, shorten it to `textMaxLength` units without splitting a surrogate pair
        (the server's `left` counts characters, the bound counts UTF-16 units, and the conformance
        kit bounds every text at `textMaxLength + 1` units: a reading this task states). Then
        return the text only when `hasPostgresConstant(text, isCut)` is `false`; otherwise
        `text: null`, `textWithheldReason: 'possible_literal'`. With `textMaxLength` `0` a returned
        text becomes `''` with `isTextTruncated: true` (roadmap reading G2).
     A row whose text is withheld keeps every figure; `isTextTruncated` is `false` whenever `text`
     is `null`, and `textWithheldReason` is `null` whenever `text` is set.
   - Rows withheld as `possible_literal` stay `ok` (§14.11); withholding a text never removes a row
     from the ranking.
   - `since` = the row's `since` (`i.stats_reset AS since`) as ISO 8601 (the driver parses `timestamptz` to a `Date`; confirm in
     the installed `pg-types` source and convert with `toISOString()`), or `null`; `evictions` =
     the row's `evictions` (`i.dealloc::text AS evictions`) exact, or `null` when absent.

4. `src/postgres/reads/slow-operation-source.read.spec.ts` and
   `src/postgres/reads/slow-operations.read.spec.ts` — on the `pg` double: every row of the failure
   mapping table of §11.5, with `hidden_entries` 0 and above, with ranked rows and with the single
   row whose `id` is `NULL` (§18.2); each case of §14.1 that the double can express; each sort key
   selects its constant (assert the statement text sent and the bind values, and that `{schema}`
   was completed with the server's value); the bind values `limit + 1`, `minCalls`,
   `textMaxLength + 1`; a ranked row whose text is `<insufficient privilege>` (`server_withheld`),
   `NULL`, a clean text, a text with a constant, a text with a type modifier, a clean text longer
   than the cap, an astral character at the cap, cap `0`; a 64-bit figure above
   `Number.MAX_SAFE_INTEGER`; a refused schema; ROLLBACK sent on every error path.

5. Each function is exported from its own read file, like the reads of phase 12; task 14.2 finds
   them under `src/postgres/reads/` and assembles the full reader. No file outside this task's
   list is changed to export them.

6. The gates (task 11.4 wrote them; this task feeds them its own statements):
   - `scripts/check-sql-static.mjs`: set `AUDITED_COMPLETION` to
     `{ file: 'src/postgres/sql/slow-operations.sql.ts', name: 'completeWithSchema' }` (or the
     name chosen in deliverable 1). Its spec gains fixtures where a call of that function on a
     constant and on an element of a frozen map of constants passes, a call of it on a template
     literal with a substitution fails, and a call of another function with the same shape fails.
   - `scripts/check-admin-readonly.mjs`: add `'pg_stat_statements'`, the one literal of the
     statements of §11.5, to `ALLOWED_LITERALS`, and nothing else. Its spec asserts the six
     constants of deliverable 1 pass (with `{schema}` in place). Task 13.4 audits the full list.

Constraints:
- Never select `pg_stat_activity.query`; read only this database's statements (`dbid`).
- No caller value reaches statement text; `{schema}` is completed only from step 1's row.
- No `count(*)` over application data; no write, no `pg_stat_statements_reset`.
- Every statement runs on the admin pool inside the envelope; honour `context.signal` and
  `context.timeoutMs` through the executor.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/postgres/sql src/postgres/reads scripts/__tests__` — expected: all pass
- `pnpm check:sql-static && pnpm check:admin-readonly` — expected: pass, with the completion named
  in `AUDITED_COMPLETION` and `'pg_stat_statements'` in `ALLOWED_LITERALS`
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 13.2 to ✅ Done in
   `docs/tasks/phase-13-postgres-constant-check-slow-operations-and-sections.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P13 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 13.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(13.2)`, without attribution trailers.
```

---

### Task 13.3 — Implement the four PostgreSQL sections and the server version

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: L
- **Depends on**: 12.4, 8.4
- **Owns**: `POSTGRES_SECTIONS`, `PostgresVacuumEntry`, `PostgresVacuumSection`, `PostgresBufferCacheSection`, `PostgresDatabaseActivitySection`, `PostgresServerSection`, `postgres.vacuum`, `postgres.buffer_cache`, `postgres.database_activity`, `postgres.server`, `sql:SECTION_VACUUM`, `sql:SECTION_BUFFER_CACHE`, `sql:SECTION_DATABASE_ACTIVITY`, `sql:SECTION_SERVER`, `sql:SERVER_VERSION`

#### Description

Write the four section statements of §11.6, their result types with the JSDoc the specification
gives, the typed keys in `POSTGRES_SECTIONS`, the descriptors the capabilities will list, and one
reader function per section, `postgres.server` reusing the three admin-access statements of §11.7
in the same envelope; and the statement of §11.8 with `readServerVersion`, which reads the setting
`postgres.server` reports as `version`, by the same expression.

#### Acceptance criteria

- [x] The four statements are module-level constants whose text equals §11.6, asserted by text
      (AC-32); `postgres.vacuum` binds `$1 = limit + 1`, returns at most `limit` entries and sets
      `isTruncated` and `limit` itself (roadmap reading G12).
- [x] The five section types are copied from §11.6 with every member's JSDoc; every member of every
      section type is documented; `deadRatio` and `hitRatio` are `null` when both terms are zero and
      never default to `0` or `1`; every timestamp is ISO 8601 or `null`.
- [x] `postgres.server` runs `SECTION_SERVER` and then statements A, B and C of §11.7 in the same
      envelope and reports `adminRole` as the eight-member `PostgresAdminRole`, with the scan table
      of §11.7 applied (AC-47).
- [x] `POSTGRES_SECTIONS` holds one typed key per section id (`postgres.vacuum`,
      `postgres.buffer_cache`, `postgres.database_activity`, `postgres.server`), and a frozen list
      of four `DatabaseEngineSectionDescriptor`s exists with `isList: true` for vacuum only.
- [x] No section returns a host name, an address, a data directory, a configuration path, a role
      name or a setting value beyond the two version settings; a test asserts the exact key set of
      each section's data.
- [x] `SERVER_VERSION` equals the statement of §11.8, asserted by text (AC-32); `readServerVersion`
      sends it, with no bind value, inside the envelope of §11.1 on the admin pool, and resolves
      the `server_version` string unchanged, never parsed and never `null` (AC-30).
- [x] The failure mapping of §11.8 holds: SQLSTATE `57014` reaches the caller as
      `database.read_timeout` through the envelope, and any other error is rethrown by identity
      for the service to translate (§10.5, step 7); no `42501` is turned into an outcome, because
      the method resolves its value directly (§6.4).
- [x] Each read is exported from a file under `src/postgres/reads/`, like the reads of phase
      12, so task 14.2 finds it there.
- [x] `scripts/check-admin-readonly.mjs` adds exactly the literals of this task's statements,
      `'server_version'` and `'server_version_num'`, to `ALLOWED_LITERALS`; both gates pass on the
      five constants (AC-51).

#### Files to create / modify

- ✚ `src/postgres/sql/sections.sql.ts`, `src/postgres/sql/sections.sql.spec.ts`
- ✚ `src/postgres/sections/section-types.ts`
- ✚ `src/postgres/sections/section-keys.ts`, `src/postgres/sections/section-keys.spec.ts`
- ✚ `src/postgres/reads/sections.read.ts`, `src/postgres/reads/sections.read.spec.ts`
- ✚ `src/postgres/sections/index.ts` (barrel: `POSTGRES_SECTIONS`, the five section types and the
  re-export of `PostgresAdminRole`, as §3.3 imports them from `./sections`)
- ✚ `src/postgres/sql/server-version.sql.ts`, `src/postgres/sql/server-version.sql.spec.ts`
- ✚ `src/postgres/reads/server-version.read.ts`, `src/postgres/reads/server-version.read.spec.ts`
- ✎ `scripts/check-admin-readonly.mjs`, `scripts/__tests__/check-admin-readonly.spec.ts` — add
  `'server_version'` and `'server_version_num'` to `ALLOWED_LITERALS`

#### Agent prompt (EN)

```
You are a senior TypeScript and PostgreSQL engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0.

CURRENT PHASE: 13 (postgres-constant-check-slow-operations-and-sections) — Task 13.3 of 4 (MIDDLE
of this phase)

PRECONDITIONS
- Phase P12 is merged: the read envelope executor (locate with
  `grep -rln "READ_ENVELOPE_BEGIN" src/postgres`), the exact 64-bit conversion, the statements
  `ADMIN_ACCESS_ROLE`, `ADMIN_ACCESS_SCHEMAS`, `ADMIN_ACCESS_TABLES`, the constant
  `POSTGRES_PRIVILEGE_SCAN_LIMIT`, the type `PostgresAdminRole` and the function that folds the
  three answers into `PostgresAdminRole` (task 12.4; locate with
  `grep -rn "PostgresAdminRole" src/postgres`).
- Phase P8 is merged: `engineSectionKey` and `EngineSectionKey` are exported by
  `@bymax-one/nest-database/admin` (defined by task 8.3, published by task 8.4, roadmap G53);
  `DatabaseEngineSectionDescriptor` is exported by `@bymax-one/nest-database`.
- The `pg` double of task 11.2 is `test/doubles/pg.double.ts`.
- The common reads of phase 12 live one per file under `src/postgres/reads/` (`*.read.ts`); the
  reads of this task live in the same directory, the four section readers together in
  `sections.read.ts`.
- The read-only gate of task 11.4 holds in `ALLOWED_LITERALS` the literals of §11.1, §11.4 and
  §11.7 (and `'pg_stat_statements'` once task 13.2 is done); this task adds the literals of its own
  statements.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §11.6 "Engine-specific Sections", §11.7 "Admin Access", §11.8
  "Server Version", §6.4 "`IDatabaseAdminReader`" (`readServerVersion`), §10.4 "Result Shapes" ("The
  server version"), §10.6 "Engine-specific Sections", §6.3 "Capabilities"
  (`DatabaseEngineSectionDescriptor`), §6.5 "The Common Read Model" (Numbers), §6.7 "What an Adapter
  May Not Do" (rules 3, 6 and 12), §14.2 "Insufficient Privilege", §14.6 "Read Replicas"
- `docs/plans/nest-database-plan.md` § Readings: G12, G18, G21

TASK
Implement the four PostgreSQL sections of §11.6 — statements, types, typed keys, descriptors and
readers — and the server-version read of §11.8, so that task 14.2 can declare the sections in the
capabilities, dispatch `readSection` to them and wire `readServerVersion`.

DELIVERABLES

1. `src/postgres/sql/sections.sql.ts`: `SECTION_VACUUM`, `SECTION_BUFFER_CACHE`,
   `SECTION_DATABASE_ACTIVITY`, `SECTION_SERVER`, each the verbatim text of §11.6 (same convention
   as the other constants of `src/postgres/sql/`), with JSDoc. `sections.sql.spec.ts` asserts each
   text exactly.

2. `src/postgres/sections/section-types.ts`: `PostgresVacuumEntry`, `PostgresVacuumSection`,
   `PostgresBufferCacheSection`, `PostgresDatabaseActivitySection`, `PostgresServerSection`, copied
   from §11.6 with their JSDoc; add JSDoc to every member §11.6 left without one —
   `PostgresVacuumEntry`'s `namespace`, `name`, `lastAnalyzeAt`, `lastAutoanalyzeAt`, `vacuumCount`
   and `autovacuumCount`; `PostgresVacuumSection`'s `items`, `limit` and `isTruncated`;
   `PostgresDatabaseActivitySection`'s `commits`, `rollbacks`, `deadlocks`, `temporaryFiles`,
   `temporaryBytes` and `since` — saying which server column it is, or, for the three members of
   `PostgresVacuumSection`, what the list holds and how it is bounded.
   `PostgresBufferCacheSection.hitRatio`'s JSDoc states that it counts PostgreSQL's buffer cache
   only, not the operating system's, and is a lifetime average since `stats_reset`, not a current
   rate. Members are `readonly` where the existing result types
   of the package are.

3. `src/postgres/sections/section-keys.ts`:
   - `POSTGRES_SECTIONS` — a frozen object `{ vacuum, bufferCache, databaseActivity, server }`
     whose values are `engineSectionKey<PostgresVacuumSection>('postgres.vacuum')`,
     `engineSectionKey<PostgresBufferCacheSection>('postgres.buffer_cache')`,
     `engineSectionKey<PostgresDatabaseActivitySection>('postgres.database_activity')` and
     `engineSectionKey<PostgresServerSection>('postgres.server')`, imported from
     `@bymax-one/nest-database/admin` by package specifier (never a relative path). JSDoc on the
     constant and on each member.
   - `POSTGRES_SECTION_DESCRIPTORS: readonly DatabaseEngineSectionDescriptor[]` (internal), frozen,
     in that order: ids as above; titles `Vacuum`, `Buffer cache`, `Database activity`, `Server`;
     one-sentence descriptions taken from §11.6 ("Dead rows and maintenance history per table.",
     "The shared-buffer hit ratio of this database.", "The cumulative counters of this database.",
     "What kind of server answered, and what the admin role may do beyond reading."); `isList`
     `true` for `postgres.vacuum` only.
   - `section-keys.spec.ts`: each key equals its id at run time; the descriptors are frozen, unique,
     prefixed `postgres.`, and match the keys one to one.

4. `src/postgres/reads/sections.read.ts` — one exported function per section, under
   `src/postgres/reads/` like every other read, each running inside one read envelope on the admin
   pool: `readVacuumSection`, `readBufferCacheSection`, `readDatabaseActivitySection` and
   `readServerSection`.
   - vacuum `(pool, { limit }, context)`: `$1 = limit + 1`; map rows to `PostgresVacuumEntry`
     (counts exact from text; `deadRatio` = `dead / (live + dead)` or `null` when both are zero;
     timestamps from the driver's `Date` to `toISOString()`, `null` when never); drop the extra row
     and set `isTruncated`; `limit` echoes the limit.
   - bufferCache: one row; `hitRatio` = `hit / (hit + read)` or `null` when both are zero; `since`
     from `stats_reset`.
   - databaseActivity: one row; `sessions` from `numbackends`; `commits`, `rollbacks`, `deadlocks`,
     `recoveryConflicts`, `temporaryFiles`, `temporaryBytes` exact from the `::text` columns. The
     statement does not alias them: read them under the column names PostgreSQL gives a cast of a
     column (`xact_commit`, `xact_rollback`, `deadlocks`, `conflicts`, `temp_files`, `temp_bytes`)
     and let the conformance "Sections" case against a real server (task 15.2) confirm it.
   - server: `SECTION_SERVER` (`version`, `versionNumber` exact from text, `isInRecovery`,
     `startedAt` ISO 8601), then statements A, B and C of §11.7 in the SAME envelope (the three
     constants and the folding function of task 12.4, not copies), reported as `adminRole`.
   - A statement that returns no row where one is expected rejects (surfaced by the service as
     `database.admin_read_failed`). SQLSTATE `42501` maps exactly as the common reads of task 12.x
     map it (read their implementation and reuse the same helper); `57014` and the envelope's
     `55P03` reject through the executor as `database.read_timeout`.
   - `sections.read.spec.ts` on the `pg` double: each section's statement text and bind values;
     each ratio with both terms zero, one zero, both non-zero; a never-vacuumed table; truncation at
     `limit` and at `limit + 1` rows; the server section with every combination the scan table of
     §11.7 allows (delegate the full table to 12.4's tests, assert the wiring here); a 64-bit value
     beyond `Number.MAX_SAFE_INTEGER`; the exact key set of each section's data (no host, address,
     path, role name or other setting).

5. `src/postgres/sql/server-version.sql.ts`: `SERVER_VERSION`, the statement of §11.8,
   `SELECT current_setting('server_version') AS server_version` (same convention as the other
   constants of `src/postgres/sql/`: the specification's layout, no trailing semicolon), with JSDoc
   citing §11.8. It begins with `SELECT`, returns one row by its shape and carries no `LIMIT`
   (§11); its one literal, `'server_version'`, is the setting name `SECTION_SERVER` already uses.
   `server-version.sql.spec.ts` asserts the text exactly.
   `src/postgres/reads/server-version.read.ts`: `readServerVersion(pool, context): Promise<string>`
   — one `runInReadEnvelope` running `SERVER_VERSION` with no value; resolves the `server_version`
   column of the single row as the server returned it, without parsing it (any text a build
   appends to the number is part of the string). A missing row or a non-string value rejects, as
   for the sections above (a statement that returns no row where one is expected rejects). `57014`
   (and the envelope's `55P03`, G21) reach the caller as `database.read_timeout` through the
   envelope; every other error, `42501` included, is rethrown by identity, and the service
   translates it as in §10.5, step 7, leaving `serverVersion` `null` (§10.4).
   `server-version.read.spec.ts` on the `pg` double: the exact statement and no bind value inside
   one envelope on the admin pool; a value such as `'18.1'` and a value with text appended after
   the number returned unchanged; no row rejects; `57014` becomes `database.read_timeout`; `42501`
   and an outage error are rethrown by identity.

6. `scripts/check-admin-readonly.mjs`: add `'server_version'` and `'server_version_num'`, the
   literals of the statements of §11.6 and §11.8, to `ALLOWED_LITERALS`, and nothing else; its spec
   asserts the five constants of this task pass. Task 13.4 audits the full list.

7. `src/postgres/sections/index.ts`: exports `POSTGRES_SECTIONS` and, as types,
   `PostgresAdminRole`, `PostgresBufferCacheSection`, `PostgresDatabaseActivitySection`,
   `PostgresServerSection`, `PostgresVacuumEntry`, `PostgresVacuumSection`, matching the `./sections`
   import of §3.3. Internal names (descriptors, readers) are exported from their own files only.

Constraints:
- A section repeats no common read and carries no raw address or operation text (§6.7 rule 12).
- Section data is plain JSON-serializable: numbers, strings, booleans, `null`, arrays, objects.
- A figure the server did not report is `null`; never invent `0`.
- `@bymax-one/nest-database/admin` is imported by package specifier only.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export and on every member of an
  exported type, English comments only, no suppression comments.

Verification:
- `pnpm test src/postgres/sections src/postgres/sql src/postgres/reads scripts/__tests__` —
  expected: all pass
- `pnpm check:sql-static && pnpm check:admin-readonly` — expected: pass, with `'server_version'`
  and `'server_version_num'` in `ALLOWED_LITERALS`
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 13.3 to ✅ Done in
   `docs/tasks/phase-13-postgres-constant-check-slow-operations-and-sections.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P13 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 13.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(13.3)`, without attribution trailers.
```

---

### Task 13.4 — Extend the read-only gate to every statement of §11

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: S
- **Depends on**: 13.2, 13.3
- **Owns**: no public name (the audit of both statement gates over every statement of §11, and their planted-violation tests)

#### Description

Audit `pnpm check:admin-readonly` and `pnpm check:sql-static` over every statement of §11 now that
all of them exist: tasks 11.4, 13.2 and 13.3 each added the literals of their own statements, and
this task checks that the resulting allowlist is exactly the literals of §11, matches the denylist
on whole tokens, and keeps a planted-violation test per rule.

#### Acceptance criteria

- [x] The gate's closed literal list, as tasks 11.4, 13.2 and 13.3 left it, is audited to be
      exactly the twenty literals that appear in the statements of §11 (listed in the prompt;
      `'server_version'` serves both §11.6 and §11.8); any difference is corrected, and a literal
      outside the list fails the gate (AC-51).
- [x] Each constant begins with `SELECT`, `WITH`, `BEGIN TRANSACTION READ ONLY`, `COMMIT` or
      `ROLLBACK`; a `WITH` statement is checked whole, so the step 2 statement of §11.5 passes and a
      data-modifying common table expression fails (§10.7) (AC-51).
- [x] The denylist of §10.7 is applied to each statement with its single-quoted literals removed and
      matched on whole tokens, so `last_analyze`, `last_vacuum` and `autovacuum_count` pass and a
      bare `ANALYZE` or `VACUUM` fails.
- [x] Every statement constant of `src/postgres/sql/` and the `{schema}` statements (checked with the
      placeholder in place) pass both gates; `set_config` with a third argument other than `true`
      fails (AC-51).
- [x] Every query call in `src/postgres/` passes `check:sql-static` through one of the three forms
      task 11.4 defined: an imported statement constant, a call of the audited completion on such
      a constant or map element, or an element of a frozen map of constants exported from
      `src/postgres/sql/`.
- [x] A planted violation per rule (a writing keyword, a signalling function, a literal outside the
      list, a non-constant string passed to a query call, a second completion site, a frozen map
      holding a non-constant value) makes the gate fail in its test suite (AC-51).
- [x] `pnpm mutation` on the files touched in this phase reaches 100% before the phase pull request.

#### Files to create / modify

- ✎ `scripts/check-admin-readonly.mjs`
- ✎ `scripts/__tests__/check-admin-readonly.spec.ts`
- ✎ `scripts/check-sql-static.mjs` and `scripts/__tests__/check-sql-static.spec.ts` (only if a
  statement of this phase is not yet recognised)

#### Agent prompt (EN)

```
You are a senior build-tooling and security engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peer pg ^8.23.0.

CURRENT PHASE: 13 (postgres-constant-check-slow-operations-and-sections) — Task 13.4 of 4 (LAST of
this phase)

PRECONDITIONS
- Tasks 13.1–13.3 are ✅ Done: every statement of §11 exists as a constant under
  `src/postgres/sql/`, the audited `{schema}` completion exists and is named in the static gate's
  `AUDITED_COMPLETION` (task 13.2), and `ALLOWED_LITERALS` holds the literals tasks 11.4, 13.2 and
  13.3 added for their own statements.
- `scripts/check-admin-readonly.mjs`, `scripts/check-sql-static.mjs` and their tests exist (task
  11.4) and run inside `pnpm verify`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §10.7 "Read-only Guarantee", §11 "PostgreSQL Admin Reads — the
  Exact SQL" (the introduction and every SQL block of §11.1–§11.8), §18.1 "Gates"
  (`check:sql-static`, `check:admin-readonly` rows), §26 "Acceptance Criteria" (Admin)

TASK
Audit both statement gates over the complete set of §11 statements: confirm the closed literal
allowlist the earlier tasks built is exactly the literals of §11, and make denylist matching
token-exact.

DELIVERABLES

1. `scripts/check-admin-readonly.mjs`:
   - Audit the closed literal list: it must be exactly `'statement_timeout'`, `'lock_timeout'`,
     `'idle_in_transaction_session_timeout'`, `'Lock'`, `'client backend'`, `'max_connections'`,
     `'USAGE'`, `'pg_stat_statements'`, `'server_version'`,
     `'server_version_num'`, `'pg_write_all_data'`, `'pg_write_server_files'`,
     `'pg_execute_server_program'`, `'CREATE'`, `'information_schema'`, `'pg_'`,
     `'DELETE, TRUNCATE'`, `'INSERT, UPDATE'`, `'r'`, `'p'` — nothing more (comments in the
     specification's code blocks such as `-- sortBy = 'total_bytes'` are not statements and
     contribute no literal). Verify the list against the constants actually in `src/postgres/sql/`
     and correct any entry that differs; tasks 11.4, 13.2 and 13.3 added these literals with their
     statements, so a difference is a defect of one of them.
   - Each constant must begin with `SELECT`, `WITH`, `BEGIN TRANSACTION READ ONLY`, `COMMIT` or
     `ROLLBACK`. A `WITH` statement is checked whole: the denylist below applies to its every
     common table expression, so a data-modifying one fails.
   - The denylist of §10.7 (`INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `VACUUM`, `ANALYZE`,
     `REINDEX`, `ALTER`, `CREATE`, `DROP`, `GRANT`, `REVOKE`, `COPY`, `CALL`, `DO`,
     `pg_stat_statements_reset`, `pg_stat_reset`, `pg_cancel_backend`, `pg_terminate_backend`,
     `pg_reload_conf`, `set_config` with a third argument other than `true`) is applied after
     removing the single-quoted literals, and matched case-insensitively on whole identifier tokens
     (a token is a maximal run of letters, digits, `_` and `$`), so column names that contain a
     denied word pass.
   - `{schema}` statements are checked with the placeholder in place.
2. `scripts/__tests__/check-admin-readonly.spec.ts`: the real `src/postgres/sql/` tree passes; one
   planted violation per rule fails (a statement starting with `EXPLAIN`, a `WITH` whose common
   table expression is `DELETE … RETURNING`, `UPDATE x`, `VACUUM`,
   `pg_terminate_backend(…)`, `set_config('x', $1, false)`, a literal `'pg_read_server_files'`, a
   denied word inside an allowed literal passes, `last_analyze` passes, a read-only `WITH … SELECT`
   passes).
3. `scripts/check-sql-static.mjs`: confirm every query call in `src/postgres/` (the reader modules,
   the sections and the envelope; the ping constant of task 14.1 does not exist yet and is form
   (a) when it lands) receives one of the three forms task 11.4 defined: (a) an imported
   module-level constant of `src/postgres/sql/`; (b) a call of the one audited completion whose
   first argument is of form (a) or (c); (c) an element access on a frozen map exported from
   `src/postgres/sql/` whose every value the gate verified to be a form (a) constant
   (`DATASET_STATEMENTS` of task 12.2; the slow-operation map of task 13.2 only inside form (b)).
   Extend its
   recognition only if a call site of this phase is reported, and keep a planted test for a
   template literal, a concatenation, a second completion function and a frozen map holding a
   non-constant value.
4. Before opening the phase pull request, run `pnpm mutation` (incremental) on the files this phase
   touched and kill every surviving mutant with a test.

Constraints:
- The gates are allowlists over static text: never relax a rule to let a statement pass; change the
  statement only if it differs from §11.
- English, timeless comments. Follow /bymax-workflow:standards.

Verification:
- `pnpm check:admin-readonly && pnpm check:sql-static` — expected: exit 0
- `pnpm test scripts/__tests__` — expected: all pass
- `pnpm mutation` — expected: 100% on the files of this phase
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 13.4 to ✅ Done in
   `docs/tasks/phase-13-postgres-constant-check-slow-operations-and-sections.md` (its block and its
   Task index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P13 row in `docs/plans/nest-database-plan.md` (status ✅ when all four tasks are done,
   `4/4`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 13.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(13.4)`, without attribution trailers.
```

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 13.1 ✅ 2026-12-13 — hasPostgresConstant: the pure, linear constant check of §11.5 with its accepting, rejecting and cut-text tables

- 13.2 ✅ 2026-12-13 — slow-operation source and read: the six statements of §11.5, the one audited schema completion, the remedy codes and the text rules; the gates name the completion and the extension literal

- 13.3 ✅ 2026-12-13 — the four PostgreSQL sections with their statements, types, typed keys and descriptors, the server-version read of §11.8 and the literals they add to the read-only gate

- 13.4 ✅ 2026-12-13 — the read-only gate audited over every statement of section 11: the closed list of twenty literals pinned, the real statement constants scanned, and planted statements refused on each rule

<!-- entries will be added as tasks complete -->
