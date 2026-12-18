/**
 * Unit tests for the slow-operation read.
 *
 * Layer: unit.
 * Goal: the three steps of §11.5 run in order inside one envelope; each sort key selects its
 * constant with the schema of step 1 and the three bind values; every row of the failure mapping
 * resolves as stated, hidden entries included; the text rules apply in order; every figure is
 * exact; and no value the server sends beyond the declared columns reaches the output.
 * Mocks: the `pg` double stands in for the admin pool; the read envelope is the real one.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  inEnvelope,
  inFailedEnvelope,
  readContext,
  readHarness,
  rejectionOf,
  sentStatements,
  stateError
} from '../../../test/support/pg-read-helpers'
import {
  completeWithSchema,
  SLOW_OPERATION_SOURCE,
  SLOW_OPERATION_STATEMENTS,
  SLOW_OPERATIONS_INFO
} from '../sql/slow-operations.sql'
import { readSlowOperations } from './slow-operations.read'

import type { PoolDouble, StatementOutcome } from '../../../test/doubles/pg.double'
import type { SlowOperationReadParams } from './slow-operations.read'
import type { SlowOperationSortKey } from '@bymax-one/nest-database/shared'

/** A credential-shaped value planted where the server could send what must never be returned. */
const SENTINEL = 'sk_live_5f2d9c7a1b3e4d6f8a0b'

/** The parameters of an ordinary read. */
const PARAMS: SlowOperationReadParams = {
  limit: 10,
  sortBy: 'total_time',
  minCalls: 1,
  textMaxLength: 100
}

/** What each of the three steps answers; a step left out answers with the ordinary rows. */
interface Answers {
  readonly source?: StatementOutcome
  readonly ranking?: StatementOutcome
  readonly info?: StatementOutcome
  readonly schema?: string
  readonly sortBy?: SlowOperationSortKey
}

/**
 * Builds a ranked row of step 2.
 *
 * @param overrides - The columns that differ from an ordinary row.
 * @returns The row.
 */
function ranked(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    hidden_entries: '0',
    id: '42',
    text: 'SELECT id FROM orders WHERE id = $1',
    calls: '10',
    total_time_ms: 250.5,
    mean_time_ms: 25.05,
    records: '10',
    ...overrides
  }
}

/**
 * Builds the single row step 2 answers when nothing ranks.
 *
 * @param hidden - The number of hidden entries, as text.
 * @returns The row.
 */
function unranked(hidden: string): Record<string, unknown> {
  return {
    hidden_entries: hidden,
    id: null,
    text: null,
    calls: null,
    total_time_ms: null,
    mean_time_ms: null,
    records: null
  }
}

/**
 * Scripts the three steps.
 *
 * @param double - The pool double.
 * @param answers - What each step answers.
 * @returns The three statements as the read completes them.
 */
function script(double: PoolDouble, answers: Answers): { ranking: string; info: string } {
  const schema = answers.schema ?? 'public'
  const ranking = completeWithSchema(
    SLOW_OPERATION_STATEMENTS[answers.sortBy ?? PARAMS.sortBy],
    schema
  )
  const info = completeWithSchema(SLOW_OPERATIONS_INFO, schema)
  double.scriptStatement(
    SLOW_OPERATION_SOURCE,
    answers.source ?? { rows: [{ version: '1.11', quoted_schema: schema }] }
  )
  double.scriptStatement(ranking, answers.ranking ?? { rows: [ranked()] })
  double.scriptStatement(
    info,
    answers.info ?? { rows: [{ since: new Date('2026-12-01T10:00:00.000Z'), evictions: '3' }] }
  )
  return { ranking, info }
}

/**
 * Runs the read with the ordinary parameters and returns the data of an `ok` outcome.
 *
 * @param double - The scripted pool double.
 * @param params - The parameters that differ from the ordinary ones.
 * @returns The data.
 */
async function dataOf(
  double: PoolDouble,
  params: Partial<SlowOperationReadParams> = {}
): Promise<{
  items: readonly Record<string, unknown>[]
  since: string | null
  evictions: number | null
  hasHiddenOperations: boolean | null
}> {
  const outcome = await readSlowOperations(double as never, { ...PARAMS, ...params }, readContext())
  if (outcome.status !== 'ok') {
    throw new Error(`The read resolved ${outcome.status}.`)
  }
  return outcome.data as never
}

