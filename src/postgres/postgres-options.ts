/**
 * The PostgreSQL adapter's options, their validation and their resolution into `pg` pool settings.
 *
 * Layer: configuration. {@link validatePostgresOptions} refuses a malformed option before anything
 * is opened, naming the option path and a fixed rule and never the value: a connection string, a
 * host, a user or a password placed in the wrong field would otherwise be printed by the failure.
 * {@link resolvePostgresOptions} turns the options into the two pool configurations the adapter
 * builds, one for the application and one for the admin reads. `pg` is imported as a type only:
 * the driver is loaded when the adapter opens, never when this module loads.
 */
import {
  DATABASE_ERROR_CODES,
  DatabaseException,
  validatePoolOptions
} from '@bymax-one/nest-database'

import type { DatabasePoolOptions, ResolvedDatabasePoolOptions } from '@bymax-one/nest-database'
import type { ConnectionOptions as TlsConnectionOptions } from 'node:tls'
import type { PoolConfig } from 'pg'

/** The shapes a `password` takes: the secret itself, or a function the driver calls for each connection. */
type PostgresPassword = string | (() => string | Promise<string>)

/**
 * Options of the PostgreSQL adapter.
 *
 * Either `connectionString` or `host` is required. `port`, `ssl` and `password` shapes are left to
 * the driver.
 */
export interface PostgresAdapterOptions {
  /** A `postgres://` or `postgresql://` URL. Either this or `host` is required. */
  connectionString?: string
  /** The server host. Either this or `connectionString` is required. */
  host?: string
  /** Default: the driver's (5432). */
  port?: number
  /** The role the application pool connects as. */
  user?: string
  /** A string, or a function resolved by the driver for each new connection (rotating credentials). */
  password?: PostgresPassword
  /** The database to connect to. */
  database?: string
  /** `true`, `false` or Node TLS options. Default: the driver's (taken from the URL when present). */
  ssl?: boolean | TlsConnectionOptions
  /** Reported by the server in its session list. Default: unset. */
  applicationName?: string

  /** The neutral pool budget (§4.1). */
  pool?: DatabasePoolOptions
  /** Checkouts after which a connection is replaced. Integer from 1. Default: unset (no limit). */
  maxUses?: number
  /** TCP keep-alive on every connection. Default: true. */
  keepAlive?: boolean
  /** Delay before the first keep-alive probe. 0 to 2147483647 ms. Default: 10000. */
  keepAliveInitialDelayMs?: number

  /** Server-side limit for every statement of the APPLICATION pool. Default: unset. */
  statementTimeoutMs?: number
  /** Server-side limit for waiting on a lock. Default: unset. */
  lockTimeoutMs?: number
  /** Server-side limit for a session idle inside a transaction. Default: unset. */
  idleInTransactionSessionTimeoutMs?: number
  /** Client-side limit for one query call. Default: unset. */
  queryTimeoutMs?: number

  /** The admin pool (§2.4). */
  admin?: PostgresAdminOptions
}

/** Options of the admin pool: the credentials of a monitoring role and the size of the pool. */
export interface PostgresAdminOptions {
  /** Credentials of a dedicated monitoring role (§17.1). Default: the connection's own. */
  connectionString?: string
  /** The monitoring role's name. Needs `password` when no `connectionString` is given. */
  user?: string
  /** The monitoring role's password. Needs `user` when no `connectionString` is given. */
  password?: PostgresPassword
  /** Most connections the admin pool opens. Integer, 1 to 5. Default: 2. */
  maxConnections?: number
  /**
   * Refuse to open when the admin role is a superuser or can write. The check reads the role once
   * at open and looks at the role's own attributes, its membership of `pg_write_all_data`, the
   * right to create in the database or in a schema, its privileges on a bounded number of tables,
   * views, foreign tables and sequences, and the same for the roles it can switch to. It does not
   * see `EXECUTE` on a `SECURITY DEFINER` function, or `rolbypassrls`. An answer the server could
   * not give, or a scan cut at its limit that found nothing, does not refuse; a read that throws does refuse the boot, with the
   * error the read raised, except a recognised outage, which is `database.unavailable` with the driver's error on `cause`. Default: `false`.
   */
  shouldRefuseWritableRole?: boolean
}

