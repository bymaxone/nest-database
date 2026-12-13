/**
 * The ping of the PostgreSQL adapter.
 *
 * Layer: driver integration. {@link pingPool} checks one client out of the application pool, sends
 * the ping statement on it and gives it back, all within the read's time limit and the caller's
 * abort. A client the ping cannot vouch for, because it failed, because the wait ended first or
 * because it arrived after the wait ended, is destroyed instead of returned, so an unanswered ping
 * never keeps a connection of the application pool. `pg` is imported as a type only.
 */
import { giveBackClient, holdClient } from './held-client'
import { afterDelay, onAbort, waitFor } from './interrupters'
import { PING } from './sql/ping.sql'

import type { DatabaseReadContext } from '@bymax-one/nest-database'
import type { Pool, PoolClient } from 'pg'

/**
 * The error a ping rejects with when its time limit passes or the caller aborts first.
 *
 * It is the adapter's own: the driver reports neither case, and the classifier maps this class to
 * the outage reason `timeout`. Its message is fixed and carries nothing of the connection.
 */
export class PostgresPingTimeoutError extends Error {
  constructor() {
    super('The ping did not complete within its time limit.')
    this.name = 'PostgresPingTimeoutError'
  }
}

/** The state a ping shares with the wait that may abandon it. */
interface Ticket {
  /** The client the ping holds, until it is given back. */
  client: PoolClient | undefined
  /** True once the wait ended without the ping. */
  isAbandoned: boolean
}

/**
 * Gives back the client a ping holds, once.
 *
 * @param ticket - The state of the ping.
 * @param shouldDestroy - True to destroy the client instead of returning it to the pool.
 */
function giveBack(ticket: Ticket, shouldDestroy: boolean): void {
  const { client } = ticket
  ticket.client = undefined
  if (client !== undefined) {
    giveBackClient(client, shouldDestroy)
  }
}

/**
 * Checks a client out, sends the ping and gives the client back.
 *
 * @param pool - The application pool.
 * @param ticket - The state shared with the wait.
 * @throws The driver's error when the connection or the statement failed; the client is then
 *   destroyed.
 */
async function roundTrip(pool: Pool, ticket: Ticket): Promise<void> {
  const client = await pool.connect()
  if (ticket.isAbandoned) {
    client.release(true)
    return
  }
  ticket.client = client
  holdClient(client)
  try {
    await client.query(PING)
  } catch (error) {
    giveBack(ticket, true)
    throw error
  }
  giveBack(ticket, false)
}

/**
 * Pings the application pool.
 *
 * @param pool - The application pool.
 * @param context - The time limit of the ping and the caller's abort.
 * @returns Resolves when the server answered in time.
 * @throws PostgresPingTimeoutError when the time limit passed or the caller aborted, before or
 *   during the ping; the driver's own error when connecting or the statement failed.
 */
export async function pingPool(pool: Pool, context: DatabaseReadContext): Promise<void> {
  if (context.signal.aborted) {
    throw new PostgresPingTimeoutError()
  }
  const ticket: Ticket = { client: undefined, isAbandoned: false }
  const abort = onAbort(context.signal)
  try {
    const outcome = await waitFor(
      roundTrip(pool, ticket),
      afterDelay(context.timeoutMs, () => undefined),
      abort
    )
    if (outcome.isInterrupted) {
      ticket.isAbandoned = true
      giveBack(ticket, true)
      throw new PostgresPingTimeoutError()
    }
  } finally {
    abort.dispose()
  }
}
