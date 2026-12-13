/**
 * The in-memory adapter the core's own tests and an application's unit tests run on.
 *
 * Layer: test support. It obeys the adapter contract, opens no socket, reads no environment
 * variable and has no logger; every outcome (capabilities, pool figures, ping, classification,
 * each admin read, the close result) is scriptable through {@link FakeAdapterOptions}, with
 * deterministic defaults. It imports the core by package specifier only, so the published bundle
 * shares one copy of the core's classes.
 */
import {
  DATABASE_ADAPTER_CONTRACT_VERSION,
  DATABASE_ERROR_CODES,
  DATABASE_OUTAGE_REASONS,
  DatabaseException,
  validatePoolOptions
} from '@bymax-one/nest-database'

import { createDefaultCapabilities, createDefaultReads } from './fake-adapter-defaults'

import type { FakeCapabilities, FakeReads } from './fake-adapter-defaults'
import type {
  AdminReadOutcome,
  DatabaseAdapterContext,
  DatabaseAdapterDescription,
  DatabaseCapabilities,
  DatabaseCloseResult,
  DatabaseEngine,
  DatabaseOutageReason,
  DatabasePoolOptions,
  DatabasePoolSnapshot,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdminReader,
  ResolvedDatabasePoolOptions
} from '@bymax-one/nest-database'
import type { DatabaseCommonRead } from '@bymax-one/nest-database/shared'

/**
 * How a test scripts the fake adapter. Every member is optional.
 *
 * @typeParam THandle - The type of the handle `handle()` returns.
 */
export interface FakeAdapterOptions<THandle = unknown> {
  /** The engine name the adapter reports. Default: `'fake'`. */
  engine?: DatabaseEngine
  /**
   * The contract version the adapter reports. Default: the core's own. Set another value to test
   * the refusal of an adapter built for another version.
   */
  contractVersion?: number
  /** What `handle()` returns once open. Default: a frozen `{ kind: 'fake-handle' }`. */
  handle?: THandle
  /**
   * The neutral pool budget, resolved with `validatePoolOptions` when the adapter is created, so
   * a bad budget throws where it is written.
   */
  pool?: DatabasePoolOptions
  /** The most connections the admin pool may open. Default: 2. */
  adminMaxConnections?: number
  /** Capabilities merged, member by member, over the defaults. */
  capabilities?: FakeCapabilities
  /** Called first by `open` with the context, which hands the observer to the test. */
  onOpen?: (context: DatabaseAdapterContext) => void
  /** Awaited by `open` after `onOpen`; a rejection makes `open` reject. */
  open?: () => Promise<void>
  /** Awaited by `ping`; a rejection makes `ping` reject with it. */
  ping?: (context: DatabaseReadContext) => Promise<void>
  /**
   * Classifies one error. An answer outside `DATABASE_OUTAGE_REASONS`, and a throw, are reported
   * as `null`. Default: `null` for every error.
   */
  classifyError?: (error: unknown) => DatabaseOutageReason | null
  /**
   * The pool figures while the adapter is open or closing. A throw falls back to the defaults.
   * Default: `limit` is the budget and every count is `0`.
   */
  poolFigures?: () => Pick<DatabasePoolSnapshot, 'application' | 'admin'>
  /** One script per admin read, replacing the fixed default data. */
  reads?: Partial<FakeReads>
  /**
   * The result of `close`. A rejection or a throw yields
   * `{ isGraceful: false, destroyedConnections: 0 }`. Default: graceful, nothing destroyed.
   */
  close?: (options: {
    /** How long checked-out connections are waited for, in milliseconds. */
    deadlineMs: number
  }) => Promise<DatabaseCloseResult>
}

/** The states of the lifecycle of the specification. */
type FakeState = 'created' | 'open' | 'closing' | 'closed'

/** The mutable part of one adapter: its state and its memoised `open` and `close`. */
interface FakeRuntime {
  state: FakeState
  opening: Promise<void> | undefined
  closing: Promise<DatabaseCloseResult> | undefined
}

