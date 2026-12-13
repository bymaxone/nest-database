/** The part of a driver client the fixture calls. */
interface Queryable {
  query(text: unknown, values?: unknown[]): Promise<unknown>
}

import { completeSchema as complete } from './sql/complete'
import { SLOW, SLOW_BY_KEY } from './sql/statements'

declare function other(text: string, schema: string): string

/** Calls of the audited completion, accepted and not. */
export async function run(
  client: Queryable,
  text: string,
  schema: string,
  key: 'calls'
): Promise<void> {
  await client.query(complete(SLOW, schema)) // accepted
  await client.query(complete(SLOW_BY_KEY[key], schema)) // accepted
  await client.query(complete(text, schema)) // violation: not-module-constant
  await client.query(complete(`SELECT ${text}`, schema)) // violation: not-constant
  await client.query(complete()) // violation: not-constant
  await client.query(other(SLOW, schema)) // violation: not-constant
}

/** A local function that shares the completion's name is not the audited one. */
export async function shadowed(client: Queryable, schema: string): Promise<void> {
  function completeSchema(text: string, _schema: string): string {
    return text
  }
  await client.query(completeSchema(SLOW, schema)) // violation: not-constant
}
