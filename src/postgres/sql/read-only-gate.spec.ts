/**
 * Audit of the statement constants against the read-only gate.
 *
 * Layer: unit.
 * Goal: every statement constant of `src/postgres/sql/` passes every rule of the read-only gate
 * with its `{schema}` placeholder in place, and the gate's closed list of literals is exactly the
 * set of literals the statements use: a literal added without a statement that needs it, or dropped
 * while one still does, fails here.
 * Mocks: none. The constants are imported, so the audit follows them under the mutation runner,
 * which rewrites the source files it mutates.
 */
import {
  ALLOWED_LITERALS,
  checkStatement,
  splitStatement
} from '../../../scripts/check-admin-readonly.mjs'
import * as admin from './admin-access.sql'
import * as datasets from './datasets.sql'
import * as ping from './ping.sql'
import * as envelope from './read-envelope.sql'
import * as sections from './sections.sql'
import * as serverVersion from './server-version.sql'
import * as sessions from './sessions.sql'
import * as slowOperations from './slow-operations.sql'
import * as storeSize from './store-size.sql'

/**
 * Collects the string constants a statement module exports.
 *
 * @param module - The module's namespace.
 * @returns One `[name, text]` pair per exported string.
 */
function statementsOf(module: Record<string, unknown>): [string, string][] {
  return Object.entries(module).flatMap(([name, value]) =>
    typeof value === 'string' ? [[name, value]] : []
  )
}

/** Every statement constant of the directory. */
const STATEMENTS: [string, string][] = [
  admin,
  datasets,
  envelope,
  ping,
  sections,
  serverVersion,
  sessions,
  slowOperations,
  storeSize
].flatMap(statementsOf)

describe('the statement constants against the read-only gate', () => {
  it('finds every statement of §11', () => {
    // Scenario: the audit sees the whole set; a statement module left out of it would be unchecked.
    const names = STATEMENTS.map(([name]) => name)

    expect(names).toEqual(expect.arrayContaining(['SLOW_OPERATIONS_BY_CALLS', 'SERVER_VERSION']))
    expect(STATEMENTS.length).toBeGreaterThanOrEqual(24)
  })

  it.each(STATEMENTS)('passes every rule: statement %#', (_name, text) => {
    // Scenario: the statement begins with an allowed word, holds no denied word or function, only
    // listed literals and, when it carries the placeholder, is checked with it in place.
    expect(checkStatement(text)).toEqual([])
  })

  it('uses every literal of the closed list, and no other', () => {
    // Scenario: the literals the statements hold are exactly the gate's list.
    const used = new Set(
      STATEMENTS.flatMap(([, text]) => (splitStatement(text) as { literals: string[] }).literals)
    )

    expect([...used].sort()).toEqual([...ALLOWED_LITERALS].sort())
  })

  it.each([
    ['pg_stat_statements', 'SLOW_OPERATION_SOURCE'],
    ['server_version', 'SERVER_VERSION'],
    ['server_version', 'SECTION_SERVER'],
    ['server_version_num', 'SECTION_SERVER']
  ])('refuses the literal %s of %s once it is off the list', (literal, name) => {
    // Scenario: the statement needs its literal; without it on the list the gate refuses it.
    const text = STATEMENTS.find(([constant]) => constant === name)?.[1] ?? ''
    const withoutIt = ALLOWED_LITERALS.filter((allowed: string) => allowed !== literal)

    expect(checkStatement(text, withoutIt)).toEqual([{ rule: 'literal', detail: literal }])
  })
})