/** What the factory resolves once from the options, so every member reads the same values. */
interface FakeConfig {
  engine: DatabaseEngine
  contractVersion: number
  pool: ResolvedDatabasePoolOptions
  adminMaxConnections: number
  capabilities: DatabaseCapabilities
  reads: FakeReads
}

/** The handle of an adapter given none. */
const DEFAULT_HANDLE = Object.freeze({ kind: 'fake-handle' })

/** What `close` resolves when the script fails. */
const FAILED_CLOSE: DatabaseCloseResult = Object.freeze({
  isGraceful: false,
  destroyedConnections: 0
})

/** What `close` resolves when nothing was open or no script is given. */
const GRACEFUL_CLOSE: DatabaseCloseResult = Object.freeze({
  isGraceful: true,
  destroyedConnections: 0
})

/** The figures of a pool that is not open. */
const CLOSED_POOL = Object.freeze({ limit: 0, open: 0, inUse: 0, idle: 0, waiting: 0 })

/**
 * Tells whether a value is one of the closed outage reasons.
 *
 * @param value - Any value a script may have returned.
 * @returns `true` for a member of `DATABASE_OUTAGE_REASONS`.
 */
function isOutageReason(value: unknown): value is DatabaseOutageReason {
  return typeof value === 'string' && (DATABASE_OUTAGE_REASONS as readonly string[]).includes(value)
}

/**
 * Builds the refusal of a use outside the `open` state.
 *
 * @param state - The state the adapter is in.
 * @returns `not_ready` with `reason: 'not_open'` before `open`, `reason: 'closed'` from `close`.
 */
function notReady(state: FakeState): DatabaseException {
  return new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, {
    reason: state === 'created' ? 'not_open' : 'closed'
  })
}

/**
 * Freezes a value and everything it holds, so the capabilities stay what they were when the
 * adapter was created whatever the caller later does to the objects it passed.
 *
 * @param value - A copy owned by the adapter.
 * @returns The same value, frozen at every depth.
 */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const member of Object.values(value)) {
      deepFreeze(member)
    }
    Object.freeze(value)
  }
  return value
}

/**
 * Resolves the options once.
 *
 * @param options - The scripts and values of the test.
 * @returns The configuration every member of the adapter reads.
 */
function resolveConfig(options: FakeAdapterOptions): FakeConfig {
  const engine = options.engine ?? 'fake'
  const contractVersion = options.contractVersion ?? DATABASE_ADAPTER_CONTRACT_VERSION
  const capabilities: DatabaseCapabilities = deepFreeze(
    structuredClone({
      ...createDefaultCapabilities(engine),
      ...options.capabilities,
      engine,
      contractVersion
    })
  )
  return {
    engine,
    contractVersion,
    pool: validatePoolOptions(options.pool),
    adminMaxConnections: options.adminMaxConnections ?? 2,
    capabilities,
    reads: { ...createDefaultReads(capabilities), ...options.reads }
  }
}

/**
 * Builds the reader: every method checks the state, then the signal, then the capability, then
 * calls its script.
 *
 * @param runtime - The state of the adapter the reader belongs to.
 * @param config - The resolved configuration.
 * @returns The reader `admin()` returns, with no dependence on `this`.
 */
