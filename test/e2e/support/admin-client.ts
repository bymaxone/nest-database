/**
 * A superuser `pg.Client` for the end-to-end suites' own server setup.
 *
 * Roles, tables, terminations and inspection of the server go through this client, never through the
 * library under test: a defect of the library must not be able to hide a defect of the setup, nor
 * the other way round. Each helper opens one connection, runs and closes it, also when the work
 * throws.
 */
import { Client } from 'pg'

import type { QueryResult, QueryResultRow } from 'pg'

/** Where a server listens and the superuser that may configure it. */
export interface SetupTarget {
  /** The host the server answers on. */
  readonly host: string
  /** The port the server answers on. */
  readonly port: number
  /** The database to connect to. */
  readonly database: string
  /** The superuser's credentials. */
  readonly superuser: { readonly user: string; readonly password: string }
}

/**
 * Runs a function with a connected superuser client and closes the client afterwards.
 *
 * @param target - The server to connect to.
 * @param run - Receives the connected client.
 * @returns What `run` returns.
 */
export async function withSuperuserClient<T>(
  target: SetupTarget,
  run: (client: Client) => Promise<T>
): Promise<T> {
  const client = new Client({
    host: target.host,
    port: target.port,
    database: target.database,
    user: target.superuser.user,
    password: target.superuser.password,
    application_name: 'e2e-setup'
  })
  await client.connect()
  try {
    return await run(client)
  } finally {
    await client.end()
  }
}

/**
 * Runs one setup statement as the superuser.
 *
 * @param target - The server to connect to.
 * @param text - The statement text; a test's own constant.
 * @param values - Bind values, when the statement takes any.
 * @returns The driver's result.
 */
export async function runSetup<R extends QueryResultRow = QueryResultRow>(
  target: SetupTarget,
  text: string,
  values?: readonly unknown[]
): Promise<QueryResult<R>> {
  return withSuperuserClient(target, (client) => client.query<R>(text, values ? [...values] : []))
}
