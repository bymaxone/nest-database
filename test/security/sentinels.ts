/**
 * The sentinels of the secrets test and the scanner that looks for them.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). A
 * sentinel is a string no output of the library has any reason to contain: it is planted in an
 * option that holds a secret, and the scanner reports every place of an output where it shows up.
 *
 * Which places may carry a sentinel: the raw `error` of an event and the `cause` of an exception.
 * The application's own process is trusted with both (the original error is how a logger finds the
 * driver's message), so the scanner skips every member named `cause` unless the caller asks for it,
 * and a caller removes the `error` member of an event before scanning it. Nothing else is
 * exempt: a sentinel in a returned value, a message, a `details` member, a response body, a metric
 * line, a health detail or a cache entry is a defect of the library, fixed in `src/`, never by
 * narrowing the scanner.
 */

/** The password of the application role. */
export const SENTINEL_PASSWORD = 'sentinel-password-c7f1a2'

/** The password of the admin role. */
export const SENTINEL_ADMIN_PASSWORD = 'sentinel-admin-password-9d4e6b'

/** The user name of the application role. */
export const SENTINEL_USER = 'sentinel_user_5b8e1c'

/** The user name of the admin role. */
export const SENTINEL_ADMIN_USER = 'sentinel_admin_user_2a7c90'

/** A syntactically valid host name under the reserved `.invalid` top-level domain. */
export const SENTINEL_HOST = 'sentinel-host-e41d.invalid'

/** The host name of the admin connection string. */
export const SENTINEL_ADMIN_HOST = 'sentinel-admin-host-7b3f.invalid'

/** The private key of the TLS options. */
export const SENTINEL_TLS_KEY = 'sentinel-tls-key-0d27f8'

/**
 * A pattern the application adds to the sensitive ones.
 *
 * Letters and underscores only, so a text that holds it is a plain identifier to the constant
 * check and only the pattern can withhold it.
 */
export const SENTINEL_PATTERN = 'sentinel_pattern_zqxjkv'

/** The URL scheme of the connection strings. */
const SCHEME = 'postgres'

/**
 * Builds a connection string that carries a user, a password and a host.
 *
 * @param user - The user name.
 * @param password - The password.
 * @param host - The host name.
 * @param port - The port.
 * @param query - The query string, with its leading `?`, or an empty string.
 * @returns The connection string.
 */
function urlOf(user: string, password: string, host: string, port: number, query = ''): string {
  return `${SCHEME}://${user}:${password}@${host}:${String(port)}/sentinel_db${query}`
}

/** The application connection string: user, password and host in one value. */
export const SENTINEL_CONNECTION_STRING = urlOf(
  SENTINEL_USER,
  SENTINEL_PASSWORD,
  SENTINEL_HOST,
  5999,
  `?sslkey=${SENTINEL_TLS_KEY}`
)

/** The admin connection string. */
export const SENTINEL_ADMIN_CONNECTION_STRING = urlOf(
  SENTINEL_ADMIN_USER,
  SENTINEL_ADMIN_PASSWORD,
  SENTINEL_ADMIN_HOST,
  5998
)

/** Every sentinel of the unit run. */
export const UNIT_SENTINELS: readonly string[] = Object.freeze([
  SENTINEL_PASSWORD,
  SENTINEL_ADMIN_PASSWORD,
  SENTINEL_USER,
  SENTINEL_ADMIN_USER,
  SENTINEL_HOST,
  SENTINEL_ADMIN_HOST,
  SENTINEL_TLS_KEY,
  SENTINEL_PATTERN,
  SENTINEL_CONNECTION_STRING,
  SENTINEL_ADMIN_CONNECTION_STRING
])

/** Where a sentinel was found. */
export interface SentinelFinding {
  /** The path from the scanned value to the string that holds the sentinel. */
  readonly path: string
  /** The sentinel found there. */
  readonly sentinel: string
}

/** What the scanner may be asked. */
export interface FindSentinelsOptions {
  /** Whether to scan the members named `cause`, which the application's process is trusted with. */
  readonly isCauseIncluded?: boolean
}