function createReader(runtime: FakeRuntime, config: FakeConfig): IDatabaseAdminReader {
  const { reads, capabilities } = config
  const unsupported: AdminReadOutcome<never> = Object.freeze({ status: 'not_supported' })

  const guarded = async <T>(context: DatabaseReadContext, run: () => Promise<T>): Promise<T> => {
    if (runtime.state !== 'open') {
      throw notReady(runtime.state)
    }
    context.signal.throwIfAborted()
    return run()
  }
  const common = <T>(
    read: DatabaseCommonRead,
    context: DatabaseReadContext,
    run: () => Promise<AdminReadOutcome<T>>
  ): Promise<AdminReadOutcome<T>> =>
    guarded(context, () => (capabilities.commonReads[read] ? run() : Promise.resolve(unsupported)))

  return {
    readStoreSize: (context) => common('store_size', context, () => reads.storeSize(context)),
    readDatasets: (params, context) =>
      common('datasets', context, async () => {
        const outcome = await reads.datasets(params, context)
        return outcome.status === 'ok'
          ? {
              status: 'ok',
              data: {
                items: outcome.data.items.slice(0, params.limit + 1),
                isScanTruncated: outcome.data.isScanTruncated
              }
            }
          : outcome
      }),
    readSessions: (params, context) =>
      common('sessions', context, async () => {
        const outcome = await reads.sessions(params, context)
        if (outcome.status !== 'ok') {
          return outcome
        }
        const { byClient } = outcome.data
        return {
          status: 'ok',
          data: {
            ...outcome.data,
            byClient:
              params.clientAddressLimit === 0 || byClient === null
                ? null
                : byClient.slice(0, params.clientAddressLimit + 1)
          }
        }
      }),
    readAdminAccess: (context) => common('admin_access', context, () => reads.adminAccess(context)),
    readSlowOperationSource: (context) =>
      guarded(context, () => reads.slowOperationSource(context)),
    readServerVersion: (context) => guarded(context, () => reads.serverVersion(context)),
    readSlowOperations: (params, context) =>
      common('slow_operations', context, async () => {
        const outcome = await reads.slowOperations(params, context)
        return outcome.status === 'ok'
          ? {
              status: 'ok',
              data: { ...outcome.data, items: outcome.data.items.slice(0, params.limit + 1) }
            }
          : outcome
      }),
    readSection: (sectionId, params, context) =>
      guarded(context, () =>
        capabilities.sections.some((section) => section.id === sectionId)
          ? reads.section(sectionId, params, context)
          : Promise.reject(
              new DatabaseException(DATABASE_ERROR_CODES.UNKNOWN_SECTION, { section: sectionId })
            )
      )
  }
}

/**
 * Runs `open` once: the test's hook first, then its script.
 *
 * @param runtime - The state of the adapter.
 * @param options - The scripts of the test.
 * @param context - What the core handed `open`.
 * @returns Resolves when the adapter is open.
 */
async function runOpen(
  runtime: FakeRuntime,
  options: FakeAdapterOptions,
  context: DatabaseAdapterContext
): Promise<void> {
  options.onOpen?.(context)
  await options.open?.()
  if (runtime.state !== 'created') {
    throw notReady(runtime.state)
  }
  runtime.state = 'open'
}

/**
 * Runs `close` once. It never rejects.
 *
 * @param runtime - The state of the adapter.
 * @param options - The scripts of the test.
 * @param deadline - The options `close` was called with.
 * @returns How the close ended.
 */
async function runClose(
  runtime: FakeRuntime,
  options: FakeAdapterOptions,
  deadline: { deadlineMs: number }
): Promise<DatabaseCloseResult> {
  const isOpen = runtime.state === 'open'
  runtime.state = 'closing'
  let result = GRACEFUL_CLOSE
  if (isOpen && options.close !== undefined) {
    try {
      result = await options.close(deadline)
    } catch {
      result = FAILED_CLOSE
    }
  }
  runtime.state = 'closed'
  return result
}

/**
 * Calls the test's pool-figures script.
 *
 * @param options - The scripts of the test.
 * @returns The figures the script gave, or `undefined` when there is no script or it threw.
 */
function readScriptedFigures(
  options: FakeAdapterOptions
): Pick<DatabasePoolSnapshot, 'application' | 'admin'> | undefined {
  try {
    const figures = options.poolFigures?.()
    // Copied inside the guard: a getter or a proxy trap that throws is part of a faulty script.
    return figures === undefined
      ? undefined
      : { application: { ...figures.application }, admin: { ...figures.admin } }
  } catch {
    return undefined
  }
}

