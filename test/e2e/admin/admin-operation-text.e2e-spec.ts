/**
 * The operation-text rules against what PostgreSQL 15 and 19 really record in `pg_stat_statements`.
 *
 * Each test runs a statement through the application pool after a reset, reads the recorded text
 * with the test's own superuser client, and asserts what the library returns for it: the text with
 * its placeholders, or no text with the reason, and always the figures. The suite also measures the
 * share of texts the fixed workload has withheld (§23.1, R11) and settles U19, U20, U21 and U22.
 */
import { randomBytes } from 'node:crypto'

import { hasPostgresConstant } from '../../../src/postgres/postgres-text-check'
import { POSTGRES_MAJORS } from '../support/images'
import {
  SUITE_SETUP_TIMEOUT_MS,
  TEST_TIMEOUT_MS,
  bootAdminApp,
  dataOf,
  recordFinding,
  requireApp,
  requireFixture,
  requirePresent,
  rowsOf,
  startAdminServer,
  uniqueName
} from './admin-fixture'
import { WORKLOAD, WORKLOAD_RUNS, WORKLOAD_SCHEMA } from './workload'

import type { AdminApp, AdminServer } from './admin-fixture'
import type { SlowOperation } from '@bymax-one/nest-database/shared'

/** The cap of the small-cap application, in UTF-16 units. */
const SMALL_CAP = 50

/** The word the small-pattern application adds to the built-in sensitive patterns. */
const EXTRA_PATTERN = 'iban'

/** A statement as the server recorded it, with the identifier the library reports for it. */
interface Recorded {
  /** The `queryid`, as text. */
  readonly id: string
  /** The `query` column. */
  readonly recorded: string
}

/** What a test learns by running statements: the server's records and the library's items. */
interface Observation {
  readonly records: readonly Recorded[]
  readonly items: readonly SlowOperation[]
}

/**
 * Generates a lowercase alphanumeric marker that no statement of the suite contains by chance.
 *
 * @returns Twelve hexadecimal characters.
 */
function marker(): string {
  return randomBytes(6).toString('hex')
}

/**
 * Tells whether a text holds a digit outside an identifier, a quoted identifier and a parameter
 * symbol, which is the shape of a numeric constant.
 *
 * @param text - A returned operation text.
 * @returns `true` when a bare digit is left once names and parameter symbols are removed.
 */
function hasBareDigit(text: string): boolean {
  const stripped = text
    .replace(/"[^"]*"/g, '')
    .replace(/\$\d+/g, '')
    .replace(/[A-Za-z_\u0080-￿][A-Za-z0-9_$\u0080-￿]*/g, '')
  return /\d/.test(stripped)
}

