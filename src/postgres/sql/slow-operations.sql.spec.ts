/**
 * Unit tests for the slow-operation statements and the schema completion.
 *
 * Layer: unit.
 * Goal: each constant equals the text of the specification (§11.5) letter for letter; a sort key
 * selects one of three frozen constants; the completion replaces the placeholder with a schema the
 * server's `quote_ident` can produce and refuses every other shape without echoing it.
 * Mocks: none. The expected texts are written out here, independent of the constants under test.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  completeWithSchema,
  SLOW_OPERATION_SOURCE,
  SLOW_OPERATION_SOURCE_PROBE,
  SLOW_OPERATION_STATEMENTS,
  SLOW_OPERATIONS_BY_CALLS,
  SLOW_OPERATIONS_BY_MEAN_TIME,
  SLOW_OPERATIONS_BY_TOTAL_TIME,
  SLOW_OPERATIONS_INFO
} from './slow-operations.sql'

/**
 * Builds the ranking statement of the specification for one `ORDER BY`.
 *
 * @param orderBy - The text after `ORDER BY`.
 * @returns The statement with the `{schema}` placeholder in place.
 */
function ranking(orderBy: string): string {
  return [
    'WITH s AS MATERIALIZED (',
    '  SELECT p.queryid, p.query, p.calls, p.total_exec_time, p.rows',
    '    FROM {schema}.pg_stat_statements AS p',
    '   WHERE p.dbid = (SELECT d.datid',
    '                     FROM pg_catalog.pg_stat_database AS d',
    '                    WHERE d.datname = pg_catalog.current_database())',
    ')',
    'SELECT h.hidden_entries::text AS hidden_entries,',
    '       r.queryid::text AS id,',
    '       r.text,',
    '       r.calls::text AS calls,',
    '       r.total_time_ms,',
    '       r.total_time_ms / r.calls AS mean_time_ms,',
    '       r.records::text AS records',
    '  FROM (SELECT pg_catalog.count(*) AS hidden_entries',
    '          FROM s',
    '         WHERE s.queryid IS NULL) AS h',
    '  LEFT JOIN (SELECT s.queryid,',
    '                    pg_catalog.left(pg_catalog.min(s.query), $3) AS text,',
    '                    pg_catalog.sum(s.calls) AS calls,',
    '                    pg_catalog.sum(s.total_exec_time) AS total_time_ms,',
    '                    pg_catalog.sum(s.rows) AS records',
    '               FROM s',
    '              WHERE s.queryid IS NOT NULL',
    '              GROUP BY s.queryid',
    '             HAVING pg_catalog.sum(s.calls) >= $2) AS r ON true',
    ` ORDER BY ${orderBy}`,
    ' LIMIT $1'
  ].join('\n')
}

/**
 * Runs the completion on a refused schema and returns what it threw.
 *
 * @param schema - The schema the server is said to have named.
 * @returns The `DatabaseException` it threw.
 */
function refusal(schema: unknown): DatabaseException {
  try {
    completeWithSchema(SLOW_OPERATION_SOURCE_PROBE, schema)
  } catch (error) {
    if (error instanceof DatabaseException) {
      return error
    }
  }
  throw new Error('The completion did not throw a DatabaseException.')
}

