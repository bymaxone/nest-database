/**
 * Helpers shared by the specs of the connection registry and its lifecycle.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package).
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { validateOptions } from '../../src/server/config/validate-options'
import { ConnectionRegistry } from '../../src/server/connection/connection-registry'
import { createDatabaseEventHook } from '../../src/server/connection/database-event-hook'

import type {
  DatabaseCloseResult,
  IDatabaseAdapter
} from '../../src/server/interfaces/database-adapter.interface'
import type { DatabaseOutageClassifier } from '../../src/server/outage/classify'
import type { DatabaseEventName } from '../../src/shared'

/** One event the application's hook received. */
export type RecordedEvent = readonly [DatabaseEventName, Readonly<Record<string, unknown>>]

/** One connection a test registers. */
export interface ConnectionSpec {
  /** The registered name. */
  readonly name: string
  /** The adapter; a fake adapter by default. */
  readonly adapter?: IDatabaseAdapter
  /** Whether the connection is lazy. */
  readonly isLazy?: boolean
  /** Whether the readiness probe counts the connection. */
  readonly isRequiredForReadiness?: boolean
  /** The extra outage classifiers. */
  readonly outageClassifiers?: readonly DatabaseOutageClassifier[]
}

/** A registry with the events its hook delivered. */
export interface RegistryRig {
  /** The registry under test. */
  readonly registry: ConnectionRegistry
  /** Every event delivered to the hook, in order. */
  readonly events: RecordedEvent[]
}

/**
 * Builds a registry on validated options, with a hook that records.
 *
 * @param connections - The connections, in declaration order.
 * @param shutdownTimeoutMs - The shutdown time limit; the default one when omitted.
 * @returns The registry and the recorded events.
 */
export function buildRegistry(
  connections: readonly ConnectionSpec[],
  shutdownTimeoutMs?: number
): RegistryRig {
  const events: RecordedEvent[] = []
  const options = validateOptions({
    connections: connections.map((connection) => ({
      adapter: createFakeAdapter(),
      ...connection
    })),
    ...(shutdownTimeoutMs === undefined ? {} : { shutdownTimeoutMs })
  })
  const hook = createDatabaseEventHook({
    onEvent: (event, data) => {
      events.push([event, data])
    }
  })
  return { registry: new ConnectionRegistry(options, hook), events }
}

/**
 * Wraps a fake adapter and replaces its `close`.
 *
 * @param close - What `close` does.
 * @param engine - The engine the adapter reports.
 * @returns An adapter that behaves as a fake one but for `close`.
 */
export function withClose(
  close: (options: { deadlineMs: number }) => Promise<DatabaseCloseResult>,
  engine = 'fake'
): IDatabaseAdapter {
  return { ...createFakeAdapter({ engine }), close }
}

/**
 * Lists the names of the recorded events.
 *
 * @param events - The recording.
 * @returns The names, in order.
 */
export function eventNames(events: readonly RecordedEvent[]): DatabaseEventName[] {
  return events.map(([event]) => event)
}

/**
 * Lists the events with their connection, as `name:connection`.
 *
 * @param events - The recording.
 * @returns One label per event, in order.
 */
export function eventLabels(events: readonly RecordedEvent[]): string[] {
  return events.map(([event, data]) => `${event}:${String(data.connection)}`)
}
