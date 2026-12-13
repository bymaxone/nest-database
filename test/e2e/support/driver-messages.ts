/**
 * The driver messages the PostgreSQL classifier matches by equality, written out literally.
 *
 * They are not imported from the library: a constant that was reworded there must not be able to
 * hide a drift from the driver, so the end-to-end suites hold their own copy and check that the
 * real driver produces each one.
 */

/** The messages, by what raises them. */
export const DRIVER_MESSAGES = Object.freeze({
  /** `pg-pool`, a connection attempt that outlasted `connectionTimeoutMillis`. */
  connectionTimeoutTerminated: 'Connection terminated due to connection timeout',
  /** `pg`, `Client.connect` with `connectionTimeoutMillis` that expired. */
  clientConnectTimeout: 'timeout expired',
  /** `pg-pool`, a checkout that waited past `connectionTimeoutMillis` for a free client. */
  poolWaitTimeout: 'timeout exceeded when trying to connect',
  /** `pg`, the socket ended while the client was not ending. */
  connectionTerminatedUnexpectedly: 'Connection terminated unexpectedly',
  /** `pg`, the socket ended while the client was ending. */
  connectionTerminated: 'Connection terminated',
  /** `pg`, a query on a client whose connection failed. */
  clientNotQueryable: 'Client has encountered a connection error and is not queryable',
  /** `pg-pool`, a checkout from a pool that was ended. */
  poolEnded: 'Cannot use a pool after calling end on the pool',
  /** `pg`, a query on a client that was ended. */
  clientClosed: 'Client was closed and is not queryable'
} as const)

/**
 * Compares the messages a run produced with the classifier's table.
 *
 * @param producedMessages - The `message` of each error a scenario obtained from the driver.
 * @returns The table entries no scenario produced, by exact equality.
 */
export function classifyMessages(producedMessages: readonly string[]): {
  readonly missing: readonly string[]
} {
  const seen = new Set(producedMessages)
  return { missing: Object.values(DRIVER_MESSAGES).filter((message) => !seen.has(message)) }
}
