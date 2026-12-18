/**
 * Unit tests for the constant check of the PostgreSQL adapter.
 *
 * Layer: unit.
 * Goal: every construct of the table of §11.5 has the verdict the specification gives it, in an
 * accepting and a rejecting form; a cut text is judged by the cut rule; every text of §14.11
 * decided by rule 3 has its stated verdict; the check runs in linear time.
 * Mocks: none.
 */
import {
  hasPostgresConstant,
  isQueryStatement,
  namesPostgresRole,
  leadingWords
} from './postgres-text-check'

/** The list marker of §11.5, spelled out once for the rows that vary it. */
const MARKER = '/*, ... */'

/** One text and the verdict `hasPostgresConstant` must give it. */
type Row = readonly [label: string, text: string]

/** Texts without a constant, each a construct the check accepts. */
const ACCEPTED: readonly Row[] = [
  ['the empty text', ''],
  ['white space only', ' \t\n\v\f\r'],
  ['a key word', 'SELECT'],
  ['a lower case identifier', 'orders'],
  ['an identifier with an underscore start', '_orders'],
  ['an identifier ending in digits', 'orders_2024'],
  ['an identifier holding a digit after a letter', 'int4'],
  ['an identifier holding a dollar sign', 'a$b'],
  ['an identifier ending in a dollar sign', 'abc$'],
  ['an identifier made of one letter', 'a'],
  ['a non-ASCII identifier', 'ordens_é'],
  ['an identifier starting above U+007F', 'éa'],
  ['an astral identifier', '\u{1d400}name'],
  ['a letter at the top of the lower case range', 'z1'],
  ['a letter at the top of the upper case range', 'Z1'],
  ['a letter at the bottom of the upper case range', 'A1'],
  ['a letter at the bottom of the lower case range', 'a1'],
  ['an underscore followed by a digit', '_1'],
  ['the first unit above U+007F followed by a digit', '\u00801'],
  ['a quoted identifier', '"Order"'],
  ['a quoted identifier holding a doubled quote', '"a""b"'],
  ['a quoted identifier holding a single quote', '"it\'s"'],
  ['a quoted identifier holding a digit', '"a1"'],
  ['a quoted identifier of only digits', '"123"'],
  ['a quoted identifier holding a dollar and a dash pair', '"$$ -- /*"'],
  ['an unterminated quoted identifier', '"abc'],
  ['a quoted identifier that is a lone quote', '"'],
  ['a quoted identifier closed by a doubled quote and the end', '"a"""'],
  ['a unicode-escaped quoted identifier', 'U&"d\\0061t\\+000061"'],
  ['a parameter symbol', '$1'],
  ['a two-digit parameter symbol', '$12'],
  ['a parameter symbol before punctuation', '($1)'],
  ['a parameter symbol before white space', '$1 '],
  ['a parameter symbol before an operator', '$1+'],
  ['a parameter symbol before a slash', '$1/'],
  ['TRUE', 'TRUE'],
  ['FALSE', 'FALSE'],
  ['NULL', 'NULL'],
  ['a comma', ','],
  ['a semicolon', ';'],
  ['a colon cast', '::'],
  ['an operator', '<>'],
  ['a division operator', 'a / b'],
  ['a single dash', 'a - b'],
  ['a dash before an operator', 'a +- b'],
  ['a dash after a parenthesis', '(-a)'],
  ['a dash between two names', 'a-b'],
  ['a doubled quote followed by a name', '"a""b" c'],
  ['a dot between names', 'schema.table'],
  ['a lone dot', '.'],
  ['a dot before a letter', '.a'],
  ['a star', 'SELECT *'],
  ['a query with parameters', 'SELECT id FROM orders WHERE id = $1'],
  [
    'a query with quoted identifiers',
    'SELECT "Order"."id" FROM "Order" WHERE "Order"."tenantId" = $1'
  ],
  ['a query with two parameters', 'UPDATE t SET a = $1 WHERE b = $2'],
  ['the list marker after a parameter symbol', `IN ($1 ${MARKER})`],
  ['the list marker glued to a parameter symbol', `IN ($1${MARKER})`],
  ['the list marker after white space of every kind', `$1 \t\n\v\f\r${MARKER}`],
  ['the list marker at the end of the text', `$1 ${MARKER}`],
  ['the list marker in a full query', `SELECT * FROM t WHERE a IN ($1 ${MARKER})`],
  ['a quoted identifier holding the list marker', `"${MARKER}"`]
]

