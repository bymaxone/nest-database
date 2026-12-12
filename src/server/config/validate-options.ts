/**
 * Validation and resolution of the module options.
 *
 * Layer: configuration. {@link validateOptions} runs when the module is registered, before any
 * connection is made. A refusal names the option path and a fixed rule and never the value: a
 * connection string placed in the wrong field would otherwise be printed by the boot failure.
 * Nothing is coerced, and every property of the options is read once, so a getter cannot answer
 * differently the second time.
 */
import {
  DATABASE_ADAPTER_CONTRACT_VERSION,
  DEFAULT_DATABASE_CONNECTION,
  MAX_DATABASE_CONNECTIONS
} from '../bymax-database.constants'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import {
  DATABASE_CONNECTION_NAME_PATTERN,
  DEFAULT_CONNECTION_OPTIONS,
  DEFAULT_MODULE_OPTIONS,
  MAX_SHUTDOWN_TIMEOUT_MS,
  MIN_SHUTDOWN_TIMEOUT_MS
} from './default-options'

import type { DatabaseExceptionDetails } from '../errors/database-exception-details'
import type { IDatabaseAdapter } from '../interfaces/database-adapter.interface'
import type { IDatabaseEvents } from '../interfaces/database-events.interface'
import type { DatabaseOutageClassifier } from '../outage/classify'
import type { ResolvedDatabaseConnection, ResolvedDatabaseModuleOptions } from './resolved-options'

/** An object the options may be read from. */
type Dictionary = Readonly<Record<string, unknown>>

/** The members of an adapter that are functions. */
const ADAPTER_FUNCTION_MEMBERS = Object.freeze([
  'describe',
  'open',
  'handle',
  'ping',
  'poolSnapshot',
  'classifyError',
  'describeCapabilities',
  'admin',
  'close'
] as const)

/** The rules of the refusals: fixed sentences that never contain a given value. */
const RULES = Object.freeze({
  object: 'must be an object',
  connections: `must be an array of one to ${String(MAX_DATABASE_CONNECTIONS)} connections`,
  name: `must match ${DATABASE_CONNECTION_NAME_PATTERN.source}`,
  uniqueName: 'must be unique',
  adapter: 'must be an object that implements every member of IDatabaseAdapter',
  sharedAdapter: 'must be an adapter instance no other connection uses',
  boolean: 'must be a boolean',
  classifiers: 'must be an array of functions',
  function: 'must be a function',
  shutdownTimeoutMs: `must be an integer from ${String(MIN_SHUTDOWN_TIMEOUT_MS)} to ${String(MAX_SHUTDOWN_TIMEOUT_MS)}`
})

/** What validation reads from an adapter, each member once. */
interface AdapterFacts {
  readonly engine: string
  readonly contractVersion: number
}

/**
 * Tells whether a value is an object that is not an array.
 *
 * @param value - Any value.
 * @returns `true` for a non-null object other than an array.
 */
function isDictionary(value: unknown): value is Dictionary {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Builds the refusal of one option.
 *
 * @param option - The option path, such as `connections[1].name`.
 * @param rule - A fixed sentence naming the rule that was broken.
 * @returns The exception to throw.
 */
function refuse(option: string, rule: string): DatabaseException {
  return new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, {
    option,
    rule
  } satisfies DatabaseExceptionDetails)
}

/**
 * Reads what the core needs from an adapter and checks that every member is there.
 *
 * @param value - The `adapter` option as given.
 * @returns The engine and the contract version, or `undefined` when a member is missing or of the
 *   wrong type.
 */
function inspectAdapter(value: unknown): AdapterFacts | undefined {
  if (!isDictionary(value)) {
    return undefined
  }
  const { engine, contractVersion } = value
  const hasEveryFunction = ADAPTER_FUNCTION_MEMBERS.every(
    (member) => typeof value[member] === 'function'
  )
  return typeof engine === 'string' && typeof contractVersion === 'number' && hasEveryFunction
    ? { engine, contractVersion }
    : undefined
}

