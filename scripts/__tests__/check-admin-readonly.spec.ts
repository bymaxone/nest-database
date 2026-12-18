/**
 * Planted-violation tests for the read-only gate.
 *
 * Layer: unit (gate script).
 * Goal: every rule fails on a statement that breaks it and the statements shaped like the real
 * ones pass. A statement is checked by the same function the command uses, and the command is run
 * on fixture trees.
 * Mocks: none; the fixtures are real trees under `scripts/__fixtures__/admin-readonly/`.
 */
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  ALLOWED_LITERALS,
  checkStatement,
  run,
  scanAdminReadonly,
  splitStatement
} from '../check-admin-readonly.mjs'

const FIXTURES = join(__dirname, '..', '__fixtures__', 'admin-readonly')

/** The rules a statement breaks, in the order the check reports them. */
const rulesOf = (text: string): string[] =>
  (checkStatement(text) as { rule: string }[]).map(({ rule }) => rule)

describe('check-admin-readonly splitStatement', () => {
  /** A doubled single quote stays inside its literal. */
  it('keeps a doubled quote inside one literal', () => {
    // Arrange / Act
    const { code, literals, problems } = splitStatement("SELECT 'it''s' AS a, 'b'")

    // Assert
    expect(literals).toEqual(["it''s", 'b'])
    expect(code).toBe("SELECT '' AS a, ''")
    expect(problems).toEqual([])
  })

  /** A double-quoted identifier is opaque, including a doubled quote inside it. */
  it('hides a quoted identifier', () => {
    // Arrange / Act
    const { code, literals, problems } = splitStatement('SELECT 1 AS "delete""x"')

    // Assert
    expect({ code, literals, problems }).toEqual({
      code: 'SELECT 1 AS ""',
      literals: [],
      problems: []
    })
  })

  /** A comment marker inside a literal is text, not a comment. */
  it('does not read a comment marker inside a literal', () => {
    // Arrange / Act
    const { problems } = splitStatement("SELECT '-- x', '/* y */'")

    // Assert
    expect(problems).toEqual([])
  })

  /** A problem is reported once however often it occurs. */
  it('reports each problem once', () => {
    // Arrange / Act
    const { problems } = splitStatement('SELECT 1 -- a\n-- b')

    // Assert
    expect(problems).toEqual(['comment'])
  })

  /** A `$` that opens no tag is a parameter marker. */
  it('does not take a parameter for a dollar quote', () => {
    // Arrange / Act
    const { problems } = splitStatement('SELECT $1, $2')

    // Assert
    expect(problems).toEqual([])
  })

  /** A literal at the very start has nothing before it, so it carries no prefix. */
  it('accepts a literal with nothing before it', () => {
    // Arrange / Act
    const { literals, problems } = splitStatement("'a'")

    // Assert
    expect({ literals, problems }).toEqual({ literals: ['a'], problems: [] })
  })
})

