/**
 * The observer the core hands every adapter.
 *
 * Layer: tally. An adapter reports into it from inside its pool callbacks, where a throw would be
 * an unhandled error: the contract says it never throws, so each method reads the observation
 * inside `try`/`catch`, drops what is outside a closed set and absorbs whatever else goes wrong.
 */
import { DATABASE_CANCEL_NOT_SENT_REASONS } from '../../shared'
import { isMemberOf } from './closed-set'

import type { DatabaseEngine } from '../../shared'
import type { DatabaseEventHook } from '../connection/database-event-hook'
import type { IDatabaseAdapterObserver } from '../interfaces/database-adapter.interface'
import type { AcquisitionListeners } from './acquisition-listeners'
import type { ConnectionTally } from './connection-tally'

/** What an observer reports into. */
export interface AdapterObserverParts {
  /** The registered connection name. */
  readonly connection: string
  /** The engine of the connection's adapter. */
  readonly engine: DatabaseEngine
  /** The tally the observations are counted in. */
  readonly tally: ConnectionTally
  /** The listeners an acquisition is announced to. */
  readonly listeners: AcquisitionListeners
  /** The hook the pool events are emitted through. */
  readonly hook: DatabaseEventHook
}

/**
 * Tells whether the detail an event carries is the one its name allows.
 *
 * @param event - The event name, as the adapter reported it.
 * @param reason - The `reason` the adapter reported.
 * @returns `false` only for a `cancel_not_sent` whose reason is outside its closed set.
 */
function isEventDetailValid(event: unknown, reason: unknown): boolean {
  return event !== 'cancel_not_sent' || isMemberOf(DATABASE_CANCEL_NOT_SENT_REASONS, reason)
}

/**
 * Builds the observer of one connection.
 *
 * `acquire` counts the acquisition and announces it to the listeners; `event` counts the pool event
 * and emits it through the hook, with the original `error` for `idle_error` only and the `reason` for
 * `cancel_not_sent` only, never rethrown; a `cancel_not_sent` whose reason is outside its closed set
 * is dropped, uncounted.
 * An observation outside a closed set, a hostile object and any failure are dropped: neither
 * method throws, for any input.
 *
 * @param parts - The connection, its tally, the listeners and the hook.
 * @returns The observer the adapter is opened with.
 */
export function createAdapterObserver(parts: AdapterObserverParts): IDatabaseAdapterObserver {
  const { connection, engine, tally, listeners, hook } = parts
  return {
    acquire: (observation): void => {
      try {
        const { pool, durationMs, outcome } = observation
        if (tally.recordAcquisition(pool, durationMs, outcome)) {
          listeners.notify({ connection, engine, pool, durationMs, outcome })
        }
      } catch {
        // The contract says the observer never throws; a hostile observation is dropped.
      }
    },
    event: (observation): void => {
      try {
        const { pool, event, error, reason } = observation
        if (isEventDetailValid(event, reason) && tally.recordPoolEvent(pool, event)) {
          hook.emit(event, {
            connection,
            engine,
            pool,
            ...(event === 'idle_error' ? { error } : {}),
            ...(event === 'cancel_not_sent' ? { reason } : {})
          })
        }
      } catch {
        // The contract says the observer never throws; a hostile observation is dropped.
      }
    }
  }
}
