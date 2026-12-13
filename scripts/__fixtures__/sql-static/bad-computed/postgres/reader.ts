import { MAP } from './sql/maps'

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
  error: object,
  record: Record<string, number>,
  opaque: unknown,
  either: Queryable | Plain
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
  const anyKey = record[loose] // violation: computed-member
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
  const entries = Object.entries(opaque) // violation: reflect
  const descriptor = Object.getOwnPropertyDescriptors(client) // violation: reflect
  const mixedRead = record[mixed] // violation: computed-member
  await client.query(callerText, [record[loose]]) // violation: not-module-constant, computed-member
  await client.query(String(record[loose])) // violation: not-constant, computed-member
  let captured: unknown
  await client.query(MAP[((captured = client[key]), loose)]) // violation: computed-member
  await client.query(MAP[loose])
  await client.query(MAP[loose], record[loose]) // violation: computed-member
  const same = Object.freeze(client)
  const handed = wrap(Object.values, 'a') // violation: reflect
  await client[loose as 'a'](callerText) // violation: type-assertion
  const minted = <'a'>loose // violation: type-assertion
  const lookup = Object.getOwnPropertyDescriptor // violation: reflect
  const alias = Object // violation: reflect
  const byElement = Object['values'](client) // violation: reflect
  const { values: taken } = Object // violation: reflect
  const viaGlobal = globalThis.Object // violation: reflect, reflect
  const fromUnion = Object.values(either) // violation: reflect
  const frozen = Object.freeze({ a: 1 })
  const fixed = ['a', 'b'] as const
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
  void [plainEntries, a, mixedRead, none, notObject, label, minted, lookup, alias, byElement]
  void [taken, viaGlobal, fromUnion, frozen, fixed, captured, same, handed]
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
  return [Object.values(open), Object.entries(closed), closed as unknown as T] // violation: reflect, type-assertion, type-assertion
}

/** A local `Reflect` that hands the member over is not the global one. */
export function shadowed(client: Queryable): unknown {
  const Reflect = { get: (target: Queryable, member: 'a'): unknown => [target, member] } // violation: reflect
  return Reflect.get(client, 'a') // violation: reflect
}

/** An assertion to a type parameter passes only for one constrained to `object`, of a safe value. */
export function minted<K extends 'a', L extends string, T extends object>(
  client: Queryable,
  loose: string,
  plain: Plain
): unknown {
  const fromLiteral = loose as K // violation: type-assertion
  const fromString = loose as L // violation: type-assertion
  const hidden = Object.values(client as T) // violation: type-assertion
  const kept = Object.fromEntries(Object.entries(plain)) as T
  return [fromLiteral, fromString, hidden, kept]
}

/** The global object and a `constructor` member reach `Object` and `Reflect` by other names. */
export function globals(client: Queryable, plain: Plain, key: 'query'): unknown {
  const viaNode = global.Object.values(client) // violation: reflect
  const viaElement = global['Reflect'].get(client, key) // violation: reflect
  const viaPrototype = Object.getPrototypeOf({}).constructor.values(client) // violation: reflect
  const viaKey = plain['constructor'] // violation: reflect
  const others = [self, window] // violation: reflect, reflect
  const local = { self: plain }
  const first = plain['a']
  return [viaNode, viaElement, viaPrototype, viaKey, others, local.self, first]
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