describe('check-admin-readonly checkStatement', () => {
  /** Control: statements shaped like the real ones. */
  it.each([
    'SELECT 1',
    '  \n select 1',
    'WITH a AS (SELECT 1) SELECT * FROM a',
    'BEGIN TRANSACTION READ ONLY',
    'begin   transaction read only',
    'COMMIT',
    'ROLLBACK',
    "SELECT set_config('statement_timeout', $1, true)",
    "SELECT set_config('lock_timeout', $1, TRUE)",
    "SELECT set_config('statement_timeout', $1, true)",
    "SELECT has_table_privilege(current_user, c.oid, 'INSERT, UPDATE') FROM pg_class AS c",
    'SELECT count(1) AS "update", "delete" FROM t',
    'SELECT calls FROM {schema}.pg_stat_statements LIMIT $1',
    'SELECT inserted_at, updated, do_it, redo, analyzed FROM t'
  ])('accepts %j', (text) => {
    // Arrange / Act
    const broken = checkStatement(text)

    // Assert
    expect(broken).toEqual([])
  })

  /** Planted violations of the first-word rule. */
  it.each([
    ['INSERT INTO t VALUES (1)', 'INSERT'],
    ['UPDATE t SET a = 1', 'UPDATE'],
    ['SET statement_timeout = 1', 'SET'],
    ['SHOW max_connections', 'SHOW'],
    ['', ''],
    ['SELECTED 1', 'SELECTED'],
    ['BEGIN', 'BEGIN']
  ])('refuses %j as a start', (text, detail) => {
    // Arrange / Act
    const broken = checkStatement(text).filter(({ rule }: { rule: string }) => rule === 'start')

    // Assert
    expect(broken).toEqual([{ rule: 'start', detail }])
  })

  /** Each denylisted word fails wherever it stands outside a literal, in any case. */
  it.each([
    'insert',
    'into',
    'update',
    'delete',
    'truncate',
    'vacuum',
    'analyze',
    'reindex',
    'alter',
    'create',
    'drop',
    'grant',
    'revoke',
    'copy',
    'call',
    'do'
  ])('refuses the word %s outside a literal', (word) => {
    // Arrange / Act
    const lower = checkStatement(`SELECT 1, ${word} x`)
    const upper = checkStatement(`SELECT 1,\n${word.toUpperCase()}(x)`)

    // Assert
    expect(lower).toEqual([{ rule: 'denylist', detail: word }])
    expect(upper).toEqual([{ rule: 'denylist', detail: word }])
  })

  /** The CTE forms of writing fail through the denylist, since the start is allowed. */
  it('refuses a data-modifying common table expression', () => {
    // Arrange / Act
    const rules = rulesOf('WITH gone AS (DELETE FROM t RETURNING 1) SELECT * FROM gone')

    // Assert
    expect(rules).toEqual(['denylist'])
  })

  /** A writing word inside an allowed literal is an argument, not a keyword. */
  it('accepts a privilege name inside an allowed literal and refuses it outside', () => {
    // Arrange / Act
    const inside = checkStatement("SELECT has_schema_privilege(current_user, 1, 'CREATE')")
    const outside = checkStatement('SELECT has_schema_privilege(current_user, 1, CREATE)')

    // Assert
    expect(inside).toEqual([])
    expect(outside).toEqual([{ rule: 'denylist', detail: 'create' }])
  })

  /** A writing word inside a literal that is not allowed fails on the literal, not the word. */
  it('refuses a literal that is not in the list', () => {
    // Arrange / Act
    const broken = checkStatement("SELECT 'DELETE'")

    // Assert
    expect(broken).toEqual([{ rule: 'literal', detail: 'DELETE' }])
  })

  /** A literal is compared by content: a differing case is another literal. */
  it('compares literals exactly', () => {
    // Arrange / Act
    const broken = checkStatement("SELECT 'lock'")

    // Assert
    expect(broken).toEqual([{ rule: 'literal', detail: 'lock' }])
  })

  /** A list handed in replaces the closed list. */
  it('uses the list it is given', () => {
    // Arrange / Act
    const allowed = checkStatement("SELECT 'custom'", ['custom'])
    const refused = checkStatement("SELECT 'Lock'", ['custom'])

    // Assert
    expect(allowed).toEqual([])
    expect(refused).toEqual([{ rule: 'literal', detail: 'Lock' }])
  })

  /** The closed list holds exactly the literals of the audited statements. */
  it('names a closed list of literals', () => {
    // Arrange / Act / Assert
    expect(ALLOWED_LITERALS).toHaveLength(29)
    expect(Object.isFrozen(ALLOWED_LITERALS)).toBe(true)
    expect(new Set(ALLOWED_LITERALS).size).toBe(ALLOWED_LITERALS.length)
  })

  /**
   * Each family of functions that act beyond the read fails, and so does a longer name that starts
   * with a denied one.
   */
  it.each([
    'pg_stat_statements_reset()',
    'pg_stat_reset()',
    'pg_cancel_backend(1)',
    'pg_terminate_backend(1)',
    'pg_reload_conf()',
    'pg_stat_reset_shared(1)',
    'PG_TERMINATE_BACKEND(1)',
    'pg_rotate_logfile()',
    'pg_log_backend_memory_contexts(1)',
    'pg_advisory_lock(1)',
    'pg_advisory_xact_lock_shared(1)',
    'pg_advisory_unlock_all()',
    'pg_try_advisory_lock(1)',
    'nextval(1)',
    'setval(1, 2)',
    'pg_notify(1, 2)',
    'lo_create(0)',
    'lo_creat(1)',
    'lo_unlink(1)',
    'lo_import(1)',
    'lo_export(1, 2)',
    'lo_put(1, 2, 3)',
    'lo_from_bytea(0, 1)',
    'lo_truncate(1, 2)',
    'lowrite(1, 2)',
    'pg_file_write(1, 2, true)',
    'pg_backup_start(1)',
    'pg_switch_wal()',
    'pg_create_restore_point(1)',
    'pg_create_logical_replication_slot(1, 2)',
    'pg_promote()',
    'pg_wal_replay_pause()',
    'pg_log_standby_snapshot()',
    'pg_drop_replication_slot(1)',
    'pg_copy_physical_replication_slot(1, 2)',
    'pg_replication_slot_advance(1, 2)',
    'pg_logical_slot_get_changes(1, 2, 3)',
    'pg_replication_origin_create(1)',
    'pg_import_system_collations(1)',
    'dblink_exec(1, 2)'
  ])('refuses the function %s', (call) => {
    // Arrange / Act
    const broken = checkStatement(`SELECT ${call}`)

    // Assert
    expect(broken).toHaveLength(1)
    expect(broken[0]).toMatchObject({ rule: 'denylist' })
  })

  /** One trailing semicolon, and a semicolon inside a literal, end no statement early. */
  it.each([
    ['SELECT 1;', []],
    ['SELECT 1 ;  \n', []],
    ["SELECT 'a;b'", ['a;b']]
  ])('accepts %j as one statement', (text, allowedLiterals) => {
    // Arrange / Act
    const broken = checkStatement(text, allowedLiterals)

    // Assert
    expect(broken).toEqual([])
  })

  /** A second statement, a double-quoted name or a prefixed quoted name hides from the rules. */
  it.each([
    ['SELECT 1; NOTIFY alerts', 'stacked-statement'],
    ['SELECT 1;SELECT 2', 'stacked-statement'],
    ['SELECT pg_catalog."pg_terminate_backend"(pid) FROM pg_stat_activity', 'quoted-identifier'],
    ['SELECT "PG_RELOAD_CONF"()', 'quoted-identifier'],
    ['SELECT "set_config"($1, $2, false)', 'quoted-identifier'],
    ['SELECT U&"\\0070g_reload_conf"()', 'quoted-identifier']
  ])('refuses %j with rule %s', (text, rule) => {
    // Arrange / Act
    const broken = checkStatement(text)

    // Assert
    expect(broken.map((entry) => entry.rule)).toEqual([rule])
  })

  /** A name that merely contains a denied name inside another identifier is not that name. */
  it('does not refuse a longer identifier that contains a denied word', () => {
    // Arrange / Act
    const broken = checkStatement('SELECT x_pg_reload_conf, my_update, dropped FROM t')

    // Assert
    expect(broken).toEqual([])
  })

  /** `set_config` must be local: the third argument is exactly `true`. */
  it.each([
    "SELECT set_config('statement_timeout', $1, false)",
    "SELECT set_config('statement_timeout', $1)",
    "SELECT set_config('statement_timeout', $1, $2)",
    "SELECT set_config('statement_timeout', $1, true), set_config('lock_timeout', $1, false)",
    'SELECT set_config',
    'SELECT set_config ;',
    "SELECT set_config('statement_timeout', $1, (true))"
  ])('refuses %j for the set-config rule', (text) => {
    // Arrange / Act
    const rules = rulesOf(text)

    // Assert
    expect(rules).toContain('set-config')
  })

  /** A call may spread its arguments over lines and nest parentheses. */
  it('reads a multi-line set_config with nested calls', () => {
    // Arrange / Act
    const broken = checkStatement(
      "SELECT set_config\n(\n 'statement_timeout',\n coalesce($1, ($2)),\n true\n)"
    )

    // Assert
    expect(broken).toEqual([])
  })

  /** Whatever hides text fails on its own rule. */
  it.each([
    ['SELECT 1 -- DELETE', 'comment'],
    ['SELECT 1 /* x */', 'comment'],
    ['SELECT $$ x $$', 'dollar-quote'],
    ['SELECT $tag$ x $tag$', 'dollar-quote'],
    ['SELECT $a1$"$a1$, pg_terminate_backend(1), $a1$"$a1$', 'dollar-quote'],
    ['SELECT $_1$ x $_1$', 'dollar-quote'],
    ['SELECT $\u00e9$ x $\u00e9$', 'dollar-quote'],
    ["SELECT E'x'", 'prefixed-literal'],
    ["SELECT U&'x'", 'prefixed-literal'],
    ["SELECT 'open", 'unterminated-literal'],
    ['SELECT "open', 'unterminated-literal']
  ])('refuses %j with rule %s', (text, rule) => {
    // Arrange / Act
    const rules = rulesOf(text)

    // Assert
    expect(rules).toContain(rule)
  })
})

