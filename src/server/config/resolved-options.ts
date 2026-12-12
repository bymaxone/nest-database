/**
 * The module options after validation, with every default applied.
 *
 * Layer: internal types. The registry and the service read this form and never the options the
 * application wrote, so a default is applied in one place only.
 */
import type { IDatabaseAdapter } from '../interfaces/database-adapter.interface'
import type { IDatabaseEvents } from '../interfaces/database-events.interface'
import type { DatabaseOutageClassifier } from '../outage/classify'

/** One connection of the resolved options. */
export interface ResolvedDatabaseConnection {
  /** The registered name: the given one, or `default` when none was given. */
  readonly name: string
  /** The adapter instance this connection owns. */
  readonly adapter: IDatabaseAdapter
  /** Whether the boot-time ping is skipped. */
  readonly isLazy: boolean
  /** Whether the readiness probe counts this connection. */
  readonly isRequiredForReadiness: boolean
  /** The extra outage classifiers, in the order they were given. */
  readonly outageClassifiers: readonly DatabaseOutageClassifier[]
}

/** The validated module options with every default applied; frozen at every level but the adapters. */
export interface ResolvedDatabaseModuleOptions {
  /** One to eight connections with unique names, in declaration order. */
  readonly connections: readonly ResolvedDatabaseConnection[]
  /** The time limit for closing every pool at shutdown, in milliseconds. */
  readonly shutdownTimeoutMs: number
  /** The event hook; empty when the application gave none. */
  readonly events: IDatabaseEvents
  /** Whether the global interceptor translates outages. */
  readonly isOutageTranslationEnabled: boolean
}
