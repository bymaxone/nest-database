/**
 * The slow-operation read.
 *
 * Layer: PostgreSQL adapter. {@link readSlowOperations} runs the three steps of §11.5 inside one
 * read envelope on the admin pool: it finds the schema of `pg_stat_statements`, ranks this
 * database's statements and counts the entries the extension hides from the role, then reads
 * since when the extension counts. Every text passes the rules of §13.4 that the adapter applies,
 * in order: the server's own withholding, the absence of a text, and the constant check.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { parseExactInteger, parseExactIntegerOrNull } from '../postgres-numbers'
import { hasPostgresConstant } from '../postgres-text-check'
import { runInReadEnvelope } from '../read-envelope'
import { POSTGRES_REMEDY_CODES } from '../remedy-codes'
import {
  completeWithSchema,
  SLOW_OPERATION_SOURCE,
  SLOW_OPERATION_STATEMENTS,
  SLOW_OPERATIONS_INFO
} from '../sql/slow-operations.sql'
import { onlyRow } from './read-outcome'
import { refusalOf } from './slow-operation-source.read'

import type { SourceRow } from './slow-operation-source.read'
import type { AdminReadOutcome, DatabaseReadContext, SlowOperation } from '@bymax-one/nest-database'
import type {
  OperationTextWithheldReason,
  RawSlowOperations,
  SlowOperationSortKey
} from '@bymax-one/nest-database/shared'
import type { Pool, PoolClient } from 'pg'

/** What the extension shows in place of the text of an entry it withholds from the account. */
const SERVER_WITHHELD_TEXT = '<insufficient privilege>'

/** The columns of step 2. */
interface OperationRow {
  readonly hidden_entries: string
  readonly id: string | null
  readonly text: string | null
  readonly calls: string | null
  readonly total_time_ms: unknown
  readonly mean_time_ms: unknown
  readonly records: string | null
}

/** The columns of step 3. */
interface InfoRow {
  readonly since: unknown
  readonly evictions: string | null
}

/** What the service validated before calling the read. */
export interface SlowOperationReadParams {
  /** How many operations the caller asked for; the statement returns one more. */
  readonly limit: number
  /** Which statement ranks the operations. */
  readonly sortBy: SlowOperationSortKey
  /** The fewest executions an operation needs to be ranked. */
  readonly minCalls: number
  /** The text cap, in UTF-16 units; the statement asks the server for one more character. */
  readonly textMaxLength: number
}

/** The three members of an operation that depend on its text. */
type TextFields = Pick<SlowOperation, 'text' | 'isTextTruncated' | 'textWithheldReason'>

/**
 * Builds the fields of an operation whose text is not returned.
 *
 * @param reason - Why the text is withheld.
 * @returns `text` `null`, `isTextTruncated` `false` and the reason.
 */
function withheld(reason: OperationTextWithheldReason): TextFields {
  return { text: null, isTextTruncated: false, textWithheldReason: reason }
}

/**
 * Cuts a text to a cap in UTF-16 units without splitting a surrogate pair.
 *
 * The server's `left` counts characters and the cap counts units, so a text that holds astral
 * characters can still be longer than the cap; a cut that would end inside a pair drops the pair.
 *
 * @param text - The text the server returned.
 * @param maxLength - The cap, in UTF-16 units.
 * @returns The text cut to the cap.
 */
function cutAtUnits(text: string, maxLength: number): string {
  const lastUnit = text.charCodeAt(maxLength - 1)
  const isInsidePair = lastUnit >= 0xd800 && lastUnit <= 0xdbff
  return text.slice(0, isInsidePair ? maxLength - 1 : maxLength)
}

/**
 * Applies the text rules of §13.4 that the adapter owns, in order; the first that withholds
 * decides.
 *
 * 1. The server showed the identifier and withheld the text: `server_withheld`.
 * 2. The source holds no text: `not_recorded`.
 * 3. The text, cut at the cap, is not proved free of constants: `possible_literal`.
 *
 * @param raw - The `text` column: at most `maxLength + 1` characters.
 * @param maxLength - The cap, in UTF-16 units.
 * @returns The text and why it is withheld, if it is.
 */
function applyTextRules(raw: string | null, maxLength: number): TextFields {
  if (raw === null) {
    return withheld('not_recorded')
  }
  const isCut = raw.length > maxLength
  // A marker the server cut at the cap is still the marker, whatever the cap.
  if (raw === SERVER_WITHHELD_TEXT || (isCut && SERVER_WITHHELD_TEXT.startsWith(raw))) {
    return withheld('server_withheld')
  }
  const text = isCut ? cutAtUnits(raw, maxLength) : raw
  if (hasPostgresConstant(text, isCut)) {
    return withheld('possible_literal')
  }
  return { text, isTextTruncated: isCut, textWithheldReason: null }
}