/** Texts with a constant, each a construct the check rejects. */
const REJECTED: readonly Row[] = [
  ['a plain string', "SELECT 'abc'"],
  ['an empty string', "''"],
  ['an escape string', "E'a\\nb'"],
  ['a unicode string', "U&'d\\0061t'"],
  ['a bit string', "B'1010'"],
  ['a hex string', "X'1F'"],
  ['a string holding a doubled quote', "'it''s'"],
  ['a single quote at the start', "'"],
  ['a single quote after an identifier', "a'"],
  ['a single quote after a quoted identifier', '"a"\''],
  ['a dollar-quoted string', '$$secret$$'],
  ['a tagged dollar-quoted string', '$tag$secret$tag$'],
  ['a lone dollar', '$'],
  ['a dollar before white space', '$ '],
  ['a dollar before punctuation', '$,'],
  ['a dollar before a letter', '$a'],
  ['a dollar before an underscore', '$_'],
  ['a dollar before a non-ASCII letter', '$é'],
  ['a dollar before an astral letter', '$\u{1d400}'],
  ['a dollar after an identifier', 'a $'],
  ['a parameter symbol followed by a letter', '$1a'],
  ['a parameter symbol followed by an underscore', '$1_'],
  ['a parameter symbol followed by a dollar', '$1$'],
  ['a parameter symbol followed by another parameter symbol', '$1$2'],
  ['a doubled quote inside an identifier hiding a quote', '"a""\'b"\'c'],
  ['a parameter symbol followed by a non-ASCII letter', '$1é'],
  ['a long parameter symbol followed by a letter', '$123abc'],
  ['an integer', 'LIMIT 10'],
  ['a single digit', '0'],
  ['the digit nine', '9'],
  ['an integer after a symbol', '= 100'],
  ['a decimal', '3.5'],
  ['a decimal with a dot first', '.5'],
  ['a decimal with a dot after a name', 'a.5'],
  ['an exponent', '5e2'],
  ['a hexadecimal number', '0x42f'],
  ['an octal number', '0o17'],
  ['a binary number', '0b101'],
  ['a number with underscores', '1_000'],
  ['a negative number', '-5'],
  ['an ordinal', 'ORDER BY 1'],
  ['a digit after a parameter symbol and white space', '$1 2'],
  ['a digit after a quoted identifier', '"a"1'],
  ['varchar with a length', 'varchar(255)'],
  ['numeric with a precision and scale', 'numeric(10, 2)'],
  ['timestamp with a precision', 'timestamp(3)'],
  ['bit with a length', 'bit(8)'],
  ['a function-style numeric cast', 'numeric(123456789)'],
  ['a function-style varchar cast', 'varchar(4111111111111111)'],
  ['a line comment', '-- note'],
  ['a line comment after a query', 'SELECT 1 -- note'],
  ['a block comment', '/* tenant=acme */'],
  ['an empty block comment', '/**/'],
  ['a block comment after a parameter symbol', '$1 /* tenant=acme */'],
  ['a block comment opener alone', '/*'],
  ['the list marker without a preceding parameter symbol', `IN (${MARKER})`],
  ['the list marker at the start of the text', MARKER],
  ['the list marker after an identifier', `a ${MARKER}`],
  ['the list marker twice', `$1 ${MARKER} ${MARKER}`],
  ['the list marker after a quoted identifier', `"a" ${MARKER}`],
  ['the list marker after an operator that follows a parameter symbol', `$1 + ${MARKER}`],
  ['the list marker with a missing comma', '$1 /* ... */'],
  ['the list marker with one character changed', '$1 /*, .. */'],
  ['the list marker with another separator', '$1 /*; ... */'],
  ['the list marker with a missing space before the dots', '$1 /*,... */'],
  ['the list marker with an extra space', '$1 /*,  ... */'],
  ['the list marker without its end', '$1 /*, ...'],
  ['the list marker with a trailing comment text', '$1 /*, ... x */'],
  ['the list marker with other letters inside', '$1 /*, abc */'],
  ['the list marker after a backspace that follows a parameter symbol', `$1\b${MARKER}`],
  ['the list marker after a shift-out that follows a parameter symbol', `$1\u000e${MARKER}`],
  ['the list marker after a unit separator that follows a parameter symbol', `$1\u001f${MARKER}`],
  ['the list marker after a bang that follows a parameter symbol', `$1!${MARKER}`],
  ['the list marker after a comma that follows a parameter symbol', `$1,${MARKER}`],
  ['a character just below the letters before a digit', '@1'],
  ['a character just above the upper case letters before a digit', '[1'],
  ['a character just below the lower case letters before a digit', '`1'],
  ['a character just above the lower case letters before a digit', '{1'],
  ['U+007F before a digit', '\u007f1'],
  ['a dollar before a slash', '$/'],
  ['a dollar before a colon', '$:'],
  ['a dollar before a character just below the digits', '$/1'],
  ['a dollar before a character just above the digits', '$:1']
]

