/**
 * `DatabaseService`: the single core service an application injects.
 *
 * Layer: service. It resolves a named connection and its handle, answers a liveness question
 * without the caller knowing the engine, translates errors into the outage exception, reports the
 * pool figures and carries the tally that `./observability` publishes and `./admin` feeds. It runs
 * no query of the application's, exposes no query method and holds no engine knowledge: everything
 * engine-specific is behind the adapter.
 */
import { Inject, Injectable } from '@nestjs/common'

import { DATABASE_ADMIN_READ_NAMES, DATABASE_ADMIN_READ_OUTCOMES } from '../../shared'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import { BYMAX_DATABASE_REGISTRY } from '../internal-tokens'
import {
  isUnavailableError,
  toUnavailableException,
  translateAcrossConnections
} from '../outage/classify'
import { isMemberOf } from '../tally/closed-set'
import { pingConnection } from './ping'
import { readPingOptions } from './ping-options'

import type {
  DatabaseAcquireObservation,
  DatabaseAdminReadObservation,
  DatabaseEngine,
  DatabasePoolSnapshot,
  DatabaseTallySnapshot
} from '../../shared'
import type { ConnectionEntry, ConnectionRegistry } from '../connection/connection-registry'
import type { DatabaseExceptionDetails } from '../errors/database-exception-details'
import type { IDatabaseAdapter } from '../interfaces/database-adapter.interface'
import type { DatabasePingOptions } from './ping-options'

/**
 * Builds the refusal of an observation that is not a member of its closed sets.
 *
 * @param parameter - The member of the observation that failed.
 * @returns The exception to throw.
 */
function refuseObservation(parameter: string): DatabaseException {
  return new DatabaseException(DATABASE_ERROR_CODES.INVALID_QUERY, {
    parameter
  } satisfies DatabaseExceptionDetails)
}

/**
 * Reads the members of an observation once.
 *
 * @param observation - Whatever the caller passed.
 * @returns Its four members, unvalidated.
 * @throws DatabaseException `database.invalid_query` naming `observation` when it is not an object.
 */
function readObservation(observation: unknown): Readonly<Record<string, unknown>> {
  if (typeof observation !== 'object' || observation === null) {
    throw refuseObservation('observation')
  }
  const { connection, read, outcome, isCached } = observation as Record<string, unknown>
  return { connection, read, outcome, isCached }
}

/**
 * The single core service the application injects.
 *
 * Every method that takes a connection name resolves an omitted name to `default`, and refuses an
 * unknown name with `database.connection_not_found`. A value an error carries never reaches a
 * result of this service except on `cause`.
 */
@Injectable()
export class DatabaseService {
  readonly #registry: ConnectionRegistry

  /**
   * Builds the service.
   *
   * @param registry - The connection registry, with every adapter already open.
   */
  constructor(@Inject(BYMAX_DATABASE_REGISTRY) registry: ConnectionRegistry) {
    this.#registry = registry
  }

  /**
   * Lists the registered connection names.
   *
   * @returns The names, in declaration order, in a frozen array.
   */
  connectionNames(): readonly string[] {
    return Object.freeze(this.#registry.names())
  }

  /**
   * Tells whether a name is registered.
   *
   * @param name - Any value; only an exact registered name is found.
   * @returns `true` when `name` is registered. Never throws.
   */
  hasConnection(name: string): boolean {
    return this.#registry.has(name)
  }

  /**
   * Reads the engine of a connection.
   *
   * @param name - Connection name. Default: `'default'`.
   * @returns The engine its adapter speaks.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   */
  engineOf(name?: string): DatabaseEngine {
    return this.#registry.resolve(name).engine
  }

  /**
   * The handle the application queries through. The type parameter is a claim by the caller; the
   * typed way to obtain a handle is the adapter's own provider.
   *
   * @param name - Connection name. Default: `'default'`.
   * @returns The adapter's native handle.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   * @throws DatabaseException `database.not_ready` before the connection was opened
   *   (`reason: 'not_open'`) or after shutdown has begun (`reason: 'closed'`).
   */
  handle<THandle = unknown>(name?: string): THandle {
    const entry = this.#registry.resolve(name)
    const { state } = this.#registry
    if (state !== 'open') {
      throw new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, {
        reason: state === 'created' ? 'not_open' : 'closed'
      } satisfies DatabaseExceptionDetails)
    }
    return entry.adapter.handle() as THandle
  }

