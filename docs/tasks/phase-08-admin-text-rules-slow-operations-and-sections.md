# Phase 8 — admin-text-rules-slow-operations-and-sections

> **Status**: 👀 Review &nbsp;·&nbsp; **Progress**: 4 / 4 tasks &nbsp;·&nbsp; **Last updated**: 2026-12-12
> **Source roadmap**: [`docs/plans/nest-database-plan.md`](../plans/nest-database-plan.md) § P8
> **Source spec**: [`docs/technical_specification.md`](../technical_specification.md)

---

## Context

P7 left `DatabaseAdminService` answering the in-memory methods, store size, datasets, sessions with
masked client groups, and `describeConfig`, all through the internal `AdminReadRunner`
(`src/admin/services/admin-read-runner.ts`), which validates parameters, builds the deadline,
translates errors and records one observation per read. The resolved admin options carry
`statementTextMaxLength` and the lower-cased, de-duplicated `sensitivePatterns` list.

This phase adds the two service-side text rules of §10.5 (the UTF-16 cap, applied again whatever the
adapter returned, and sensitive-pattern withholding), `listSlowOperations`, the typed engine-section
keys with `getEngineSection` and `resolveEngineSection`, and completes the public `./admin` entry
with its export-surface and type tests. The PostgreSQL constant check (rule 3 of §13.4) is the
adapter's and arrives in P13; the service never restores a text an adapter withheld.

---

## Rules-of-phase

1. A sensitive pattern is a literal substring compared in the process, never a regular expression,
   never sent to a server (§13.4, T18).
2. Withholding removes a text, never a row: a withheld row keeps `id`, `calls`, `totalTimeMs`,
   `meanTimeMs`, `records` and `target` (§13.4).
3. Rule order of §13.4: the adapter's reason decides before the service's; the service never
   restores a text the adapter withheld.
4. A section id is compared against the declared list, never parsed (§10.3, §14.10).
5. Where the specification is silent, the roadmap readings apply: G2 (`statementTextMaxLength: 0`)
   and G12 (`limit` on a section, section truncation).

---

## Reference docs

- `docs/technical_specification.md` §3.3, §6.3, §6.4, §6.5, §10.2, §10.3, §10.4, §10.5, §10.6,
  §12.2, §13.2, §13.4, §14.10, §14.11, §18.2
- `docs/plans/nest-database-plan.md` § Readings (G2, G12, G24)
- `docs/tasks/phase-07-admin-module-and-common-reads.md` § Phase-local readings (R7-a to R7-f,
  still in force)
- `src/admin/services/admin-read-runner.ts`, `src/admin/services/database-admin.service.ts`
- `/bymax-workflow:standards` skill

---

## Task index

| ID  | Task                                                            | Status  | Priority | Size | Depends on |
| --- | --------------------------------------------------------------- | ------- | -------- | ---- | ---------- |
| 8.1 | Implement the UTF-16 text cap and the sensitive-pattern matcher | ✅ Done | P0       | M    | 7.6        |
| 8.2 | Implement `listSlowOperations`                                  | ✅ Done | P0       | M    | 8.1        |
| 8.3 | Implement engine section keys and section reads                 | ✅ Done | P0       | M    | 8.2        |
| 8.4 | Complete the `./admin` entry and its type tests                 | ✅ Done | P1       | S    | 8.3        |

---

## Tasks

### Task 8.1 — Implement the UTF-16 text cap and the sensitive-pattern matcher

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 7.6
- **Owns**: no public name (the internal text cap and sensitive-pattern matcher)

#### Description

Write the two pure functions the service applies to every operation text: a cap in UTF-16 units
that never splits a surrogate pair, and a case-insensitive literal substring test against the
resolved sensitive patterns.

#### Acceptance criteria

- [x] `capText` returns the text unchanged when it is at most the cap, and otherwise cuts it at the
      cap, one unit earlier when the cut would separate a high surrogate from its low surrogate;
      `isTruncated` is `true` exactly when something was cut (AC-36).
- [x] With a cap of `0`, a non-empty text becomes `''` with `isTruncated: true` and an empty text
      stays `''` with `isTruncated: false` (roadmap G2).