describe('check-admin-readonly scan', () => {
  /**
   * Control: statements shaped like the real ones.
   *
   * The envelope, a `WITH ... SELECT`, the privilege probes with their allowed literals and a
   * statement with the schema placeholder pass; constants that are not strings, a function, a spec
   * and a file outside `sql/` are not statements.
   */
  it('passes the clean tree and counts its statements', () => {
    // Arrange / Act
    const { checked, violations } = scanAdminReadonly(join(FIXTURES, 'clean'))

    // Assert
    expect(violations).toEqual([])
    expect(checked).toBe(11)
  })

  /** One constant per rule: each fails, and only on its own rule. */
  it('fails each planted constant on its rule', () => {
    // Arrange
    const expected: Record<string, string[]> = {
      START_INSERT: ['start', 'denylist', 'denylist'],
      START_UPDATE: ['start', 'denylist'],
      START_DELETE: ['start', 'denylist'],
      START_SET: ['start'],
      START_SHOW: ['start'],
      START_EMPTY: ['start'],
      START_PREFIX_WORD: ['start'],
      CTE_DELETE: ['denylist'],
      CTE_INSERT: ['denylist', 'denylist'],
      CTE_UPDATE: ['denylist'],
      SELECT_INTO: ['denylist'],
      WORD_TRUNCATE: ['stacked-statement', 'denylist'],
      WORD_VACUUM: ['stacked-statement', 'denylist'],
      WORD_ANALYZE: ['stacked-statement', 'denylist'],
      WORD_REINDEX: ['stacked-statement', 'denylist'],
      WORD_ALTER: ['stacked-statement', 'denylist'],
      WORD_CREATE: ['stacked-statement', 'denylist', 'function'],
      WORD_DROP: ['stacked-statement', 'denylist'],
      WORD_GRANT: ['stacked-statement', 'denylist'],
      WORD_REVOKE: ['stacked-statement', 'denylist'],
      WORD_COPY: ['stacked-statement', 'denylist'],
      WORD_CALL: ['stacked-statement', 'denylist', 'function'],
      WORD_DO: ['stacked-statement', 'denylist'],
      FUNCTION_RESET: ['denylist'],
      FUNCTION_STAT_RESET: ['denylist'],
      FUNCTION_CANCEL: ['denylist'],
      FUNCTION_TERMINATE: ['denylist'],
      FUNCTION_RELOAD: ['denylist'],
      FUNCTION_VARIANT: ['denylist'],
      SET_CONFIG_SESSION: ['set-config'],
      SET_CONFIG_TWO: ['set-config'],
      SET_CONFIG_VARIABLE: ['set-config'],
      SET_CONFIG_BARE: ['set-config'],
      SET_CONFIG_SECOND: ['set-config'],
      LITERAL_UNKNOWN: ['literal'],
      LITERAL_EMPTY: ['literal'],
      COMMENT_LINE: ['comment', 'denylist'],
      COMMENT_BLOCK: ['comment', 'denylist'],
      DOLLAR_ANONYMOUS: ['dollar-quote', 'denylist'],
      DOLLAR_TAGGED: ['dollar-quote', 'denylist'],
      PREFIX_ESCAPE: ['prefixed-literal', 'literal'],
      PREFIX_UNICODE: ['prefixed-literal', 'literal'],
      UNTERMINATED: ['unterminated-literal'],
      UNTERMINATED_IDENTIFIER: ['unterminated-literal'],
      QUOTED_FUNCTION: ['quoted-identifier'],
      QUOTED_SET_CONFIG: ['quoted-identifier'],
      QUOTED_UNICODE: ['quoted-identifier'],
      STACKED_NOTIFY: ['stacked-statement'],
      STACKED_LOCK: ['stacked-statement'],
      STACKED_SET: ['stacked-statement']
    }

    // Act
    const { checked, violations } = scanAdminReadonly(join(FIXTURES, 'bad')) as {
      checked: number
      violations: { file: string; name: string; rule: string; line: number }[]
    }
    const byName: Record<string, string[]> = {}
    for (const { name, rule } of violations) {
      byName[name] = [...(byName[name] ?? []), rule]
    }

    // Assert
    expect(checked).toBe(Object.keys(expected).length)
    expect(byName).toEqual(
      Object.fromEntries(Object.entries(expected).filter(([, v]) => v.length > 0))
    )
    expect(violations[0]).toMatchObject({ file: 'postgres/sql/statements.ts', line: 2 })
  })

  /** With no statements directory the gate checks nothing and does not fail. */
  it('checks zero statements when there is no sql directory', () => {
    // Arrange / Act
    const result = scanAdminReadonly(join(FIXTURES, 'does-not-exist'))

    // Assert
    expect(result).toEqual({ checked: 0, violations: [] })
  })

  /** A list handed to the scan replaces the closed list. */
  it('passes the list of literals to the check', () => {
    // Arrange / Act
    const { violations } = scanAdminReadonly(join(FIXTURES, 'clean'), { allowedLiterals: [] })

    // Assert
    expect(violations.length).toBeGreaterThan(0)
  })
})