describe('the slow-operation statements', () => {
  it('looks the extension up in the catalog and quotes its schema', () => {
    // Scenario: step 1 returns the version and the schema `quote_ident` quotes, no bind value.
    expect(SLOW_OPERATION_SOURCE).toBe(
      [
        'SELECT e.extversion AS version,',
        '       pg_catalog.quote_ident(n.nspname) AS quoted_schema',
        '  FROM pg_catalog.pg_extension AS e',
        '  JOIN pg_catalog.pg_namespace AS n ON n.oid = e.extnamespace',
        " WHERE e.extname = 'pg_stat_statements'"
      ].join('\n')
    )
  })

  it('probes the view for one row', () => {
    // Scenario: the probe tells an extension that answers from one that is not loaded.
    expect(SLOW_OPERATION_SOURCE_PROBE).toBe('SELECT 1 FROM {schema}.pg_stat_statements LIMIT 1')
  })

  it('ranks by total time', () => {
    // Scenario: the total-time statement orders by the sum, then by the identifier.
    expect(SLOW_OPERATIONS_BY_TOTAL_TIME).toBe(ranking('r.total_time_ms DESC, r.queryid'))
  })

  it('ranks by mean time recomputed from the sums', () => {
    // Scenario: the mean is the sum over the calls, not a mean of means.
    expect(SLOW_OPERATIONS_BY_MEAN_TIME).toBe(ranking('r.total_time_ms / r.calls DESC, r.queryid'))
  })

  it('ranks by calls', () => {
    // Scenario: the calls statement orders by the number of executions, then by the identifier.
    expect(SLOW_OPERATIONS_BY_CALLS).toBe(ranking('r.calls DESC, r.queryid'))
  })

  it('reads since when the extension counts and its evictions', () => {
    // Scenario: step 3 selects two columns present in every supported version.
    expect(SLOW_OPERATIONS_INFO).toBe(
      [
        'SELECT i.stats_reset AS since, i.dealloc::text AS evictions',
        '  FROM {schema}.pg_stat_statements_info AS i'
      ].join('\n')
    )
  })

  it('selects the statements of every sort key from a frozen map and no other', () => {
    // Scenario: a sort key selects one of three constants; nothing is assembled or added.
    expect(SLOW_OPERATION_STATEMENTS).toEqual({
      total_time: SLOW_OPERATIONS_BY_TOTAL_TIME,
      mean_time: SLOW_OPERATIONS_BY_MEAN_TIME,
      calls: SLOW_OPERATIONS_BY_CALLS
    })
    expect(Object.isFrozen(SLOW_OPERATION_STATEMENTS)).toBe(true)
  })

  it.each([
    ['SLOW_OPERATION_SOURCE_PROBE', SLOW_OPERATION_SOURCE_PROBE, 1],
    ['SLOW_OPERATIONS_BY_TOTAL_TIME', SLOW_OPERATIONS_BY_TOTAL_TIME, 1],
    ['SLOW_OPERATIONS_BY_MEAN_TIME', SLOW_OPERATIONS_BY_MEAN_TIME, 1],
    ['SLOW_OPERATIONS_BY_CALLS', SLOW_OPERATIONS_BY_CALLS, 1],
    ['SLOW_OPERATIONS_INFO', SLOW_OPERATIONS_INFO, 1],
    ['SLOW_OPERATION_SOURCE', SLOW_OPERATION_SOURCE, 0]
  ])('carries the placeholder of %s the expected number of times', (_name, text, count) => {
    // Scenario: every statement that reads the view has the placeholder exactly once; the
    // catalog lookup has none, because it is what names the schema.
    expect(text.split('{schema}')).toHaveLength(count + 1)
  })

  it.each([
    ['SLOW_OPERATIONS_BY_TOTAL_TIME', SLOW_OPERATIONS_BY_TOTAL_TIME],
    ['SLOW_OPERATIONS_BY_MEAN_TIME', SLOW_OPERATIONS_BY_MEAN_TIME],
    ['SLOW_OPERATIONS_BY_CALLS', SLOW_OPERATIONS_BY_CALLS]
  ])('binds the limit, the call floor and the text cap in %s', (_name, text) => {
    // Scenario: the three caller values are bind parameters; none is spelled in the text.
    expect(text).toContain(' LIMIT $1')
    expect(text).toContain('HAVING pg_catalog.sum(s.calls) >= $2')
    expect(text).toContain('pg_catalog.left(pg_catalog.min(s.query), $3)')
  })

  it.each([
    ['SLOW_OPERATIONS_BY_TOTAL_TIME', SLOW_OPERATIONS_BY_TOTAL_TIME],
    ['SLOW_OPERATIONS_BY_MEAN_TIME', SLOW_OPERATIONS_BY_MEAN_TIME],
    ['SLOW_OPERATIONS_BY_CALLS', SLOW_OPERATIONS_BY_CALLS]
  ])('reads only this database and never the activity view in %s', (_name, text) => {
    // Scenario: the statement filters by this database and never selects the live query text.
    expect(text).toContain('WHERE p.dbid = (SELECT d.datid')
    expect(text).not.toContain('pg_stat_activity')
    expect(text).not.toContain('pg_stat_statements_reset')
  })
})

