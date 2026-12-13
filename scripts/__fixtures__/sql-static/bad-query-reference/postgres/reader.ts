interface Queryable {
  query: (text: string) => Promise<unknown>
}

/** A `query` member that is not called carries text past the check. */
export function run(client: Queryable): void {
  const bound = client.query.bind(client) // violation: query-reference
  const { query } = client // violation: query-reference
  const { query: renamed } = client // violation: query-reference
  const picked = client['query'] // violation: query-reference
  void [bound, query, renamed, picked] // violation: query-reference
}