/**
 * Validates the adapter of one connection.
 *
 * @param value - The `adapter` option as given.
 * @param option - The path of the option.
 * @param seen - The adapters of the earlier connections.
 * @returns The adapter.
 * @throws DatabaseException `database.invalid_options` for a malformed or shared adapter;
 *   `database.adapter_incompatible` for another contract version.
 */
function resolveAdapter(value: unknown, option: string, seen: Set<unknown>): IDatabaseAdapter {
  const facts = inspectAdapter(value)
  if (facts === undefined) {
    throw refuse(option, RULES.adapter)
  }
  if (facts.contractVersion !== DATABASE_ADAPTER_CONTRACT_VERSION) {
    throw new DatabaseException(DATABASE_ERROR_CODES.ADAPTER_INCOMPATIBLE, {
      option,
      engine: facts.engine,
      expected: DATABASE_ADAPTER_CONTRACT_VERSION,
      received: facts.contractVersion
    } satisfies DatabaseExceptionDetails)
  }
  if (seen.has(value)) {
    throw refuse(option, RULES.sharedAdapter)
  }
  seen.add(value)
  return value as IDatabaseAdapter
}

/**
 * Resolves an optional boolean.
 *
 * @param value - The member as given.
 * @param option - The path of the option.
 * @param isDefault - The value an omitted member resolves to.
 * @returns The value, or the default when it was omitted.
 * @throws DatabaseException `database.invalid_options` when the value is not a boolean.
 */
function resolveBoolean(value: unknown, option: string, isDefault: boolean): boolean {
  if (value === undefined) {
    return isDefault
  }
  if (typeof value !== 'boolean') {
    throw refuse(option, RULES.boolean)
  }
  return value
}

/**
 * Resolves the extra outage classifiers of one connection.
 *
 * @param value - The `outageClassifiers` member as given.
 * @param option - The path of the option.
 * @returns A frozen copy of the classifiers.
 * @throws DatabaseException `database.invalid_options` when the value is not an array of functions.
 */
function resolveClassifiers(value: unknown, option: string): readonly DatabaseOutageClassifier[] {
  if (value === undefined) {
    return DEFAULT_CONNECTION_OPTIONS.outageClassifiers
  }
  if (!Array.isArray(value)) {
    throw refuse(option, RULES.classifiers)
  }
  const entries: unknown[] = Array.from(value)
  const classifiers: DatabaseOutageClassifier[] = []
  entries.forEach((entry, index) => {
    if (typeof entry !== 'function') {
      throw refuse(`${option}[${String(index)}]`, RULES.function)
    }
    classifiers.push(entry as DatabaseOutageClassifier)
  })
  return Object.freeze(classifiers)
}

/**
 * Resolves the name of one connection.
 *
 * @param value - The `name` member as given.
 * @param option - The path of the option.
 * @returns The name, or `default` when none was given.
 * @throws DatabaseException `database.invalid_options` when the name is not a valid one.
 */
function resolveName(value: unknown, option: string): string {
  if (value === undefined) {
    return DEFAULT_DATABASE_CONNECTION
  }
  if (typeof value !== 'string' || !DATABASE_CONNECTION_NAME_PATTERN.test(value)) {
    throw refuse(option, RULES.name)
  }
  return value
}

/**
 * Validates and resolves one connection.
 *
 * @param entry - The connection as given.
 * @param index - Its position in the list.
 * @param seen - The adapters of the earlier connections.
 * @returns The frozen connection.
 * @throws DatabaseException the first refusal of the connection, in the order of the rules.
 */
function resolveConnection(
  entry: unknown,
  index: number,
  seen: Set<unknown>
): ResolvedDatabaseConnection {
  const path = `connections[${String(index)}]`
  if (!isDictionary(entry)) {
    throw refuse(path, RULES.object)
  }
  const { name, adapter, isLazy, isRequiredForReadiness, outageClassifiers } = entry
  const resolvedName = resolveName(name, `${path}.name`)
  const resolvedAdapter = resolveAdapter(adapter, `${path}.adapter`, seen)
  return Object.freeze({
    name: resolvedName,
    adapter: resolvedAdapter,
    isLazy: resolveBoolean(isLazy, `${path}.isLazy`, DEFAULT_CONNECTION_OPTIONS.isLazy),
    isRequiredForReadiness: resolveBoolean(
      isRequiredForReadiness,
      `${path}.isRequiredForReadiness`,
      DEFAULT_CONNECTION_OPTIONS.isRequiredForReadiness
    ),
    outageClassifiers: resolveClassifiers(outageClassifiers, `${path}.outageClassifiers`)
  })
}