describe('check-admin-readonly command', () => {
  /**
   * Builds a repository root whose `src/` is a fixture.
   *
   * @param fixture - The fixture directory name.
   * @returns The temporary root.
   */
  function rootWith(fixture: string): string {
    const root = mkdtempSync(join(tmpdir(), 'admin-readonly-'))
    cpSync(join(FIXTURES, fixture), join(root, 'src'), { recursive: true })
    return root
  }

  /** The command exits 0 on a clean tree and says how many statements it checked. */
  it('exits 0 and reports the count', () => {
    // Arrange
    const root = rootWith('clean')
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)

    // Act
    const code = run(root)
    rmSync(root, { recursive: true })

    // Assert
    expect(code).toBe(0)
    expect(error).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('check-admin-readonly: 11 statement(s) checked')
  })

  /** The command exits 1 on a planted violation and prints file, line, name, rule and detail. */
  it('exits 1 and prints each violation', () => {
    // Arrange
    const root = rootWith('bad')
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    jest.spyOn(console, 'log').mockImplementation(() => undefined)

    // Act
    const code = run(root)
    rmSync(root, { recursive: true })

    // Assert
    expect(code).toBe(1)
    expect(error).toHaveBeenCalledWith(
      'src/postgres/sql/statements.ts:2: START_INSERT: start (INSERT)'
    )
    expect(error).toHaveBeenCalledWith(
      'src/postgres/sql/statements.ts:44: UNTERMINATED: unterminated-literal'
    )
  })
})

