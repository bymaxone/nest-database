/** The part of a client the fixture calls. */
interface Queryable {
  query(text: unknown): Promise<unknown>
}

/** A call of a `query` member outside `postgres/`, even with a constant. */
export async function run(client: Queryable): Promise<void> {
  await client.query('SELECT 1') // violation: query-outside-postgres
  await client['query']('SELECT 1') // violation: query-outside-postgres
  const taken = client.query // violation: query-outside-postgres
  void taken
}
