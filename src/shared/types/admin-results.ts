/**
 * The result shapes of the admin service that a dashboard client reads.
 *
 * The admin parameter types, the engine-section key and the engine section types are not result
 * shapes and stay with the subpath that owns them.
 *
 * Layer: shared types. Types only; imports nothing outside `src/shared/`.
 */
import type { DatabaseEngine } from '../constants/engines'
import type { DatabaseAdapterDescription } from './adapter-description'
import type { AdminUnavailableReason } from './admin-read'
import type { DatabaseCapabilities } from './capabilities'
import type {
  AdminAccess,
  DatasetSortKey,
  DatasetStats,
  SlowOperation,
  SlowOperationSortKey,
  SlowOperationSourceState
} from './read-model'

/** What every server read returns. */
export type AdminReadEnvelope<T> = {
  /** The registered connection name. */
  connection: string
  /** The engine of the connection's adapter. */
  engine: DatabaseEngine
  /**
   * When the server read that produced this result finished, ISO 8601, by the application's clock.
   * For a cached result it is the time of that earlier read, so `now - readAt` is the result's age.
   */
  readAt: string
  /** How long that server read took, in milliseconds. */
  durationMs: number
  /**
   * True when this call sent no statement: the result was read for an earlier call within
   * `cacheTtlMs`, or for a concurrent identical call (§10.8).
   */
  isCached: boolean
} & (
  | {
      /** The read answered. */
      status: 'ok'
      /** What the read returned. */
      data: T
    }
  | {
      /** The engine of the connection cannot answer this read. */
      status: 'not_supported'
    }
  | {
      /** The engine can answer, but not on this server or with this account. */
      status: 'not_available'
      /** Why the read is not available, from a closed set. */
      reason: AdminUnavailableReason
      /** The code of the step that would make the read available, or `null` when none is named. */
      remedy: string | null
    }
)

/** The ranked datasets of one store. */
export interface DatasetListResult {
  /** The datasets, in the order `sortBy` asks for. */
  items: readonly DatasetStats[]
  /** The limit that was applied. */
  limit: number
  /**
   * True when more datasets exist than were returned: the adapter found more than `limit`, or it
   * reported `isScanTruncated` (§6.5), in which case `items` ranks the datasets it examined only.
   */
  isTruncated: boolean
  /** The key the ranking was ordered by. */
  sortBy: DatasetSortKey
}

/** The ranked slow operations of one store. */
export interface SlowOperationListResult {
  /** The operations, in the order `sortBy` asks for. */
  items: readonly SlowOperation[]
  /** The limit that was applied. */
  limit: number
  /** True when more operations existed than were returned. */
  isTruncated: boolean
  /** The key the ranking was ordered by. */
  sortBy: SlowOperationSortKey
  /** The fewest executions an operation needed to be ranked. */
  minCalls: number
  /** The name of the source the operations came from. */
  source: string
  /** When the source last started counting, ISO 8601, or `null` when it does not say. */
  since: string | null
  /** Shapes the source dropped for lack of room since `since`, or `null` when it does not say. */
  evictions: number | null
  /**
   * True when the ranking is partial because the source hid some operations from the admin
   * account, so a dashboard can say so. As in `RawSlowOperations` (§6.5).
   */
  hasHiddenOperations: boolean | null
}

/** One registered connection, as the connection list shows it. */
export interface DatabaseConnectionSummary {
  /** The registered connection name. */
  name: string
  /** The engine of the connection's adapter. */
  engine: DatabaseEngine
  /** Whether the connection answers when a caller names none. */
  isDefault: boolean
  /** Whether the connection counts in the readiness probe. */
  isRequiredForReadiness: boolean
}

/** The bounds the admin service applies to every read. */
export interface DatabaseAdminBounds {
  /** The limit applied when a caller gives none. */
  defaultLimit: number
  /** The largest limit a caller may ask for. */
  maxLimit: number
  /** The server-side time limit of a read, in milliseconds. */
  readTimeoutMs: number
  /** The time added to `readTimeoutMs` for the client-side deadline, in milliseconds. */
  deadlineGraceMs: number
  /** The most UTF-16 units of an operation's text. */
  statementTextMaxLength: number
  /** The most masked client groups a session read returns. */
  clientLimit: number
  /** The most distinct raw client addresses a session read examines. */
  clientAddressLimit: number
  /** How long a result is reused, in milliseconds; `0` when the cache is off. */
  cacheTtlMs: number
  /** The most results the cache holds, for all connections together. */
  cacheMaxEntries: number
  /** How many sensitive patterns are applied: the built-in ones plus the application's. */
  sensitivePatternCount: number
  /** The most concurrent admin reads on this connection. */
  maxConcurrentReads: number
}

/** The configuration of one connection's admin reads, with what the server answered just now. */
export interface DatabaseAdminConfig {
  /** The registered connection name. */
  connection: string
  /** The engine of the connection's adapter. */
  engine: DatabaseEngine
  /** The bounds the admin service applies to every read of this connection. */
  bounds: DatabaseAdminBounds
  /** The adapter's own description (§6.2): driver, pool budget, TLS, never a host. */
  adapter: DatabaseAdapterDescription
  /** What the adapter can answer. */
  capabilities: DatabaseCapabilities
  /** Whether the server answered the probe just now. */
  isReachable: boolean
  /**
   * The slow-operation source on this server, or `null` when the server is unreachable or the
   * engine has no such read.
   */
  slowOperationSource: SlowOperationSourceState | null
  /**
   * The server's version as it reports it, from `readServerVersion` (§6.4). `null` when the server
   * is unreachable, the read was rejected, or the engine does not report a version.
   */
  serverVersion: string | null
  /**
   * What the account of the admin pool may do beyond reading (§6.5). `null` when the server is
   * unreachable, the read was rejected, or the engine does not answer it
   * (`commonReads.admin_access` is `false`).
   */
  adminAccess: AdminAccess | null
  /** When the server was last asked for the live members above, ISO 8601. */
  readAt: string
  /** True when the live members were read for an earlier or a concurrent call (§10.8). */
  isCached: boolean
}