- [x] `matchesSensitivePattern` is `true` when the lower-cased text contains a lower-cased pattern,
      by `String.prototype.toLowerCase` and `includes`; each built-in pattern matches in lower,
      upper and mixed case; an additional pattern matches; a text one character short of a pattern
      does not (AC-37).
- [x] Neither function compiles a regular expression, keeps state or performs I/O; a property-style
      table covers an empty string, a string of exactly the cap, the cap plus one, and a surrogate
      pair straddling the cap.

#### Files to create / modify

- ✚ `src/admin/utils/cap-text.ts`, `src/admin/utils/cap-text.spec.ts`
- ✚ `src/admin/utils/sensitive-patterns.ts`, `src/admin/utils/sensitive-patterns.spec.ts`

#### Agent prompt (EN)

```
You are a senior security-minded TypeScript engineer working on the @bymax-one/nest-database
project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 8 (admin-text-rules-slow-operations-and-sections) — Task 8.1 of 4 (FIRST of this
phase)

PRECONDITIONS
- Phase 7 is merged: `src/admin/` holds the module, the resolved options (with
  `statementTextMaxLength` and the lower-cased `sensitivePatterns` list, built-ins first), the
  read pipeline and `DatabaseAdminService`.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.5 "The Common Read Model" (`SlowOperation`,
  `OPERATION_TEXT_WITHHELD_REASONS`), §10.2 "Options and Bounds" (`statementTextMaxLength`,
  `additionalSensitivePatterns`), §10.5 "What the Service Adds on Top of the Adapter" (steps 4
  and 5), §13.4 "Statement Text" (Rule 4 and Length), §18.2 "Unit Tests" (the masking/cap and
  sensitive-patterns bullets)
- `docs/plans/nest-database-plan.md` § Readings, row G2

TASK
Implement the UTF-16 text cap and the sensitive-pattern matcher as pure, linear functions with
property-style tests.

DELIVERABLES

1. `src/admin/utils/cap-text.ts` — `capText(text: string, maxLength: number): { text: string;
   isTruncated: boolean }`:
   - `text.length <= maxLength` → `{ text, isTruncated: false }`.
   - otherwise let `end = maxLength`; if `end > 0` and the code unit at `end - 1` is a high
     surrogate (0xD800–0xDBFF) and the unit at `end` is a low surrogate (0xDC00–0xDFFF), use
     `end - 1`; return `{ text: text.slice(0, end), isTruncated: true }`.
   - `maxLength` is `0` → `''`, `isTruncated: text.length > 0` (G2).
   JSDoc states that the unit is the UTF-16 code unit (`String.prototype.length`) and that a
   surrogate pair is never split.
2. `src/admin/utils/sensitive-patterns.ts` — `matchesSensitivePattern(text: string, patterns:
   readonly string[]): boolean`: lower-case the text once with `toLowerCase`, return `true` on the
   first pattern for which `lowered.includes(pattern)` holds. The patterns arrive already
   lower-cased (the resolved options of task 7.1); the JSDoc says so and says that a pattern is a
   literal, never a regular expression, never sent to a server.
3. `src/admin/utils/cap-text.spec.ts`: a table — empty string; length cap − 1, cap, cap + 1; a
   surrogate pair at positions cap − 1/cap (cut one unit earlier, result length cap − 1); a pair
   ending exactly at the cap (kept whole); a lone high surrogate at the end of a text not cut
   (returned unchanged); cap `0` with an empty and a non-empty text; cap `10000` with a 10001-unit
   text.
4. `src/admin/utils/sensitive-patterns.spec.ts`: each of the nine built-in patterns in lower, upper
   and mixed case inside a longer text (`UPDATE users SET password_hash = $1`); `private key` and
   `api key` with the space; an additional pattern (`ssn`); `passwor` (one character short) does
   not match; an empty pattern list never matches; a 10000-unit text without a match returns
   `false`.

Constraints:
- No regular expression, no state, no I/O; linear in the text length times the pattern count.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/admin/utils` — expected: all pass, 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 8.1 to ✅ Done in
   `docs/tasks/phase-08-admin-text-rules-slow-operations-and-sections.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P8 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 8.1 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(8.1)`, without attribution trailers.