/** What a walk carries from one value to the next. */
interface Walk {
  readonly sentinels: readonly string[]
  readonly isCauseIncluded: boolean
  readonly seen: Set<object>
  readonly findings: SentinelFinding[]
}

/**
 * Reports the sentinels a string holds.
 *
 * @param text - The string.
 * @param path - Where the string sits.
 * @param walk - The state of the walk.
 */
function scanText(text: string, path: string, walk: Walk): void {
  for (const sentinel of walk.sentinels) {
    if (text.includes(sentinel)) {
      walk.findings.push({ path, sentinel })
    }
  }
}

/**
 * Names the member of a path.
 *
 * @param path - The path so far.
 * @param key - The member's key.
 * @returns The path of the member.
 */
function extend(path: string, key: string | symbol): string {
  return `${path}.${typeof key === 'symbol' ? key.toString() : key}`
}

/**
 * Scans the members of an object: its own properties, enumerable or not.
 *
 * An accessor is not invoked, because a getter is code and not a stored output; the value it
 * returns is reached through the member that holds it. The `stack` of an error is such an accessor
 * and repeats the message.
 *
 * @param value - The object.
 * @param path - Where it sits.
 * @param walk - The state of the walk.
 */
function scanMembers(value: object, path: string, walk: Walk): void {
  for (const key of Reflect.ownKeys(value)) {
    if (key === 'cause' && !walk.isCauseIncluded) {
      continue
    }
    const memberPath = extend(path, key)
    scanText(typeof key === 'symbol' ? key.toString() : key, `${memberPath}#key`, walk)
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor !== undefined && 'value' in descriptor) {
      visit(descriptor.value, memberPath, walk)
    }
  }
}

/**
 * Scans the entries of a map or a set, keys included.
 *
 * @param value - The collection.
 * @param path - Where it sits.
 * @param walk - The state of the walk.
 */
function scanCollection(
  value: ReadonlyMap<unknown, unknown> | ReadonlySet<unknown>,
  path: string,
  walk: Walk
): void {
  let index = 0
  for (const entry of value) {
    const entryPath = `${path}[${String(index)}]`
    if (Array.isArray(entry)) {
      visit(entry[0], `${entryPath}.key`, walk)
      visit(entry[1], `${entryPath}.value`, walk)
    } else {
      visit(entry, entryPath, walk)
    }
    index += 1
  }
}

/**
 * Walks one value.
 *
 * @param value - Any value.
 * @param path - Where it sits.
 * @param walk - The state of the walk.
 */
function visit(value: unknown, path: string, walk: Walk): void {
  if (typeof value === 'string') {
    scanText(value, path, walk)
    return
  }
  if (typeof value !== 'object' || value === null || walk.seen.has(value)) {
    return
  }
  walk.seen.add(value)
  if (value instanceof Map || value instanceof Set) {
    scanCollection(value, path, walk)
  }
  scanMembers(value, path, walk)
  const serialiser = (value as { toJSON?: unknown }).toJSON
  if (typeof serialiser === 'function') {
    visit(serialiser.call(value) as unknown, `${path}.toJSON()`, walk)
  }
  // Only the values on the way down are remembered, so an object reachable by two paths is
  // reported at both, and a cycle is still walked once.
  walk.seen.delete(value)
}

/**
 * Finds every place where a sentinel occurs in a value.
 *
 * The walk covers strings, arrays, maps and sets (keys included), the own properties of objects
 * and errors, enumerable or not (`message`, `stack`, `details`, the response body an exception
 * keeps), and the output of `toJSON` where a value defines it. A cycle is walked once, and an object reachable by two paths is reported at both.
 *
 * @param value - Any output of the library.
 * @param sentinels - The strings that must not occur.
 * @param options - Whether to look at `cause` too.
 * @returns One finding per place and sentinel; empty when the value is clean.
 */
export function findSentinels(
  value: unknown,
  sentinels: readonly string[],
  options: FindSentinelsOptions = {}
): readonly SentinelFinding[] {
  const walk: Walk = {
    sentinels,
    isCauseIncluded: options.isCauseIncluded ?? false,
    seen: new Set<object>(),
    findings: []
  }
  visit(value, '$', walk)
  return walk.findings
}
