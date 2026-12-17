/**
 * The constant check of the PostgreSQL adapter.
 *
 * Layer: PostgreSQL adapter, pure function. The server's normalisation of a statement is not
 * trusted, so an operation text is returned only when {@link hasPostgresConstant} answers `false`.
 * The check reads the text once, from left to right, in time linear in its length; it uses no
 * regular expression, keeps no memory of earlier texts and has no switch, no option and no
 * server-version branch. It errs toward withholding: a construct it cannot classify is a constant.
 */

/** The verdict of a construct that carries, or may carry, a constant. */
const CONSTANT = -1

/** The exact comment the server puts after a parameter symbol for a list of constants. */
const LIST_MARKER = '/*, ... */'

const TAB = 9
const CARRIAGE_RETURN = 13
const SPACE = 32
const DOUBLE_QUOTE = 34
const DOLLAR = 36
const SINGLE_QUOTE = 39
const SLASH = 47
const ZERO = 48
const NINE = 57
const UPPER_A = 65
const UPPER_Z = 90
const UNDERSCORE = 95
const LOWER_A = 97
const LOWER_Z = 122
const LAST_ASCII = 127

/**
 * Tells white space apart.
 *
 * @param code - A UTF-16 code unit.
 * @returns True for space, tab, line feed, vertical tab, form feed and carriage return.
 */
function isWhiteSpace(code: number): boolean {
  return code === SPACE || (code >= TAB && code <= CARRIAGE_RETURN)
}

/**
 * Tells a digit from anything else.
 *
 * @param code - A UTF-16 code unit.
 * @returns True for `0` to `9`.
 */
function isDigit(code: number): boolean {
  return code >= ZERO && code <= NINE
}

/**
 * Tells a character that may begin an identifier or a key word.
 *
 * @param code - A UTF-16 code unit.
 * @returns True for an ASCII letter, `_` and any unit above U+007F.
 */
function isLetter(code: number): boolean {
  return (
    (code >= UPPER_A && code <= UPPER_Z) ||
    (code >= LOWER_A && code <= LOWER_Z) ||
    code === UNDERSCORE ||
    code > LAST_ASCII
  )
}

/**
 * Tells a character that may continue an identifier.
 *
 * @param code - A UTF-16 code unit.
 * @returns True for a letter, a digit and `$`.
 */
function isIdentifierPart(code: number): boolean {
  return isLetter(code) || isDigit(code) || code === DOLLAR
}

/**
 * Finds where an identifier or a key word ends.
 *
 * `charCodeAt` answers `NaN` past the end of the text and every classifier answers `false` for
 * `NaN`, so the scan stops at the end without a separate bound.
 *
 * @param text - The text.
 * @param from - The position after the identifier's first character.
 * @returns The position of the first character that is not part of the identifier.
 */
function skipIdentifier(text: string, from: number): number {
  let end = from
  while (isIdentifierPart(text.charCodeAt(end))) {
    end += 1
  }
  return end
}

/**
 * Finds where a quoted identifier ends. The end of the text closes an unterminated one.
 *
 * A doubled quote is part of the name. Reading it as a closing quote followed by a quote that
 * opens a name of nothing gives the same verdict, because no character lies between the two, so
 * the scan stops at the first quote it finds.
 *
 * @param text - The text.
 * @param from - The position after the opening quote.
 * @returns The position after the closing quote, or the length of the text.
 */
function skipQuotedIdentifier(text: string, from: number): number {
  const quote = text.indexOf('"', from)
  return quote === -1 ? text.length : quote + 1
}

/**
 * Reads a `$`: a parameter symbol, or the opening of a dollar-quoted string.
 *
 * @param text - The text.
 * @param at - The position of the `$`.
 * @param isCut - Whether the server cut the text.
 * @returns The position after the parameter symbol, or the constant verdict. A symbol that ends a
 * cut text is a constant: the check cannot tell how it would have ended.
 */
function skipParameter(text: string, at: number, isCut: boolean): number {
  let end = at + 1
  while (isDigit(text.charCodeAt(end))) {
    end += 1
  }
  if (end === at + 1) {
    return CONSTANT
  }
  const next = text.charCodeAt(end)
  if (isLetter(next) || next === DOLLAR || (isCut && end === text.length)) {
    return CONSTANT
  }
  return end
}

/**
 * Reads a `/`: the list marker after a parameter symbol, a comment, or the division operator.
 *
 * @param text - The text.
 * @param at - The position of the `/`.
 * @param isAfterParameter - Whether the last construct read, white space aside, is a parameter
 * symbol.
 * @param isCut - Whether the server cut the text.
 * @returns The position after the marker or the operator, or the constant verdict. A comment is a
 * constant, and so is a lone `/` that ends a cut text after a parameter symbol: it may open the
 * marker.
 */
function skipSlash(text: string, at: number, isAfterParameter: boolean, isCut: boolean): number {
  if (text.startsWith('/*', at)) {
    return isAfterParameter && text.startsWith(LIST_MARKER, at) ? at + LIST_MARKER.length : CONSTANT
  }
  return isCut && isAfterParameter && at === text.length - 1 ? CONSTANT : at + 1
}

/**
 * Tells whether a character opens a string, a number or a line comment.
 *
 * A `.` before a digit needs no rule of its own: the digit that follows is a number and decides.
 *
 * @param text - The text.
 * @param at - The position of the character.
 * @param code - The code unit at that position.
 * @returns True for `'`, a digit and `--`.
 */
function opensConstant(text: string, at: number, code: number): boolean {
  return code === SINGLE_QUOTE || isDigit(code) || text.startsWith('--', at)
}

