/**
 * The two public types of the adapter conformance kit.
 *
 * Layer: test support. The harness is where an adapter's author provides the server; a case is one
 * assertion about the adapter contract. Both are plain types: the kit depends on no test framework
 * and no container library.
 */
import type { IDatabaseAdapter } from '@bymax-one/nest-database'

/**
 * What an adapter's author provides so the cases can run against a real server.
 *
 * Every member that creates an adapter returns a fresh, unopened one; the case opens it and closes
 * it. The harness holds the server and the secrets it configured, never the case.
 *
 * @typeParam THandle - The type of the handle the adapters return.
 */
export interface AdapterConformanceHarness<THandle = unknown> {
  /** A fresh, unopened adapter pointing at a real server. Called once per case. */
  createAdapter(overrides?: {
    /** The most connections the application pool opens. */
    poolMax?: number
    /** How long a caller waits for an application connection, in milliseconds. */
    acquireTimeoutMs?: number
  }): IDatabaseAdapter<THandle>
  /** A fresh adapter whose admin pool uses an account that cannot write. */
  createAdapterWithReadOnlyAdmin(): IDatabaseAdapter<THandle>
  /** A fresh adapter pointing at an address where nothing listens. */
  createUnreachableAdapter(): IDatabaseAdapter<THandle>
  /** Holds one application connection until the returned function is called. */
  holdConnection(adapter: IDatabaseAdapter<THandle>): Promise<() => Promise<void>>
  /** Creates a dataset with `records` records and returns its name. */
  seedDataset(records: number): Promise<string>
  /** Runs, through the application handle, an operation the slow-operation source will record. */
  runRecordedOperation(adapter: IDatabaseAdapter<THandle>, marker: string): Promise<void>
  /**
   * Runs an operation the source will record and in whose text `marker` is written as an inline
   * constant, not passed as a parameter.
   */
  runOperationWithInlineConstant(adapter: IDatabaseAdapter<THandle>, marker: string): Promise<void>
  /** Stops the server; the returned function starts it again. */
  stopServer(): Promise<() => Promise<void>>
  /** Every secret the harness configured (passwords, the connection string, the host). */
  secrets: readonly string[]
}

/** One case of the conformance kit: a stable id, a title and one assertion about the contract. */
export interface AdapterConformanceCase {
  /** A stable id, e.g. 'pool.snapshot-identity'. Never renamed once published. */
  id: string
  /** What the case asserts, as a sentence an end-to-end suite can use as its test title. */
  title: string
  /**
   * Runs the case against a harness.
   *
   * A case whose capability is absent asserts the refusal instead of being skipped. It resolves when
   * the contract holds and rejects, through `node:assert`, when it does not.
   *
   * @param harness - The adapter's author's harness.
   * @returns Resolves when the contract holds.
   */
  run(harness: AdapterConformanceHarness): Promise<void>
}
