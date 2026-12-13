interface Queryable {
  query: (text: string) => Promise<unknown>
}

/** A member reached by a computed name, or read through `Reflect`, carries text past the check. */
export async function run(client: Queryable, callerText: string, key: 'query'): Promise<void> {
  await client['que' + 'ry'](callerText) // violation: computed-member
  await client[key](callerText) // violation: computed-member
  const { ['query']: picked } = client // violation: computed-member
  const { [key]: chosen } = client // violation: computed-member
  const read = Reflect.get(client, 'query') // violation: computed-member
  const dynamic = Reflect.get(client, key) // violation: computed-member
  const code: unknown = Reflect.get(client, 'code')
  await Reflect.apply(client.query, client, [callerText]) // violation: query-reference
  const aliased = client[key] // violation: computed-member
  await aliased(callerText)
  await client[key](callerText) // violation: computed-member
  await client[key]!(callerText) // violation: computed-member
  await client[key].call(client, callerText) // violation: computed-member
  const opaque: unknown = JSON.parse(callerText)
  const loose = (opaque as Record<string, never>)['x']
  const options: Record<'a' | 'b', number> = { a: 1, b: 2 }
  const total = options[key === 'query' ? 'a' : 'b']
  void [picked, chosen, read, dynamic, code, loose, total]
}
