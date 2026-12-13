/**
 * Every statement text the PostgreSQL adapter can send.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). The texts
 * are read from the exports of `src/postgres/sql/`, so a statement added there is part of the set
 * without an edit here; the statements that carry the extension's schema are listed as they go out,
 * completed with the schema the `pg` double reports.
 */
import * as adminAccess from '../../src/postgres/sql/admin-access.sql'
import * as datasets from '../../src/postgres/sql/datasets.sql'
import * as ping from '../../src/postgres/sql/ping.sql'
import * as readEnvelope from '../../src/postgres/sql/read-envelope.sql'
import * as sections from '../../src/postgres/sql/sections.sql'
import * as serverVersion from '../../src/postgres/sql/server-version.sql'
import * as sessions from '../../src/postgres/sql/sessions.sql'
import * as slowOperations from '../../src/postgres/sql/slow-operations.sql'
import * as storeSize from '../../src/postgres/sql/store-size.sql'

/** The schema the extension is installed in, as the server's `quote_ident` returns it. */
export const EXTENSION_SCHEMA = 'public'

/** The placeholder of the extension's schema in a statement. */
const SCHEMA_PLACEHOLDER = '{schema}'

/**
 * Collects the strings an exported value holds: itself, or the members of a frozen map.
 *
 * @param value - An export of a statement module.
 * @returns The statement texts.
 */
function textsOf(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value]
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).filter((member): member is string => typeof member === 'string')
  }
  return []
}

/** Every statement constant of `src/postgres/sql/`, as written, without repeats. */
export const RAW_STATEMENTS: readonly string[] = [
  ...new Set(
    [
      adminAccess,
      datasets,
      ping,
      readEnvelope,
      sections,
      serverVersion,
      sessions,
      slowOperations,
      storeSize
    ].flatMap((module) => Object.values(module).flatMap(textsOf))
  )
]

/** Every text the adapter can send: the constants, and the ones with the schema completed. */
export const SENDABLE_STATEMENTS: ReadonlySet<string> = new Set(
  RAW_STATEMENTS.flatMap((text) =>
    text.includes(SCHEMA_PLACEHOLDER)
      ? [text, slowOperations.completeWithSchema(text, EXTENSION_SCHEMA)]
      : [text]
  )
)