/** The options after validation: the two pool configurations and the facts the description reports. */
export interface ResolvedPostgresOptions {
  /** The neutral pool budget with the library defaults applied. */
  readonly pool: ResolvedDatabasePoolOptions
  /** The configuration of the application pool. */
  readonly application: PoolConfig
  /** The configuration of the admin pool. */
  readonly admin: PoolConfig
  /** The most connections the admin pool opens. */
  readonly adminMaxConnections: number
  /** Whether the admin pool has credentials of its own. */
  readonly hasDedicatedAdminCredentials: boolean
  /** Whether `open` refuses an admin role that is a superuser or can write. */
  readonly shouldRefuseWritableAdminRole: boolean
  /** Whether transport encryption is requested, or `null` when the options do not say or a URL parameter overrides `ssl`. */
  readonly isTlsEnabled: boolean | null
  /** The application name the options carry, or `null`. */
  readonly applicationName: string | null
}

/** The largest value of a timeout option: the largest delay a timer takes. */
const MAX_TIMEOUT_MS = 2_147_483_647

/** The largest whole number of seconds whose millisecond value a timer still takes. */
const MAX_TIMER_SECONDS = Math.floor(MAX_TIMEOUT_MS / 1000)

/** The default delay before the first keep-alive probe. */
const DEFAULT_KEEP_ALIVE_INITIAL_DELAY_MS = 10_000

/** The default number of connections of the admin pool. */
const DEFAULT_ADMIN_MAX_CONNECTIONS = 2

/** The most connections the admin pool may open. */
const MAX_ADMIN_CONNECTIONS = 5

/** How long an idle admin connection is kept. */
const ADMIN_IDLE_TIMEOUT_MS = 10_000

/** The backstop on waiting for an admin connection: the upper bound of an admin read's limit. */
const ADMIN_ACQUIRE_TIMEOUT_MS = 30_000

/** The application name the sessions of the library carry when the options name none. */
const DEFAULT_APPLICATION_NAME = 'nest-database'

/**
 * The startup parameter that makes every admin session read-only by default, so a statement outside
 * a read envelope cannot write either. A connection string that carries its own `options` replaces it.
 */
const ADMIN_SESSION_OPTIONS = '-c default_transaction_read_only=on'

/** The suffix that tells the admin pool's sessions apart in the server's session list. */
const ADMIN_APPLICATION_NAME_SUFFIX = ':admin'

/**
 * The query parameters through which `pg` lets a connection string take over the transport
 * encryption: when one is present the URL, not the `ssl` option, decides.
 */
const URL_TLS_PARAMETERS: readonly string[] = Object.freeze([
  'ssl',
  'sslmode',
  'sslcert',
  'sslkey',
  'sslrootcert',
  'sslnegotiation'
])

/** The longest `application_name` the server keeps: its identifier length minus the terminator. */
const MAX_APPLICATION_NAME_BYTES = 63

/** The URL schemes a connection string may carry. */
const CONNECTION_STRING_PROTOCOLS: ReadonlySet<string> = new Set(['postgres:', 'postgresql:'])

