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
  loose: string,
  mixed: 'a' | 'query',
  error: object
): Promise<void> {
  const { ['query']: literal } = client // violation: query-reference
  const { [key]: chosen } = client // violation: computed-member
  let assigned: unknown
  ;({ [key]: assigned } = client) // violation: computed-member
  ;({ query: assigned } = client) // violation: query-reference
  await client['que' + 'ry'](callerText) // violation: computed-member
  await client[key](callerText) // violation: computed-member
  const aliased = client[key] // violation: computed-member
  await client[key]!(callerText) // violation: computed-member
  await client[key].call(client, callerText) // violation: computed-member
  const anyKey = (plain as unknown as Record<string, number>)[loose] // violation: computed-member
  const shape = { ['query']: 1 } // violation: query-reference
  const named = { query: 1 } // violation: query-reference
  const event = ['query', 'end'] // violation: query-reference
  const read = Reflect.get(client, 'query') // violation: reflect, query-reference
  const dynamic = Reflect.get(client, key) // violation: reflect
  const reflection = Reflect // violation: reflect
  const viaElement = Reflect['get'](client, 'a') // violation: reflect
  const has = Reflect.has(client, 'a') // violation: reflect
  const unnamed = Reflect.get(error) // violation: reflect
  const passed = wrap(Reflect.get, 'a') // violation: reflect
  const values = Object.values(client) // violation: reflect
  const entries = Object.entries(client as unknown) // violation: reflect
  const descriptor = Object.getOwnPropertyDescriptors(client) // violation: reflect
  const mixedRead = (plain as unknown as Record<string, number>)[mixed] // violation: computed-member
  await client.query(callerText, [(plain as unknown as Record<string, number>)[loose]]) // violation: not-module-constant, computed-member
  const none = Object.values() // violation: reflect
  const notObject = JSON.values(client)
  const label = `query${name}`
  const code: unknown = Reflect.get(error, 'code')
  const value = plain[name]
  const indexed = [plain][0]
  const plainEntries = Object.entries(plain)
  const { a } = plain
  void [literal, chosen, aliased, anyKey, shape, named, event, read, dynamic, reflection]
  void [viaElement, has, unnamed, passed, values, entries, descriptor, code, value, indexed]
  void [plainEntries, a, mixedRead, none, notObject, label]
}

/** A variable named `query` is reported wherever it appears, also as the object of a call. */
export async function named(
  fns: Record<'a', (text: string) => Promise<unknown>>,
  query: 'a', // violation: query-reference
  text: string
): Promise<void> {
  await fns[query](text) // violation: query-reference
}

/** A generic value reveals nothing: unconstrained, its members are refused. */
export function generic<T, U extends object>(open: T, closed: U): unknown {
  return [Object.values(open), Object.entries(closed)] // violation: reflect
}

/** A local `Reflect` that hands the member over is not the global one. */
export function shadowed(client: Queryable): unknown {
  const Reflect = { get: (target: Queryable, member: 'a'): unknown => [target, member] } // violation: reflect
  return Reflect.get(client, 'a') // violation: reflect
}

/** Hands a function on with an argument. */
function wrap(fn: unknown, argument: string): unknown {
  return [fn, argument]
}

/** The name is refused as the object of a call too, where only the member may carry it. */
export async function holder(
  query: Queryable, // violation: query-reference
  text: string
): Promise<void> {
  await query.query(text) // violation: not-module-constant, query-reference
}
