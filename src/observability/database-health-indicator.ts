/**
 * `DatabaseHealthIndicator`: the readiness check of the registered connections.
 *
 * Layer: observability. The indicator probes the application pool on purpose: an exhausted pool
 * makes the probe time out and readiness go `down`, because the process cannot then serve database
 * work, and a probe on a reserved connection would hide exactly that saturation. An application
 * that prefers otherwise sets `isRequiredForReadiness: false` on the connection. The aggregator
 * serves `details` verbatim when the application enables it, so the result carries only connection
 * names and closed-set words: never an error message, a host, a stack or a `cause`.
 */
import { BymaxHealthIndicator } from '@bymax-one/nest-core/health'
import { Inject, Injectable } from '@nestjs/common'

import {
  BYMAX_DATABASE_OPTIONS,
  DATABASE_ERROR_CODES,
  DATABASE_OUTAGE_REASONS,
  DEFAULT_DATABASE_CONNECTION,
  DatabaseException,
  DatabaseService
} from '@bymax-one/nest-database'

import type { HealthIndicatorResult, IHealthIndicator } from '@bymax-one/nest-core/health'
import type { BymaxDatabaseModuleOptions, DatabaseOutageReason } from '@bymax-one/nest-database'

/** The name the indicator reports in the readiness response. */
export const DATABASE_HEALTH_INDICATOR_NAME = 'database'

/** How long one connection has to answer the probe, in milliseconds. */
const READINESS_PING_TIMEOUT_MS = 2000

/** What the probe of one connection found. */
interface ProbeResult {
  /** The registered connection name. */
  readonly name: string
  /** Whether the connection's state decides the readiness status. */
  readonly isRequired: boolean
  /** The reason the connection is down; `null` when it answered. */
  readonly failure: DatabaseOutageReason | 'unknown' | null
}

/**
 * Reads the reason out of a rejected ping.
 *
 * Only a `database.unavailable` exception whose `details.reason` is a member of the closed set
 * yields a reason; every other rejection is `unknown`, and nothing else of it is read.
 *
 * @param rejection - Whatever the ping rejected with.
 * @returns A member of `DATABASE_OUTAGE_REASONS`, or `'unknown'`.
 */
function reasonOf(rejection: unknown): DatabaseOutageReason | 'unknown' {
  if (
    rejection instanceof DatabaseException &&
    rejection.code === DATABASE_ERROR_CODES.UNAVAILABLE
  ) {
    const reason = rejection.details?.reason
    const known = DATABASE_OUTAGE_REASONS.find((member) => member === reason)
    return known ?? 'unknown'
  }
  return 'unknown'
}

/**
 * Readiness indicator for the connections registered with `BymaxDatabaseModule`.
 *
 * The class is a singleton with no request-scoped dependency. Provide it in a module the
 * application's health module discovers; it writes nothing and never rejects.
 */
@BymaxHealthIndicator()
@Injectable()
export class DatabaseHealthIndicator implements IHealthIndicator {
  /** The name reported in the readiness response. */
  readonly name = DATABASE_HEALTH_INDICATOR_NAME

  readonly #database: DatabaseService

  readonly #options: BymaxDatabaseModuleOptions

  /**
   * Builds the indicator.
   *
   * @param database - The core service whose `ping` runs on the application pool.
   * @param options - The options the core module was registered with, read for
   *   `isRequiredForReadiness`, which `DatabaseService` does not expose.
   */
  constructor(
    @Inject(DatabaseService) database: DatabaseService,
    @Inject(BYMAX_DATABASE_OPTIONS) options: BymaxDatabaseModuleOptions
  ) {
    this.#database = database
    this.#options = options
  }

  /**
   * Pings every registered connection in parallel and folds the answers into one result.
   *
   * @param signal - The aggregator's signal, passed to every ping; an abort ends them all.
   * @returns `up` when every connection required for readiness answered, `down` otherwise.
   *   `details.connections` lists every connection, required or not, as `up` or `down`;
   *   `details.reasons` is present only when a connection is down and maps its name to a member of
   *   `DATABASE_OUTAGE_REASONS` or `'unknown'`. Never rejects.
   */
  async check(signal?: AbortSignal): Promise<HealthIndicatorResult> {
    const probes = await Promise.all(
      this.#options.connections.map((connection) =>
        this.#probe(
          connection.name ?? DEFAULT_DATABASE_CONNECTION,
          connection.isRequiredForReadiness ?? true,
          signal
        )
      )
    )
    const down = probes.filter((probe) => probe.failure !== null)
    const connections = Object.fromEntries(
      probes.map((probe) => [probe.name, probe.failure === null ? 'up' : 'down'])
    )
    const status = down.some((probe) => probe.isRequired) ? 'down' : 'up'
    if (down.length === 0) {
      return { status, details: { connections } }
    }
    const reasons = Object.fromEntries(down.map((probe) => [probe.name, probe.failure]))
    return { status, details: { connections, reasons } }
  }

  /**
   * Pings one connection and keeps nothing of a failure but its closed-set reason.
   *
   * @param name - The registered connection name.
   * @param isRequired - Whether the connection decides the readiness status.
   * @param signal - The aggregator's signal, when it gave one.
   * @returns The finding; never rejects.
   */
  async #probe(
    name: string,
    isRequired: boolean,
    signal: AbortSignal | undefined
  ): Promise<ProbeResult> {
    try {
      await this.#database.ping(
        signal === undefined
          ? { connection: name, timeoutMs: READINESS_PING_TIMEOUT_MS }
          : { connection: name, timeoutMs: READINESS_PING_TIMEOUT_MS, signal }
      )
      return { name, isRequired, failure: null }
    } catch (rejection) {
      return { name, isRequired, failure: reasonOf(rejection) }
    }
  }
}