/** The rules of the refusals: fixed sentences that never contain a given value. */
const RULES = Object.freeze({
  object: 'must be an object',
  boolean: 'must be true or false',
  required: 'is required when host is not given',
  url: 'must be a postgres:// or postgresql:// URL',
  timeout: `must be an integer from 0 to ${String(MAX_TIMEOUT_MS)}`,
  maxUses: 'must be an integer from 1',
  applicationName: `must be a string of at most ${String(MAX_APPLICATION_NAME_BYTES - ADMIN_APPLICATION_NAME_SUFFIX.length)} bytes without control characters`,
  maxConnections: `must be an integer from 1 to ${String(MAX_ADMIN_CONNECTIONS)}`,
  needsPassword: 'requires admin.password when admin.connectionString is not given',
  needsUser: 'requires admin.user when admin.connectionString is not given',
  carrier:
    'cannot be applied to a connection string without a host or with a password function; put the credentials in admin.connectionString'
})

/** The timeout options of the application pool, all bounded alike. */
const TIMEOUT_OPTIONS = Object.freeze([
  'keepAliveInitialDelayMs',
  'statementTimeoutMs',
  'lockTimeoutMs',
  'idleInTransactionSessionTimeoutMs',
  'queryTimeoutMs'
] as const satisfies readonly (keyof PostgresAdapterOptions)[])

/** How a pool parameter of a connection URL maps onto the neutral pool budget. */
interface UrlPoolParameter {
  /** The query parameter name. */
  readonly parameter: string
  /** The option it fills. */
  readonly option: keyof DatabasePoolOptions
  /** Multiplier applied to the digits: 1000 turns seconds into milliseconds. */
  readonly factor: number
  /** The smallest accepted converted value. */
  readonly minimum: number
  /** The largest accepted converted value. */
  readonly maximum: number
}

/** The four pool parameters a URL may carry, with the bounds of the neutral budget. */
const URL_POOL_PARAMETERS: readonly UrlPoolParameter[] = Object.freeze([
  { parameter: 'connection_limit', option: 'max', factor: 1, minimum: 1, maximum: 1000 },
  { parameter: 'pool_min', option: 'min', factor: 1, minimum: 0, maximum: 1000 },
  {
    parameter: 'pool_timeout',
    option: 'acquireTimeoutMs',
    factor: 1000,
    minimum: 100,
    maximum: MAX_TIMEOUT_MS
  },
  {
    parameter: 'pool_idle_timeout',
    option: 'idleTimeoutMs',
    factor: 1000,
    minimum: 0,
    maximum: MAX_TIMEOUT_MS
  }
])

/** A run of decimal digits and nothing else: no sign, no point, no exponent, no blank. */
const DECIMAL_DIGITS = /^[0-9]+$/

/**
 * Builds the refusal of one option.
 *
 * @param option - The option path, such as `admin.maxConnections`.
 * @param rule - A fixed sentence naming the rule that was broken.
 * @returns The exception to throw.
 */
function refuse(option: string, rule: string): DatabaseException {
  return new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, { option, rule })
}

/**
 * Tells whether a value is an object that is not an array.
 *
 * @param value - The value to test.
 * @returns `true` for a plain or class instance object.
 */
function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Tells whether a value is an integer within an inclusive range.
 *
 * @param value - The value to test.
 * @param minimum - The smallest accepted value.
 * @param maximum - The largest accepted value.
 * @returns `true` when the value is a number, an integer and within the range.
 */
function isIntegerWithin(value: unknown, minimum: number, maximum: number): boolean {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum
  )
}

/**
 * Parses a connection string as a PostgreSQL URL.
 *
 * @param value - The value to parse.
 * @returns The URL, or `null` when the value is not a string, does not parse or has another scheme.
 */
function parseConnectionUrl(value: unknown): URL | null {
  if (typeof value !== 'string') {
    return null
  }
  try {
    const url = new URL(value)
    return CONNECTION_STRING_PROTOCOLS.has(url.protocol) ? url : null
  } catch {
    return null
  }
}

/**
 * Tells whether a connection string carries a parameter that replaces the `ssl` option.
 *
 * @param value - A connection string, or `undefined`.
 * @returns `true` when the value is a PostgreSQL URL with any TLS parameter; `false` otherwise.
 */
