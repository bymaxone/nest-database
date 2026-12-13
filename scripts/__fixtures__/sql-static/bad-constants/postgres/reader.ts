/** The part of a driver client the fixture calls. */
interface Queryable {
  query(text: unknown, values?: unknown[]): Promise<unknown>
}

import { OUTSIDE } from './helpers'
import { CONCATENATED, LEGACY, MUTABLE, NOT_TEXT, SUBSTITUTED, build } from './sql/statements'

const LOCAL = 'SELECT 1'

/** One call per way a constant can be unacceptable. */
export async function run(client: Queryable): Promise<void> {
  await client.query(MUTABLE) // violation: not-module-constant
  await client.query(LEGACY) // violation: not-module-constant
  await client.query(NOT_TEXT) // violation: constant-not-string
  await client.query(SUBSTITUTED) // violation: constant-not-string
  await client.query(CONCATENATED) // violation: constant-not-string
  await client.query(build) // violation: not-module-constant
  await client.query(OUTSIDE) // violation: constant-outside-sql
  await client.query(LOCAL) // violation: constant-outside-sql
}
