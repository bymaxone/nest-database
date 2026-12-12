/**
 * The options of the core module.
 *
 * Layer: interface. Types only: the module validates them at registration, before any connection
 * is made, and `details` of a refusal names an option path, never its value.
 */

import type { DatabaseOutageClassifier } from '../outage/classify'
import type { IDatabaseAdapter } from './database-adapter.interface'
import type { IDatabaseEvents } from './database-events.interface'
import type {
  DynamicModule,
  ForwardReference,
  InjectionToken,
  OptionalFactoryDependency,
  Type
} from '@nestjs/common'

export type { DatabasePoolOptions, ResolvedDatabasePoolOptions } from '../../shared'

/** The registration of one named connection. */
export interface DatabaseConnectionOptions {
  /** Unique name, `^[a-z][a-z0-9_]{0,31}$`. Default: `'default'`. */
  name?: string
  /** The engine adapter, built by its factory, for example `postgresAdapter({...})`. */
  adapter: IDatabaseAdapter
  /** Skip the boot-time ping. Default: `false` (an unreachable database stops the boot). */
  isLazy?: boolean
  /** Count this connection in the readiness probe. Default: `true`. */
  isRequiredForReadiness?: boolean
  /** Extra outage classifiers for errors that wrap the driver's (an ORM's own error classes). */
  outageClassifiers?: readonly DatabaseOutageClassifier[]
}

/** The options of `BymaxDatabaseModule.forRoot`. */
export interface BymaxDatabaseModuleOptions {
  /** One to eight connections with unique names. */
  connections: readonly DatabaseConnectionOptions[]
  /** Time limit for closing every pool at shutdown. 100 to 2147483647 ms. Default: 5000. */
  shutdownTimeoutMs?: number
  /** Lifecycle and pool event hook (logger plug-in). */
  events?: IDatabaseEvents
  /**
   * Whether the module's global interceptor translates outages for every route handler.
   * Default: `true`. With `false` the global interceptor passes every error through untouched.
   */
  isOutageTranslationEnabled?: boolean
  /**
   * Default: `true`. For `forRootAsync` the flag is decided before the factory resolves: pass
   * `isGlobal` at the `forRootAsync({ isGlobal, ... })` call site.
   */
  isGlobal?: boolean
}

/**
 * The options of `BymaxDatabaseModule.forRootAsync`.
 *
 * `forRootAsync` accepts the async-options type the module builder generates, a superset of this
 * interface that also admits `useClass` and `useExisting`. `isGlobal` is decided at the call site:
 * it is mapped to `DynamicModule.global` before the factory resolves.
 */
export interface BymaxDatabaseModuleAsyncOptions {
  /** Modules whose providers the factory injects. */
  imports?: (Type | DynamicModule | ForwardReference)[]
  /** Providers handed to the factory, in order. */
  inject?: (InjectionToken | OptionalFactoryDependency)[]
  /**
   * Builds the options. Declared with method syntax so its parameters are checked bivariantly: a
   * factory typed `(config: ConfigService) => ...` is assignable although the injected values
   * arrive as `unknown`.
   */
  useFactory(...args: unknown[]): Promise<BymaxDatabaseModuleOptions> | BymaxDatabaseModuleOptions
  /** Whether the module is global. Default: `true`. */
  isGlobal?: boolean
}
