/**
 * The common read model: what every engine's adapter returns, in engine-neutral names.
 *
 * Four terms are defined once and used everywhere:
 *
 * - **Store**: the database a connection addresses (a PostgreSQL database, a MongoDB database, a
 *   MySQL schema).
 * - **Dataset**: the engine's unit of stored records (a table in PostgreSQL and MySQL, a
 *   collection in MongoDB). "Table" and "collection" appear only as values of `kind`.
 * - **Operation**: one unit of work the server ran (a statement in PostgreSQL and MySQL, a command
 *   in MongoDB).
 * - **Session**: a client connection as the server sees it. "Connection" is reserved for a named
 *   registration in this library.
 *
 * Numbers. Every count and byte figure is a JavaScript `number`. An adapter reads 64-bit values
 * from the driver as text, converts them exactly and rejects the read when one exceeds
 * `Number.MAX_SAFE_INTEGER`; it never returns a rounded figure.
 *
 * Estimates are named as estimates. `recordEstimate` is the engine's own statistic; the library
 * never counts the records of a dataset, which on a large one is an unbounded read.
 *
 * Layer: shared types. Types only; imports nothing outside `src/shared/`.
 */
import type {
  DatasetKind,
  OperationTextWithheldReason,
  SessionState
} from '../constants/read-model'
import type { AdminUnavailableReason } from './admin-read'

/** The size of the store a connection addresses. */
export interface StoreSize {
  /** The store's own name, as the server reports it. */
  store: string
  /** Bytes on disk for the whole store, data and indexes together. */
  totalBytes: number
  /** Bytes of data alone, or `null` when the engine does not report the split. */
  dataBytes: number | null
  /** Bytes of indexes alone, or `null` when the engine does not report the split. */
  indexBytes: number | null
}

/** The keys the dataset ranking can be ordered by. */
export type DatasetSortKey = 'total_bytes' | 'record_estimate'

/** The figures of one dataset. */
export interface DatasetStats {
  /** The grouping the dataset lives in (a schema, a database), or `null` when the engine has none. */
  namespace: string | null
  /** The dataset's own name, as the server reports it. */
  name: string
  /** What the dataset is called in its engine. */
  kind: DatasetKind
  /** Bytes on disk including indexes. */
  totalBytes: number
  /** Bytes excluding indexes, or `null`. */
  dataBytes: number | null
  /** Bytes of this dataset's indexes, or `null`. */
  indexBytes: number | null
  /** The engine's own ESTIMATE of the record count, or `null`. Never an exact count. */
  recordEstimate: number | null
}

/** What an adapter returns for the dataset read. */
export interface RawDatasets {
  /** At most `limit + 1` datasets, in the order `sortBy` asks for. */
  items: readonly DatasetStats[]
  /**
   * True when the adapter stopped examining datasets at a ceiling of its own before it had examined
   * every dataset of the store: `items` then ranks the examined datasets only. False when every
   * dataset was examined, which is always the case for an engine whose statement ranks the whole
   * store (§11.3).
   */
  isScanTruncated: boolean
}

/** What an adapter returns for the session read; client addresses are still raw. */
export interface RawSessions {
  /**
   * Sessions of this store, all states; of the whole server when the engine cannot tell. When the
   * engine hides what a server process is from an account that may not inspect it, the adapter
   * counts that process here and under `unknown` rather than drop it, so `total` may include
   * background processes of the store the account could not tell from sessions (§11.4).
   */
  total: number
  /** The server's ceiling for all stores and roles together, or `null` when not readable. */
  limit: number | null
  /** One entry per state in `capabilities.sessionStates`, zero included. */
  byState: readonly {
    /** The session state. */
    state: SessionState
    /** How many sessions are in it. */
    count: number
  }[]
  /**
   * Sessions waiting on a lock, among those whose state the account can see, or `null` when the
   * engine does not report it.
   */
  waitingOnLock: number | null
  /**
   * Distinct raw client addresses with their session counts, most sessions first, at most
   * `clientAddressLimit + 1` of them. `null` when the engine cannot group by client or when
   * `clientAddressLimit` is `0`.
   */
  byClient:
    | readonly {
        /** A raw client address. */
        address: string
        /** How many sessions come from it. */
        count: number
      }[]
    | null
}

