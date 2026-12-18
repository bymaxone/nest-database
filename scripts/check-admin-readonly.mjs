/**
 * Read-only gate: no statement of a reader writes, signals or changes a setting.
 *
 * It reads every module-level string constant of `src/postgres/sql/**` (specs excluded; the other
 * gate, `check-sql-static.mjs`, proves no other statement text exists) and fails a constant that:
 *
 * - does not begin, after leading white space, with `SELECT`, `WITH`, `BEGIN TRANSACTION READ ONLY`,
 *   `COMMIT` or `ROLLBACK`, in any case (a `WITH` statement is checked whole by the rules below, so
 *   a data-modifying common table expression fails);
 * - contains, outside its single-quoted literals, a word of the denylist of writing keywords (which
 *   includes `INTO`, so `SELECT ... INTO` fails), a function of the denylist of functions that act
 *   beyond the read, or a locking clause such as `FOR SHARE`;
 * - calls a function outside `ALLOWED_FUNCTIONS`, the closed list of the functions the specified
 *   statements call, or qualified by a schema other than `pg_catalog`, or through a quoted name;
 * - calls `set_config` with a third argument other than `true`;
 * - holds a single-quoted literal that is not in the closed list `ALLOWED_LITERALS`;
 * - hides text from these checks: a comment, a dollar-quoted string, a prefixed string literal
 *   (`E'...'`, `U&'...'`) or a literal that never ends.
 *
 * A privilege name inside an allowed literal is the argument of a function that only answers a
 * question, so it is not a keyword; the same word outside a literal fails. A statement that carries
 * the `{schema}` placeholder is checked with the placeholder in place. With no file under
 * `src/postgres/sql/` the gate passes and says it checked zero statements.
 *
 * Usage: `node scripts/check-admin-readonly.mjs [rootDir]`. Exits non-zero on a violation.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import ts from 'typescript'

import {
  isModuleLevelConst,
  lineOf,
  listSourceFiles,
  relativePosix,
  stringValueOf
} from './sql-gate-support.mjs'

/**
 * The single-quoted literals a statement may hold: exactly those of the statements of the
 * read envelope, the sessions, the admin-access, the slow-operation, the section and the server-version reads.
 */
export const ALLOWED_LITERALS = Object.freeze([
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
  'r',
  'p',
  'v',
  'f',
  'S',
  'm',
  'DELETE, TRUNCATE',
  'INSERT, UPDATE'
])

/** The keywords that write, as whole words; `into` stands for `SELECT ... INTO`, which creates a table. */
const DENIED_WORDS = Object.freeze([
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
])

/**
 * The functions that act beyond the read: reset statistics, signal a session or the server,
 * take a lock a pooled connection would keep, write a sequence, a large object or a file, notify
 * listeners, control backups, the write-ahead log or replication, or run text elsewhere. Each is
 * matched as a prefix, so every variant of a family fails; the list only grows.
 */
const DENIED_FUNCTIONS = Object.freeze([
  'pg_stat_statements_reset',
  'pg_stat_reset',
  'pg_cancel_backend',
  'pg_terminate_backend',
  'pg_reload_conf',
  'pg_rotate_logfile',
  'pg_log_backend_memory_contexts',
  'pg_advisory_',
  'pg_try_advisory_',
  'nextval',
  'setval',
  'pg_notify',
  'lo_creat',
  'lo_unlink',
  'lo_import',
  'lo_export',
  'lo_put',
  'lo_from_bytea',
  'lo_truncate',
  'lowrite',
  'pg_file_',
  'pg_backup_',
  'pg_switch_wal',
  'pg_create_',
  'pg_promote',
  'pg_wal_replay_',
  'pg_log_standby_snapshot',
  'pg_drop_replication_slot',
  'pg_copy_',
  'pg_replication_slot_advance',
  'pg_logical_slot_get_',
  'pg_replication_origin_',
  'pg_import_system_collations',
  'dblink'
])

/**
 * The functions a statement may call: exactly those the statements of §11 call. A call of any
 * other name fails, so a function that acts beyond the read cannot pass by being missing from the
 * denylist. A name qualified with `pg_catalog` is the same function.
 */
const ALLOWED_FUNCTIONS = Object.freeze([
  'bool_or',
  'coalesce',
  'count',
  'current_database',
  'current_setting',
  'has_any_column_privilege',
  'has_database_privilege',
  'has_schema_privilege',
  'has_sequence_privilege',
  'has_table_privilege',
  'host',
  'left',
  'min',
  'pg_database_size',
  'pg_has_role',
  'pg_indexes_size',
  'pg_is_in_recovery',
  'pg_postmaster_start_time',
  'pg_table_size',
  'pg_total_relation_size',
  'quote_ident',
  'set_config',
  'sum'
])

