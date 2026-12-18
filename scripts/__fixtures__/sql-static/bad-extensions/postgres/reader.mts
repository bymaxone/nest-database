/** The part of a driver client the fixture calls. */
interface Queryable {
  query(text: unknown, values?: unknown[]): Promise<unknown>
}

/** Assembles statement text in a file whose extension is not `.ts`. */
export async function run(client: Queryable, text: string): Promise<void> {
  await client.query(`SELECT ${text}`) // violation: template-substitution
}
