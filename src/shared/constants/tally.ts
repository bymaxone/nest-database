/**
 * The closed sets the tally counts by: acquisition outcomes, pool events, admin reads and their
 * outcomes.
 *
 * Layer: shared constants. Imports nothing.
 */

/**
 * How one attempt to obtain a connection ended.
 *
 * The array is frozen: an outcome is a metric label, so no caller can add a member at run time.
 */
export const DATABASE_ACQUIRE_OUTCOMES = Object.freeze([
  'acquired', // a connection was handed to the caller
  'timeout', // no connection became free within the acquire time limit
  'error' // the attempt failed for another reason
] as const)

/** One acquisition outcome: a member of {@link DATABASE_ACQUIRE_OUTCOMES}. */
export type DatabaseAcquireOutcome = (typeof DATABASE_ACQUIRE_OUTCOMES)[number]

/**
 * The lifecycle events a pool reports to its observer.
 *
 * The array is frozen: an event is a metric label, so no caller can add a member at run time.
 */
export const DATABASE_POOL_EVENT_NAMES = Object.freeze([
  'connection_opened', // the pool opened a connection
  'connection_closed', // the pool closed a connection
  'idle_error', // an idle connection failed
  'cancel_not_sent' // a read ran past its deadline and the server was not told to stop it
] as const)

/** One pool event name: a member of {@link DATABASE_POOL_EVENT_NAMES}. */
export type DatabasePoolEventName = (typeof DATABASE_POOL_EVENT_NAMES)[number]

/**
 * Why a cancel request could not be sent for a read that ran past its deadline.
 *
 * The array is frozen: a reason is a field of an event, so no caller can add a member at run time.
 */
export const DATABASE_CANCEL_NOT_SENT_REASONS = Object.freeze([
  'unsupported', // the driver's client has no way to send a cancel request
  'failed' // sending the cancel request threw
] as const)

/** One reason a cancel was not sent: a member of {@link DATABASE_CANCEL_NOT_SENT_REASONS}. */
export type DatabaseCancelNotSentReason = (typeof DATABASE_CANCEL_NOT_SENT_REASONS)[number]

/**
 * The reads `./admin` counts: the common reads, the source probe, the server version and any engine
 * section.
 *
 * The array is frozen: a read name is a metric label, so no caller can add a member at run time.
 */
export const DATABASE_ADMIN_READ_NAMES = Object.freeze([
  'store_size', // the size of the store
  'datasets', // the datasets of the store, ranked
  'sessions', // the sessions of the store, by state
  'slow_operations', // the slowest operations, from the engine's source
  'admin_access', // what the admin account may do beyond reading
  'slow_operation_source', // the probe of the slow-operation source
  'server_version', // the server's version
  'section' // an engine section
] as const)

/** One admin read name: a member of {@link DATABASE_ADMIN_READ_NAMES}. */
export type DatabaseAdminReadName = (typeof DATABASE_ADMIN_READ_NAMES)[number]

/**
 * How one admin read ended.
 *
 * The array is frozen: an outcome is a metric label, so no caller can add a member at run time.
 */
export const DATABASE_ADMIN_READ_OUTCOMES = Object.freeze([
  'ok', // the read answered
  'not_supported', // the engine cannot answer the read
  'not_available', // the engine can answer, but this server or account cannot now
  'timeout', // database.read_timeout
  'busy', // database.admin_busy
  'unavailable', // database.unavailable
  'error' // anything else
] as const)

/** One admin read outcome: a member of {@link DATABASE_ADMIN_READ_OUTCOMES}. */
export type DatabaseAdminReadOutcome = (typeof DATABASE_ADMIN_READ_OUTCOMES)[number]
