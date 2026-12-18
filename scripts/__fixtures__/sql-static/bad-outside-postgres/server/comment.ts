/** The word query in a comment or a string, and a member of another name, are not calls. */
export function run(client: { queries: number }): string {
  // a query is not sent here
  return `query ${String(client.queries)}`
}