function carriesTlsParameter(value: string | undefined): boolean {
  const url = parseConnectionUrl(value)
  return url !== null && URL_TLS_PARAMETERS.some((name) => url.searchParams.has(name))
}

/**
 * Reports whether transport encryption is requested.
 *
 * `pg` lets a parameter of the connection string replace `ssl` entirely, so `ssl: true` beside
 * `sslmode=disable` connects in plaintext. When either connection string carries such a parameter
 * the options cannot say what the connection does, and the answer is `null`.
 *
 * @param options - The adapter options.
 * @returns `true` or `false` from `ssl`, or `null` when `ssl` is absent or a URL overrides it.
 */
function tlsRequested(options: PostgresAdapterOptions): boolean | null {
  if (
    carriesTlsParameter(options.connectionString) ||
    carriesTlsParameter(options.admin?.connectionString)
  ) {
    return null
  }
  return options.ssl === undefined ? null : Boolean(options.ssl)
}

/**
 * Refuses a connection string that is not a PostgreSQL URL.
 *
 * @param value - The connection string as the caller gave it.
 * @param option - The option path that carries it.
 * @returns The parsed URL.
 * @throws DatabaseException `database.invalid_options` naming `option`, never the string.
 */
function requireConnectionUrl(value: unknown, option: string): URL {
  const url = parseConnectionUrl(value)
  if (url === null) {
    throw refuse(option, RULES.url)
  }
  return url
}

/**
 * Tells whether a string holds a control character: C0, DEL or C1.
 *
 * @param value - The string to scan.
 * @returns `true` when one is present.
 */
function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0)
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true
    }
  }
  return false
}

/**
 * Refuses an application name the server would cut, or that could forge a log line.
 *
 * The server keeps 63 bytes, and the admin pool appends its suffix to the name, so the name and the
 * suffix together must fit.
 *
 * @param options - The adapter options.
 * @throws DatabaseException `database.invalid_options` naming `applicationName`.
 */
function validateApplicationName(options: PostgresAdapterOptions): void {
  const name: unknown = options.applicationName
  if (name === undefined) {
    return
  }
  if (
    typeof name !== 'string' ||
    hasControlCharacter(name) ||
    Buffer.byteLength(name, 'utf8') + ADMIN_APPLICATION_NAME_SUFFIX.length >
      MAX_APPLICATION_NAME_BYTES
  ) {
    throw refuse('applicationName', RULES.applicationName)
  }
}

/**
 * Refuses a connection that names neither a connection string nor a host, or a malformed string.
 *
 * @param options - The adapter options.
 * @throws DatabaseException `database.invalid_options` naming `connectionString`.
 */
function validateConnection(options: PostgresAdapterOptions): void {
  if (options.connectionString !== undefined) {
    requireConnectionUrl(options.connectionString, 'connectionString')
  } else if (options.host === undefined || options.host === '') {
    throw refuse('connectionString', RULES.required)
  }
}

/**
 * Refuses the numeric options of the application pool that are outside their bounds.
 *
 * @param options - The adapter options.
 * @throws DatabaseException `database.invalid_options` naming the option.
 */
function validateNumbers(options: PostgresAdapterOptions): void {
  for (const name of TIMEOUT_OPTIONS) {
    const value: unknown = options[name]
    if (value !== undefined && !isIntegerWithin(value, 0, MAX_TIMEOUT_MS)) {
      throw refuse(name, RULES.timeout)
    }
  }
  const maxUses: unknown = options.maxUses
  if (maxUses !== undefined && !isIntegerWithin(maxUses, 1, Number.MAX_SAFE_INTEGER)) {
    throw refuse('maxUses', RULES.maxUses)
  }
}

/**
 * Refuses an admin credential override the driver would silently ignore.
 *
 * `pg` lets the parsed connection string overwrite every identity member of the pool
 * configuration, so a user or a password given beside a URL only takes effect when it is written
 * into the URL. That needs a host in the URL and a password that is a string.
 *
 * @param admin - The admin options.
 * @param base - The connection string the admin pool starts from, or `undefined` for a host form.
 * @throws DatabaseException `database.invalid_options` naming the override that cannot apply.
 */