/** Only the functions the specified statements call may be called. */
describe('check-admin-readonly function allowlist', () => {
  it.each([
    ['SELECT lower(name) FROM t', 'lower'],
    ['SELECT pg_logical_emit_message(true, $1, $2)', 'pg_logical_emit_message'],
    ['SELECT query_to_xml($1, true, true, $2)', 'query_to_xml'],
    ['SELECT public.count(1)', 'public.count'],
    ['SELECT pg_catalog . lower (1)', 'lower'],
    ['SELECT public . count (1)', 'public.count'],
    ['SELECT é(1)', 'é'],
    ['SELECT xé(1)', 'xé'],
    ['SELECT écount(1)', 'écount'],
    ['SELECT public.é(1)', 'public.é'],
    ['SELECT \u{10400}(1)', '\u{10428}'],
    ['SELECT x\u{1F600}(1)', 'x\u{1F600}'],
    ['SELECT \u2603(1)', '\u2603'],
    ['SELECT evil\u20AC(1)', 'evil\u20AC'],
    ['SELECT count\u200B(1)', 'count\u200B'],
    ['SELECT count\u00A0(1)', 'count\u00A0'],
    ['SELECT public\u00A0.count(1)', 'public\u00A0.count'],
    ['SELECT "s".count(1)', '"".count'],
    ['SELECT pg_buffercache_evict(1)', 'pg_buffercache_evict'],
    ['SELECT right(name, 1) FROM t', 'right'],
    ['SELECT pg_catalog.right(name, 1) FROM t', 'right']
  ])('refuses %j, which calls %s', (text, name) => {
    // Arrange / Act
    const broken = checkStatement(text)

    // Assert
    expect(broken).toEqual([{ rule: 'function', detail: name }])
  })

  /** A quoted name keeps its case and may sit in any schema, so no quoted call passes. */
  it.each([
    ['SELECT "lower"(name) FROM t', 'lower'],
    ['SELECT "count"(1)', 'count'],
    ['SELECT "Count"()', 'count'],
    ['SELECT "evil"."count"()', 'count'],
    ['SELECT pg_catalog."pg_sync_replication_slots"()', 'pg_sync_replication_slots']
  ])('refuses the quoted call %j', (text, name) => {
    // Arrange / Act
    const broken = checkStatement(text)

    // Assert
    expect(broken).toEqual([{ rule: 'quoted-identifier', detail: name }])
  })

  /** A listed function, qualified with `pg_catalog` or not, and a keyword before `(` pass. */
  it.each([
    'SELECT pg_catalog.count(*), count(1), sum(a) FILTER (WHERE a IN (1, 2)) FROM (SELECT 1 AS a) s',
    'WITH w AS MATERIALIZED (SELECT 1) SELECT coalesce(min(x), 0) FROM w LEFT JOIN (SELECT 1 AS x) y ON (true)',
    'SELECT pg_catalog.has_table_privilege(current_user, c.oid, $1), bool_or(EXISTS (SELECT 1)) FROM t c',
    'SELECT left(min(a$b), $3), x$ FROM t RIGHT JOIN (SELECT 1 AS a$b) s ON (true)',
    'SELECT \u00e9$x, a$$b FROM t'
  ])('accepts %j', (text) => {
    // Arrange / Act
    const broken = checkStatement(text)

    // Assert
    expect(broken).toEqual([])
  })
})

