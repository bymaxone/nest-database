/**
 * The connection registry: one entry per registered connection, in declaration order.
 *
 * Layer: connection. The registry holds, for each connection, its adapter, its tally and the
 * observer the adapter reports into; the lifecycle functions open, verify and close the adapters
 * through it, and `DatabaseService` resolves connections by name from it. It names no engine and
 * imports no driver: everything engine-specific is behind `IDatabaseAdapter`.
 */
import { DEFAULT_DATABASE_CONNECTION } from '../bymax-database.constants'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import { AcquisitionListeners } from '../tally/acquisition-listeners'
import { createAdapterObserver } from '../tally/adapter-observer'
import { ConnectionTally } from '../tally/connection-tally'

import type { DatabaseEngine } from '../../shared'
import type { ResolvedDatabaseModuleOptions } from '../config/resolved-options'
import type {
  IDatabaseAdapter,
  IDatabaseAdapterObserver
} from '../interfaces/database-adapter.interface'
import type { DatabaseOutageClassifier } from '../outage/classify'
import type { DatabaseEventHook } from './database-event-hook'

/** Where the connections are in their life: the states of the adapter lifecycle. */
export type ConnectionRegistryState = 'created' | 'open' | 'closing' | 'closed'

/** One registered connection. */
export interface ConnectionEntry {
  /** The registered name. */
  readonly name: string
  /** The adapter this connection owns. */
  readonly adapter: IDatabaseAdapter
  /** The engine of the adapter, read once when the registry was built. */
  readonly engine: DatabaseEngine
  /** Whether the boot-time ping is skipped. */
  readonly isLazy: boolean
  /** Whether the readiness probe counts this connection. */
  readonly isRequiredForReadiness: boolean
  /** The extra outage classifiers of this connection. */
  readonly outageClassifiers: readonly DatabaseOutageClassifier[]
  /** The counts of this connection. */
  readonly tally: ConnectionTally
  /** What the adapter reports its pool events and acquisitions into. */
  readonly observer: IDatabaseAdapterObserver
}

/** The connections of one module, their tallies and their lifecycle state. */
export class ConnectionRegistry {
  /** The connections, frozen, in declaration order. */
  readonly entries: readonly ConnectionEntry[]

  /** The listeners every connection's observer announces acquisitions to. */
  readonly acquisitionListeners = new AcquisitionListeners()

  /** The hook the lifecycle emits its events through. */
  readonly hook: DatabaseEventHook

  /** The time limit for closing every pool, in milliseconds. */
  readonly shutdownTimeoutMs: number

  readonly #byName: ReadonlyMap<string, ConnectionEntry>

  #state: ConnectionRegistryState = 'created'

  #closing: Promise<void> | undefined

  /**
   * Builds the registry; no adapter is opened.
   *
   * @param options - The validated options.
   * @param hook - The hook events are emitted through.
   */
  constructor(options: ResolvedDatabaseModuleOptions, hook: DatabaseEventHook) {
    this.hook = hook
    this.shutdownTimeoutMs = options.shutdownTimeoutMs
    this.entries = Object.freeze(
      options.connections.map((connection) => {
        const { name, adapter } = connection
        const engine = adapter.engine
        const tally = new ConnectionTally(name, engine)
        return Object.freeze({
          name,
          adapter,
          engine,
          isLazy: connection.isLazy,
          isRequiredForReadiness: connection.isRequiredForReadiness,
          outageClassifiers: connection.outageClassifiers,
          tally,
          observer: createAdapterObserver({
            connection: name,
            engine,
            tally,
            listeners: this.acquisitionListeners,
            hook
          })
        })
      })
    )
    this.#byName = new Map(this.entries.map((entry) => [entry.name, entry]))
  }

  /**
   * Where the connections are: `created` before every adapter opened, `open` after, `closing`
   * while the pools close and `closed` once they have. A use outside `open` is `database.not_ready`.
   */
  get state(): ConnectionRegistryState {
    return this.#state
  }

  /**
   * Moves the registry to another state. Called by the lifecycle functions only.
   *
   * @param state - The state the connections entered.
   */
  setState(state: ConnectionRegistryState): void {
    this.#state = state
  }

  /**
   * Runs the close once: a later call, while it runs or after, returns the first call's promise.
   *
   * @param run - Starts the close.
   * @returns The promise of the first call.
   */
  closeOnce(run: () => Promise<void>): Promise<void> {
    this.#closing ??= run()
    return this.#closing
  }

  /**
   * Lists the registered names.
   *
   * @returns The names, in declaration order.
   */
  names(): readonly string[] {
    return this.entries.map((entry) => entry.name)
  }

  /**
   * Tells whether a name is registered.
   *
   * @param name - Any value; only an exact registered name is found.
   * @returns `true` when a connection is registered under the name.
   */
  has(name: string): boolean {
    return this.#byName.has(name)
  }

  /**
   * Finds a connection. An omitted name means `default`.
   *
   * @param name - The registered name; `undefined` for `default`.
   * @returns The entry.
   * @throws DatabaseException `database.connection_not_found`, with no `details`: the caller's
   *   string is not a registered name, and only a registered name may appear in `details`.
   */
  resolve(name?: string): ConnectionEntry {
    const entry = this.#byName.get(name ?? DEFAULT_DATABASE_CONNECTION)
    if (entry === undefined) {
      throw new DatabaseException(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
    }
    return entry
  }
}
