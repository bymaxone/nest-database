/**
 * The adapter contract: what an engine adapter implements and what the core calls.
 *
 * Layer: interface. The contract is versioned by `DATABASE_ADAPTER_CONTRACT_VERSION`: a change that
 * would make an existing adapter wrong (a new required member, a changed meaning) raises it, and
 * the core refuses an adapter built for another version at registration. An adapter is the only
 * code in the package that imports a database driver; the core calls an adapter, and an adapter
 * never calls the core except through the observer it is handed.
 */
import type {
  AdminAccess,
  AdminReadOutcome,
  DatabaseAdapterDescription,
  DatabaseCancelNotSentReason,
  DatabaseCapabilities,
  DatabaseEngine,
  DatabaseOutageReason,
  DatabasePoolName,
  DatabasePoolSnapshot,
  DatasetSortKey,
  RawDatasets,
  RawSessions,
  RawSlowOperations,
  SlowOperationSortKey,
  SlowOperationSourceState,
  StoreSize
} from '../../shared'

export type {
  DatabaseAdapterDescription,
  DatabaseCapabilities,
  DatabaseEngineSectionDescriptor
} from '../../shared'

/** What the core hands an adapter when it opens it. */
export interface DatabaseAdapterContext {
  /** The name this adapter instance was registered under. */
  connectionName: string
  /** Where the adapter reports pool events and acquire timings. Never throws. */
  observer: IDatabaseAdapterObserver
}

/** Where an adapter reports what happens in its pools. */
export interface IDatabaseAdapterObserver {
  /** One attempt to obtain a connection ended. */
  acquire(observation: {
    /** The pool the attempt was made on. */
    pool: DatabasePoolName
    /** From the caller's request to the outcome, in milliseconds (fractional allowed). */
    durationMs: number
    /** How the attempt ended. */
    outcome: 'acquired' | 'timeout' | 'error'
  }): void
  /** A pool lifecycle event. */
  event(observation: {
    /** The pool the event happened on. */
    pool: DatabasePoolName
    /** What happened. */
    event: 'connection_opened' | 'connection_closed' | 'idle_error' | 'cancel_not_sent'
    /** Present for `idle_error`. Reported to `events.onEvent`, never rethrown. */
    error?: unknown
    /** Present for `cancel_not_sent`: why no cancel request was sent. The only detail it carries. */
    reason?: DatabaseCancelNotSentReason
  }): void
}

/** The context of one read: how long it may take and who may cancel it. */
export interface DatabaseReadContext {
  /** Server-side and client-side time limit of the read, in milliseconds. */
  timeoutMs: number
  /** Aborted when the caller stops waiting. The adapter must stop the read and free the connection. */
  signal: AbortSignal
  /**
   * Called when a read is cut short and no cancel request could be sent for it, so the statement
   * keeps running on the server. An adapter sets it for the executor of its own reads; the core
   * leaves it unset. It must not throw; an executor absorbs a throw.
   */
  onCancelNotSent?: (reason: DatabaseCancelNotSentReason) => void
}

/** How `close` ended. */
export interface DatabaseCloseResult {
  /** True when every connection closed before the deadline. */
  isGraceful: boolean
  /** Connections destroyed because the deadline passed. */
  destroyedConnections: number
}

/**
 * What an engine adapter implements.
 *
 * @typeParam THandle - The driver's native handle for the application pool, returned by `handle()`.
 */
export interface IDatabaseAdapter<THandle = unknown> {
  /** The engine this adapter speaks. A member of `DATABASE_ENGINES` or an author-chosen name. */
  readonly engine: DatabaseEngine

  /** The contract version the adapter was written against. */
  readonly contractVersion: number

  /**
   * What the adapter was configured with, safe to show an operator. Callable in any state.
   * Never contains a host, a port, a user name, a password, a connection string or a TLS key.
   */
  describe(): DatabaseAdapterDescription

  /**
   * Builds the application pool and the admin pool. Opens no socket by itself: the first socket is
   * opened by the first `ping` or the first use of the handle. Called exactly once.
   *
   * @throws DatabaseException `database.driver_missing` when the driver peer is not installed.
   */
  open(context: DatabaseAdapterContext): Promise<void>

  /**
   * The driver's native handle for the application pool. The same object on every call.
   *
   * @throws DatabaseException `database.not_ready` before `open` resolved or after `close` began.
   */
  handle(): THandle

  /**
   * One cheap round trip on the application pool, checking a connection out and back in.
   * Rejects with the driver's own error, which the core translates, or with `database.not_ready`
   * outside the `open` state.
   */
  ping(context: DatabaseReadContext): Promise<void>

  /** Counts of both pools. Synchronous, no I/O, callable in any state (zeros before `open`). */
  poolSnapshot(): Omit<DatabasePoolSnapshot, 'connection'>

  /**
   * The error-translation hook: decides whether ONE error value (not its `cause` chain; the core
   * walks the chain) means the database could not be reached.
   *
   * @returns The reason, or `null` when the error is anything else. Must never throw, for any
   *   input, including `null`, a primitive, a Proxy or an object with a throwing getter.
   */
  classifyError(error: unknown): DatabaseOutageReason | null