describe('hasPostgresConstant, uncut', () => {
  it.each(ACCEPTED)('accepts %s', (_label, text) => {
    // Scenario: a construct the table of §11.5 accepts yields no constant.
    expect(hasPostgresConstant(text, false)).toBe(false)
  })

  it.each(REJECTED)('rejects %s', (_label, text) => {
    // Scenario: a construct the table of §11.5 rejects yields a constant.
    expect(hasPostgresConstant(text, false)).toBe(true)
  })

  it.each([
    ['one digit', '$1', 'a parameter symbol'],
    ['two digits', '$12', 'a parameter symbol'],
    ['no digit', '$', 'a dollar-quoted string'],
    ['a letter', '$a', 'a dollar-quoted string'],
    ['digits then a letter', '$1a', 'a dollar-quoted string']
  ])('reads a dollar followed by %s as %s', (_label, text, meaning) => {
    // Scenario: only a dollar followed by digits and then by no letter, underscore or dollar is
    // a parameter symbol; any other dollar opens a dollar-quoted string.
    expect(hasPostgresConstant(text, false)).toBe(meaning === 'a dollar-quoted string')
  })
})

/** Every decision of §14.11 that rule 3 makes, with the verdict the table states. */
const SECTION_14_11: readonly (readonly [text: string, hasConstant: boolean])[] = [
  ['SELECT id FROM orders WHERE id = $1', false],
  ['SELECT "Order"."id" FROM "Order" WHERE "Order"."tenantId" = $1', false],
  ['SELECT a::numeric(10, 2), b::varchar(255) FROM t WHERE c = $1', true],
  ['SELECT numeric(123456789)', true],
  ['SELECT varchar(4111111111111111)', true],
  ['SELECT * FROM t WHERE a IN ($1 /*, ... */)', false],
  ["SELECT * FROM users WHERE email = 'ada@example.com'", true],
  ["SELECT E'x', U&'x', B'1', X'1F', $$x$$, $tag$x$tag$", true],
  ['SELECT * FROM orders WHERE total > 100', true],
  ['SELECT * FROM orders LIMIT 10', true],
  ['SELECT * FROM orders ORDER BY 1', true],
  ['SELECT 1 /* tenant=acme */', true],
  ['SELECT 1 -- note', true],
  ["ALTER ROLE app PASSWORD 'x'", true],
  ['UPDATE users SET password_hash = $1 WHERE id = $2', false]
]

describe('hasPostgresConstant, the texts of §14.11', () => {
  it.each(SECTION_14_11)('judges %j as a constant: %s', (text, hasConstant) => {
    // Scenario: the operation-text table of §14.11 gives the verdict of rule 3 for each text; the
    // sensitive-pattern row is decided later by the service and is free of constants here.
    expect(hasPostgresConstant(text, false)).toBe(hasConstant)
  })
})

