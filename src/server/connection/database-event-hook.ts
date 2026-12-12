/**
 * The one path through which the core calls `events.onEvent`.
 *
 * Layer: connection support. A hook is application code: whatever it does, a pool, a read or a
 * shutdown must go on exactly as it would have without it. The wrapper therefore calls the hook
 * synchronously, absorbs a throw, and reports the first failure of a run as a `hook_failed` event
 * on the hook's next call. The payload of every event may carry `error`, the original value, on
 * `idle_error` and `unavailable` only; it may name a host and must never be forwarded to a client.
 */
import type { DatabaseEventName } from '../../shared'
import type { IDatabaseEvents } from '../interfaces/database-events.interface'

/** The data of one event: the keys the specification lists for that event, and no others. */
type EventData = Readonly<Record<string, unknown>>

/** The keys that attribute an event to a connection. */
interface EventOrigin {
  connection?: string
  engine?: string
}

/** What the core emits events through. */
export interface DatabaseEventHook {
  /**
   * Delivers one event to the application's hook.
   *
   * The call is synchronous and never throws. The data is copied and frozen before delivery, so
   * neither side can change what the other received. A throw is absorbed and reported once, as
   * `hook_failed` with the `connection` and `engine` of the event that failed, on the next call;
   * a hook that keeps throwing is reported once until a call returns normally. A promise the hook
   * returns is neither awaited nor given a rejection handler.
   *
   * @param event - The event name.
   * @param data - The keys of the event. `error`, present on `idle_error` and `unavailable` only,
   *   may name a host and must never be forwarded to a client.
   */
  readonly emit: (event: DatabaseEventName, data: EventData) => void
}

/** The hook of an application that gave no `onEvent`. */
const SILENT_HOOK: DatabaseEventHook = Object.freeze({
  emit: (): void => undefined
})

/**
 * Reads the keys that attribute an event to a connection.
 *
 * @param data - The data of one event.
 * @returns `connection` and `engine`, each only when the data carries it as a string.
 */
function originOf(data: EventData): EventOrigin {
  const { connection, engine } = data
  return {
    ...(typeof connection === 'string' ? { connection } : {}),
    ...(typeof engine === 'string' ? { engine } : {})
  }
}

/**
 * Tells whether an event carries any attribution.
 *
 * @param origin - The keys read from an event.
 * @returns `true` when at least one of `connection` and `engine` is present.
 */
function isAttributed(origin: EventOrigin): boolean {
  return origin.connection !== undefined || origin.engine !== undefined
}

/**
 * Builds the wrapper around the application's hook.
 *
 * @param events - The validated events option; an object without `onEvent` yields a hook that
 *   does nothing.
 * @returns The hook every component emits through.
 */
export function createDatabaseEventHook(events: IDatabaseEvents): DatabaseEventHook {
  const { onEvent } = events
  if (onEvent === undefined) {
    return SILENT_HOOK
  }
  let pending: EventOrigin | undefined
  let isInRun = false

  const deliver = (event: DatabaseEventName, payload: EventData): void => {
    try {
      onEvent.call(events, event, payload)
      isInRun = false
    } catch {
      if (!isInRun) {
        pending = originOf(payload)
      }
      isInRun = true
    }
  }

  return {
    emit: (event, data): void => {
      const payload = Object.freeze({ ...data })
      if (pending !== undefined) {
        const failed = pending
        pending = undefined
        deliver('hook_failed', Object.freeze(isAttributed(failed) ? failed : originOf(payload)))
      }
      deliver(event, payload)
    }
  }
}