describe('readSlowOperations: the statements', () => {
  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty', 'calls_', '', 42, null])(
    'refuses the sort key %p that is not an own key before any statement of the ranking',
    async (sortBy) => {
      // Scenario: an inherited member is not a statement; the source query is not even sent.
      const harness = readHarness()

      const failure = await rejectionOf(
        readSlowOperations(
          harness.pool,
          {
            limit: 5,
            sortBy: sortBy as unknown as SlowOperationSortKey,
            minCalls: 1,
            textMaxLength: 200
          },
          readContext()
        )
      )

      expect(failure).toBeInstanceOf(DatabaseException)
      expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
      expect(JSON.stringify(failure)).not.toContain('hasOwnProperty')
      expect(sentStatements(harness.double).map(([text]) => text)).not.toContain(
        SLOW_OPERATION_SOURCE
      )
    }
  )

  it.each<SlowOperationSortKey>(['total_time', 'mean_time', 'calls'])(
    'selects the constant of the sort key %s and completes it with the schema of step 1',
    async (sortBy) => {
      // Scenario: the key selects one of three constants; the placeholder is completed with the
      // server's quoted schema; the three binds are `limit + 1`, `minCalls` and `textMaxLength + 1`.
      const harness = readHarness()
      const { ranking, info } = script(harness.double, { sortBy, schema: '"Ext Schema"' })

      await readSlowOperations(
        harness.pool,
        { limit: 5, sortBy, minCalls: 7, textMaxLength: 200 },
        readContext()
      )

      expect(sentStatements(harness.double)).toEqual(
        inEnvelope([
          [SLOW_OPERATION_SOURCE, undefined],
          [ranking, [6, 7, 201]],
          [info, undefined]
        ])
      )
      expect(ranking).toContain('"Ext Schema".pg_stat_statements')
      expect(ranking).not.toContain('{schema}')
      expect(harness.double.connectCalls).toBe(1)
      expect(harness.double.board.releases).toEqual([{ isDestroyed: false }])
    }
  )
})