describe('completeWithSchema', () => {
  it.each([
    ['an unquoted schema', 'public', 'SELECT 1 FROM public.pg_stat_statements LIMIT 1'],
    ['a schema with an underscore start', '_x$1', 'SELECT 1 FROM _x$1.pg_stat_statements LIMIT 1'],
    ['a quoted schema', '"My Schema"', 'SELECT 1 FROM "My Schema".pg_stat_statements LIMIT 1'],
    [
      'a quoted schema holding a dollar sign pattern',
      '"a$&b"',
      'SELECT 1 FROM "a$&b".pg_stat_statements LIMIT 1'
    ],
    ['a quoted schema holding a dot', '"a.b"', 'SELECT 1 FROM "a.b".pg_stat_statements LIMIT 1']
  ])('completes the placeholder with %s', (_label, schema, expected) => {
    // Scenario: a schema `quote_ident` can produce replaces the placeholder verbatim, and no
    // replacement pattern of `String.replace` (`$&`) is interpreted.
    expect(completeWithSchema(SLOW_OPERATION_SOURCE_PROBE, schema)).toBe(expected)
  })

  it('completes a statement that holds the placeholder', () => {
    // Scenario: the completion works on any constant with the placeholder, here the info read.
    expect(completeWithSchema(SLOW_OPERATIONS_INFO, 'ext')).toBe(
      'SELECT i.stats_reset AS since, i.dealloc::text AS evictions\n  FROM ext.pg_stat_statements_info AS i'
    )
  })

  it.each([
    ['a quoted schema with a doubled quote', '"a""b"'],
    ['a quoted schema with an interior quote', '"a"b"'],
    ['a schema with a NUL', '"a\u0000b"'],
    ['an unquoted schema with a NUL', 'a\u0000'],
    ['an empty quoted schema', '""'],
    ['an empty string', ''],
    ['an uppercase unquoted schema', 'Public'],
    ['a schema with a space', 'my schema'],
    ['a schema with a semicolon', 'a;b'],
    ['a schema that starts with a digit', '1abc'],
    ['an unquoted schema with a dash', 'a-b'],
    ['a schema with a trailing newline', 'public\n'],
    ['a schema with a leading space', ' public'],
    ['a half-quoted schema', '"abc'],
    ['an injection attempt', 'x; DROP TABLE y; --'],
    ['an unquoted schema with a quote', "a'b"]
  ])('refuses %s', (_label, schema) => {
    // Scenario: a shape `quote_ident` cannot produce is refused, not completed; the error carries
    // no `details` and its message and details do not hold the refused value.
    const thrown = refusal(schema)

    expect(thrown.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(thrown.details).toBeNull()
    expect(JSON.stringify(thrown.getResponse())).not.toContain(schema === '' ? '\u0001' : schema)
    expect(thrown.message).not.toContain(schema === '' ? '\u0001' : schema)
  })

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a number', 7],
    ['an object', { toString: (): string => 'public' }],
    ['an array', ['public']]
  ])('refuses %s, which is not a string', (_label, value) => {
    // Scenario: a column the server did not send, or sent as another type, never coerces to a
    // name that matches.
    expect(refusal(value).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })
})