  /** What this engine can answer. Static per adapter instance; callable in any state. */
  describeCapabilities(): DatabaseCapabilities

  /** The reader the admin service calls. The same object on every call. */
  admin(): IDatabaseAdminReader

  /**
   * Closes both pools. Waits for checked-out connections until `deadlineMs` has elapsed, then
   * destroys what remains. Idempotent: a second call returns the first call's promise.
   * Never rejects.
   */
  close(options: {
    /** How long checked-out connections are waited for before the rest are destroyed, in ms. */
    deadlineMs: number
  }): Promise<DatabaseCloseResult>
}

/**
 * The reads the admin service asks of an adapter.
 *
 * Every method takes a `DatabaseReadContext`, runs on the **admin pool**, and resolves an
 * `AdminReadOutcome<T>`, except `readSlowOperationSource` and `readServerVersion`, which resolve
 * their value directly. A method rejects with the driver's own error (the core translates it), with
 * `database.not_ready` outside the `open` state, or with `database.admin_busy` when no connection
 * of the admin pool became free within `context.timeoutMs`. "Not supported" and "not available"
 * are outcomes, not errors.
 */
export interface IDatabaseAdminReader {
  /** Total size of the store the connection addresses. */
  readStoreSize(context: DatabaseReadContext): Promise<AdminReadOutcome<StoreSize>>

  /**
   * The largest datasets. `limit` is already validated and within bounds. The adapter returns at
   * most `limit + 1` items; the extra item tells the core the list was truncated. An engine with no
   * single bounded read of the ranking lets its adapter examine at most a fixed number of datasets
   * (a constant of the adapter); when the store holds more, the adapter ranks the examined ones and
   * sets `isScanTruncated`, and the core reports the list as truncated.
   */
  readDatasets(
    params: {
      /** How many datasets the caller asked for; the adapter returns one more. */
      limit: number
      /** The ranking key, one of the engine's declared dataset sort keys. */
      sortBy: DatasetSortKey
    },
    context: DatabaseReadContext
  ): Promise<AdminReadOutcome<RawDatasets>>

  /**
   * Server sessions of this store by state, and optionally by client address. Addresses are
   * returned raw; the core masks them before anything leaves the service. `clientAddressLimit` is
   * already validated; `0` means "do not read addresses" and `byClient` is then `null`. Otherwise
   * the adapter returns at most `clientAddressLimit + 1` distinct addresses, the ones with the most
   * sessions first; the extra one tells the core the set was cut.
   */
  readSessions(
    params: {
      /** The most distinct addresses to read; `0` means none. */
      clientAddressLimit: number
    },
    context: DatabaseReadContext
  ): Promise<AdminReadOutcome<RawSessions>>

  /**
   * What the account of the admin pool may do beyond reading: whether it bypasses the engine's
   * permission checks and whether it holds a privilege that lets it change data or schema. A check
   * the engine could not answer is `null` in the result, never `false`.
   */
  readAdminAccess(context: DatabaseReadContext): Promise<AdminReadOutcome<AdminAccess>>

  /**
   * The state of the slow-operation source on this server. Never `not_supported` when
   * `commonReads.slow_operations` is true.
   */
  readSlowOperationSource(context: DatabaseReadContext): Promise<SlowOperationSourceState>

  /**
   * The version of the server the admin pool reaches, as the server reports it, read from the
   * server on every call (`describe().driver.version` is the client driver's, not the server's).
   * `null` when the engine does not report one. Never a host, a path or a setting other than the
   * version.
   */
  readServerVersion(context: DatabaseReadContext): Promise<string | null>

  /**
   * The slowest operations. `textMaxLength` is the cap in UTF-16 units; the adapter asks the
   * server for no more than that (plus one unit to detect truncation) and never fetches a full
   * text to cut it locally. An item's `text` is set only when the adapter has established that the
   * text it returns carries no constant; otherwise it is `null` with
   * `textWithheldReason: 'possible_literal'`, and the item keeps its identifier and its figures.
   * An operation the source hides from the account entirely is never dropped in silence: the
   * adapter reports it through `hasHiddenOperations`, or resolves `not_available` /
   * `insufficient_privilege` when nothing visible ranks.
   */
  readSlowOperations(
    params: {
      /** How many operations the caller asked for; the adapter returns one more. */
      limit: number
      /** The ranking key, one of the engine's declared slow-operation sort keys. */
      sortBy: SlowOperationSortKey
      /** The fewest executions an operation must have to rank. */
      minCalls: number
      /** The cap on an operation's text, in UTF-16 units. */
      textMaxLength: number
    },
    context: DatabaseReadContext
  ): Promise<AdminReadOutcome<RawSlowOperations>>

  /**
   * One engine-specific section. `sectionId` is one of the ids in
   * `describeCapabilities().sections`; the core has already refused any other.
   */
  readSection(
    sectionId: string,
    params: {
      /** How many entries of a list section to read; the default for a section that is not a list. */
      limit: number
    },
    context: DatabaseReadContext
  ): Promise<AdminReadOutcome<unknown>>
}