/**
 * Validates and resolves the list of connections, then checks that the names are unique.
 *
 * @param value - The `connections` member as given.
 * @returns The frozen connections, in declaration order.
 * @throws DatabaseException the first refusal found.
 */
function resolveConnections(value: unknown): readonly ResolvedDatabaseConnection[] {
  if (!Array.isArray(value)) {
    throw refuse('connections', RULES.connections)
  }
  const entries: unknown[] = Array.from(value)
  if (entries.length === 0 || entries.length > MAX_DATABASE_CONNECTIONS) {
    throw refuse('connections', RULES.connections)
  }
  const seen = new Set<unknown>()
  const connections = entries.map((entry, index) => resolveConnection(entry, index, seen))
  const names = new Set<string>()
  connections.forEach((connection, index) => {
    if (names.has(connection.name)) {
      throw refuse(`connections[${String(index)}].name`, RULES.uniqueName)
    }
    names.add(connection.name)
  })
  return Object.freeze(connections)
}

/**
 * Resolves `shutdownTimeoutMs`.
 *
 * @param value - The member as given.
 * @returns The value, or the default when it was omitted.
 * @throws DatabaseException `database.invalid_options` when it is not an integer within bounds.
 */
function resolveShutdownTimeout(value: unknown): number {
  if (value === undefined) {
    return DEFAULT_MODULE_OPTIONS.shutdownTimeoutMs
  }
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < MIN_SHUTDOWN_TIMEOUT_MS ||
    value > MAX_SHUTDOWN_TIMEOUT_MS
  ) {
    throw refuse('shutdownTimeoutMs', RULES.shutdownTimeoutMs)
  }
  return value
}

/**
 * Resolves the event hook. The hook is bound to the object that carried it, so a hook written as
 * a method keeps its `this`.
 *
 * @param value - The `events` member as given.
 * @returns A frozen object holding the bound hook, or an empty one when none was given.
 * @throws DatabaseException `database.invalid_options` naming `events.onEvent`.
 */
function resolveEvents(value: unknown): IDatabaseEvents {
  if (value === undefined) {
    return Object.freeze({})
  }
  if (!isDictionary(value)) {
    throw refuse('events.onEvent', 'must be an object that holds the hook')
  }
  const { onEvent } = value
  if (onEvent === undefined) {
    return Object.freeze({})
  }
  if (typeof onEvent !== 'function') {
    throw refuse('events.onEvent', RULES.function)
  }
  const hook = onEvent.bind(value) as NonNullable<IDatabaseEvents['onEvent']>
  return Object.freeze({ onEvent: hook })
}

/**
 * Validates the module options and applies the defaults.
 *
 * `isGlobal` is not read: the module consumes it before the factory resolves. A property the
 * options do not define is ignored, never coerced.
 *
 * @param options - The options as the application wrote them.
 * @returns The resolved options, frozen at every level but the adapter objects, which own pools.
 * @throws DatabaseException `database.invalid_options` for the first rule broken, naming the
 *   option path and a fixed rule and never the value; `database.adapter_incompatible` for an
 *   adapter built for another contract version.
 */
export function validateOptions(options: unknown): ResolvedDatabaseModuleOptions {
  if (!isDictionary(options)) {
    throw refuse('options', RULES.object)
  }
  const { connections, shutdownTimeoutMs, events, isOutageTranslationEnabled } = options
  return Object.freeze({
    connections: resolveConnections(connections),
    shutdownTimeoutMs: resolveShutdownTimeout(shutdownTimeoutMs),
    events: resolveEvents(events),
    isOutageTranslationEnabled: resolveBoolean(
      isOutageTranslationEnabled,
      'isOutageTranslationEnabled',
      DEFAULT_MODULE_OPTIONS.isOutageTranslationEnabled
    )
  })
}