describe('hasPostgresConstant, a cut text', () => {
  it.each([
    ['a dollar', 'SELECT a FROM t WHERE b = $'],
    ['a one-digit parameter symbol', 'SELECT a FROM t WHERE b = $1'],
    ['a two-digit parameter symbol', 'SELECT a FROM t WHERE b = $12'],
    ['a parameter symbol alone', '$1'],
    ['a parameter symbol before the marker opens', '$1 /'],
    ['a parameter symbol glued to the marker opening', '$1/'],
    ['the first two characters of the list marker', '$1 /*'],
    ['the list marker cut after its comma', '$1 /*,'],
    ['the list marker cut after its space', '$1 /*, '],
    ['the list marker cut among its dots', '$1 /*, ..'],
    ['the list marker cut before its last character', '$1 /*, ... *'],
    ['the list marker cut after white space of the marker', '$1\n/*, ... ']
  ])('rejects a text that ends in %s', (_label, text) => {
    // Scenario: a cut text whose last construct is incomplete cannot be judged, so it is a
    // constant (§11.5, Truncation).
    expect(hasPostgresConstant(text, true)).toBe(true)
  })

  it.each([
    ['a parameter symbol', '$1'],
    ['a two-digit parameter symbol', '$12'],
    ['a parameter symbol before the marker opens', '$1 /'],
    ['the list marker cut among its dots', '$1 /*, ..']
  ])('accepts or rejects uncut: %s', (_label, text) => {
    // Scenario: the same texts without the cut flag follow the table of §11.5: a complete
    // parameter symbol is accepted, a broken comment is a constant.
    expect(hasPostgresConstant(text, false)).toBe(text.includes('/*'))
  })

  it.each([
    ['a parameter symbol before white space', '$1 '],
    ['a parameter symbol before punctuation', '$1)'],
    ['a parameter symbol before a comma and white space', 'a = $1, b = $2 ']
  ])('accepts %s at the end of a cut text', (_label, text) => {
    // Scenario: a parameter symbol is complete when something follows it, so a cut after that
    // point reveals nothing.
    expect(hasPostgresConstant(text, true)).toBe(false)
  })

  it.each([
    ['a lone slash that is a division', 'a /', true, false],
    ['a slash after an identifier', 'a / b', true, false],
    ['a slash after a parameter symbol and an operand', '$1 / b', true, false],
    ['a slash after a parameter symbol, then white space', '$1 / ', true, false],
    ['a lone slash after an operator', '$1 + /', true, false]
  ])('accepts %s in a cut text', (_label, text, isCut, hasConstant) => {
    // Scenario: only a slash that ends the text right after a parameter symbol may open the list
    // marker; every other slash is the division operator.
    expect(hasPostgresConstant(text, isCut)).toBe(hasConstant)
  })

  it.each([
    ['a cut inside an identifier', 'SELECT ord', false],
    ['a cut after an operator', 'a = ', false],
    ['a cut inside a quoted identifier', 'SELECT "Ord', false],
    ['a cut right after an opening quote of an identifier', 'SELECT "', false],
    ['a cut after a doubled quote of an identifier', 'SELECT "a""', false],
    ['a cut after a single dash', 'a -', false],
    ['a cut after a lone dot', 'a .', false],
    ['a cut right after a complete marker', `$1 ${MARKER}`, false],
    ['a cut after a marker and a parenthesis', `($1 ${MARKER}`, false],
    ['a cut in a name holding digits', 'orders_20', false]
  ])('accepts %s', (_label, text, hasConstant) => {
    // Scenario: a cut inside a name, or before any part of a constant shows, reveals no value.
    expect(hasPostgresConstant(text, true)).toBe(hasConstant)
  })
})