/** A locking clause takes row locks, which no read needs. */
describe('check-admin-readonly locking clauses', () => {
  it.each(['FOR SHARE', 'for key share', 'FOR NO KEY UPDATE', 'FOR\n  SHARE OF t'])(
    'refuses %s',
    (clause) => {
      // Arrange / Act
      const broken = checkStatement(`SELECT a FROM t ${clause}`)

      // Assert
      expect(broken.map((entry) => entry.rule)).toContain('row-lock')
    }
  )

  /** A word that only contains `share` is no locking clause. */
  it('accepts a column named after a share', () => {
    // Arrange / Act
    const broken = checkStatement('SELECT shared_blks_hit, share_count FROM t')

    // Assert
    expect(broken).toEqual([])
  })
})

describe('check-admin-readonly audit of the statements of §11', () => {
  /** The twenty-nine literals that appear in the statements of §11, and no other. */
  const SECTION_11_LITERALS = [
    'statement_timeout',
    'lock_timeout',
    'idle_in_transaction_session_timeout',
    'search_path',
    'pg_catalog',
    'Lock',
    'client backend',
    'max_connections',
    'MEMBER',
    'USAGE',
    'SET',
    'UPDATE',
    'pg_stat_statements',
    'server_version',
    'server_version_num',
    'pg_write_all_data',
    'pg_write_server_files',
    'pg_execute_server_program',
    'CREATE',
    'information_schema',
    'pg_',
    'DELETE, TRUNCATE',
    'INSERT, UPDATE',
    'r',
    'p',
    'v',
    'f',
    'S',
    'm'
  ]

  /**
   * The closed list is exactly the literals of §11.
   *
   * A literal added without a statement that needs it, or dropped while one still does, is a
   * defect of the task that touched the list.
   */
  it('names exactly the twenty-nine literals of the statements of §11', () => {
    // Arrange / Act / Assert
    expect([...ALLOWED_LITERALS].sort()).toEqual([...SECTION_11_LITERALS].sort())
    expect(SECTION_11_LITERALS).toHaveLength(29)
  })

  /** Each way a statement may begin and not be a read fails on the start rule. */
  it.each(['EXPLAIN SELECT 1', 'EXPLAIN ANALYZE SELECT 1', 'VALUES (1)', 'TABLE t', 'LOCK t'])(
    'refuses %j as a start',
    (text) => {
      // Arrange / Act / Assert
      expect(rulesOf(text)).toContain('start')
    }
  )

  /** A `WITH` statement is checked whole, so a data-modifying expression fails wherever it sits. */
  it.each([
    'WITH gone AS (DELETE FROM t RETURNING 1) SELECT * FROM gone',
    'WITH s AS MATERIALIZED (SELECT 1), gone AS (DELETE FROM t RETURNING 1) SELECT * FROM s',
    'WITH moved AS (UPDATE t SET a = 1 RETURNING 1) SELECT * FROM moved',
    'WITH added AS (INSERT INTO t VALUES (1) RETURNING 1) SELECT * FROM added',
    'WITH s AS (SELECT 1) SELECT * INTO copy FROM s'
  ])('refuses the data-modifying statement %j', (text) => {
    // Arrange / Act / Assert
    expect(rulesOf(text)).toContain('denylist')
  })

  /** A read-only `WITH ... SELECT` passes. */
  it('accepts a read-only WITH over a placeholder schema', () => {
    // Arrange / Act / Assert
    expect(
      checkStatement(
        'WITH s AS MATERIALIZED (SELECT p.queryid FROM {schema}.pg_stat_statements AS p) SELECT count(*) FROM s'
      )
    ).toEqual([])
  })

  /** The denylist is matched on whole identifier tokens, so a column that holds a denied word passes. */
  it.each([
    'last_analyze',
    'last_autoanalyze',
    'last_vacuum',
    'last_autovacuum',
    'vacuum_count',
    'autovacuum_count',
    'insert_count',
    'copy_total',
    'call_stats',
    'created_at',
    'dropped',
    'doing',
    'granted',
    'altered_by',
    'truncate_count'
  ])('accepts the column %s', (column) => {
    // Arrange / Act / Assert
    expect(checkStatement(`SELECT s.${column} FROM pg_catalog.pg_stat_user_tables AS s`)).toEqual(
      []
    )
  })

  /** A bare denied word is a token of its own and fails, in any case. */
  it.each(['ANALYZE', 'VACUUM', 'analyze t', 'Vacuum t', 'REINDEX', 'COPY t', 'CALL p()', 'DO'])(
    'refuses the bare word %s',
    (text) => {
      // Arrange / Act
      const rules = rulesOf(`SELECT 1 ${text}`)

      // Assert
      expect(rules).toContain('denylist')
    }
  )

  /** The signalling functions fail, and so does `set_config` unless its third argument is `true`. */
  it.each([
    ['SELECT pg_terminate_backend(1)', 'denylist'],
    ['SELECT pg_cancel_backend(1)', 'denylist'],
    ['SELECT pg_reload_conf()', 'denylist'],
    ['SELECT pg_stat_statements_reset()', 'denylist'],
    ["SELECT set_config('statement_timeout', $1, false)", 'set-config'],
    ["SELECT set_config('statement_timeout', $1)", 'set-config'],
    ["SELECT set_config('statement_timeout', $1, $2)", 'set-config'],
    ["SELECT set_config('statement_timeout', $1, true AND false)", 'set-config'],
    ["SELECT set_config('x', $1, false)", 'literal']
  ])('refuses %j on the rule %s', (text, rule) => {
    // Arrange / Act / Assert
    expect(rulesOf(text)).toContain(rule)
  })

  /** A literal that is not on the list fails, whatever it says. */
  it.each([
    'pg_read_server_files',
    'pg_read_all_data',
    'pg_signal_backend',
    'SELECT',
    'pg_monitor'
  ])('refuses the literal %j', (literal) => {
    // Arrange / Act
    const broken = checkStatement(`SELECT has_database_privilege(current_user, '${literal}')`)

    // Assert
    expect(broken).toEqual([{ rule: 'literal', detail: literal }])
  })

  /** A denied word inside an allowed literal is an argument and passes. */
  it.each(['DELETE, TRUNCATE', 'INSERT, UPDATE', 'CREATE', 'pg_write_all_data'])(
    'accepts the denied word inside the allowed literal %j',
    (literal) => {
      // Arrange / Act / Assert
      expect(
        checkStatement(
          `SELECT has_table_privilege(current_user, c.oid, '${literal}') FROM pg_class AS c`
        )
      ).toEqual([])
    }
  )

  /** A locking clause takes row locks a read never needs. */
  it.each(['FOR SHARE', 'FOR NO KEY UPDATE', 'FOR KEY SHARE', 'FOR UPDATE'])(
    'refuses the locking clause %s',
    (clause) => {
      // Arrange / Act / Assert
      expect(checkStatement(`SELECT 1 FROM t ${clause}`)).not.toEqual([])
    }
  )
})
