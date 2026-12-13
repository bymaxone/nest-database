/**
 * The session read.
 *
 * Layer: PostgreSQL adapter. {@link readSessions} runs the statements of §11.4 on one connection
 * of the admin pool inside one read envelope and returns the sessions by neutral state, the
 * server's ceiling, the sessions waiting on a lock and, when asked, the raw client addresses.
 */
import { SESSION_STATES } from '@bymax-one/nest-database/shared'

import { parseExactInteger, parseExactIntegerOrNull } from '../postgres-numbers'
import { runInReadEnvelope } from '../read-envelope'
import { SESSION_LIMIT, SESSIONS_BY_CLIENT, SESSIONS_BY_STATE } from '../sql/sessions.sql'
import { onlyRow, toOutcome } from './read-outcome'

import type { AdminReadOutcome, DatabaseReadContext } from '@bymax-one/nest-database'
import type { RawSessions, SessionState } from '@bymax-one/nest-database/shared'
import type { Pool } from 'pg'

/** The columns of the by-state statement. */
interface StateRow {
  readonly state: string | null
  readonly sessions: string
  readonly waiting_on_lock: string
}

/** The column of the ceiling statement. */
interface LimitRow {
  readonly session_limit: string | null
}

/** The columns of the by-client statement. */
interface ClientRow {
  readonly address: string
  readonly sessions: string
}

/** What the service asks of the read. */
export interface SessionReadParams {
  /** Most distinct client addresses to return, before the extra one; `0` skips the statement. */
  readonly clientAddressLimit: number
}

/**
 * The neutral state of each value `pg_stat_activity.state` is documented to take.
 *
 * Looked up by exact text in a map, never by a property of an object, so no server value can
 * reach a prototype member. `starting` and any value not listed map to `other`.
 */
const NEUTRAL_STATES: ReadonlyMap<string, SessionState> = new Map<string, SessionState>([
  ['active', 'active'],
  ['fastpath function call', 'active'],
  ['idle', 'idle'],
  ['idle in transaction', 'idle_in_transaction'],
  ['idle in transaction (aborted)', 'idle_in_transaction'],
  ['disabled', 'unknown']
])

/**
 * Maps the server's `state` to a neutral one.
 *
 * A value added by a future server version maps to `other`, so the mapping does not depend on the
 * server version. `NULL` is what the server shows for a row the role may not inspect, and maps to
 * `unknown`.
 *
 * @param state - The `state` column of one row.
 * @returns The neutral state.
 */
export function toSessionState(state: string | null): SessionState {
  return state === null ? 'unknown' : (NEUTRAL_STATES.get(state) ?? 'other')
}

/**
 * Sums the by-state rows into one count per neutral state, every state present, zero included.
 *
 * @param rows - The rows of the by-state statement.
 * @returns One entry per member of `SESSION_STATES`, in that order.
 */
function countByState(rows: readonly StateRow[]): RawSessions['byState'] {
  const counts = new Map<SessionState, number>(SESSION_STATES.map((state) => [state, 0]))
  for (const row of rows) {
    const state = toSessionState(row.state)
    counts.set(state, (counts.get(state) ?? 0) + parseExactInteger(row.sessions))
  }
  return SESSION_STATES.map((state) => ({ state, count: counts.get(state) ?? 0 }))
}

/**
 * Sums a column of exact figures.
 *
 * @param texts - The column cast to `text`, one entry per row.
 * @returns The sum; `0` for no row, which here is a count of nothing and not an unreported figure.
 */
function sumOf(texts: readonly string[]): number {
  return texts.reduce((sum, text) => sum + parseExactInteger(text), 0)
}

/**
 * Maps the by-client rows, in the server's order, leaving every address raw.
 *
 * @param rows - The rows of the by-client statement.
 * @returns One entry per row.
 */
function toClientCounts(rows: readonly ClientRow[]): readonly { address: string; count: number }[] {
  return rows.map((row) => ({ address: row.address, count: parseExactInteger(row.sessions) }))
}

/**
 * Reads the sessions of the database the admin pool addresses.
 *
 * The by-state and ceiling statements always run; the by-client statement runs only when
 * `clientAddressLimit` is above `0`, with `clientAddressLimit + 1` as its bind value, and its
 * addresses stay raw. A row the role may not inspect is counted under `unknown` and in `total`.
 *
 * @param pool - The admin pool.
 * @param params - The most raw client addresses to take; `0` skips the by-client statement.
 * @param context - The read's time limit and abort signal.
 * @returns `ok` with the sessions; `not_available` / `insufficient_privilege` on SQLSTATE `42501`.
 * @throws DatabaseException `database.admin_read_failed` when a count is not an exact integer;
 * `database.read_timeout`, `database.admin_busy` or the original error as the read envelope
 * states.
 */
export function readSessions(
  pool: Pool,
  params: SessionReadParams,
  context: DatabaseReadContext
): Promise<AdminReadOutcome<RawSessions>> {
  return toOutcome(() =>
    runInReadEnvelope(pool, context, async (client): Promise<RawSessions> => {
      const states = (await client.query<StateRow>(SESSIONS_BY_STATE)).rows
      const ceiling = onlyRow((await client.query<LimitRow>(SESSION_LIMIT)).rows)
      const byClient =
        params.clientAddressLimit > 0
          ? toClientCounts(
              (await client.query<ClientRow>(SESSIONS_BY_CLIENT, [params.clientAddressLimit + 1]))
                .rows
            )
          : null
      return {
        total: sumOf(states.map((row) => row.sessions)),
        limit: parseExactIntegerOrNull(ceiling.session_limit),
        byState: countByState(states),
        waitingOnLock: sumOf(states.map((row) => row.waiting_on_lock)),
        byClient
      }
    })
  )
}