function validateCredentialCarrier(admin: PostgresAdminOptions, base: string | undefined): void {
  if (base === undefined || (admin.user === undefined && admin.password === undefined)) {
    return
  }
  const isCarried = new URL(base).hostname !== '' && typeof admin.password !== 'function'
  if (!isCarried) {
    throw refuse(admin.user === undefined ? 'admin.password' : 'admin.user', RULES.carrier)
  }
}

/**
 * Refuses a malformed admin section.
 *
 * @param options - The adapter options.
 * @throws DatabaseException `database.invalid_options` naming the `admin.*` option.
 */
function validateAdmin(options: PostgresAdapterOptions): void {
  const candidate: unknown = options.admin
  if (candidate === undefined) {
    return
  }
  if (!isObject(candidate)) {
    throw refuse('admin', RULES.object)
  }
  const admin: PostgresAdminOptions = candidate
  if (admin.connectionString !== undefined) {
    requireConnectionUrl(admin.connectionString, 'admin.connectionString')
  }
  const shouldRefuse: unknown = admin.shouldRefuseWritableRole
  if (shouldRefuse !== undefined && typeof shouldRefuse !== 'boolean') {
    throw refuse('admin.shouldRefuseWritableRole', RULES.boolean)
  }
  const maxConnections: unknown = admin.maxConnections
  if (maxConnections !== undefined && !isIntegerWithin(maxConnections, 1, MAX_ADMIN_CONNECTIONS)) {
    throw refuse('admin.maxConnections', RULES.maxConnections)
  }
  if (
    admin.connectionString === undefined &&
    admin.user !== undefined &&
    admin.password === undefined
  ) {
    throw refuse('admin.user', RULES.needsPassword)
  }
  if (
    admin.connectionString === undefined &&
    admin.password !== undefined &&
    admin.user === undefined
  ) {
    throw refuse('admin.password', RULES.needsUser)
  }
  validateCredentialCarrier(admin, admin.connectionString ?? options.connectionString)
}

/**
 * Validates the adapter options.
 *
 * Throws `database.invalid_options` naming the option and a fixed rule, never the value. The pool
 * budget is validated by the core's `validatePoolOptions`, which also refuses an
 * `acquireTimeoutMs` of `0`. The shapes of `port`, `ssl` and `password` are left to the driver.
 *
 * @param options - The options as the caller wrote them.
 * @throws DatabaseException `database.invalid_options` when an option breaks a rule of §7.3.
 */
export function validatePostgresOptions(options: PostgresAdapterOptions): void {
  const candidate: unknown = options
  if (!isObject(candidate)) {
    throw refuse('options', RULES.object)
  }
  validateConnection(options)
  validatePoolOptions(options.pool)
  validateNumbers(options)
  validateApplicationName(options)
  validateAdmin(options)
}

/**
 * Removes the members whose value is `undefined`, so an option that was not given is absent from
 * the configuration instead of present and empty.
 *
 * @param source - An object literal that may hold `undefined` members.
 * @returns The same members without the `undefined` ones.
 */
function withoutUndefined<T extends object>(source: T): T {
  const entries = Object.entries(source).filter(([, value]) => value !== undefined)
  return Object.fromEntries(entries) as T
}

/**
 * Reads the members of a connection's identity.
 *
 * @param source - The adapter options or the admin options.
 * @returns The identity members the source carries.
 */
function identityOf(source: PostgresAdapterOptions): PoolConfig {
  return {
    connectionString: source.connectionString,
    host: source.host,
    port: source.port,
    user: source.user,
    password: source.password,
    database: source.database
  }
}