/** A text with one construct that is rejected, and the construct whose first two units decide. */
const CUT_PROPERTY: readonly (readonly [label: string, text: string, construct: string])[] = [
  ['a plain string', "SELECT x = 'secret value' FROM t", "'secret value'"],
  ['an escape string', "SELECT E'secret'", "E'secret'"],
  ['a unicode string', "SELECT U&'secret'", "'secret'"],
  ['a bit string', "SELECT B'1010'", "B'1010'"],
  ['a hex string', "SELECT X'1F1F'", "X'1F1F'"],
  ['a dollar quote', 'SELECT $$secret$$', '$$secret$$'],
  ['a tagged dollar quote', 'SELECT $tag$secret$tag$', '$tag$secret$tag$'],
  ['an integer', 'SELECT 1234', '1234'],
  ['a decimal', 'SELECT 3.5', '3.5'],
  ['a leading-dot decimal', 'SELECT .001', '.001'],
  ['an exponent', 'SELECT 5e2', '5e2'],
  ['a hexadecimal number', 'SELECT 0x42f', '0x42f'],
  ['a type modifier', 'SELECT a::varchar(255)', '255'],
  ['a line comment', 'SELECT 1 -- note here', '-- note here'],
  ['a block comment', 'SELECT a /* tenant=acme */', '/* tenant=acme */'],
  ['a parameter symbol followed by a letter', 'SELECT $1abc', '$1abc'],
  ['a dollar before a letter', 'SELECT $abc', '$abc']
]

describe('hasPostgresConstant, the cut property', () => {
  it.each(CUT_PROPERTY)(
    'rejects %s cut two or more units after it begins',
    (_label, text, construct) => {
      // Scenario: every constant is recognised within the first two units of its construct, so a
      // text cut at or after that point is still a constant.
      const firstCut = text.indexOf(construct) + 2

      for (let end = firstCut; end <= text.length; end += 1) {
        expect(hasPostgresConstant(text.slice(0, end), true)).toBe(true)
      }
    }
  )

  it.each(CUT_PROPERTY)('keeps the uncut verdict of %s', (_label, text) => {
    // Scenario: the uncut text is a constant too.
    expect(hasPostgresConstant(text, false)).toBe(true)
  })

  it.each([
    ['a string', 'SELECT x = ', "SELECT x = '"],
    ['a number', 'SELECT x > ', 'SELECT x > 1'],
    ['a decimal', 'SELECT x > ', 'SELECT x > .5'],
    ['a line comment', 'SELECT x ', 'SELECT x --'],
    ['a block comment', 'SELECT x ', 'SELECT x /*']
  ])('shows nothing of %s cut before it begins', (_label, before, after) => {
    // Scenario: a cut right before a constant reveals nothing of it, and the first unit or two of
    // the constant already make the text a constant.
    expect(hasPostgresConstant(before, true)).toBe(false)
    expect(hasPostgresConstant(after, true)).toBe(true)
  })
})

describe('hasPostgresConstant, time', () => {
  /** An identifier and a parameter symbol, repeated until the text holds 100,000 units. */
  function longText(): string {
    const unit = 'abc $1, '
    return unit.repeat(100000 / unit.length)
  }

  it('answers false on 100,000 units of identifiers and parameter symbols', () => {
    // Scenario: a long clean text is judged in one pass.
    const text = longText()

    expect(text).toHaveLength(100000)
    expect(hasPostgresConstant(text, false)).toBe(false)
  })

  it('answers true when one quote ends the same text', () => {
    // Scenario: a constant at the very end of a long text is found.
    expect(hasPostgresConstant(`${longText()}'`, false)).toBe(true)
  })

  it('judges a long run of dollar and slash pairs without rescanning', () => {
    // Scenario: `$1/` repeated is a parameter symbol before a division operator each time; the
    // check must not rescan the remaining text at every slash.
    const text = '$1/'.repeat(33000)

    expect(hasPostgresConstant(text, false)).toBe(false)
  })

  it('judges a long quoted identifier of doubled quotes in one pass', () => {
    // Scenario: a quoted identifier made of doubled quotes is read once.
    const text = `"${'""'.repeat(40000)}"`

    expect(hasPostgresConstant(text, false)).toBe(false)
  })
})