/** Sessions grouped by masked client address (§13.5). */
export interface SessionClientGroups {
  /** Masked address groups, most sessions first, then by address. At most `clientLimit` entries. */
  groups: readonly {
    /** A masked client address. */
    address: string
    /** How many sessions come from addresses that mask to it. */
    count: number
  }[]
  /** True when more masked groups existed than `clientLimit` and the smallest were left out. */
  isTruncated: boolean
  /**
   * True when the server showed at most `clientAddressLimit` distinct addresses, so every address
   * was read and each `count` is exact for the sessions whose address the admin account can see.
   * False when the address set was cut: the addresses with the fewest sessions were not read, each
   * `count` is a floor, and a group made only of such addresses is absent.
   */
  hasExactCounts: boolean
}

/** What the service returns: the same, with `byClient` masked, merged and flagged. */
export interface SessionsByState extends Omit<RawSessions, 'byClient'> {
  /** `null` when the engine cannot group by client or when `clientLimit` is `0`. */
  byClient: SessionClientGroups | null
}

/** What the account of the admin pool may do beyond reading. */
export interface AdminAccess {
  /** True when the account bypasses the engine's permission checks. `null` when not answered. */
  isSuperuser: boolean | null
  /**
   * True when the account holds at least one privilege that lets it change data or schema, as the
   * adapter defines it for its engine (§11.7 for PostgreSQL). False only when every check the
   * adapter makes answered "no". `null` when no check answered "yes" and at least one could not be
   * answered.
   */
  canWrite: boolean | null
}

/** The keys the slow-operation ranking can be ordered by. */
export type SlowOperationSortKey = 'total_time' | 'mean_time' | 'calls'

/** One operation of the slow-operation ranking. */
export interface SlowOperation {
  /** The engine's identifier of the operation shape, as a string. Opaque. */
  id: string
  /**
   * The text of the operation with every constant replaced by a placeholder, capped. It is set
   * only when the adapter established that the returned text carries no constant; a normalised
   * text is not assumed to be one. `null` when the server withheld it from the account, when the
   * source holds none, or when the library withheld it (§13.4).
   */
  text: string | null
  /** True when `text` was cut at the cap. False when `text` is `null`. */
  isTextTruncated: boolean
  /** Why `text` is `null`; `null` when `text` is set. */
  textWithheldReason: OperationTextWithheldReason | null
  /** Executions aggregated in this row. 1 when the source is not aggregated. */
  calls: number
  /** Total execution time across `calls`, in milliseconds. */
  totalTimeMs: number
  /** `totalTimeMs / calls`, in milliseconds. */
  meanTimeMs: number
  /** Records returned or affected across `calls`, or `null` when the source has no such figure. */
  records: number | null
  /** The dataset or namespace the operation ran against, when the source reports one; else `null`. */
  target: string | null
}

/** What an adapter returns for the slow-operation read. */
export interface RawSlowOperations {
  /** The ranked operations, in the order `sortBy` asks for. */
  items: readonly SlowOperation[]
  /** When the source last started counting, ISO 8601, or `null` when it does not say. */
  since: string | null
  /** Shapes the source dropped for lack of room since `since`, or `null` when it does not say. */
  evictions: number | null
  /**
   * True when the source holds operations of this store that it hides from the account entirely,
   * identifier and text together: `items` then ranks the visible operations only, and an item's
   * `calls` and times leave out the hidden executions of the same shape. False when the source hid
   * nothing. `null` when the engine cannot tell. When nothing visible ranks and something is
   * hidden, the read resolves `not_available` / `insufficient_privilege` instead (§11.5).
   */
  hasHiddenOperations: boolean | null
}

/** The state of the slow-operation source on one server. */
export interface SlowOperationSourceState {
  /** The same name as `capabilities.slowOperations.source`. */
  source: string
  /** Whether the source answers, or why it does not. */
  state: 'available' | AdminUnavailableReason
  /** The source's own version, when it has one. */
  version: string | null
  /** A stable code of the step that would make it available (§17), or `null` when available. */
  remedy: string | null
}