/**
 * Writes credentials into the user information of a connection string.
 *
 * The driver's parser takes a `user` or `password` query parameter over the user information, so
 * the parameter a credential replaces is removed.
 *
 * @param connectionString - A validated URL with a host.
 * @param admin - The admin options whose `user` and string `password` replace the URL's.
 * @returns The URL carrying the new credentials, percent-encoded as the driver decodes them.
 */
function withCredentials(connectionString: string, admin: PostgresAdminOptions): string {
  const url = new URL(connectionString)
  if (admin.user !== undefined) {
    url.username = encodeURIComponent(admin.user)
    url.searchParams.delete('user')
  }
  if (typeof admin.password === 'string') {
    url.password = encodeURIComponent(admin.password)
    url.searchParams.delete('password')
  }
  return url.toString()
}

/**
 * Resolves the identity of the admin pool.
 *
 * A connection string of its own replaces the connection's identity; otherwise the connection's
 * identity stands. A user or a password then override it, inside the URL when the identity is a
 * URL because `pg` lets the parsed URL overwrite the other members.
 *
 * @param options - The validated adapter options.
 * @returns The identity members of the admin pool configuration.
 */
function adminIdentity(options: PostgresAdapterOptions): PoolConfig {
  const admin = options.admin ?? {}
  const base: PoolConfig =
    admin.connectionString === undefined
      ? identityOf(options)
      : { connectionString: admin.connectionString }
  if (admin.user === undefined && admin.password === undefined) {
    return base
  }
  if (base.connectionString !== undefined) {
    return { ...base, connectionString: withCredentials(base.connectionString, admin) }
  }
  return { ...base, user: admin.user, password: admin.password }
}

/**
 * Converts the neutral maximum lifetime into the whole seconds the pool takes.
 *
 * Rounded up, then held to the largest number of seconds a timer takes: the pool schedules its
 * lifetime timer in milliseconds, and a delay above 2147483647 makes Node fire it after 1 ms.
 *
 * @param maxLifetimeMs - The lifetime in milliseconds, `0` for none.
 * @returns The lifetime in whole seconds.
 */
function toLifetimeSeconds(maxLifetimeMs: number): number {
  return Math.min(Math.ceil(maxLifetimeMs / 1000), MAX_TIMER_SECONDS)
}

/**
 * Builds the configuration of the application pool.
 *
 * @param options - The validated adapter options.
 * @param pool - The resolved neutral pool budget.
 * @returns The `pg` pool configuration.
 */
function applicationConfig(
  options: PostgresAdapterOptions,
  pool: ResolvedDatabasePoolOptions
): PoolConfig {
  return withoutUndefined({
    ...identityOf(options),
    ssl: options.ssl,
    application_name: options.applicationName,
    max: pool.max,
    min: pool.min,
    connectionTimeoutMillis: pool.acquireTimeoutMs,
    idleTimeoutMillis: pool.idleTimeoutMs,
    maxLifetimeSeconds: toLifetimeSeconds(pool.maxLifetimeMs),
    maxUses: options.maxUses,
    keepAlive: options.keepAlive ?? true,
    keepAliveInitialDelayMillis:
      options.keepAliveInitialDelayMs ?? DEFAULT_KEEP_ALIVE_INITIAL_DELAY_MS,
    statement_timeout: options.statementTimeoutMs,
    lock_timeout: options.lockTimeoutMs,
    idle_in_transaction_session_timeout: options.idleInTransactionSessionTimeoutMs,
    query_timeout: options.queryTimeoutMs
  })
}

/**
 * Builds the configuration of the admin pool.
 *
 * It carries none of the application pool's statement or query timeouts: the read envelope sets
 * its own.
 *
 * @param options - The validated adapter options.
 * @param application - The application pool configuration, whose keep-alive settings it shares.
 * @returns The `pg` pool configuration.
 */
