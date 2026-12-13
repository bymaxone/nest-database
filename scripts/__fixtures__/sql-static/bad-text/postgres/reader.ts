/** The part of a driver client the fixture calls. */
interface Queryable {
  query(text: unknown, values?: unknown[]): Promise<unknown>
}

import { STORE_SIZE } from './sql/statements'

/** One call per way of failing. */
export async function run(
  client: Queryable,
  text: string,
  options: { text: string },
  ...args: string[]
): Promise<void> {
  await client.query(`SELECT ${text}`) // violation: template-substitution
  await client.query('SELECT ' + text) // violation: concatenation
  await client.query(text) // violation: not-module-constant
  await client.query(options.text) // violation: property-access
  const local = STORE_SIZE
  await client.query(local) // violation: not-module-constant
  await client.query({ text: STORE_SIZE, values: [] }) // violation: config-object
  await client.query(...args) // violation: spread-argument
  await client.query('SELECT 1') // violation: not-constant
  await client.query() // violation: not-constant
  await client.query(String(text)) // violation: not-constant
  await client.query(text ?? STORE_SIZE) // violation: not-constant
  await client['query'](text) // violation: not-module-constant
  await client.query(STORE_SIZE) // accepted
}
