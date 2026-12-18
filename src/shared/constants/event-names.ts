/**
 * The closed set of lifecycle event names a connection reports.
 *
 * Layer: shared constants. Imports nothing.
 */

/**
 * The names `events.onEvent` is called with, in the order a connection meets them.
 *
 * The array is frozen: a name is also a log code and a metric label, so no caller can add a member
 * at run time.
 */
export const DATABASE_EVENT_NAMES = Object.freeze([
  'pool_opened', // open() resolved
  'ready', // the boot ping succeeded
  'connection_opened', // a pool opened a connection
  'connection_closed', // a pool closed a connection
  'idle_error', // an idle connection failed; the pool replaced it
  'cancel_not_sent', // a read ran past its deadline and the server was not told to stop it
  'unavailable', // an error was translated to database.unavailable (by guard, toUnavailable or the interceptor)
  'closing', // shutdown began
  'closed', // every connection closed
  'shutdown_timeout', // the deadline passed and connections were destroyed
  'hook_failed' // a previous call of onEvent threw
] as const)

/** One event name: a member of {@link DATABASE_EVENT_NAMES}. */
export type DatabaseEventName = (typeof DATABASE_EVENT_NAMES)[number]
