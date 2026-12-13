/**
 * The options of the admin module and their resolved form.
 *
 * Layer: interface. Every bound is checked when the module is wired (`validateAdminOptions`), so a
 * malformed option stops the boot and nothing about the server ever does.
 */
import type {
  DynamicModule,
  ForwardReference,
  InjectionToken,
  OptionalFactoryDependency,
  Type
} from '@nestjs/common'

/** The options of `BymaxDatabaseAdminModule.forRoot`. Every member is optional. */
export interface BymaxDatabaseAdminModuleOptions {
  /** Rows a list returns when the caller gives no `limit`. Integer, 1 to `maxLimit`. Default: `20`. */
  defaultLimit?: number
  /** Hard ceiling of `limit`; a request above it is refused, not clamped. Integer, 1 to 500. Default: `100`. */
  maxLimit?: number
  /** Server-side time limit of one read, in milliseconds. Integer, 100 to 30000. Default: `2000`. */
  readTimeoutMs?: number
  /**
   * How long past `readTimeoutMs` the client waits before it gives up on a read, in milliseconds.
   * Integer, 0 to 5000. Default: `500`.
   */
  deadlineGraceMs?: number
  /**
   * Most UTF-16 units of operation text returned; a surrogate pair is never split. Integer, 0 to
   * 10000. `0` never returns text. Default: `1000`.
   */
  statementTextMaxLength?: number
  /**
   * Most masked client-address groups a session read returns. Integer, 0 to 50. `0` never reads or
   * returns addresses. Default: `10`.
   */
  clientLimit?: number
  /**
   * Most distinct raw client addresses a session read takes from the server before masking.
   * Integer, 1 to 10000. Not used when `clientLimit` is `0`. Default: `1000`.
   */
  clientAddressLimit?: number
  /**
   * Words added to the built-in sensitive patterns. At most 50 entries, each 3 to 64 UTF-16 units
   * with no leading or trailing white space and no control character. They extend the list; nothing
   * removes a built-in one. Default: `[]`.
   */
  additionalSensitivePatterns?: readonly string[]
  /**
   * How long a result is reused for an identical read, in milliseconds. Integer, 0 to 60000. `0`
   * sends every read to the server. Default: `5000`.
   */
  cacheTtlMs?: number
  /** Default `minCalls` of the slow-operation read. Integer, 1 to 1000000. Default: `1`. */
  minCallsDefault?: number
  /** Whether the module is global. Default: `false`. */
  isGlobal?: boolean
}

/**
 * The options of `BymaxDatabaseAdminModule.forRootAsync`.
 *
 * `forRootAsync` accepts the async-options type the module builder generates, a superset of this
 * interface that also admits `useClass` and `useExisting`. `isGlobal` is decided at the call site:
 * it is mapped to `DynamicModule.global` before the factory resolves.
 */
export interface BymaxDatabaseAdminModuleAsyncOptions {
  /** Modules whose providers the factory injects. */
  imports?: (Type | DynamicModule | ForwardReference)[]
  /** Providers handed to the factory, in order. */
  inject?: (InjectionToken | OptionalFactoryDependency)[]
  /**
   * Builds the options. Declared with method syntax so its parameters are checked bivariantly: a
   * factory typed `(config: ConfigService) => ...` is assignable although the injected values
   * arrive as `unknown`.
   */
  useFactory(
    ...args: unknown[]
  ): Promise<BymaxDatabaseAdminModuleOptions> | BymaxDatabaseAdminModuleOptions
  /** Whether the module is global. Default: `false`. */
  isGlobal?: boolean
}

/**
 * The options after validation: every bound present, the sensitive patterns merged, nothing
 * mutable. Internal to the package: the entry does not export it.
 */
export interface ResolvedDatabaseAdminOptions {
  /** Rows a list returns when the caller gives no `limit`. */
  readonly defaultLimit: number
  /** Hard ceiling of `limit`. */
  readonly maxLimit: number
  /** Server-side time limit of one read, in milliseconds. */
  readonly readTimeoutMs: number
  /** Grace added to `readTimeoutMs` for the client deadline, in milliseconds. */
  readonly deadlineGraceMs: number
  /** Most UTF-16 units of operation text returned. */
  readonly statementTextMaxLength: number
  /** Most masked client groups returned. */
  readonly clientLimit: number
  /** Most distinct raw client addresses read from the server. */
  readonly clientAddressLimit: number
  /** Lifetime of a cached result, in milliseconds. */
  readonly cacheTtlMs: number
  /** Default `minCalls` of the slow-operation read. */
  readonly minCallsDefault: number
  /**
   * The patterns applied to operation text: the built-in ones first, then the application's, each
   * lower-cased, without a duplicate.
   */
  readonly sensitivePatterns: readonly string[]
}
