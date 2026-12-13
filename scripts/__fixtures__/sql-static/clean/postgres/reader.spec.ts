/** The part of a driver client the fixture calls. */
interface Queryable {
  query(text: unknown, values?: unknown[]): Promise<unknown>
}

/** A spec may build text freely: specs are not scanned. */
export async function inSpec(client: Queryable, text: string): Promise<void> {
  await client.query(`SELECT ${text}`)
}
