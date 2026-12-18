/** The same call in a file whose extension is not `.ts`. */
export async function run(client: { query(text: string): Promise<unknown> }): Promise<void> {
  await client.query('SELECT 1') // violation: query-outside-postgres
}
