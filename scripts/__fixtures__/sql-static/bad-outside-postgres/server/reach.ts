/** The part of a client the fixture reaches. */
interface Queryable {
  query(text: unknown): Promise<unknown>
  readonly name: string
}

/** Reaches a `query` member without writing `.query`, outside `postgres/`. */
export function reach(client: Queryable, key: string, other: Record<string, unknown>): void {
  const { query } = client // violation: query-outside-postgres
  const { query: renamed } = client // violation: query-outside-postgres
  const { ['name']: label } = client
  const { [key]: dynamic } = client // violation: computed-member
  const viaKey = client[key] // violation: computed-member
  const viaReflect = Reflect.get(client, 'query') // violation: reflect
  const unrelated = other[key]
  const viaName = client['name']
  const viaIndex = [client][0]
  void [query, renamed, label, dynamic, viaKey, viaReflect, unrelated, viaName, viaIndex]
}

/** A variable named `query` that is not a member of anything sends nothing. */
export function named(items: number[]): void {
  const [query] = items
  const [first, ...rest] = items
  void [query, first, rest]
}

/** A rest element named `query` is a variable, not a member read. */
export function rest(items: number[]): void {
  const [first, ...query] = items
  void [first, query]
}