```

---

### Task 8.2 — Implement `listSlowOperations`

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 8.1
- **Owns**: `DatabaseAdminService.listSlowOperations`

#### Description

Implement `listSlowOperations` on the read pipeline: validate `limit`, `sortBy` and `minCalls`, ask
the adapter for capped texts, then apply truncation, the cap again and sensitive-pattern
withholding, in the rule order of §13.4.

#### Acceptance criteria

- [x] `limit` (default `defaultLimit`), `sortBy` (one of `capabilities.slowOperations.sortKeys`,
      default `'total_time'`) and `minCalls` (1 to 1000000, default `minCallsDefault`) are validated
      as §10.3 states; an unknown property is refused (AC-28).
- [x] Every parameter rule of §10.3 holds on `listSlowOperations` (`connection`, `signal`,
      `shouldBypassCache`, `limit`, `sortBy`, `minCalls`), and so does every case of §14.10 that
      needs no server: each `limit` refusal and `limit_exceeded`, an unknown `sortBy`, an extra
      property, `shouldBypassCache: 'true'`, and a `signal` already aborted or aborting mid-read
      (AC-28).
- [x] The reader receives exactly `limit`, `sortBy`, `minCalls` and
      `textMaxLength: statementTextMaxLength`, and the read context; no argument contains a
      sensitive pattern (AC-39).
- [x] No returned text is longer than `statementTextMaxLength`, even when the adapter returned a
      longer one; a surrogate pair is never split; `isTextTruncated` is set when the service cut
      (AC-36).
- [x] A text matching a built-in or an additional pattern, in any letter case, is returned as
      `text: null`, `isTextTruncated: false`, `textWithheldReason: 'sensitive_pattern'`, with every
      figure kept (AC-37).
- [x] A text the adapter withheld keeps `null` and the adapter's reason; the service never restores
      one; every row with `text: null` has a reason from the closed set and every row with a text has
      `textWithheldReason: null`.
- [x] The result holds `items`, `limit`, `isTruncated`, `sortBy`, `minCalls`, `source`, `since`,
      `evictions` and `hasHiddenOperations`, with `source` from `capabilities.slowOperations.source`
      and `hasHiddenOperations` as the adapter reported it; `not_available` keeps its reason and remedy,
      `insufficient_privilege` with `postgres.grant_pg_monitor` included; `not_supported` when
      `commonReads.slow_operations` is `false`; one observation with read name `slow_operations`
      (AC-28, AC-43).

#### Files to create / modify

- ✚ `src/admin/services/finish-slow-operations.ts`,
  `src/admin/services/finish-slow-operations.spec.ts`
- ✎ `src/admin/services/database-admin.service.ts` — `listSlowOperations`
- ✚ `src/admin/services/database-admin.slow-operations.spec.ts`

#### Agent prompt (EN)

```
You are a senior security-minded NestJS engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 8 (admin-text-rules-slow-operations-and-sections) — Task 8.2 of 4 (MIDDLE of this
phase)

PRECONDITIONS
- Task 8.1 is ✅ Done: `capText` and `matchesSensitivePattern` exist under `src/admin/utils/`.
- `DatabaseAdminService` and `AdminReadRunner` (with `truncateRows`) exist from phase 7.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.3 "Capabilities" (`slowOperations`), §6.4
  "`IDatabaseAdminReader`" (`readSlowOperations`), §6.5 "The Common Read Model" (`SlowOperation`,
  `RawSlowOperations`, `OPERATION_TEXT_WITHHELD_REASONS`), §10.3 "`DatabaseAdminService`" (the
  parameter table), §10.4 "Result Shapes" (`SlowOperationListResult`), §10.5 "What the Service
  Adds on Top of the Adapter", §13.4 "Statement Text", §14.1 "The Source of Slow Operations is
  Absent", §14.11 "Operation Text"
- `docs/plans/nest-database-plan.md` § Readings, row G2
- `src/admin/services/database-admin.service.ts`, `src/admin/services/admin-read-runner.ts`

TASK
Implement `listSlowOperations(params?)`, applying §10.5 steps 3 to 5 to whatever the adapter
returned, so that no text beyond the cap and no text matching a sensitive pattern leaves the
service.

DELIVERABLES