/**
 * Reads one construct.
 *
 * @param text - The text.
 * @param at - The position of the construct's first character.
 * @param isAfterParameter - Whether the last construct read, white space aside, is a parameter
 * symbol.
 * @param isCut - Whether the server cut the text.
 * @returns The position after the construct, or the constant verdict.
 */
function readConstruct(
  text: string,
  at: number,
  isAfterParameter: boolean,
  isCut: boolean
): number {
  const code = text.charCodeAt(at)
  if (isLetter(code)) {
    return skipIdentifier(text, at + 1)
  }
  if (code === DOUBLE_QUOTE) {
    return skipQuotedIdentifier(text, at + 1)
  }
  if (code === DOLLAR) {
    return skipParameter(text, at, isCut)
  }
  if (code === SLASH) {
    return skipSlash(text, at, isAfterParameter, isCut)
  }
  return opensConstant(text, at, code) ? CONSTANT : at + 1
}

/**
 * Decides whether an operation text may carry a constant.
 *
 * The text is read once, from left to right. White space, identifiers, key words, quoted
 * identifiers, parameter symbols (`$1`), the exact list marker (the constant `LIST_MARKER`) after a
 * parameter symbol and punctuation are accepted. Any string, any number (a type modifier such as
 * `varchar(255)` included, since it is spelled like a function-style cast), any dollar quote and
 * any other comment is a constant. A cut text is also a constant when it ends in a `$`, in a
 * parameter symbol or inside the list marker. The function answers `true` at the first constant
 * and `false` at the end of the text; the empty text is `false`.
 *
 * @param text - The operation text the adapter is about to return.
 * @param isCut - Whether the server cut the text, so its last construct may be incomplete.
 * @returns `true` when the text may carry a constant, `false` only when it carries none.
 */
export function hasPostgresConstant(text: string, isCut: boolean): boolean {
  let at = 0
  let isAfterParameter = false
  while (at !== text.length) {
    const code = text.charCodeAt(at)
    const next = isWhiteSpace(code) ? at + 1 : readConstruct(text, at, isAfterParameter, isCut)
    if (next === CONSTANT) {
      return true
    }
    isAfterParameter = code === DOLLAR || (isAfterParameter && isWhiteSpace(code))
    at = next
  }
  return false
}

/** The words a text may begin with before the word that says which role it names. */
const SESSION_SCOPE_WORDS = Object.freeze(['session', 'local'])

/** The statements that name a role whatever follows their first word. */
const ROLE_STATEMENT_WORDS = Object.freeze(['grant', 'revoke'])

/** The objects whose `ALTER`, `CREATE` and `DROP` name a role. */
const ROLE_OBJECT_WORDS = Object.freeze(['role', 'user', 'group'])

/** The statements made of two fixed words that name a role. */
const ROLE_STATEMENT_PAIRS = Object.freeze(['reassign owned', 'drop owned', 'alter default'])

/**
 * Reads the first words of a text, lower-cased, white space aside.
 *
 * The scan stops at the first construct that is not a plain word, so a quoted identifier, a
 * parameter symbol or any punctuation ends the list.
 *
 * @param text - The text.
 * @param count - The most words to read.
 * @returns The words read, at most `count`.
 */
function leadingWords(text: string, count: number): string[] {
  const words: string[] = []
  let at = 0
  // Stryker disable next-line EqualityOperator: one word more than `count` is read and never used, since the caller indexes the first four.
  while (words.length < count) {
    while (isWhiteSpace(text.charCodeAt(at))) {
      at += 1
    }
    // Stryker disable next-line ConditionalExpression,BlockStatement: a non-letter token left in the list holds a slot no keyword can match, and every rule reads fixed slots, so stopping there changes the list and not the answer.
    if (!isLetter(text.charCodeAt(at))) {
      break
    }
    const end = skipIdentifier(text, at + 1)
    words.push(text.slice(at, end).toLowerCase())
    at = end
  }
  return words
}

/**
 * Decides whether a text is a statement that names a role.
 *
 * `SET ROLE`, `SET SESSION AUTHORIZATION`, `ALTER|CREATE|DROP ROLE|USER|GROUP` (so `ALTER ROLE ...
 * SET` too), `GRANT`, `REVOKE`, `REASSIGN OWNED`, `DROP OWNED` and `ALTER DEFAULT PRIVILEGES` each
 * put a role name in the text, and a role name says who may do what. Such a text is withheld
 * whether or not it holds a constant. The check reads the first words only, in time bounded by
 * their number, and keeps no state.
 *
 * @param text - The operation text the adapter is about to return.
 * @returns `true` when the text begins with one of those statements.
 */
export function namesPostgresRole(text: string): boolean {
  const [first, ...rest] = leadingWords(text, 4)
  if (first === undefined) {
    return false
  }
  if (ROLE_STATEMENT_WORDS.includes(first)) {
    return true
  }
  const [second] = rest
  if (first === 'set' || first === 'reset') {
    const [target, after] =
      second !== undefined && SESSION_SCOPE_WORDS.includes(second) ? rest.slice(1) : rest
    return (
      target === 'role' ||
      target === 'authorization' ||
      (target === 'session' && after === 'authorization')
    )
  }
  if (second === undefined) {
    return false
  }
  if (first === 'alter' || first === 'create' || first === 'drop') {
    return ROLE_OBJECT_WORDS.includes(second) || ROLE_STATEMENT_PAIRS.includes(`${first} ${second}`)
  }
  return ROLE_STATEMENT_PAIRS.includes(`${first} ${second}`)
}