describe('hasPostgresConstant, the source', () => {
  it('is pure: the same text gives the same verdict on every call', () => {
    // Scenario: no state survives a call, whatever the previous text was.
    expect(hasPostgresConstant("a = 'x'", false)).toBe(true)
    expect(hasPostgresConstant('a = $1', false)).toBe(false)
    expect(hasPostgresConstant("a = 'x'", false)).toBe(true)
  })
})

describe('namesPostgresRole', () => {
  /** Each statement that puts a role name in its text, in a spelling the server may keep. */
  it.each([
    'SET ROLE app',
    'set  role\napp',
    'SET LOCAL ROLE app',
    'SET SESSION ROLE app',
    'RESET ROLE',
    'SET SESSION AUTHORIZATION app',
    'SET LOCAL SESSION AUTHORIZATION app',
    'SET AUTHORIZATION app',
    'ALTER ROLE app SET search_path = x',
    'ALTER USER app',
    'ALTER GROUP app',
    'CREATE ROLE app',
    'CREATE USER app',
    'DROP ROLE app',
    'GRANT SELECT ON t TO app',
    'grant app to other',
    'REVOKE SELECT ON t FROM app',
    'REASSIGN OWNED BY a TO b',
    'DROP OWNED BY a',
    'ALTER DEFAULT PRIVILEGES IN SCHEMA s GRANT SELECT ON TABLES TO app',
    'SET session_authorization TO app_admin',
    'set  SESSION_AUTHORIZATION = app',
    'SET LOCAL session_authorization TO app',
    'SET SESSION session_authorization TO app',
    'RESET session_authorization',
    'reset\tSession_Authorization',
    'SET "role" TO x',
    'SET LOCAL "role" TO x',
    'SET SESSION "session_authorization" TO x',
    'RESET "role"',
    'REASSIGN "OWNED" BY a TO b',
    'SET "search_path" TO x',
    'ALTER "role" app',
    'CREATE "user" app',
    'DROP "group" app',
    'ALTER TABLE t OWNER TO app',
    'alter table t\n  owner\tto app',
    'ALTER Sequence s Owner To app',
    'ALTER SCHEMA s OWNER TO app',
    'ALTER DATABASE d OWNER TO app',
    'ALTER FOREIGN DATA WRAPPER w OWNER TO app',
    'ALTER LARGE OBJECT 1 OWNER TO app',
    'CREATE DATABASE d OWNER app',
    'CREATE DATABASE d WITH OWNER = app',
    'create database d with   Owner   app',
    'CREATE SCHEMA s AUTHORIZATION app',
    'create schema authorization app',
    'CREATE POLICY p ON t TO app',
    'create   policy p on t using (true)',
    'ALTER POLICY p ON t TO app',
    'CREATE USER MAPPING FOR app SERVER s',
    'ALTER USER MAPPING FOR app SERVER s OPTIONS (x $1)',
    'DROP USER MAPPING FOR app SERVER s',
    'drop  user   mapping for app server s',
    'COMMENT ON ROLE app IS $1',
    'comment on  Role app is $1',
    'COMMENT ON GROUP app IS $1',
    'SECURITY LABEL ON ROLE app IS $1',
    'SECURITY LABEL FOR selinux ON ROLE app IS $1',
    'security label for p on user app is $1',
    'ALTER "table" t OWNER TO app',
    'CREATE "SCHEMA" s AUTHORIZATION app'
  ])('names a role in %j', (text) => {
    // Arrange / Act / Assert
    expect(namesPostgresRole(text)).toBe(true)
  })

  /** Each text that names no role: reads, other utility statements, a word that merely begins alike. */
  it.each([
    '',
    '   ',
    'SELECT role FROM t WHERE x = $1',
    'SET search_path = x',
    'SET statement_timeout = $1',
    'SET LOCAL statement_timeout = $1',
    'SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY',
    'SET LOCAL SESSION CHARACTERISTICS AS TRANSACTION READ ONLY',
    'SET LOCAL x AUTHORIZATION',
    'RESET search_path',
    'SET',
    'ALTER TABLE t ADD COLUMN c int',
    'ALTER',
    'CREATE TABLE t (a int)',
    'CREATE INDEX i ON t (a)',
    'DROP TABLE t',
    'DROP',
    'REASSIGN',
    'GRANTED',
    'ROLE',
    '"SET" ROLE app',
    '$1 ROLE app',
    'SELECT "role" FROM t',
    'ALTER TABLE t ADD COLUMN role text',
    'ALTER TABLE t ADD COLUMN owners int',
    'CREATE TABLE t (owner_id int)',
    'CREATE USERS',
    'CREATE USER_MAPPING',
    'COMMENT ON TABLE t IS $1',
    'SECURITY LABEL ON TABLE t IS $1',
    'COMMENT',
    'SECURITY',
    'DROP USERMAPPING'
  ])('names no role in %j', (text) => {
    // Arrange / Act / Assert
    expect(namesPostgresRole(text)).toBe(false)
  })
})