describe.each(POSTGRES_MAJORS)('PostgreSQL %i operation text', (major) => {
  let fixture: AdminServer | undefined
  let app: AdminApp | undefined
  let smallCapApp: AdminApp | undefined
  let patternApp: AdminApp | undefined
  const onlyOn15 = major === 15 ? it : it.skip
  const onlyOn19 = major === 19 ? it : it.skip

  /**
   * Resets the statistics, runs statements through an application's pool, and reads what the
   * server recorded and what the library returns.
   *
   * @param target - The application whose options decide the rules and whose pool runs the work.
   * @param run - The work, given the application's pool.
   * @returns The server's records of the superuser's statements and the library's items.
   */
  async function observe(
    target: AdminApp | undefined,
    run: (app: AdminApp) => Promise<void>
  ): Promise<Observation> {
    const running = requireApp(target)
    const { superuser } = requireFixture(fixture)
    await superuser.query('SELECT pg_stat_statements_reset()')
    await run(running)
    const records = await rowsOf<Recorded>(
      requireFixture(fixture),
      `SELECT queryid::text AS id, query AS recorded
         FROM pg_stat_statements
        WHERE userid = (SELECT oid FROM pg_roles WHERE rolname = current_user)
          AND query NOT LIKE '%pg_stat_statements%'
        ORDER BY query`
    )
    const result = dataOf(
      await running.admin.listSlowOperations({
        limit: 100,
        minCalls: 1,
        shouldBypassCache: true
      })
    )
    return { records, items: result.items }
  }

  /** Finds the item the library returned for a record. */
  function itemFor(observation: Observation, record: Recorded): SlowOperation {
    return requirePresent(
      observation.items.find((item) => item.id === record.id),
      `the item of ${record.id}`
    )
  }

  /** Asserts the figures of an item are present, whatever happened to its text. */
  function expectFigures(item: SlowOperation, calls: number): void {
    expect(item.calls).toBe(calls)
    expect(Number.isFinite(item.totalTimeMs)).toBe(true)
    expect(item.meanTimeMs).toBe(item.totalTimeMs / item.calls)
    expect(item.records === null || Number.isInteger(item.records)).toBe(true)
  }

  /** Asserts an item has no text, for the given reason, and keeps its figures. */
  function expectWithheld(item: SlowOperation, reason: string, calls: number): void {
    expect(item.text).toBeNull()
    expect(item.textWithheldReason).toBe(reason)
    expect(item.isTextTruncated).toBe(false)
    expectFigures(item, calls)
  }

  beforeAll(async () => {
    fixture = await startAdminServer(major)
    const { superuser, server } = fixture
    for (const statement of WORKLOAD_SCHEMA) {
      await superuser.query(statement)
    }
    await superuser.query('CREATE TABLE "customer_IBAN" (id integer PRIMARY KEY)')
    await superuser.query('CREATE TABLE t (id integer PRIMARY KEY)')
    app = await bootAdminApp(server)
    smallCapApp = await bootAdminApp(server, { adminModule: { statementTextMaxLength: SMALL_CAP } })
    patternApp = await bootAdminApp(server, {
      adminModule: { additionalSensitivePatterns: [EXTRA_PATTERN] }
    })
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    try {
      await app?.close()
      await smallCapApp?.close()
      await patternApp?.close()
    } finally {
      await fixture?.close()
    }
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'returns a statement with a bound parameter with its placeholder and not the value',
    async () => {
      // Scenario: the value travels as a bind parameter, so the server never saw it in a text.
      const value = Number(`9${String(Date.now()).slice(-6)}`)

      const observation = await observe(app, async ({ pool }) => {
        await pool.query('SELECT id FROM orders WHERE id = $1', [value])
      })

      const record = requirePresent(observation.records[0], 'the record')
      const item = itemFor(observation, record)
      expect(item.text).toBe('SELECT id FROM orders WHERE id = $1')
      expect(item.text).not.toContain(String(value))
      expectFigures(item, 1)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'never shows a constant written inline, and keeps the figures',
    async () => {
      // Scenario: a number and a string are written into the statement text. The item carries a
      // placeholder in their place, or no text and possible_literal; either way the marker appears
      // in no returned text, and calls, totals, mean and records are present (AC-41).
      const digits = String(9_000_000 + Math.floor(Math.random() * 999_999))
      const word = `zq${marker()}`

      const observation = await observe(app, async ({ pool }) => {
        await pool.query(`SELECT id FROM orders WHERE id = ${digits}`)
        await pool.query(`SELECT id FROM orders WHERE status = '${word}'`)
      })

      expect(observation.records).toHaveLength(2)
      for (const record of observation.records) {
        const item = itemFor(observation, record)
        expectFigures(item, 1)
        if (item.text === null) {
          expect(item.textWithheldReason).toBe('possible_literal')
        } else {
          expect(item.text).toContain('$1')
        }
      }
      for (const item of observation.items) {
        expect(item.text ?? '').not.toContain(digits)
        expect(item.text ?? '').not.toContain(word)
      }
      recordFinding(`inline constants PostgreSQL ${String(major)}`, {
        recorded: observation.records.map((record) => record.recorded)
      })
    },
    TEST_TIMEOUT_MS
  )

  onlyOn15(
    'withholds a utility statement that keeps its constant (version 15)',
    async () => {
      // Scenario: on 15 a utility command is compared by its text, so ALTER ROLE ... PASSWORD and a
      // DEFAULT keep their constants in the view; the library withholds both as possible_literal
      // (rule 3 decides before rule 4, so the word PASSWORD does not make it sensitive_pattern).
      const { superuser } = requireFixture(fixture)
      const role = uniqueName('e2e_target')
      const password = `pw${marker()}`
      const table = uniqueName('t')
      await superuser.query(`CREATE ROLE ${role}`)

      const observation = await observe(app, async ({ pool }) => {
        await pool.query(`ALTER ROLE ${role} PASSWORD '${password}'`)
        await pool.query(`CREATE TABLE ${table} (id integer DEFAULT 42)`)
      })

      expect(observation.records).toHaveLength(2)
      for (const record of observation.records) {
        expect(record.recorded.includes(password) || record.recorded.includes('DEFAULT 42')).toBe(
          true
        )
        expectWithheld(itemFor(observation, record), 'possible_literal', 1)
      }
      for (const item of observation.items) {
        expect(item.text ?? '').not.toContain(password)
      }
    },
    TEST_TIMEOUT_MS
  )

  onlyOn19(
    'returns a list of constants of varying length with the list marker (version 19)',
    async () => {
      // Scenario: AC-40. Lists of three and of seven constants are one shape on 19, shown as
      // IN ($1 /*, ... */), which the check accepts.
      const observation = await observe(app, async ({ pool }) => {
        await pool.query('SELECT id FROM t WHERE id IN (1, 2, 3)')
        await pool.query('SELECT id FROM t WHERE id IN (1, 2, 3, 4, 5, 6, 7)')
      })

      const record = requirePresent(observation.records[0], 'the record')
      const item = itemFor(observation, record)
      expect(observation.records).toHaveLength(1)
      expect(item.text).toBe('SELECT id FROM t WHERE id IN ($1 /*, ... */)')
      expectFigures(item, 2)
    },
    TEST_TIMEOUT_MS
  )

  onlyOn15(
    'returns a list of constants as numbered parameters (version 15)',
    async () => {
      // Scenario: on 15 every list length is its own shape, with one placeholder per constant.
      const observation = await observe(app, async ({ pool }) => {
        await pool.query('SELECT id FROM t WHERE id IN (1, 2, 3)')
      })

      const record = requirePresent(observation.records[0], 'the record')
      expect(itemFor(observation, record).text).toBe('SELECT id FROM t WHERE id IN ($1, $2, $3)')
    },
    TEST_TIMEOUT_MS
  )

  it(
    'withholds a statement whose recorded text keeps a type modifier, with its figures',
    async () => {
      // Scenario: AC-44. A cast to numeric(10, 2) is spelled like a function-style cast; whatever
      // the server records, no returned text holds a bare digit.
      const observation = await observe(app, async ({ pool }) => {
        await pool.query('SELECT id FROM orders WHERE total = $1::numeric(10, 2)', ['19.90'])
      })

      const record = requirePresent(observation.records[0], 'the record')
      const item = itemFor(observation, record)
      const isKept = record.recorded.includes('numeric(10, 2)')
      recordFinding(`type modifier PostgreSQL ${String(major)}`, {
        recorded: record.recorded,
        isModifierKept: isKept
      })
      if (isKept) {
        expectWithheld(item, 'possible_literal', 1)
      } else {
        expectFigures(item, 1)
      }
      for (const returned of observation.items) {
        expect(hasBareDigit(returned.text ?? '')).toBe(false)
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'withholds a table whose name holds a built-in pattern and one that holds an added pattern',
    async () => {
      // Scenario: AC-37. password_resets matches a built-in pattern; "customer_IBAN" matches the
      // pattern the second application added, in another letter case.
      const builtIn = await observe(app, async ({ pool }) => {
        await pool.query('SELECT id FROM password_resets WHERE id = $1', [1])
      })
      const added = await observe(patternApp, async ({ pool }) => {
        await pool.query('SELECT id FROM "customer_IBAN" WHERE id = $1', [1])
      })
      const notAdded = await observe(app, async ({ pool }) => {
        await pool.query('SELECT id FROM "customer_IBAN" WHERE id = $1', [1])
      })

      expectWithheld(
        itemFor(builtIn, requirePresent(builtIn.records[0], 'the record')),
        'sensitive_pattern',
        1
      )
      expectWithheld(
        itemFor(added, requirePresent(added.records[0], 'the record')),
        'sensitive_pattern',
        1
      )
      expect(itemFor(notAdded, requirePresent(notAdded.records[0], 'the record')).text).toBe(
        'SELECT id FROM "customer_IBAN" WHERE id = $1'
      )
    },
    TEST_TIMEOUT_MS
  )

  describe('the cap', () => {
    it(
      'cuts a clean statement at the cap and says so',
      async () => {
        // Scenario: the statement is longer than 50 units and the cap falls inside an alias, so the
        // text is returned cut and flagged.
        const alias = 'a'.repeat(40)

        const observation = await observe(smallCapApp, async ({ pool }) => {
          await pool.query(`SELECT id AS ${alias} FROM orders WHERE id = $1`, [1])
        })

        const item = itemFor(observation, requirePresent(observation.records[0], 'the record'))
        expect(item.text).toBe(
          `SELECT id AS ${alias} FROM orders WHERE id = $1`.slice(0, SMALL_CAP)
        )
        expect(item.isTextTruncated).toBe(true)
        expect(item.textWithheldReason).toBeNull()
      },
      TEST_TIMEOUT_MS
    )

    it(
      'withholds a statement the cap cuts right after a parameter symbol',
      async () => {
        // Scenario: the cut ends in $1, so the check cannot tell whether the symbol was $1 or $12.
        const head = 'SELECT id AS '
        const tail = ' FROM orders WHERE id = $1'
        const alias = 'p'.repeat(SMALL_CAP - head.length - tail.length)

        const observation = await observe(smallCapApp, async ({ pool }) => {
          await pool.query(`${head}${alias}${tail} AND status IS NOT NULL`, [1])
        })

        const item = itemFor(observation, requirePresent(observation.records[0], 'the record'))
        expect(`${head}${alias}${tail}`).toHaveLength(SMALL_CAP)
        expectWithheld(item, 'possible_literal', 1)
      },
      TEST_TIMEOUT_MS
    )

    onlyOn15(
      'returns a statement cut before its only constant, and shows no constant (version 15)',
      async () => {
        // Scenario: on 15 a utility statement keeps its constant; it lies beyond the cap, so the
        // text is returned cut before it, and the constant is in no returned text.
        const table = uniqueName('t')
        const constant = String(7_000_000 + Math.floor(Math.random() * 999_999))

        const observation = await observe(smallCapApp, async ({ pool }) => {
          await pool.query(
            `CREATE TABLE ${table} (a_long_column_name_to_pass_the_cap integer DEFAULT ${constant})`
          )
        })

        const record = requirePresent(observation.records[0], 'the record')
        const item = itemFor(observation, record)
        expect(record.recorded).toContain(constant)
        expect(item.text).not.toBeNull()
        expect(item.text?.length).toBeLessThanOrEqual(SMALL_CAP)
        expect(item.isTextTruncated).toBe(true)
        for (const returned of observation.items) {
          expect(returned.text ?? '').not.toContain(constant)
        }
      },
      TEST_TIMEOUT_MS
    )
  })

  it(
    'settles whether the representative text keeps a statement comment (U19)',
    async () => {
      // Scenario: the superuser reads the recorded text; when the comment was kept the library
      // withholds the text as possible_literal, and when it was dropped the text is returned.
      const observation = await observe(app, async ({ pool }) => {
        await pool.query('SELECT /* note */ id FROM orders WHERE id = $1', [1])
      })

      const record = requirePresent(observation.records[0], 'the record')
      const item = itemFor(observation, record)
      const isKept = record.recorded.includes('/* note */')
      recordFinding(`U19 PostgreSQL ${String(major)}`, {
        recorded: record.recorded,
        isCommentKept: isKept
      })
      if (isKept) {
        expectWithheld(item, 'possible_literal', 1)
      } else {
        expect(item.text).toBe(record.recorded)
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'settles whether the server replaces TRUE, FALSE and NULL (U20)',
    async () => {
      // Scenario: the item's verdict is what the check says of the recorded text, whichever way the
      // server normalised the key words.
      const observation = await observe(app, async ({ pool }) => {
        await pool.query('SELECT id FROM orders WHERE flag = TRUE AND deleted_at IS NULL')
      })

      const record = requirePresent(observation.records[0], 'the record')
      const item = itemFor(observation, record)
      recordFinding(`U20 PostgreSQL ${String(major)}`, {
        recorded: record.recorded,
        isTrueReplaced: !/\bTRUE\b/i.test(record.recorded),
        isNullReplaced: !/\bNULL\b/i.test(record.recorded)
      })
      if (hasPostgresConstant(record.recorded, false)) {
        expectWithheld(item, 'possible_literal', 1)
      } else {
        expect(item.text).toBe(record.recorded)
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'judges a plannable statement with an inline constant like any other, on every version (U21)',
    async () => {
      // Scenario: the same check runs on 15 and 19, with no version branch; the constant of a
      // plannable statement is in no returned text.
      const constant = String(5_000_000 + Math.floor(Math.random() * 999_999))

      const observation = await observe(app, async ({ pool }) => {
        await pool.query(`SELECT id FROM orders WHERE total > ${constant}`)
      })

      const record = requirePresent(observation.records[0], 'the record')
      const item = itemFor(observation, record)
      recordFinding(`U21 PostgreSQL ${String(major)}`, { recorded: record.recorded })
      expect(hasPostgresConstant(record.recorded, false)).toBe(item.text === null)
      for (const returned of observation.items) {
        expect(returned.text ?? '').not.toContain(constant)
      }
    },
    TEST_TIMEOUT_MS
  )

  it(
    'measures the share of withheld texts on the fixed workload (U22)',
    async () => {
      // Scenario: every statement of the workload runs three times; the share of its items whose
      // text the library withheld is printed with its breakdown, and every withheld item kept its
      // figures.
      const observation = await observe(app, async ({ pool }) => {
        for (const statement of WORKLOAD) {
          for (let run = 0; run < WORKLOAD_RUNS; run += 1) {
            await pool.query(
              statement.sql,
              statement.values === undefined ? [] : [...statement.values]
            )
          }
        }
      })

      const ids = new Set(observation.records.map((record) => record.id))
      const items = observation.items.filter((item) => ids.has(item.id))
      const withheld = items.filter((item) => item.text === null)
      const byReason: Record<string, number> = {}
      for (const item of withheld) {
        const reason = item.textWithheldReason ?? 'none'
        byReason[reason] = (byReason[reason] ?? 0) + 1
      }
      const share = items.length === 0 ? 0 : withheld.length / items.length
      process.stdout.write(
        `[finding] U22 withheld share, PostgreSQL ${String(major)}: ${String(withheld.length)} of ${String(items.length)} (${share.toFixed(3)}) ${JSON.stringify(byReason)}\n`
      )

      expect(items.length).toBeGreaterThan(0)
      expect(share).toBeGreaterThanOrEqual(0)
      expect(share).toBeLessThanOrEqual(1)
      for (const item of withheld) {
        expect(item.calls).toBeGreaterThan(0)
        expect(Number.isFinite(item.totalTimeMs)).toBe(true)
        expect(Number.isFinite(item.meanTimeMs)).toBe(true)
        expect(item.textWithheldReason).not.toBeNull()
      }
      recordFinding(`U22 withheld statements PostgreSQL ${String(major)}`, {
        recorded: observation.records
          .filter((record) => withheld.some((item) => item.id === record.id))
          .map((record) => record.recorded)
      })
    },
    TEST_TIMEOUT_MS
  )
})
