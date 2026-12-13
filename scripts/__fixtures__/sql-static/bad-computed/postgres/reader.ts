interface Queryable {
  query: (text: string) => Promise<unknown>
}

interface Plain {
  a: number
  b: number
}

/** Every way of reaching a `query` member other than a checked call, one case per line. */
export async function run(
  client: Queryable,
  plain: Plain,
  callerText: string,
  key: 'query',
  name: 'a' | 'b',
  error: object
): Promise<void> {
  const bound = client.query.bind(client) // violation: query-reference
  const picked = client['query'] // violation: query-reference
  const { query } = client // violation: query-reference
  const { query: renamed } = client // violation: query-reference
  const { ['query']: literal } = client // violation: computed-member
  const { [key]: chosen } = client // violation: computed-member
  await client['que' + 'ry'](callerText) // violation: computed-member
  await client[key](callerText) // violation: computed-member
  const aliased = client[key] // violation: computed-member
  await client[key]!(callerText) // violation: computed-member
  await client[key].call(client, callerText) // violation: computed-member
  const read = Reflect.get(client, 'query') // violation: reflect, query-literal
  const dynamic = Reflect.get(client, key) // violation: reflect
  const reflection = Reflect // violation: reflect
  const viaElement = Reflect['get'](client, 'a') // violation: reflect
  await Reflect.apply(client.query, client, [callerText]) // violation: reflect, query-reference
  const descriptor = Object.getOwnPropertyDescriptor(client, 'query') // violation: query-literal
  const shape = { ['query']: 1 } // violation: query-literal
  const has = Reflect.has(client, 'a') // violation: reflect
  const unnamed = Reflect.get(error) // violation: reflect
  const passed = wrap(Reflect.get, 'a') // violation: reflect
  const code: unknown = Reflect.get(error, 'code')
  const value = plain[name]
  const { a } = plain
  const byName = (query: 'a' | 'b'): number => plain[query]
  void [bound, picked, query, renamed, literal, chosen, aliased, read, dynamic, reflection]
  void [viaElement, descriptor, shape, has, unnamed, passed, code, value, a, byName]
}

/** Hands a function on with an argument. */
function wrap(fn: unknown, argument: string): unknown {
  return [fn, argument]
}