/**
 * Reads a figure the server computes in double precision.
 *
 * @param value - The column's value.
 * @returns The number.
 * @throws DatabaseException `database.admin_read_failed` when it is not a finite number.
 */
function parseDouble(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  }
  return value
}

/**
 * Maps a ranked row of step 2 onto the neutral operation.
 *
 * @param row - A row with an `id`.
 * @param id - The row's `id`, already known not to be `null`.
 * @param textMaxLength - The text cap, in UTF-16 units.
 * @returns The operation; a withheld text keeps every figure.
 */
function toOperation(row: OperationRow, id: string, textMaxLength: number): SlowOperation {
  return {
    id,
    ...applyTextRules(row.text, textMaxLength),
    calls: parseExactInteger(row.calls),
    totalTimeMs: parseDouble(row.total_time_ms),
    meanTimeMs: parseDouble(row.mean_time_ms),
    records: parseExactIntegerOrNull(row.records),
    target: null
  }
}

/**
 * Turns the `since` column into an ISO 8601 string.
 *
 * @param value - The column: the driver parses `timestamptz` to a `Date`.
 * @returns The ISO string, or `null` when the server reported none.
 * @throws DatabaseException `database.admin_read_failed` for any other value.
 */
function toIsoOrNull(value: unknown): string | null {
  if (value === null) {
    return null
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  }
  return value.toISOString()
}

/**
 * Runs the three steps of §11.5 on a connection inside a read envelope.
 *
 * @param client - A connection of the admin pool inside the envelope.
 * @param params - The validated parameters.
 * @returns The outcome; `not_available` when the extension is absent or the account sees none of
 * the entries.
 */
async function rank(
  client: PoolClient,
  params: SlowOperationReadParams
): Promise<AdminReadOutcome<RawSlowOperations>> {
  const [source] = (await client.query<SourceRow>(SLOW_OPERATION_SOURCE)).rows
  if (source === undefined) {
    return {
      status: 'not_available',
      reason: 'source_not_installed',
      remedy: POSTGRES_REMEDY_CODES.CREATE_EXTENSION
    }
  }
  const { rows } = await client.query<OperationRow>(
    completeWithSchema(SLOW_OPERATION_STATEMENTS[params.sortBy], source.quoted_schema),
    [params.limit + 1, params.minCalls, params.textMaxLength + 1]
  )
  const hiddenEntries = parseExactInteger(onlyRow(rows).hidden_entries)
  const items = rows.flatMap((row) =>
    row.id === null ? [] : [toOperation(row, row.id, params.textMaxLength)]
  )
  if (items.length === 0 && hiddenEntries > 0) {
    return {
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: POSTGRES_REMEDY_CODES.GRANT_PG_MONITOR
    }
  }
  const { rows: infoRows } = await client.query<InfoRow>(
    completeWithSchema(SLOW_OPERATIONS_INFO, source.quoted_schema)
  )
  const [info] = infoRows
  return {
    status: 'ok',
    data: {
      items,
      since: toIsoOrNull(info?.since ?? null),
      evictions: parseExactIntegerOrNull(info?.evictions ?? null),
      hasHiddenOperations: hiddenEntries > 0
    }
  }
}

/**
 * Reads the slowest statements of the database the admin pool addresses.
 *
 * Returns at most `limit + 1` items; the service drops the extra one. A row with no `id` is the
 * count of hidden entries and yields no item. The extension's own refusals (`55000`, `42501`) are
 * mapped after the envelope rolled back.
 *
 * @param pool - The admin pool.
 * @param params - The validated parameters; the sort key selects a constant statement.
 * @param context - The read's time limit and abort signal.
 * @returns `ok` with the ranking; `not_available` with the reason and the remedy of §17.4 when
 * the extension is absent, not loaded, not readable, or hides every entry from the account.
 * @throws DatabaseException `database.admin_read_failed` for a figure that is not exact or a
 * schema of an unexpected shape; `database.read_timeout` or `database.admin_busy` as the read
 * envelope states; the original error for any other failure.
 */
export async function readSlowOperations(
  pool: Pool,
  params: SlowOperationReadParams,
  context: DatabaseReadContext
): Promise<AdminReadOutcome<RawSlowOperations>> {
  try {
    return await runInReadEnvelope(pool, context, (client) => rank(client, params))
  } catch (error) {
    const refusal = refusalOf(error)
    if (refusal === null) {
      throw error
    }
    return { status: 'not_available', reason: refusal.reason, remedy: refusal.remedy }
  }
}