1. `src/admin/services/finish-slow-operations.ts` — a pure function
   `finishSlowOperation(item: SlowOperation, { maxLength, patterns }): SlowOperation`, returning a
   new frozen object (the input is never mutated):
   - the adapter withheld the text (`text === null`) → `text: null`, `isTextTruncated: false`,
     `textWithheldReason: item.textWithheldReason ?? 'not_recorded'` (a defective adapter that left
     no reason gets the closed-set value that claims least; it is never set to `null`);
   - otherwise apply `capText(item.text, maxLength)`; `isTextTruncated` is `true` when the adapter
     or the service cut (`item.isTextTruncated || capped.isTruncated`); then if
     `matchesSensitivePattern(capped.text, patterns)` → `text: null`, `isTextTruncated: false`,
     `textWithheldReason: 'sensitive_pattern'`; else `text: capped.text`,
     `textWithheldReason: null`. With a cap of `0`, an adapter text becomes `''` (G2).
   - `id`, `calls`, `totalTimeMs`, `meanTimeMs`, `records` and `target` are copied unchanged.
2. `src/admin/services/database-admin.service.ts` — `listSlowOperations(params?:
   SlowOperationListParams)`: allowed keys `connection`, `signal`, `shouldBypassCache`, `limit`,
   `sortBy`, `minCalls`; defaults `defaultLimit`, `'total_time'`, `minCallsDefault`; `sortBy`
   validated against `capabilities.slowOperations.sortKeys` when `commonReads.slow_operations` is
   `true`; read name `slow_operations`; `execute` calls `reader.readSlowOperations({ limit, sortBy,
   minCalls, textMaxLength: options.statementTextMaxLength }, ctx)`; `finish` applies
   `truncateRows` then `finishSlowOperation` to each kept item and returns `{ items, limit,
   isTruncated, sortBy, minCalls, source: capabilities.slowOperations.source, since, evictions,
   hasHiddenOperations }`, `hasHiddenOperations` copied from the adapter's result unchanged (a
   partial ranking stays marked as one, §10.4).
   `cacheKey: [connection, 'slow_operations', limit, sortBy, minCalls]`.
3. `src/admin/services/finish-slow-operations.spec.ts`: one row per service-side case of §14.11 —
   `UPDATE users SET password_hash = $1 WHERE id = $2` → `sensitive_pattern`; an additional
   pattern in mixed case → `sensitive_pattern`; an adapter `possible_literal` row stays withheld
   even when its (absent) text would not match; an adapter `server_withheld` row keeps its reason;
   a clean text longer than the cap (an adapter defect) is cut and flagged; a pattern that lies only
   beyond the cap does not withhold (the check runs after the cap); a cap of `0`; every withheld
   row keeps all six figures; the input object is unchanged.
4. `src/admin/services/database-admin.slow-operations.spec.ts` (fake adapter): defaults; each
   parameter rule of §10.3 for this method and each case of §14.10 that needs no server (the
   `limit` table, an extra property, `shouldBypassCache: 'true'`, a `signal` already aborted with
   the reader never called, an abort mid-read); a `sortBy` the engine does not list refused; the
   exact argument object the reader receives, and that `JSON.stringify` of every reader argument contains
   no sentinel pattern given in `additionalSensitivePatterns` (AC-39); `limit + 1` items →
   `isTruncated: true`; `not_available` / `source_not_installed` / remedy
   `postgres.create_extension` passed through unchanged (§14.1); `not_available` /
   `insufficient_privilege` / `postgres.grant_pg_monitor` passed through unchanged; `ok` with
   `hasHiddenOperations` `true`, `false` and `null` each reaching the result as given; `ok` with no
   items; every item withheld as `possible_literal` is still `ok` with the rows and figures
   (§14.11);
   `not_supported` with the reader never called; one observation per read.

Constraints:
- The service never restores a text an adapter withheld, and never sends a pattern anywhere.
- No engine name, no counter, no metrics import.
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/admin` — expected: all pass, 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 8.2 to ✅ Done in
   `docs/tasks/phase-08-admin-text-rules-slow-operations-and-sections.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P8 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 8.2 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(8.2)`, without attribution trailers.
```

---

### Task 8.3 — Implement engine section keys and section reads

- **Status**: ✅ Done
- **Priority**: P0
- **Size**: M
- **Depends on**: 8.2
- **Owns**: `engineSectionKey`, `EngineSectionKey`, `DatabaseAdminService.getEngineSection`, `DatabaseAdminService.resolveEngineSection`

