/**
 * The names the observability entry publishes: the metric names that dashboards and alerts are
 * written against.
 *
 * Layer: observability. Every name is a public contract and changes only with a release that says
 * so. Each metric's labels are members of closed sets, never a host, a database name, a user, a
 * statement, a section id or an error message.
 */

import type { DatabaseEventName } from '@bymax-one/nest-database'

/**
 * `bymax_database_pool_connections`: a gauge of the open connections of one pool, by `state`
 * (`in_use` or `idle`). Labels: `connection`, `engine`, `pool`, `state`.
 */
export const DATABASE_POOL_CONNECTIONS_METRIC = 'bymax_database_pool_connections' as const

/**
 * `bymax_database_pool_acquire_duration_seconds`: a histogram of the time from asking a pool for a
 * connection to the outcome, in seconds, by `outcome` (`acquired`, `timeout` or `error`). Labels:
 * `connection`, `engine`, `pool`, `outcome`.
 */
export const DATABASE_POOL_ACQUIRE_DURATION_METRIC =
  'bymax_database_pool_acquire_duration_seconds' as const

/**
 * `bymax_database_pool_waiting`: a gauge of the callers queued for a connection. A pool whose
 * driver cannot report it has no sample. Labels: `connection`, `engine`, `pool`.
 */
export const DATABASE_POOL_WAITING_METRIC = 'bymax_database_pool_waiting' as const

/**
 * `bymax_database_pool_limit`: a gauge of the most connections a pool may open. Labels:
 * `connection`, `engine`, `pool`.
 */
export const DATABASE_POOL_LIMIT_METRIC = 'bymax_database_pool_limit' as const

/**
 * `bymax_database_pool_events_total`: a counter of pool lifecycle events, by `event`
 * (`connection_opened`, `connection_closed`, `idle_error` or `cancel_not_sent`). Labels: `connection`, `engine`,
 * `pool`, `event`.
 */
export const DATABASE_POOL_EVENTS_METRIC = 'bymax_database_pool_events_total' as const

/**
 * `bymax_database_admin_reads_total`: a counter of admin reads not answered from the cache, by
 * `read` and `outcome`. Labels: `connection`, `engine`, `read`, `outcome`.
 */
export const DATABASE_ADMIN_READS_METRIC = 'bymax_database_admin_reads_total' as const

/**
 * `bymax_database_admin_cache_hits_total`: a counter of admin reads answered from the cache, with
 * no statement sent. Labels: `connection`, `engine`, `read`.
 */
export const DATABASE_ADMIN_CACHE_HITS_METRIC = 'bymax_database_admin_cache_hits_total' as const

/**
 * The stable code of each event `events.onEvent` is called with, for an application that logs each
 * event as one object through its own logger. The library embeds no logger.
 *
 * A code is `DATABASE_` followed by the event name in upper snake case, and the record has one code
 * for every member of `DATABASE_EVENT_NAMES`. The raw `error` of an event (`idle_error` and
 * `unavailable`) is the original driver error: it may name a host, a logger may record its code and
 * stack, and it must never be forwarded to a client.
 */
export const DATABASE_LOG_EVENTS: Readonly<Record<DatabaseEventName, string>> = Object.freeze({
  pool_opened: 'DATABASE_POOL_OPENED',
  ready: 'DATABASE_READY',
  connection_opened: 'DATABASE_CONNECTION_OPENED',
  connection_closed: 'DATABASE_CONNECTION_CLOSED',
  idle_error: 'DATABASE_IDLE_ERROR',
  cancel_not_sent: 'DATABASE_CANCEL_NOT_SENT',
  unavailable: 'DATABASE_UNAVAILABLE',
  closing: 'DATABASE_CLOSING',
  closed: 'DATABASE_CLOSED',
  shutdown_timeout: 'DATABASE_SHUTDOWN_TIMEOUT',
  hook_failed: 'DATABASE_HOOK_FAILED'
})