function adminConfig(options: PostgresAdapterOptions, application: PoolConfig): PoolConfig {
  return withoutUndefined({
    ...adminIdentity(options),
    ssl: options.ssl,
    application_name: `${options.applicationName ?? DEFAULT_APPLICATION_NAME}${ADMIN_APPLICATION_NAME_SUFFIX}`,
    max: options.admin?.maxConnections ?? DEFAULT_ADMIN_MAX_CONNECTIONS,
    min: 0,
    idleTimeoutMillis: ADMIN_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: ADMIN_ACQUIRE_TIMEOUT_MS,
    keepAlive: application.keepAlive,
    keepAliveInitialDelayMillis: application.keepAliveInitialDelayMillis,
    options: ADMIN_SESSION_OPTIONS
  })
}

/**
 * Validates the adapter options and resolves them into the two `pg` pool configurations.
 *
 * The result holds credentials in the configurations it returns: it is for the adapter's own use
 * and is never placed in an output.
 *
 * @param options - The options as the caller wrote them.
 * @returns The frozen resolved options.
 * @throws DatabaseException `database.invalid_options` when an option breaks a rule of §7.3.
 */
export function resolvePostgresOptions(options: PostgresAdapterOptions): ResolvedPostgresOptions {
  validatePostgresOptions(options)
  const pool = validatePoolOptions(options.pool)
  const application = Object.freeze(applicationConfig(options, pool))
  const admin = options.admin ?? {}
  return Object.freeze({
    pool,
    application,
    admin: Object.freeze(adminConfig(options, application)),
    adminMaxConnections: admin.maxConnections ?? DEFAULT_ADMIN_MAX_CONNECTIONS,
    hasDedicatedAdminCredentials: admin.connectionString !== undefined || admin.user !== undefined,
    shouldRefuseWritableAdminRole: admin.shouldRefuseWritableRole === true,
    isTlsEnabled: tlsRequested(options),
    applicationName: options.applicationName ?? null
  })
}

/**
 * Reads one pool parameter of a connection URL.
 *
 * @param url - The parsed connection URL.
 * @param rule - The parameter and the bounds of the option it fills.
 * @returns The converted value, or `undefined` when the parameter is absent, is not a run of
 *   decimal digits or converts to a value outside the bounds.
 */
function readUrlParameter(url: URL, rule: UrlPoolParameter): number | undefined {
  const raw = url.searchParams.get(rule.parameter)
  if (raw === null || !DECIMAL_DIGITS.test(raw)) {
    return undefined
  }
  const value = Number(raw) * rule.factor
  return value >= rule.minimum && value <= rule.maximum ? value : undefined
}

/**
 * Reads the pool budget a connection URL carries in its query string.
 *
 * Several ORMs document pool parameters as query parameters of the connection URL, which `pg` does
 * not read. This helper returns a `DatabasePoolOptions` from `connection_limit` → `max`,
 * `pool_min` → `min`, `pool_timeout` → `acquireTimeoutMs` and `pool_idle_timeout` →
 * `idleTimeoutMs`. Both `_timeout` parameters are whole seconds and are converted to milliseconds
 * before the bounds of the neutral budget apply. A value is accepted only when it is a run of
 * decimal digits within those bounds; anything else is ignored, an unparseable string yields `{}`,
 * and the function never throws and never repeats the string. It is opt-in: the application
 * spreads its result into `pool` if it wants the URL to carry the budget.
 *
 * @param connectionString - A connection URL, such as `postgres://host/db?connection_limit=5`.
 * @returns The options the URL carries, possibly none.
 */
export function parsePoolParametersFromUrl(connectionString: string): DatabasePoolOptions {
  const options: DatabasePoolOptions = {}
  let url: URL
  try {
    url = new URL(connectionString)
  } catch {
    return options
  }
  for (const rule of URL_POOL_PARAMETERS) {
    const value = readUrlParameter(url, rule)
    if (value !== undefined) {
      options[rule.option] = value
    }
  }
  return options
}