#### Description

Define the typed section key and its builder, and implement `resolveEngineSection` (a string id to
a key, by comparison against the declared list) and `getEngineSection` (a section read under the
same bounds, deadline and error translation as a common read).

#### Acceptance criteria

- [x] `EngineSectionKey<T>` and `engineSectionKey<T>(id)` are declared exactly as §10.6 states; the
      builder returns the id unchanged at run time.
- [x] `resolveEngineSection(connection, id)` returns the key when `id` is strictly equal to a
      declared section id of that connection, and throws `database.unknown_section` (404) with
      `details.section` otherwise, including an id with a path, a quote or a semicolon, and a key of
      another engine (AC-28).
- [x] `getEngineSection(key, params?)` refuses an undeclared key with `database.unknown_section`
      before any read; refuses `limit` on a section whose descriptor has `isList: false` with
      `database.invalid_query` (roadmap G12); validates `limit` on a list section as §10.3 states
      (AC-28).
- [x] Every parameter rule of §10.3 holds on the section methods (`connection`, `signal`,
      `shouldBypassCache` and `limit` of `getEngineSection`), and so does every case of §14.10 that
      needs no server: a section id with a path, a quote or a semicolon, each `limit` refusal and
      `limit_exceeded` on a list section, an extra property, `shouldBypassCache: 'true'`, and a
      `signal` already aborted or aborting mid-read (AC-28).
- [x] A section read records one observation with read name `section`, returns the adapter's `ok`
      data or `not_available` reason and remedy unchanged, and is translated like any read.
- [x] No section id becomes part of a metric label or of an error message.

#### Files to create / modify

- ✚ `src/admin/types/engine-section-key.ts`, `src/admin/types/engine-section-key.spec.ts`
- ✎ `src/admin/services/database-admin.service.ts` — `resolveEngineSection`, `getEngineSection`
- ✚ `src/admin/services/database-admin.sections.spec.ts`

#### Agent prompt (EN)

````
You are a senior NestJS library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 8 (admin-text-rules-slow-operations-and-sections) — Task 8.3 of 4 (MIDDLE of this
phase)

PRECONDITIONS
- Task 8.2 is ✅ Done: `DatabaseAdminService` answers every common read through
  `AdminReadRunner`.
- The fake adapter can declare sections (`describeCapabilities().sections`) and script
  `readSection` outcomes.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §6.3 "Capabilities" (`DatabaseEngineSectionDescriptor`),
  §6.4 "`IDatabaseAdminReader`" (`readSection`), §10.3 "`DatabaseAdminService`"
  (`getEngineSection`, `resolveEngineSection`), §10.6 "Engine-specific Sections", §12.1
  "`DatabaseException`" (the `section` key of the allowlist), §12.2 "Code Table"
  (`database.unknown_section`), §14.10 "Input and Concurrency"
- `docs/plans/nest-database-plan.md` § Readings, row G12
- `src/admin/services/database-admin.service.ts`

TASK
Implement the typed section key and the two section methods, so that a dashboard reads an
engine-specific section by a key the adapter exports, and a section id received as a string is
matched against the declared list, never interpreted.

DELIVERABLES

1. `src/admin/types/engine-section-key.ts`:

   ```ts
   /** A section id carrying, at the type level, the shape of the section's data. */
   export type EngineSectionKey<T> = string & { readonly __section?: T }

   /** Builds a key. Used by adapters; an application uses the keys an adapter exports. */
   export function engineSectionKey<T>(id: string): EngineSectionKey<T>
   ```

   The function returns `id` unchanged (a plain `string` is assignable to the branded type because
   the brand member is optional; no type assertion is needed). JSDoc on both, copied from §10.6.
