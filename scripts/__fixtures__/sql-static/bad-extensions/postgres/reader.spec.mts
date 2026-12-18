/** A spec builds text freely and is not scanned. */
export async function run(
  client: { query(text: string): Promise<unknown> },
  text: string
): Promise<void> {
  await client.query(`SELECT ${text}`)
}