/** The keywords a parenthesis may follow without making a call. */
const PAREN_KEYWORDS = Object.freeze([
  'all',
  'and',
  'any',
  'array',
  'as',
  'by',
  'cross',
  'exists',
  'filter',
  'from',
  'full',
  'in',
  'inner',
  'join',
  'lateral',
  'materialized',
  'not',
  'on',
  'or',
  'over',
  'row',
  'select',
  'some',
  'then',
  'union',
  'using',
  'values',
  'when',
  'where',
  'with'
])

/**
 * A character that ends a name read back from a parenthesis: white space, punctuation, an
 * operator. PostgreSQL's white space is ASCII only; a space outside ASCII is part of a name.
 */
const NAME_END = /[ \t\n\r\f\v(),;'+\-*/<>=!|&%^~:[\]@#?`]/

/** A locking clause, which takes row locks a read never needs (`FOR UPDATE` fails as a word). */
const ROW_LOCK = /\bfor\s+(?:no\s+key\s+update|key\s+share|share)\b/i

/** What a statement may begin with. */
const ALLOWED_START =
  /^\s*(?:select|with|begin\s+transaction\s+read\s+only|commit|rollback)(?![\w$])/i

/** The directory, relative to `src/`, that holds the statements. */
const SQL_DIRECTORY = 'postgres/sql'

/**
 * Splits a statement into its code and its single-quoted literals.
 *
 * Literals are replaced by `''` in the code and returned apart; a double-quoted identifier is
 * replaced by `""` and returned apart. Whatever would let text hide from the checks is reported as
 * a problem: a comment, a dollar-quoted string, a literal or identifier with a prefix and a
 * literal that never ends.
 *
 * @param {string} text - The statement text.
 * @returns {{ code: string, literals: string[], identifiers: string[], problems: string[] }} The
 *   parts.
 */
export function splitStatement(text) {
  const literals = []
  const identifiers = []
  const problems = new Set()
  let code = ''
  let index = 0
  while (index < text.length) {
    const character = text[index]
    if (character === "'" || character === '"') {
      const end = findQuoteEnd(text, index, character)
      if (end === -1) {
        problems.add('unterminated-literal')
        code += character
        index = text.length
        continue
      }
      if (character === "'") {
        const before = text[index - 1]
        if (before !== undefined && /[A-Za-z0-9_&]/.test(before)) {
          problems.add('prefixed-literal')
        }
        literals.push(text.slice(index + 1, end))
      } else {
        const before = text[index - 1]
        if (before !== undefined && /[A-Za-z0-9_&]/.test(before)) {
          // An escaped name such as U&"..." spells what no rule can read.
          problems.add('quoted-identifier')
        }
        identifiers.push(text.slice(index + 1, end))
      }
      code += character + character
      index = end + 1
      continue
    }
    if (text.startsWith('--', index) || text.startsWith('/*', index)) {
      problems.add('comment')
    }
    // A dollar-quote tag follows the rules of a name, so any `$` that starts a token and is not a
    // parameter (`$1`) may open a dollar-quoted string; a `$` inside a name such as `a$b` does not.
    if (
      character === '$' &&
      !/[0-9]/.test(text.charAt(index + 1)) &&
      !isNameCharacter(text[index - 1])
    ) {
      problems.add('dollar-quote')
    }
    code += character
    index += 1
  }
  return { code, literals, identifiers, problems: [...problems] }
}

/**
 * Tells whether a character continues a name: an ASCII letter, digit, `_` or `$`, or any character
 * outside ASCII, which PostgreSQL takes into a name.
 *
 * @param {string | undefined} character - The character, or `undefined` before the start.
 * @returns {boolean} True when it continues a name.
 */
function isNameCharacter(character) {
  return character !== undefined && (/[A-Za-z0-9_$]/.test(character) || character > '\u007f')
}

/**
 * Finds the quote that closes a literal or a quoted identifier, honouring the doubled quote.
 *
 * @param {string} text - The statement text.
 * @param {number} start - The index of the opening quote.
 * @param {string} quote - The quote character.
 * @returns {number} The index of the closing quote, or -1 when it never closes.
 */
function findQuoteEnd(text, start, quote) {
  let index = start + 1
  while (index < text.length) {
    if (text[index] === quote) {
      if (text[index + 1] !== quote) {
        return index
      }
      index += 1
    }
    index += 1
  }
  return -1
}

/**
 * Finds the denylisted words and functions in the code of a statement.
 *
 * The code is read as tokens of word characters, so a longer identifier that merely contains a
 * denied word is not that word; a denied function also matches the longer names that start with
 * it, which catches the variants a server adds.
 *
 * @param {string} code - The statement with its literals and quoted identifiers removed.
 * @returns {string[]} The denied names that occur, in the order of the denylists.
 */
function deniedNames(code) {
  const tokens = code.toLowerCase().match(/[\w$]+/g) ?? []
  return [
    ...DENIED_WORDS.filter((word) => tokens.includes(word)),
    ...DENIED_FUNCTIONS.filter((name) => tokens.some((token) => token.startsWith(name)))
  ]
}

/**
 * Tells whether every call of `set_config` in a statement passes `true` as its third argument.
 *
 * @param {string} code - The statement with its literals removed.
 * @returns {boolean} False when a call has another third argument, fewer arguments or no call
 *   parentheses at all.
 */
function setConfigIsLocal(code) {
  const pattern = /(?<![\w$])set_config(?![\w$])/gi
  for (const match of code.matchAll(pattern)) {
    const open = code.slice(match.index + match[0].length).search(/\S/)
    const start = match.index + match[0].length + open
    if (open === -1 || code[start] !== '(') {
      return false
    }
    const args = splitArguments(code, start)
    if (args[2]?.trim().toLowerCase() !== 'true') {
      return false
    }
  }
  return true
}

/**
 * Splits the arguments of the call whose opening parenthesis is at an index.
 *
 * @param {string} code - The statement with its literals removed.
 * @param {number} open - The index of the opening parenthesis.
 * @returns {string[]} The arguments, split at top-level commas.
 */
function splitArguments(code, open) {
  const args = ['']
  let depth = 0
  for (let index = open; index < code.length; index += 1) {
    const character = code[index]
    if (character === '(') {
      depth += 1
      if (depth === 1) {
        continue
      }
    } else if (character === ')') {
      depth -= 1
      if (depth === 0) {
        break
      }
    } else if (character === ',' && depth === 1) {
      args.push('')
      continue
    }
    args[args.length - 1] += character
  }
  return args
}

/**
 * Lists every name a parenthesis follows, with its qualifiers, in the order of the statement.
 *
 * White space around a dot is removed first, so `pg_catalog . count (` reads as one name; a quoted
 * part is `""` in the code. The name runs back to white space, punctuation or an operator, so any
 * other character, a letter outside ASCII or half of a surrogate pair included, is part of it.
 *
 * @param {string} code - The statement with its literals and quoted identifiers removed.
 * @returns {string[]} The lower-cased names, such as `count`, `pg_catalog.count` or `"".x`.
 */
function calledNames(code) {
  const text = code.toLowerCase().replace(/[ \t\n\r\f\v]*\.[ \t\n\r\f\v]*/g, '.')
  const names = []
  for (let index = text.indexOf('('); index !== -1; index = text.indexOf('(', index + 1)) {
    const end = text.slice(0, index).replace(/[ \t\n\r\f\v]+$/, '').length
    let start = end
    while (start > 0 && !NAME_END.test(text.charAt(start - 1))) {
      start -= 1
    }
    names.push(text.slice(start, end))
  }
  return names
}

/**
 * Finds the calls of functions outside the closed list.
 *
 * A call of a quoted name is refused with the quoted identifiers, and a keyword or a name on a
 * denylist is left to its own rule, so each call is reported once. A name qualified by anything
 * other than `pg_catalog` is not a listed function.
 *
 * @param {string} code - The statement with its literals and quoted identifiers removed.
 * @returns {string[]} The names called that no rule allows, in order.
 */
function unlistedCalls(code) {
  return calledNames(code)
    .filter((name) => name !== '' && !name.endsWith('""'))
    .map((name) => name.replace(/^pg_catalog\./, ''))
    .filter((name) => !PAREN_KEYWORDS.includes(name) && !ALLOWED_FUNCTIONS.includes(name))
    .filter((name) => !DENIED_WORDS.includes(name))
    .filter((name) => !DENIED_FUNCTIONS.some((denied) => name.startsWith(denied)))
}

/**
 * Tells, for each quoted identifier of a statement in order, whether a parenthesis follows it.
 *
 * @param {string} code - The statement with its quoted identifiers written as `""`.
 * @returns {boolean[]} One entry per quoted identifier.
 */
function quotedCalls(code) {
  return code
    .split('""')
    .slice(1)
    .map((rest) => rest.trimStart().startsWith('('))
}

/**
 * Checks one statement text against every rule.
 *
 * @param {string} text - The statement text, with a `{schema}` placeholder left in place.
 * @param {readonly string[]} [allowedLiterals] - The closed list of literals.
 * @returns {{ rule: string, detail: string }[]} One entry per broken rule.
 */
export function checkStatement(text, allowedLiterals = ALLOWED_LITERALS) {
  const { code, literals, identifiers, problems } = splitStatement(text)
  const broken = problems.map((problem) => ({ rule: problem, detail: '' }))
  // The start rule reads the first statement only, so a second one would escape it.
  if (/;\s*\S/.test(code)) {
    broken.push({ rule: 'stacked-statement', detail: '' })
  }
  if (!ALLOWED_START.test(text)) {
    broken.push({ rule: 'start', detail: text.trimStart().split(/\s+/, 1)[0] ?? '' })
  }
  for (const name of deniedNames(code)) {
    broken.push({ rule: 'denylist', detail: name })
  }
  if (ROW_LOCK.test(code)) {
    broken.push({ rule: 'row-lock', detail: '' })
  }
  for (const name of unlistedCalls(code)) {
    broken.push({ rule: 'function', detail: name })
  }
  // A quoted name may be a column called "delete", but never a denied function or `set_config`,
  // and is never called: a quoted name keeps its case and may sit in any schema, so no quoted call
  // is a listed function.
  // A prefixed name already fails as a whole, so its call is not reported twice.
  const isCalled = problems.includes('quoted-identifier') ? [] : quotedCalls(code)
  for (const [index, name] of identifiers.map((identifier) => identifier.toLowerCase()).entries()) {
    const isDenied =
      name === 'set_config' || DENIED_FUNCTIONS.some((denied) => name.startsWith(denied))
    if (isDenied || isCalled[index] === true) {
      broken.push({ rule: 'quoted-identifier', detail: name })
    }
  }
  if (!setConfigIsLocal(code)) {
    broken.push({ rule: 'set-config', detail: '' })
  }
  for (const literal of literals.filter((value) => !allowedLiterals.includes(value))) {
    broken.push({ rule: 'literal', detail: literal })
  }
  return broken
}

/**
 * Collects the module-level string constants of one source file.
 *
 * @param {string} file - The absolute path of the file.
 * @returns {{ name: string, text: string, line: number }[]} The constants whose initializer is a
 *   string literal or a template literal with no substitution.
 */
function constantsOf(file) {
  const sourceFile = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.ES2024,
    true
  )
  return sourceFile.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .filter((declaration) => isModuleLevelConst(declaration) && ts.isIdentifier(declaration.name))
    .flatMap((declaration) => {
      const text = stringValueOf(declaration.initializer)
      return text === null
        ? []
        : [{ name: declaration.name.getText(), text, line: lineOf(sourceFile, declaration) }]
    })
}

