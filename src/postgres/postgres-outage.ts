/**
 * The PostgreSQL outage classifier.
 *
 * Layer: driver integration. {@link classifyPostgresError} is what the adapter returns from
 * `classifyError`: it maps one error value to a member of the closed set of outage reasons, using
 * Node's socket codes, PostgreSQL's SQLSTATE codes and the driver's exact messages. Codes and
 * messages are matched by equality in lookup tables, never by substring or pattern, so an
 * application error that merely quotes a driver message is not an outage. The one value matched by
 * class is the adapter's own ping timeout, which the driver never produces.
 */
import {
  CLIENT_CLOSED_MESSAGE,
  CLIENT_CONNECT_TIMEOUT_MESSAGE,
  CLIENT_NOT_QUERYABLE_MESSAGE,
  CONNECTION_TERMINATED_MESSAGE,
  CONNECTION_TERMINATED_UNEXPECTEDLY_MESSAGE,
  CONNECTION_TIMEOUT_TERMINATED_MESSAGE,
  POOL_CONNECT_TIMEOUT_MESSAGE,
  POOL_ENDED_MESSAGE
} from './driver-messages'
import { PostgresPingTimeoutError } from './postgres-ping'

import type { DatabaseOutageReason } from '@bymax-one/nest-database'

/** A lookup table from an exact string to the reason it stands for. */
type ReasonTable = ReadonlyMap<string, DatabaseOutageReason>

/**
 * Node's socket error codes.
 *
 * `ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH`, `ENOTFOUND` and `EAI_AGAIN` mean the server could
 * not be reached at all; `ETIMEDOUT` means connecting took too long; `ECONNRESET` and `EPIPE` mean
 * an established connection was cut.
 */
const SOCKET_CODE_REASONS: ReasonTable = new Map<string, DatabaseOutageReason>([
  ['ECONNREFUSED', 'unreachable'],
  ['EHOSTUNREACH', 'unreachable'],
  ['ENETUNREACH', 'unreachable'],
  ['ENOTFOUND', 'unreachable'],
  ['EAI_AGAIN', 'unreachable'],
  ['ETIMEDOUT', 'timeout'],
  ['ECONNRESET', 'connection_lost'],
  ['EPIPE', 'connection_lost']
])

/**
 * PostgreSQL's SQLSTATE codes that describe the connection or the server rather than the request.
 *
 * Class `08` (connection exception) lists only its members that mean a connection was lost; `57P01`
 * (admin_shutdown), `57P02` (crash_shutdown) and `57P03` (cannot_connect_now) mean the server is
 * going away or not yet ready; `53300` (too_many_connections) means no slot was free; `25006`
 * (read_only_sql_transaction) means a write reached a server that accepts reads only, as during a
 * failover; `28000` and `28P01` mean the credentials were refused and `3D000` that the database
 * does not exist.
 */
const SQLSTATE_REASONS: ReasonTable = new Map<string, DatabaseOutageReason>([
  ['08000', 'connection_lost'],
  ['08001', 'connection_lost'],
  ['08003', 'connection_lost'],
  ['08004', 'connection_lost'],
  ['08006', 'connection_lost'],
  ['08007', 'connection_lost'],
  ['08P01', 'connection_lost'],
  ['57P01', 'server_unavailable'],
  ['57P02', 'server_unavailable'],
  ['57P03', 'server_unavailable'],
  ['53300', 'too_many_connections'],
  ['25006', 'read_only'],
  ['28000', 'authentication_failed'],
  ['28P01', 'authentication_failed'],
  ['3D000', 'store_not_found']
])

/**
 * The driver's own messages, which carry no code. Each key is the whole text of a message: a
 * message that merely contains one is not a match.
 */
const MESSAGE_REASONS: ReasonTable = new Map<string, DatabaseOutageReason>([
  [CONNECTION_TIMEOUT_TERMINATED_MESSAGE, 'timeout'],
  [CLIENT_CONNECT_TIMEOUT_MESSAGE, 'timeout'],
  [POOL_CONNECT_TIMEOUT_MESSAGE, 'pool_exhausted'],
  [CONNECTION_TERMINATED_UNEXPECTEDLY_MESSAGE, 'connection_lost'],
  [CONNECTION_TERMINATED_MESSAGE, 'connection_lost'],
  [CLIENT_NOT_QUERYABLE_MESSAGE, 'connection_lost'],
  [POOL_ENDED_MESSAGE, 'closed'],
  [CLIENT_CLOSED_MESSAGE, 'closed']
])

/**
 * Looks a value up in a table, accepting only a string.
 *
 * @param table - The lookup table.
 * @param value - The value read from the error.
 * @returns The reason, or `undefined` when the value is not a string or is not in the table.
 */
function lookup(table: ReasonTable, value: unknown): DatabaseOutageReason | undefined {
  return typeof value === 'string' ? table.get(value) : undefined
}

/**
 * Classifies one error value as an outage reason.
 *
 * Only the value itself is examined: walking `cause` is the core's job. The adapter's own ping
 * timeout is `timeout`. Otherwise the `code` is consulted first (Node's socket codes, then
 * SQLSTATE), then the `message`; a value that is not an object,
 * a `Proxy` whose traps throw and an object with a throwing getter all yield `null`, so the
 * function never throws.
 *
 * `28000` and `28P01` (authentication) and `3D000` (no such database) are classified as
 * `authentication_failed` and `store_not_found`: the server's message names the user or the
 * database, and as a bare driver error it would reach a response. They surface as the typed
 * `database.unavailable` with the closed reason, the driver's error only on `cause`.
 *
 * Deliberately not classified, so a real defect is still a defect: `57014` (query_canceled: a
 * statement timeout is the caller's slow work), `42501` (insufficient privilege), `53100` and
 * `53200` (disk full and out of memory: real incidents that a retry does not cure and that
 * "unavailable" would hide), a class `08` code that is not listed, and anything unrecognised.
 *
 * @param error - The value to classify.
 * @returns The outage reason, or `null` when the error is not a recognised outage.
 */
export function classifyPostgresError(error: unknown): DatabaseOutageReason | null {
  if (typeof error !== 'object' || error === null) {
    return null
  }
  try {
    if (error instanceof PostgresPingTimeoutError) {
      return 'timeout'
    }
    const code: unknown = Reflect.get(error, 'code')
    const message: unknown = Reflect.get(error, 'message')
    return (
      lookup(SOCKET_CODE_REASONS, code) ??
      lookup(SQLSTATE_REASONS, code) ??
      lookup(MESSAGE_REASONS, message) ??
      null
    )
  } catch {
    return null
  }
}