describe('readSlowOperations: the failure mapping of §11.5', () => {
  it('resolves not_available / source_not_installed when step 1 returns no row', async () => {
    // Scenario: the extension is absent; steps 2 and 3 are never sent.
    const harness = readHarness()
    script(harness.double, { source: { rows: [] } })

    const outcome = await readSlowOperations(harness.pool, PARAMS, readContext())

    expect(outcome).toEqual({
      status: 'not_available',
      reason: 'source_not_installed',
      remedy: 'postgres.create_extension'
    })
    expect(sentStatements(harness.double)).toEqual(inEnvelope([[SLOW_OPERATION_SOURCE, undefined]]))
  })

  it.each([
    ['the ranking', 'ranking'],
    ['the info read', 'info']
  ] as const)(
    'resolves not_available / source_not_loaded on SQLSTATE 55000 from %s',
    async (_label, step) => {
      // Scenario: the view exists but the library is not preloaded; the failed transaction rolls
      // back first.
      const harness = readHarness()
      script(harness.double, { [step]: { error: stateError('55000') } })

      const outcome = await readSlowOperations(harness.pool, PARAMS, readContext())

      expect(outcome).toEqual({
        status: 'not_available',
        reason: 'source_not_loaded',
        remedy: 'postgres.preload_library'
      })
      expect(harness.double.board.releases).toEqual([{ isDestroyed: false }])
    }
  )

  it('resolves not_available / insufficient_privilege on SQLSTATE 42501', async () => {
    // Scenario: the role may not read the view; the transaction is rolled back, not committed.
    const harness = readHarness()
    const { ranking } = script(harness.double, { ranking: { error: stateError('42501') } })

    const outcome = await readSlowOperations(harness.pool, PARAMS, readContext())

    expect(outcome).toEqual({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: 'postgres.grant_pg_monitor'
    })
    expect(sentStatements(harness.double)).toEqual(
      inFailedEnvelope([
        [SLOW_OPERATION_SOURCE, undefined],
        [ranking, [11, 1, 101]]
      ])
    )
  })

  it('resolves not_available / insufficient_privilege when nothing ranks and entries are hidden', async () => {
    // Scenario: the account sees no entry of its own and hidden ones exist; an empty list would
    // hide that statements were left out. Step 3 is not sent.
    const harness = readHarness()
    script(harness.double, { ranking: { rows: [unranked('4')] } })

    const outcome = await readSlowOperations(harness.pool, PARAMS, readContext())

    expect(outcome).toEqual({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: 'postgres.grant_pg_monitor'
    })
    expect(sentStatements(harness.double)).toHaveLength(5)
  })

  it('resolves ok with hasHiddenOperations true when ranked rows and hidden entries exist', async () => {
    // Scenario: the ranking covers the visible entries only, and the result says so.
    const harness = readHarness()
    script(harness.double, { ranking: { rows: [ranked({ hidden_entries: '2' })] } })

    const data = await dataOf(harness.double)

    expect(data.hasHiddenOperations).toBe(true)
    expect(data.items).toHaveLength(1)
  })

  it('resolves ok with hasHiddenOperations false when ranked rows exist and none is hidden', async () => {
    // Scenario: `hidden_entries` 0 with ranked rows.
    const harness = readHarness()
    script(harness.double, {})

    const data = await dataOf(harness.double)

    expect(data.hasHiddenOperations).toBe(false)
  })

  it('resolves ok with no items when nothing ranks and nothing is hidden', async () => {
    // Scenario: `track = none`, or `minCalls` above every entry: the single row with a NULL id
    // yields no item, and the result is ok.
    const harness = readHarness()
    script(harness.double, { ranking: { rows: [unranked('0')] } })

    const data = await dataOf(harness.double)

    expect(data).toEqual({
      items: [],
      since: '2026-12-01T10:00:00.000Z',
      evictions: 3,
      hasHiddenOperations: false
    })
  })

  it('turns SQLSTATE 57014 into database.read_timeout through the envelope', async () => {
    // Scenario: the envelope's statement time limit expired during the ranking.
    const harness = readHarness()
    script(harness.double, { ranking: { error: stateError('57014') } })

    const failure = await rejectionOf(readSlowOperations(harness.pool, PARAMS, readContext()))

    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
  })

  it('rethrows any other error by identity', async () => {
    // Scenario: a lost connection is not an outcome; the service classifies it.
    const harness = readHarness()
    const outage = stateError('57P01')
    script(harness.double, { ranking: { error: outage } })

    const failure = await rejectionOf(readSlowOperations(harness.pool, PARAMS, readContext()))

    expect(failure).toBe(outage)
  })

  it('rejects with admin_read_failed when the ranking returns no row', async () => {
    // Scenario: the statement always returns at least one row; its absence is a failure.
    const harness = readHarness()
    script(harness.double, { ranking: { rows: [] } })

    const failure = await rejectionOf(readSlowOperations(harness.pool, PARAMS, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it.each([
    ['a doubled quote', '"a""b"'],
    ['a name with a semicolon', 'a;b'],
    ['a name holding a credential-shaped value', `x ${SENTINEL}`]
  ])('refuses a schema with %s and leaks it nowhere', async (_label, schema) => {
    // Scenario: a schema of an unexpected shape fails the read with admin_read_failed and the
    // refused value is in no message, detail or statement.
    const harness = readHarness()
    harness.double.scriptStatement(SLOW_OPERATION_SOURCE, {
      rows: [{ version: '1.11', quoted_schema: schema }]
    })

    const failure = (await rejectionOf(
      readSlowOperations(harness.pool, PARAMS, readContext())
    )) as DatabaseException

    expect(failure.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(failure.details).toBeNull()
    expect(JSON.stringify([failure.message, failure.getResponse()])).not.toContain(SENTINEL)
    expect(sentStatements(harness.double)).toEqual(
      inFailedEnvelope([[SLOW_OPERATION_SOURCE, undefined]])
    )
  })
})

describe('readSlowOperations: the operations', () => {
  it('maps every column of a ranked row', async () => {
    // Scenario: each column lands in its member; `calls` and `records` are exact integers,
    // the times come through as numbers and `target` is always null.
    const harness = readHarness()
    script(harness.double, {})

    const data = await dataOf(harness.double)

    expect(data.items).toEqual([
      {
        id: '42',
        text: 'SELECT id FROM orders WHERE id = $1',
        isTextTruncated: false,
        textWithheldReason: null,
        calls: 10,
        totalTimeMs: 250.5,
        meanTimeMs: 25.05,
        records: 10,
        target: null
      }
    ])
  })

  it('returns the rows in the order the server sent them and skips a row with no id', async () => {
    // Scenario: only a row with an id is an item; order is the server's.
    const harness = readHarness()
    script(harness.double, {
      ranking: { rows: [ranked({ id: '2' }), ranked({ id: '1' }), ranked({ id: '3' })] }
    })

    const data = await dataOf(harness.double)

    expect(data.items.map((item) => item.id)).toEqual(['2', '1', '3'])
  })

  it('returns every row the statement sent, including the extra one', async () => {
    // Scenario: the statement returns at most limit + 1 rows and the read passes them all on;
    // the service drops the extra one.
    const harness = readHarness()
    script(harness.double, {
      ranking: { rows: [ranked({ id: '1' }), ranked({ id: '2' }), ranked({ id: '3' })] }
    })

    const data = await dataOf(harness.double, { limit: 2 })

    expect(data.items).toHaveLength(3)
  })

  it('reports records as null when the server returned none', async () => {
    // Scenario: an unreported figure is null, never 0.
    const harness = readHarness()
    script(harness.double, { ranking: { rows: [ranked({ records: null })] } })

    const data = await dataOf(harness.double)

    expect(data.items[0]).toMatchObject({ records: null })
  })

  it('reports since and evictions as null when step 3 returns no row or nulls', async () => {
    // Scenario: the extension does not say since when it counts: null, never a default.
    const harness = readHarness()
    script(harness.double, { info: { rows: [] } })

    const none = await dataOf(harness.double)

    expect(none).toMatchObject({ since: null, evictions: null })

    const second = readHarness()
    script(second.double, { info: { rows: [{ since: null, evictions: null }] } })

    expect(await dataOf(second.double)).toMatchObject({ since: null, evictions: null })
  })

  it.each([
    ['calls', { calls: '9007199254740992' }],
    ['records', { records: '9007199254740992' }],
    ['hidden_entries', { hidden_entries: '9007199254740992' }],
    ['a negative count', { calls: '-1' }],
    ['a fractional count', { calls: '1.5' }],
    ['a missing count', { calls: null }],
    ['total_time_ms as text', { total_time_ms: '250.5' }],
    ['total_time_ms as NaN', { total_time_ms: Number.NaN }],
    ['mean_time_ms as infinite', { mean_time_ms: Number.POSITIVE_INFINITY }],
    ['mean_time_ms as null', { mean_time_ms: null }]
  ])('rejects with admin_read_failed for %s', async (_label, overrides) => {
    // Scenario: a 64-bit figure above the safe range, or a time that is not a finite number,
    // fails the read instead of rounding or defaulting.
    const harness = readHarness()
    script(harness.double, { ranking: { rows: [ranked(overrides)] } })

    const failure = await rejectionOf(readSlowOperations(harness.pool, PARAMS, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it.each([
    ['evictions above the safe range', { rows: [{ since: null, evictions: '9007199254740992' }] }],
    ['since as text', { rows: [{ since: '2026-12-01', evictions: '1' }] }],
    ['since as an invalid date', { rows: [{ since: new Date(Number.NaN), evictions: '1' }] }]
  ])('rejects with admin_read_failed for %s', async (_label, info) => {
    // Scenario: step 3 figures are held to the same exactness; `timestamptz` is a valid Date.
    const harness = readHarness()
    script(harness.double, { info })

    const failure = await rejectionOf(readSlowOperations(harness.pool, PARAMS, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })
})

describe('readSlowOperations: the text rules', () => {
  /**
   * Reads one row and returns its first item.
   *
   * @param row - The overrides of the ranked row.
   * @param params - The parameters that differ from the ordinary ones.
   * @returns The first item.
   */
  async function itemOf(
    row: Record<string, unknown>,
    params: Partial<SlowOperationReadParams> = {}
  ): Promise<Record<string, unknown>> {
    const harness = readHarness()
    script(harness.double, { ranking: { rows: [ranked(row)] } })
    const [item] = (await dataOf(harness.double, params)).items
    if (item === undefined) {
      throw new Error('The read returned no item.')
    }
    return item
  }

  it('withholds the text the server marked as withheld, and keeps the figures', async () => {
    // Scenario: rule 1. The marker is never presented as a statement; the row keeps its figures.
    const item = await itemOf({ text: '<insufficient privilege>' })

    expect(item).toEqual({
      id: '42',
      text: null,
      isTextTruncated: false,
      textWithheldReason: 'server_withheld',
      calls: 10,
      totalTimeMs: 250.5,
      meanTimeMs: 25.05,
      records: 10,
      target: null
    })
  })

  it.each([
    ['a cut marker', '<insufficient priv', 17],
    ['a cut marker of one unit', '<i', 1],
    ['a marker cut to the cap and one', '<insufficient privilege>', 100]
  ])('withholds %s as server_withheld', async (_label, text, textMaxLength) => {
    // Scenario: the server cut the marker at the cap plus one character; it is still the marker.
    const item = await itemOf({ text }, { textMaxLength })

    expect(item).toMatchObject({ text: null, textWithheldReason: 'server_withheld' })
  })

  it.each([
    ['a text that starts like the marker but is not it', '<insufficient', 100],
    ['a text that extends the marker', '<insufficient privilege> x', 100],
    ['the marker in another case', '<INSUFFICIENT PRIVILEGE>', 100]
  ])('does not take %s for the marker', async (_label, text, textMaxLength) => {
    // Scenario: only the exact marker, or the marker cut at the cap, is the server's withholding.
    const item = await itemOf({ text }, { textMaxLength })

    expect(item.textWithheldReason).not.toBe('server_withheld')
  })

  it('withholds a NULL text as not_recorded', async () => {
    // Scenario: rule 2. The extension discarded the text file.
    const item = await itemOf({ text: null })

    expect(item).toMatchObject({
      text: null,
      isTextTruncated: false,
      textWithheldReason: 'not_recorded',
      calls: 10
    })
  })

  it('returns a clean text as it is', async () => {
    // Scenario: a text with only identifiers and parameter symbols passes the check.
    const item = await itemOf({ text: 'SELECT "Order"."id" FROM "Order" WHERE "Order"."t" = $1' })

    expect(item).toMatchObject({
      text: 'SELECT "Order"."id" FROM "Order" WHERE "Order"."t" = $1',
      isTextTruncated: false,
      textWithheldReason: null
    })
  })

  it.each([
    ['SET ROLE', 'SET ROLE app'],
    ['SET SESSION AUTHORIZATION', 'SET SESSION AUTHORIZATION app'],
    ['ALTER ROLE ... SET', 'ALTER ROLE app SET search_path = $1'],
    ['GRANT ... TO', 'GRANT SELECT ON t TO app'],
    ['a role named by a unicode escape', 'SET U&"\\0072ole" TO app_admin'],
    ['a schema that grants', 'CREATE SCHEMA s GRANT SELECT ON t TO bob'],
    ['a role setting of a database', 'ALTER DATABASE d SET role TO r'],
    ['a utility statement that names no role', 'VACUUM t']
  ])('withholds %s as sensitive_pattern, with no constant in it', async (_label, text) => {
    // Scenario: rule 4. A text free of constants that still names a role is withheld.
    const item = await itemOf({ text })

    expect(item).toMatchObject({
      text: null,
      isTextTruncated: false,
      textWithheldReason: 'sensitive_pattern',
      id: '42',
      calls: 10
    })
  })

  it.each([
    ['a string constant', "SELECT * FROM users WHERE email = 'ada@example.com'"],
    ['a number', 'SELECT * FROM orders WHERE total > 100'],
    ['a type modifier', 'SELECT a::numeric(10, 2), b::varchar(255) FROM t WHERE c = $1'],
    ['a comment', 'SELECT 1 /* tenant=acme */'],
    ['a utility text with a constant', "ALTER ROLE app PASSWORD 'x'"],
    ['a credential-shaped constant', `SELECT '${SENTINEL}'`]
  ])('withholds a text with %s as possible_literal and keeps the figures', async (_label, text) => {
    // Scenario: rule 3. The row stays in the ranking with its figures; the text never leaves.
    const item = await itemOf({ text })

    expect(item).toMatchObject({
      text: null,
      isTextTruncated: false,
      textWithheldReason: 'possible_literal',
      id: '42',
      calls: 10,
      totalTimeMs: 250.5,
      meanTimeMs: 25.05,
      records: 10
    })
    expect(JSON.stringify(item)).not.toContain(SENTINEL)
  })

  it('cuts a text longer than the cap and marks it truncated', async () => {
    // Scenario: the server returned cap + 1 characters; the text is cut to the cap.
    const item = await itemOf({ text: 'SELECT abcdef' }, { textMaxLength: 12 })

    expect(item).toMatchObject({ text: 'SELECT abcde', isTextTruncated: true })
  })

  it('does not mark a text of exactly the cap as truncated', async () => {
    // Scenario: a text that fits the cap is returned whole.
    const item = await itemOf({ text: 'SELECT abcde' }, { textMaxLength: 12 })

    expect(item).toMatchObject({ text: 'SELECT abcde', isTextTruncated: false })
  })

  it('returns a text whose only constant lies beyond the cap, cut before it', async () => {
    // Scenario: what is returned holds no constant, so it is returned, truncated.
    const item = await itemOf({ text: "SELECT a, 'secret'" }, { textMaxLength: 9 })

    expect(item).toMatchObject({ text: 'SELECT a,', isTextTruncated: true })
  })

  it.each([
    ['a dollar', 'SELECT $a', 8],
    ['a parameter symbol', 'SELECT * $1', 10],
    ['the start of the list marker', 'IN ($1 /*, ..', 9]
  ])('withholds a text whose cut ends in %s', async (_label, text, textMaxLength) => {
    // Scenario: the cut ending cannot be judged; the text is withheld as possible_literal.
    const item = await itemOf({ text }, { textMaxLength })

    expect(item).toMatchObject({ text: null, textWithheldReason: 'possible_literal' })
  })

  it('does not apply the cut endings to a text that was not cut', async () => {
    // Scenario: a parameter symbol at the end of a whole text is complete.
    const item = await itemOf({ text: 'SELECT * $1' }, { textMaxLength: 11 })

    expect(item).toMatchObject({ text: 'SELECT * $1', isTextTruncated: false })
  })

  it('does not split a surrogate pair at the cap', async () => {
    // Scenario: the server counts characters and the cap counts units; a cut that would end
    // inside a pair drops the pair.
    const item = await itemOf({ text: 'select ab\u{1d400}c' }, { textMaxLength: 10 })

    expect(item).toMatchObject({ text: 'select ab', isTextTruncated: true })
  })

  it('keeps a pair that ends exactly at the cap', async () => {
    // Scenario: a pair wholly inside the cap stays.
    const item = await itemOf({ text: 'select a\u{1d400}c' }, { textMaxLength: 10 })

    expect(item).toMatchObject({ text: 'select a\u{1d400}', isTextTruncated: true })
  })

  it.each([
    ['the last unit below the surrogates', 'select a\uD7FFb', 'select a\uD7FF'],
    ['the first unit of the high surrogates', 'select a\uD800b', 'select a'],
    ['the last unit of the high surrogates', 'select a\u{10FFFF}b', 'select a'],
    ['the first unit above the high surrogates', 'select a\uDC00b', 'select a\uDC00']
  ])('decides a cut after %s by its unit alone', async (_label, text, expected) => {
    // Scenario: only a high surrogate at the end of the cut is half a pair; the units on each side
    // of that range are kept.
    const item = await itemOf({ text }, { textMaxLength: 9 })

    expect(item).toMatchObject({ text: expected, isTextTruncated: true })
  })

  it('withholds a text cut before it names a statement, as sensitive_pattern', async () => {
    // Scenario: with textMaxLength 0 the server returns one character; the cut text is empty, so
    // it is not a query statement and is not returned.
    const item = await itemOf({ text: 'S' }, { textMaxLength: 0 })

    expect(item).toMatchObject({
      text: null,
      isTextTruncated: false,
      textWithheldReason: 'sensitive_pattern'
    })
  })

  it('keeps text null, truncated false and a reason set together for every withheld text', async () => {
    // Scenario: isTextTruncated is false whenever text is null, and the reason is null whenever the
    // text is set.
    const texts = [null, '<insufficient privilege>', "SELECT 'x'", 'SELECT a']
    for (const text of texts) {
      const item = await itemOf({ text })
      expect(item.text === null).toBe(item.textWithheldReason !== null)
      if (item.text === null) {
        expect(item.isTextTruncated).toBe(false)
      }
    }
  })
})

describe('readSlowOperations: nothing the server sends beyond the declared columns is returned', () => {
  it('returns only the declared members of the result and of each operation', async () => {
    // Scenario (sentinel): credential-shaped values planted in every extra column of every step are
    // absent from the serialised outcome.
    const harness = readHarness()
    script(harness.double, {
      source: {
        rows: [{ version: '1.11', quoted_schema: 'public', extowner: SENTINEL, password: SENTINEL }]
      },
      ranking: {
        rows: [
          ranked({
            userid: SENTINEL,
            dbid: SENTINEL,
            host: SENTINEL,
            password: SENTINEL,
            connection_string: SENTINEL
          })
        ]
      },
      info: {
        rows: [{ since: new Date('2026-12-01T10:00:00.000Z'), evictions: '3', secret: SENTINEL }]
      }
    })

    const outcome = await readSlowOperations(harness.pool, PARAMS, readContext())

    if (outcome.status !== 'ok') {
      throw new Error(`The read resolved ${outcome.status}.`)
    }
    const { data } = outcome
    expect(Object.keys(data).sort()).toEqual(['evictions', 'hasHiddenOperations', 'items', 'since'])
    expect(Object.keys(data.items[0] ?? {}).sort()).toEqual([
      'calls',
      'id',
      'isTextTruncated',
      'meanTimeMs',
      'records',
      'target',
      'text',
      'textWithheldReason',
      'totalTimeMs'
    ])
    expect(JSON.stringify(outcome)).not.toContain(SENTINEL)
  })

  it.each([
    ['hidden_entries', { hidden_entries: SENTINEL }],
    ['calls', { calls: SENTINEL }],
    ['total_time_ms', { total_time_ms: SENTINEL }],
    ['mean_time_ms', { mean_time_ms: SENTINEL }],
    ['records', { records: SENTINEL }]
  ])('rejects without echoing a credential-shaped value in %s', async (_label, overrides) => {
    // Scenario (sentinel): a figure column that holds anything but a number fails the read, and
    // neither the message nor the details nor the response carry the value.
    const harness = readHarness()
    script(harness.double, { ranking: { rows: [ranked(overrides)] } })

    const failure = (await rejectionOf(
      readSlowOperations(harness.pool, PARAMS, readContext())
    )) as DatabaseException

    expect(failure.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(JSON.stringify([failure.message, failure.details, failure.getResponse()])).not.toContain(
      SENTINEL
    )
  })

  it.each([
    ['evictions', { rows: [{ since: null, evictions: SENTINEL }] }],
    ['since', { rows: [{ since: SENTINEL, evictions: '1' }] }]
  ])('rejects without echoing a credential-shaped value in %s', async (_label, info) => {
    // Scenario (sentinel): the same for the figures of step 3.
    const harness = readHarness()
    script(harness.double, { info })

    const failure = (await rejectionOf(
      readSlowOperations(harness.pool, PARAMS, readContext())
    )) as DatabaseException

    expect(failure.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(JSON.stringify([failure.message, failure.details, failure.getResponse()])).not.toContain(
      SENTINEL
    )
  })
})