/**
 * Checks every statement constant under `src/postgres/sql/`.
 *
 * @param {string} srcDir - The `src/` directory.
 * @param {{ allowedLiterals?: readonly string[] }} [options] - The closed list of literals, which
 *   tests replace.
 * @returns {{ checked: number, violations: { file: string, line: number, name: string, rule: string, detail: string }[] }}
 *   How many statements were checked and one entry per broken rule, with the file path relative to
 *   `srcDir` in posix form.
 */
export function scanAdminReadonly(srcDir, options = {}) {
  const root = resolve(srcDir)
  const files = listSourceFiles(join(root, SQL_DIRECTORY))
  const statements = files.flatMap((file) =>
    constantsOf(file).map((constant) => ({ ...constant, file: relativePosix(root, file) }))
  )
  const violations = statements.flatMap(({ file, line, name, text }) =>
    checkStatement(text, options.allowedLiterals).map(({ rule, detail }) => ({
      file,
      line,
      name,
      rule,
      detail
    }))
  )
  return { checked: statements.length, violations }
}

/**
 * Runs the gate on a repository root and prints each violation.
 *
 * @param {string} rootDir - The repository root.
 * @returns {number} 0 when every statement is read-only, 1 otherwise.
 */
export function run(rootDir) {
  const { checked, violations } = scanAdminReadonly(join(rootDir, 'src'))
  for (const { file, line, name, rule, detail } of violations) {
    const suffix = detail === '' ? '' : ` (${detail})`
    console.error(`src/${file}:${String(line)}: ${name}: ${rule}${suffix}`)
  }
  console.log(`check-admin-readonly: ${String(checked)} statement(s) checked`)
  return violations.length === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv[2] ?? '.')
}