2. `src/admin/services/database-admin.service.ts`:
   - private `findSection(connection, id)`: `id` that is not a string → `database.invalid_query`
     with `details.parameter: 'id'`; otherwise the descriptor of
     `adapter.describeCapabilities().sections` whose `id === id`, or
     `new DatabaseException(DATABASE_ERROR_CODES.UNKNOWN_SECTION, { connection, section: id })`.
     The comparison is strict equality: no trimming, no case folding, no splitting.
   - `resolveEngineSection(connection: string | undefined, id: string): EngineSectionKey<unknown>`:
     resolves the connection name (`connection_not_found` for an unknown one), finds the section,
     returns `engineSectionKey<unknown>(descriptor.id)`. No read.
   - `getEngineSection<T>(key: EngineSectionKey<T>, params?: EngineSectionParams):
     Promise<AdminReadEnvelope<T>>`: allowed keys `connection`, `signal`, `shouldBypassCache`,
     `limit`; resolve the connection; find the section (an undeclared key, a key of another engine
     → `unknown_section` before any read); `limit` given on a section with `isList: false` →
     `database.invalid_query` with `details.parameter: 'limit'` (G12); `limit` on a list section
     validated like any `limit` (default `defaultLimit`, above `maxLimit` →
     `database.limit_exceeded`). Read name `section`; `isSupported: true` (a declared section is
     supported); `execute` calls `reader.readSection(descriptor.id, { limit }, ctx)` with `limit`
     the resolved value (on a section that is not a list, `defaultLimit`, which the adapter
     ignores); `finish` returns the data unchanged — a section's data is opaque to the service and
     its truncation is the adapter's (G12). `cacheKey: [connection, 'section', descriptor.id,
     limit]`. The envelope is typed `AdminReadEnvelope<T>` through the key's type parameter.
3. `src/admin/types/engine-section-key.spec.ts`: the builder returns its input.
4. `src/admin/services/database-admin.sections.spec.ts` (fake adapter declaring
   `fake.activity` as a list and `fake.server` as not a list):
   - `resolveEngineSection(undefined, 'fake.activity')` returns the id; each of
     `'fake.activity/../x'`, `"fake.activity'"`, `'fake.activity;'`, `'FAKE.ACTIVITY'`,
     `' fake.activity'`, `'postgres.vacuum'` → `unknown_section` with `details.section` equal to
     the id sent and no other `details` key beyond `connection` and `section`; a non-string id →
     `invalid_query`; an unknown connection → `connection_not_found`;
   - `getEngineSection` on a declared list section with and without `limit`; the `limit` table of
     §14.10 (`'10'`, `10.5`, `0`, `-1`, `NaN`, `Infinity`) → `invalid_query`; `limit` above
     `maxLimit` → `limit_exceeded`; an extra property and `shouldBypassCache: 'true'` →
     `invalid_query`; a `signal` already aborted rejects with the reader never called, and an abort
     mid-read rejects with the abort; `limit` on `fake.server` → `invalid_query`; an undeclared key →
     `unknown_section` with the reader never called; `ok` data passed through by value,
     `not_available` reason and remedy passed through; a reader rejection with an outage →
     `database.unavailable`; one observation with read name `section` per read.

Constraints:
- The id is compared, never parsed or interpolated; it never reaches a metric label (§9.2) or an
  error message (it may appear only in `details.section`, §12.1).
- Follow /bymax-workflow:standards: TS strict, JSDoc on every export, English comments only, no
  suppression comments.

Verification:
- `pnpm test src/admin` — expected: all pass, 100% coverage
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 8.3 to ✅ Done in
   `docs/tasks/phase-08-admin-text-rules-slow-operations-and-sections.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P8 row in `docs/plans/nest-database-plan.md` (status, `N/4`, last-updated) and the
   same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 8.3 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(8.3)`, without attribution trailers.
````

---

### Task 8.4 — Complete the `./admin` entry and its type tests

- **Status**: ✅ Done
- **Priority**: P1
- **Size**: S
- **Depends on**: 8.3
- **Owns**: no public name (the `./admin` entry file, its export-surface test and type tests)

#### Description

Write `src/admin/index.ts` with exactly the exports of §3.3, extend its export-surface test, add
type tests for the public signatures, and prove the built `./admin` bundle shares the core's
classes and tokens instead of carrying its own copy.

#### Acceptance criteria

- [x] `src/admin/index.ts` exports exactly the Admin block of §3.3 (runtime: `BymaxDatabaseAdminModule`,
      `DatabaseAdminService`, `BUILT_IN_SENSITIVE_PATTERNS`, `BYMAX_DATABASE_ADMIN_OPTIONS`,
      `MAX_ADDITIONAL_SENSITIVE_PATTERNS`, `MAX_ADMIN_CACHE_ENTRIES`, `engineSectionKey`; the rest
      as types) and every export carries JSDoc (AC-05).
- [x] `src/admin/index.spec.ts` asserts the sorted runtime export list equals those seven names.
- [x] Type tests prove: `getEngineSection(engineSectionKey<Foo>('x'))` is
      `Promise<AdminReadEnvelope<Foo>>`; each read method's return type is the one §10.3 lists;
      `resolveEngineSection` returns `EngineSectionKey<unknown>`; each of the six result shapes
      exported by `./admin` is the type `./shared` exports under the same name (roadmap G24).
- [x] `scripts/__tests__/admin-bundle-externals.spec.ts` builds the `admin` entry with tsup's
      programmatic `build()` into a temporary directory, so it does not depend on a previous
      `pnpm build`, and asserts that the ESM output imports
      `@bymax-one/nest-database` by specifier and contains no definition of `DatabaseService` or
      `DatabaseException`; the temporary directory is removed afterwards.
- [x] `pnpm mutation` reports 100% on `src/admin/**` before the phase's pull request.

#### Files to create / modify

- ✎ `src/admin/index.ts`
- ✎ `src/admin/index.spec.ts`
- ✚ `test/types/admin-service.typetest.ts`
- ✚ `scripts/__tests__/admin-bundle-externals.spec.ts`
- ✎ `tsup.config.ts` — export the `admin` entry options when they are not exported yet

#### Agent prompt (EN)

````
You are a senior TypeScript library engineer working on the @bymax-one/nest-database project.

PROJECT: @bymax-one/nest-database — a public, MIT, zero-dependency npm library that owns database
connectivity for NestJS: an engine-neutral core, one adapter per engine (PostgreSQL first), a
read-only admin service, readiness and pool metrics.
Stack: TypeScript (strict), NestJS ^12.6.0, Node.js >=26, pnpm@12.28.0, Jest, Stryker, tsup;
optional peers pg ^8.23.0, @bymax-one/nest-core ^1.8.0, @prometheus-io/client ^0.16.1.

CURRENT PHASE: 8 (admin-text-rules-slow-operations-and-sections) — Task 8.4 of 4 (LAST of this
phase)

PRECONDITIONS
- Tasks 8.1–8.3 are ✅ Done: every method of `DatabaseAdminService` exists.
- `src/admin/index.spec.ts` (from the scaffold) asserts an empty export list; `tsup` builds
  `./admin` with `@bymax-one/nest-database` external.
- The module format is the owner's answer to Q18 (§25.1), recorded in the roadmap: ECMAScript
  modules only (roadmap G15), so the build emits an ESM output and no CommonJS one.

REQUIRED READING (only these sections — do not load more):
- `docs/technical_specification.md` §3.2 "Subpath Exports" (the dual-package paragraph), §3.3
  "Public API" (the Admin block and "Public vs internal"), §10.3 "`DatabaseAdminService`",
  §10.6 "Engine-specific Sections"
- `docs/plans/nest-database-plan.md` § Readings, row G24
- `src/admin/` (the files to export)

TASK
Publish the `./admin` entry with exactly the exports of §3.3, prove its runtime and type surface,
and prove the built bundle does not carry its own copy of the core.

DELIVERABLES

1. `src/admin/index.ts`: a file-header JSDoc (the subpath's purpose: read-only, operator-only,
   ships no controller, guard or authentication) and exactly:

   ```ts
   export { BymaxDatabaseAdminModule } from './bymax-database-admin.module'
   export { DatabaseAdminService } from './services/database-admin.service'
   export {
     BUILT_IN_SENSITIVE_PATTERNS,
     BYMAX_DATABASE_ADMIN_OPTIONS,
     MAX_ADDITIONAL_SENSITIVE_PATTERNS,
     MAX_ADMIN_CACHE_ENTRIES
   } from './bymax-database-admin.constants'
   export { engineSectionKey } from './types/engine-section-key'
   export type { EngineSectionKey } from './types/engine-section-key'
   export type {
     BymaxDatabaseAdminModuleAsyncOptions,
     BymaxDatabaseAdminModuleOptions
   } from './interfaces/database-admin-options.interface'
   export type {
     AdminReadEnvelope, DatabaseAdminBounds, DatabaseAdminConfig, DatabaseConnectionSummary,
     DatasetListParams, DatasetListResult, EngineSectionParams, SessionsParams,
     SlowOperationListParams, SlowOperationListResult, StoreSizeParams
   } from './types'
   ```

   Nothing internal (`AdminReadRunner`, the resolved-options type, the utils) is exported. The six
   result shapes reach `./types` as re-exports of `./shared` (task 7.2, roadmap G24); the five
   parameter types are defined there.
2. `src/admin/index.spec.ts`: the expected sorted runtime list is the seven runtime names above;
   import through the package specifier `@bymax-one/nest-database/admin`.
3. `test/types/admin-service.typetest.ts` (a local `Expect<Equal<…>>` helper, no suppression
   directive): the return type of each `DatabaseAdminService` method equals the one in the table of
   §10.3; `getEngineSection(engineSectionKey<{ n: number }>('x'))` is
   `Promise<AdminReadEnvelope<{ n: number }>>`; `resolveEngineSection` returns
   `EngineSectionKey<unknown>`; `BUILT_IN_SENSITIVE_PATTERNS` is readonly; `AdminReadEnvelope`,
   `DatasetListResult`, `SlowOperationListResult`, `DatabaseConnectionSummary`,
   `DatabaseAdminBounds` and `DatabaseAdminConfig` imported from `@bymax-one/nest-database/admin`
   each equal the same name imported from `@bymax-one/nest-database/shared`.
4. `scripts/__tests__/admin-bundle-externals.spec.ts`: the test must not depend on a previous
   `pnpm build` (in `pnpm verify` the tests run before the build). Build `src/admin/index.ts` with
   tsup's programmatic `build()` into a temporary directory, using the `admin` entry options that
   `tsup.config.ts` exports (export them from there if it does not yet), and assert that the ESM
   output imports `@bymax-one/nest-database` by specifier and contains no
   `class DatabaseService` and no `class DatabaseException`. Remove the temporary directory after
   the test.
5. Run `pnpm mutation` on `src/admin/**`, kill every surviving mutant, and record the score in the
   pull request description.

Constraints:
- `export type` for types, `export` for classes and constants (CLAUDE.md rule 1).
- Every export carries JSDoc at its definition.
- Follow /bymax-workflow:standards: TS strict, English comments only, no suppression comments.

Verification:
- `pnpm test src/admin/index.spec.ts` — expected: pass
- `pnpm test:types` — expected: 0 errors
- `pnpm build && pnpm check:exports && pnpm size` — expected: pass, `./admin` within budget
- `pnpm mutation` — expected: 100% on `src/admin/**`
- `pnpm verify` — expected: every step passes

Completion Protocol (after the agent reports done):
1. Set task 8.4 to ✅ Done in
   `docs/tasks/phase-08-admin-text-rules-slow-operations-and-sections.md` (its block and its Task
   index row).
2. Tick its acceptance-criteria checkboxes.
3. Increment the phase progress counter in the file header (`N/4 tasks`).
4. Update the P8 row in `docs/plans/nest-database-plan.md` (status ✅ when all four tasks are
   done, `4/4`, last-updated) and the same row in `docs/tasks/README.md`.
5. Recompute the overall progress and the tasks-done counters in both files.
6. Append `- 8.4 ✅ YYYY-MM-DD — <one-line summary>` to this file's Completion log.
7. Commit with a Conventional Commit message ending in `(8.4)`, without attribution trailers.
````

---

## Completion log

> Append-only. One line per task completion. Format: `- <task-id> ✅ YYYY-MM-DD — <summary>`.

- 8.1 ✅ 2026-12-12 — added capText (UTF-16 cap, surrogate-safe, G2) and matchesSensitivePattern (literal, lower-cased substring)

- 8.2 ✅ 2026-12-12 — added listSlowOperations: validation, text cap again, sensitive-pattern withholding, member-by-member rows and result

- 8.3 ✅ 2026-12-12 — added engineSectionKey, resolveEngineSection and getEngineSection (declared-list matching, G12 limit rule)

- 8.4 ✅ 2026-12-12 — published the ./admin entry with the section 3.3 exports, its export-surface and type tests, and the bundle-externals test

<!-- entries will be added as tasks complete -->