  /**
   * Gives the adapter itself, for library code that needs the contract.
   *
   * @param name - Connection name. Default: `'default'`.
   * @returns The adapter.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   */
  adapter(name?: string): IDatabaseAdapter {
    return this.#registry.resolve(name).adapter
  }

  /**
   * One round trip on the application pool.
   *
   * @param options.connection - Connection name. Default: `'default'`.
   * @param options.timeoutMs - An integer from 100 to 60000. Default: 2000.
   * @param options.signal - Aborts the wait; the promise then rejects with the signal's reason.
   * @returns Resolves when the database answered in time.
   * @throws DatabaseException `database.unavailable`, the driver's error on `cause`; at the
   *   deadline, reason `timeout` with a `TimeoutError` on `cause`.
   * @throws DatabaseException `database.invalid_query` for a bad argument.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   * @throws Any other rejection of the adapter, such as `database.not_ready`, by identity: an
   *   authentication failure is not an outage.
   */
  async ping(options?: DatabasePingOptions): Promise<void> {
    const { connection, timeoutMs, signal } = readPingOptions(options)
    const entry = this.#registry.resolve(connection)
    await pingConnection(entry, { timeoutMs, signal }, this.#registry.hook.emit)
  }

  /**
   * `ping` that resolves `false` instead of rejecting. A bad argument, and an unknown connection
   * name, still reject.
   *
   * @param options - As for `ping`.
   * @returns `true` when the database answered in time; `false` for any failure of the ping.
   * @throws DatabaseException `database.invalid_query` for a bad argument.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   */
  async isHealthy(options?: DatabasePingOptions): Promise<boolean> {
    const { connection, timeoutMs, signal } = readPingOptions(options)
    const entry = this.#registry.resolve(connection)
    try {
      await pingConnection(entry, { timeoutMs, signal }, this.#registry.hook.emit)
      return true
    } catch {
      return false
    }
  }

  /**
   * Reads the counts of both pools. Synchronous: no I/O.
   *
   * @param name - Connection name. Default: `'default'`.
   * @returns The connection, its engine and the figures of both pools.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   */
  poolSnapshot(name?: string): DatabasePoolSnapshot {
    const entry = this.#registry.resolve(name)
    const { engine, application, admin } = entry.adapter.poolSnapshot()
    return { connection: entry.name, engine, application, admin }
  }

  /**
   * Walks `error` and its `cause` chain (at most 8 links, cycle-safe) through the connection's
   * `outageClassifiers` and the adapter's classifier. Emits nothing.
   *
   * @param error - Any thrown value.
   * @param name - Connection name. Default: `'default'`.
   * @returns `true` when `error` is a `database.unavailable` exception or a link of it is an
   *   outage; `false` for any other value, any other `DatabaseException` included.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   */
  isUnavailableError(error: unknown, name?: string): boolean {
    return isUnavailableError(error, this.#registry.resolve(name))
  }

  /**
   * Turns an error into the outage exception for one connection.
   *
   * @param error - Any thrown value.
   * @param name - Connection name. Default: `'default'`.
   * @returns The exception to throw: `error` itself when it already is `database.unavailable`;
   *   a new one, with one `unavailable` event, for an outage; `null` for anything else.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   */
  toUnavailable(error: unknown, name?: string): DatabaseException | null {
    return toUnavailableException(error, this.#registry.resolve(name), this.#registry.hook.emit)
  }

  /**
   * Runs database work and translates an outage.
   *
   * @param work - The database work. Called exactly once, after the name was resolved.
   * @param name - Connection name. Default: `'default'`.
   * @returns What `work` resolved.
   * @throws DatabaseException `database.unavailable` when `work` failed because the database is
   *   unreachable; otherwise whatever `work` threw, unchanged and by identity.
   * @throws DatabaseException `database.connection_not_found` for an unknown name, without
   *   calling `work`.
   */
  async guard<T>(work: () => Promise<T>, name?: string): Promise<T> {
    const entry = this.#registry.resolve(name)
    try {
      return await work()
    } catch (error) {
      throw toUnavailableException(error, entry, this.#registry.hook.emit) ?? error
    }
  }

  /**
   * `toUnavailable` for a caller that does not know which connection an error came from: every
   * registered connection is asked, in declaration order. `details.connection` is set only when
   * exactly one connection recognised the error.
   *
   * @param error - Any thrown value.
   * @returns The exception to throw; `error` itself when it already is `database.unavailable`;
   *   `null` when no connection recognises an outage in it. Never throws.
   */
  translateOutage(error: unknown): DatabaseException | null {
    try {
      return translateAcrossConnections(error, this.#registry.entries, this.#registry.hook.emit)
    } catch {
      return null
    }
  }

  /**
   * Reads the counts the core keeps for one connection.
   *
   * @param name - Connection name. Default: `'default'`.
   * @returns A copy, frozen at every depth and not updated after it is returned, with every member
   *   of every closed set present, zero included.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   */
  tallySnapshot(name?: string): DatabaseTallySnapshot {
    return this.#registry.resolve(name).tally.snapshot()
  }

  /**
   * Adds one admin read to the tally. Called by `DatabaseAdminService` once per read, after its
   * outcome is known. An observation with `isCached: true` adds to `adminCacheHits` and to nothing
   * else, because no statement reached the server.
   *
   * @param observation - The connection, the read and its outcome, each a member of a closed set.
   * @throws DatabaseException `database.connection_not_found` for an unknown connection.
   * @throws DatabaseException `database.invalid_query` naming `observation`, `read`, `outcome` or
   *   `isCached` when it is not what it must be, so that an open value never becomes a metric
   *   label; the tally is untouched.
   */
  recordAdminRead(observation: DatabaseAdminReadObservation): void {
    const { connection, read, outcome, isCached } = readObservation(observation)
    const entry = this.#entryNamed(connection)
    if (!isMemberOf(DATABASE_ADMIN_READ_NAMES, read)) {
      throw refuseObservation('read')
    }
    if (!isMemberOf(DATABASE_ADMIN_READ_OUTCOMES, outcome)) {
      throw refuseObservation('outcome')
    }
    if (typeof isCached !== 'boolean') {
      throw refuseObservation('isCached')
    }
    entry.tally.recordAdminRead(read, outcome, isCached)
  }

  /**
   * Registers a listener for acquisitions on every connection and both pools. A listener that
   * throws is absorbed and never stops another listener or the pool.
   *
   * @param listener - Called synchronously, once per acquisition that ends after registration.
   * @returns A function that removes the listener. Calling it twice is harmless.
   */
  observeAcquisitions(listener: (observation: DatabaseAcquireObservation) => void): () => void {
    return this.#registry.acquisitionListeners.add(listener)
  }

  /**
   * Finds the connection an observation names.
   *
   * @param connection - Whatever the observation carried as `connection`.
   * @returns The entry. An omitted or non-string name is not `default`: it is unknown.
   * @throws DatabaseException `database.connection_not_found` when no connection has that name.
   */
  #entryNamed(connection: unknown): ConnectionEntry {
    if (typeof connection !== 'string' || !this.#registry.has(connection)) {
      throw new DatabaseException(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
    }
    return this.#registry.resolve(connection)
  }
}