describe('leadingWords', () => {
  it.each([
    ['a b c d e f', 4, ['a', 'b', 'c', 'd']],
    ['SET  Role\napp', 3, ['set', 'role', 'app']],
    ['one', 4, ['one']],
    ['', 4, []]
  ])('reads at most the requested count from %j', (text, count, expected) => {
    // Arrange / Act / Assert
    expect(leadingWords(text, count)).toStrictEqual(expected)
  })

  it.each([
    ['set $1 role', ['set']],
    ['set "role" app', ['set']],
    ['set ; role', ['set']],
    ['"set" role', []],
    ['$1', []]
  ])('stops at the first token that is not a plain word in %j', (text, expected) => {
    // Arrange / Act / Assert
    expect(leadingWords(text, 4)).toStrictEqual(expected)
  })
})

describe('isQueryStatement', () => {
  it.each([
    'SELECT 1',
    'select a from t where b = $1',
    'Select\n a',
    'INSERT INTO t VALUES ($1)',
    'update t set a = $1',
    'DELETE FROM t',
    'MERGE INTO t USING s ON true WHEN MATCHED THEN DELETE',
    'WITH x AS (SELECT 1) SELECT * FROM x',
    'with x as (select 1) insert into t select * from x',
    'VALUES ($1)',
    'TABLE t',
    'EXPLAIN SELECT 1',
    'explain  select 1',
    'EXPLAIN ANALYZE SELECT 1',
    'EXPLAIN VERBOSE UPDATE t SET a = $1',
    'Explain Analyze With x As (Select 1) Select * From x'
  ])('is a query statement: %j', (text) => {
    expect(isQueryStatement(text)).toBe(true)
  })

  it.each([
    '',
    '   ',
    'SET ROLE app',
    'SET U&"\\0072ole" TO app_admin',
    'RESET U&"role"',
    'SET LOCAL U&"session_authorization" TO app',
    'u&"select" 1',
    '"select" 1',
    '$1',
    '(SELECT 1)',
    '/* x */ SELECT 1',
    'CREATE SCHEMA s GRANT SELECT ON t TO bob',
    'ALTER DATABASE d SET role TO r',
    'ALTER TABLE t ADD COLUMN c int',
    'GRANT SELECT ON t TO app',
    'DO $$ BEGIN END $$',
    'CALL p()',
    'COPY t TO STDOUT',
    'VACUUM t',
    'EXPLAIN',
    'EXPLAIN ANALYZE',
    'EXPLAIN ANALYZE VERBOSE SELECT 1',
    'EXPLAIN (ANALYZE) SELECT 1',
    'EXPLAIN SET ROLE app',
    'EXPLAIN ANALYZE SET ROLE app',
    'EXPLAIN ANALYZE CREATE TABLE t AS SELECT 1',
    'SELECTED',
    'SELECT'.slice(1),
    'withs x'
  ])('is not a query statement: %j', (text) => {
    expect(isQueryStatement(text)).toBe(false)
  })
})