/**
 * Builds what `poolSnapshot` reports.
 *
 * @param runtime - The state of the adapter.
 * @param config - The resolved configuration.
 * @param options - The scripts of the test.
 * @returns Zeros while created or closed; the script's figures, or the budget, otherwise.
 */
function snapshotPools(
  runtime: FakeRuntime,
  config: FakeConfig,
  options: FakeAdapterOptions
): Omit<DatabasePoolSnapshot, 'connection'> {
  const { engine } = config
  if (runtime.state === 'created' || runtime.state === 'closed') {
    return { engine, application: { ...CLOSED_POOL }, admin: { ...CLOSED_POOL } }
  }
  const scripted = readScriptedFigures(options)
  return {
    engine,
    ...(scripted ?? {
      application: { ...CLOSED_POOL, limit: config.pool.max },
      admin: { ...CLOSED_POOL, limit: config.adminMaxConnections }
    })
  }
}

/**
 * Describes the adapter.
 *
 * @param runtime - The state of the adapter.
 * @param config - The resolved configuration.
 * @returns A description with no host, port, user name, password or connection string.
 */
function describeAdapter(runtime: FakeRuntime, config: FakeConfig): DatabaseAdapterDescription {
  return {
    engine: config.engine,
    driver: { name: 'fake', version: runtime.state === 'created' ? null : '1' },
    pool: config.pool,
    adminMaxConnections: config.adminMaxConnections,
    hasDedicatedAdminCredentials: false,
    isTlsEnabled: null
  }
}

/**
 * Creates an in-memory adapter whose every outcome a test can script.
 *
 * The adapter follows the lifecycle of the specification: before `open` and from `close` on,
 * `handle()`, `ping()` and every read reject with `database.not_ready`; it cannot be reopened.
 * `describe`, `describeCapabilities`, `poolSnapshot`, `classifyError` and `close` never throw.
 *
 * @typeParam THandle - The type of the handle the adapter returns.
 * @param options - The scripts and values; every member is optional.
 * @returns The adapter.
 * @throws DatabaseException `database.invalid_options` when `options.pool` is out of bounds.
 */
export function createFakeAdapter<THandle>(
  options: FakeAdapterOptions<THandle> & {
    /** The handle `handle()` returns. */
    handle: THandle
  }
): IDatabaseAdapter<THandle>
export function createFakeAdapter(options?: FakeAdapterOptions): IDatabaseAdapter
export function createFakeAdapter(options: FakeAdapterOptions = {}): IDatabaseAdapter {
  const config = resolveConfig(options)
  const runtime: FakeRuntime = { state: 'created', opening: undefined, closing: undefined }
  const reader = createReader(runtime, config)
  const handle: unknown = options.handle === undefined ? DEFAULT_HANDLE : options.handle
  const requireOpen = (): void => {
    if (runtime.state !== 'open') {
      throw notReady(runtime.state)
    }
  }
  const adapter: IDatabaseAdapter = {
    engine: config.engine,
    contractVersion: config.contractVersion,
    describe: () => describeAdapter(runtime, config),
    open: (context) => {
      if (runtime.state === 'closing' || runtime.state === 'closed') {
        return Promise.reject(notReady(runtime.state))
      }
      runtime.opening ??= runOpen(runtime, options, context)
      return runtime.opening
    },
    handle: () => {
      requireOpen()
      return handle
    },
    ping: async (context) => {
      requireOpen()
      context.signal.throwIfAborted()
      await options.ping?.(context)
    },
    poolSnapshot: () => snapshotPools(runtime, config, options),
    classifyError: (error) => {
      try {
        const reason: unknown = options.classifyError?.(error)
        return isOutageReason(reason) ? reason : null
      } catch {
        return null
      }
    },
    describeCapabilities: () => config.capabilities,
    admin: () => reader,
    close: (deadline) => {
      runtime.closing ??= runClose(runtime, options, deadline)
      return runtime.closing
    }
  }
  return adapter
}
