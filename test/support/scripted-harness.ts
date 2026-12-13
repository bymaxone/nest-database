/**
 * The scripted harness the conformance kit's own unit tests run on.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). It builds
 * `AdapterConformanceHarness` objects over `createFakeAdapter` and a scripted server, so a case can
 * be shown to pass on a conformant adapter and to fail, with an `AssertionError`, on an adapter that
 * breaks the rule it asserts. A defect is injected in one of three ways: a flaw of the server or its
 * pools (`flaws`), a replacement of members of every adapter (`patch`), or a replacement of members
 * of the harness (`harness`).
 */
import { randomUUID } from 'node:crypto'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  LONG_OPERATION_TEXT,
  NO_SERVER_FLAWS,
  SimulatedDriverError,
  SimulatedPool,
  SimulatedServer,
  WORK_MS,
  isOutageKind,
  pause
} from './simulated-server'

import type { ServerFlaws, SimulatedSession } from './simulated-server'
import type {
  AdminReadOutcome,
  DatabaseAdapterContext,
  DatabaseCloseResult,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdapterObserver
} from '@bymax-one/nest-database'
import type { RawSlowOperations, SessionState } from '@bymax-one/nest-database/shared'
import type {
  AdapterConformanceHarness,
  FakeAdapterOptions
} from '@bymax-one/nest-database/testing'

/** What kind of adapter a harness member builds. */
export type AdapterKind = 'standard' | 'read_only' | 'unreachable'

/** How long a scripted read takes, in milliseconds. */
export const READ_WORK_MS = 10

/** The secrets the scripted harness configured. */
export const SCRIPTED_SECRETS: readonly string[] = Object.freeze([
  'scripted-password-3f9a',
  'scripted-host.invalid',
  'scripted://scripted-user:scripted-password-3f9a@scripted-host.invalid/store'
])

/** The version the scripted server reports. */
export const SCRIPTED_SERVER_VERSION = '99.1'

/** What the test may change about the scripted harness. */
export interface ScriptedOptions {
  /** Switches of the server and its pools that break one rule. */
  flaws?: Partial<ServerFlaws>
  /** Capabilities merged over the fake's defaults. */
  capabilities?: FakeAdapterOptions['capabilities']
  /** Members that replace those of every adapter the harness builds. */
  patch?: (base: IDatabaseAdapter, kind: AdapterKind) => Partial<IDatabaseAdapter>
  /** Members that replace those of the harness. */
  harness?: Partial<AdapterConformanceHarness>
  /** The state the slow-operation source reports; `available` by default. */
  sourceState?: 'available' | 'source_not_installed'
  /** Scripts that replace those of the scripted reader. */
  reads?: FakeAdapterOptions['reads']
  /** Makes `close` ignore the deadline and never settle. */
  isCloseHanging?: boolean
  /** Makes the admin pool unlimited. */
  isAdminLimitIgnored?: boolean
  /** Makes a read that was cancelled keep its connection. */
  isCancelledReadLeaking?: boolean
  /** Makes every admin read run on the application pool. */
  isReaderUsingApplicationPool?: boolean
  /** Makes a connection opened by `open`. */
  isOpeningEagerly?: boolean
  /** Makes `open` add a session no pool reports. */
  isOpenLeakingSession?: boolean
  /** Makes the classifier answer `timeout` for a cancellation. */
  isCancellationAnOutage?: boolean
  /** Makes every admin read reject with `database.admin_busy`. */
  isAdminAlwaysBusy?: boolean
  /** Makes a read write: it adds a dataset or resets the statistics. */
  readerWrites?: 'dataset' | 'since'
  /** Makes `describe().pool.min` something the harness never gave. */
  isMinInvented?: boolean
  /** Transforms every acquire observation before it reaches the observer. */
  transformAcquire?: (
    observation: Parameters<IDatabaseAdapterObserver['acquire']>[0]
  ) => readonly Parameters<IDatabaseAdapterObserver['acquire']>[0][]
}

/** A scripted harness and the server behind it. */
export interface ScriptedHarness extends AdapterConformanceHarness {
  /** The scripted server. */
  readonly server: SimulatedServer
}

/** The pools of one open adapter. */
interface Pools {
  application: SimulatedPool
  admin: SimulatedPool
}

/** What the harness knows about an adapter it built. */
interface Runtime {
  pools: () => Pools
  acquireTimeoutMs: number
}

/**
 * Builds the observer the pools report to, with the options' transformation applied.
 *
 * @param base - The observer the adapter was opened with.
 * @param options - The scripted options.
 * @returns The observer the pools use.
 */
function wrapObserver(
  base: IDatabaseAdapterObserver,
  options: ScriptedOptions
): IDatabaseAdapterObserver {
  const { transformAcquire } = options
  return {
    event: (observation): void => {
      base.event(observation)
    },
    acquire: (observation): void => {
      for (const reported of transformAcquire === undefined
        ? [observation]
        : transformAcquire(observation)) {
        base.acquire(reported)
      }
    }
  }
}

/**
 * Sorts operations by a key, highest first, then by identifier.
 *
 * @param items - The items to order.
 * @param sortBy - The key.
 * @returns A new, ordered array.
 */
function orderOperations(
  items: RawSlowOperations['items'],
  sortBy: 'total_time' | 'mean_time' | 'calls'
): RawSlowOperations['items'] {
  const key = (item: RawSlowOperations['items'][number]): number =>
    sortBy === 'calls' ? item.calls : sortBy === 'mean_time' ? item.meanTimeMs : item.totalTimeMs
  return [...items].sort((left, right) => key(right) - key(left) || left.id.localeCompare(right.id))
}

/**
 * Builds the scripted harness.
 *
 * @param options - The defects and the capabilities of the test; none by default.
 * @returns The harness, with the server it runs on.
 */
export function createScriptedHarness(options: ScriptedOptions = {}): ScriptedHarness {
  const server = new SimulatedServer({ ...NO_SERVER_FLAWS, ...options.flaws })
  const runtimes = new WeakMap<IDatabaseAdapter, Runtime>()
  let addressCounter = 0

  const buildAdapter = (
    kind: AdapterKind,
    overrides: { poolMax?: number; acquireTimeoutMs?: number } = {}
  ): IDatabaseAdapter => {
    addressCounter += 1
    const address = `192.0.2.${String(addressCounter)}`
    const acquireTimeoutMs = overrides.acquireTimeoutMs ?? 10_000
    let pools: Pools | undefined
    const requirePools = (): Pools => {
      if (pools === undefined) {
        throw new Error('the scripted adapter is not open')
      }
      return pools
    }
    const base = createFakeAdapter({
      engine: 'scripted',
      pool: { max: overrides.poolMax ?? 4, acquireTimeoutMs },
      adminMaxConnections: 2,
      ...(options.capabilities === undefined ? {} : { capabilities: options.capabilities }),
      onOpen: (context: DatabaseAdapterContext) => {
        const observer = wrapObserver(context.observer, options)
        const isUnreachable = kind === 'unreachable'
        const adminLimit = options.isAdminLimitIgnored === true ? 10_000 : 2
        pools = {
          application: new SimulatedPool(
            server,
            'application',
            overrides.poolMax ?? 4,
            { observer },
            isUnreachable
          ),
          admin: new SimulatedPool(server, 'admin', adminLimit, { observer }, isUnreachable)
        }
      },
      open: async () => {
        if (options.isOpeningEagerly === true) {
          requirePools().application.release(await requirePools().application.acquire(1000))
        }
        if (options.isOpenLeakingSession === true) {
          server.sessions.add({ pool: requirePools().application, state: 'idle', isBroken: false })
        }
      },
      ping: async (context: DatabaseReadContext) => {
        const { application } = requirePools()
        const work = (async (): Promise<void> => {
          const session = await application.acquire(acquireTimeoutMs)
          try {
            await pause(WORK_MS)
            if (session.isBroken) {
              throw new SimulatedDriverError('connection_lost')
            }
          } finally {
            application.release(session)
          }
        })()
        let timer: NodeJS.Timeout | undefined
        const deadline = new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new SimulatedDriverError('timeout'))
          }, context.timeoutMs)
        })
        try {
          await Promise.race([work, deadline])
        } finally {
          clearTimeout(timer)
        }
      },
      classifyError: (error) => {
        if (!(error instanceof SimulatedDriverError)) {
          return null
        }
        if (error.kind === 'cancelled') {
          return options.isCancellationAnOutage === true ? 'timeout' : null
        }
        return isOutageKind(error.kind) ? error.kind : null
      },
      poolFigures: () => ({
        application: requirePools().application.figures,
        admin: requirePools().admin.figures
      }),
      close: async ({ deadlineMs }): Promise<DatabaseCloseResult> => {
        if (options.isCloseHanging === true) {
          await new Promise<never>(() => undefined)
        }
        const { application, admin } = requirePools()
        const [first, second] = await Promise.all([
          application.close(deadlineMs),
          admin.close(deadlineMs)
        ])
        return {
          isGraceful: first.isGraceful && second.isGraceful,
          destroyedConnections: first.destroyedConnections + second.destroyedConnections
        }
      },
      reads: createReads({
        kind,
        options,
        server,
        address,
        acquireTimeoutMs,
        requirePools
      })
    })
    const adapter: IDatabaseAdapter = {
      ...base,
      ...(options.isMinInvented === true
        ? { describe: () => ({ ...base.describe(), pool: { ...base.describe().pool, min: 1 } }) }
        : {}),
      ...options.patch?.(base, kind)
    }
    runtimes.set(adapter, { pools: requirePools, acquireTimeoutMs })
    return adapter
  }

  const runtimeOf = (adapter: IDatabaseAdapter): Runtime => {
    const runtime = runtimes.get(adapter)
    if (runtime === undefined) {
      throw new Error('the adapter was not built by this harness')
    }
    return runtime
  }

  const through = async (adapter: IDatabaseAdapter, record: () => void): Promise<void> => {
    const { pools, acquireTimeoutMs } = runtimeOf(adapter)
    const { application } = pools()
    const session = await application.acquire(acquireTimeoutMs)
    try {
      await pause(WORK_MS)
      record()
    } finally {
      application.release(session)
    }
  }

  const harness: ScriptedHarness = {
    server,
    createAdapter: (overrides) => buildAdapter('standard', overrides),
    createAdapterWithReadOnlyAdmin: () => buildAdapter('read_only'),
    createUnreachableAdapter: () => buildAdapter('unreachable'),
    holdConnection: async (adapter) => {
      const { pools, acquireTimeoutMs } = runtimeOf(adapter)
      const { application } = pools()
      const session = await application.acquire(acquireTimeoutMs)
      return () => {
        application.release(session)
        return Promise.resolve()
      }
    },
    seedDataset: (records) => {
      const name = `seeded_${randomUUID().replaceAll('-', '')}`
      server.datasets.push({ name, records })
      return Promise.resolve(name)
    },
    runRecordedOperation: (adapter) =>
      through(adapter, () => {
        server.record('select * from recorded_dataset where tag = $1')
      }),
    runOperationWithInlineConstant: (adapter, marker) =>
      through(adapter, () => {
        server.record(`select * from recorded_dataset where tag = '${marker}'`)
      }),
    stopServer: () => {
      server.stop()
      return Promise.resolve(() => {
        server.start()
        return Promise.resolve()
      })
    },
    secrets: SCRIPTED_SECRETS,
    ...options.harness
  }
  return harness
}

/** What the scripted reads need to know about their adapter. */
interface ReadEnvironment {
  kind: AdapterKind
  options: ScriptedOptions
  server: SimulatedServer
  address: string
  acquireTimeoutMs: number
  requirePools: () => Pools
}

/**
 * Builds the scripts of the scripted reader: each acquires a connection of the admin pool, works,
 * releases it and resolves data derived from the server.
 *
 * @param environment - The adapter's kind, options, server and pools.
 * @returns The scripts, in the shape `createFakeAdapter` takes.
 */
function createReads(environment: ReadEnvironment): NonNullable<FakeAdapterOptions['reads']> {
  const { kind, options, server, acquireTimeoutMs, requirePools } = environment
  const withConnection = async <T>(context: DatabaseReadContext, produce: () => T): Promise<T> => {
    const pools = requirePools()
    const pool = options.isReaderUsingApplicationPool === true ? pools.application : pools.admin
    if (options.isAdminAlwaysBusy === true) {
      throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_BUSY)
    }
    let session: SimulatedSession
    try {
      session = await pool.acquire(
        pool === pools.application ? acquireTimeoutMs : context.timeoutMs
      )
    } catch (error) {
      throw error instanceof SimulatedDriverError && error.kind === 'pool_exhausted'
        ? new DatabaseException(DATABASE_ERROR_CODES.ADMIN_BUSY)
        : error
    }
    try {
      if (context.timeoutMs < READ_WORK_MS) {
        await pause(context.timeoutMs)
        throw new SimulatedDriverError('cancelled')
      }
      await pause(READ_WORK_MS)
      return produce()
    } finally {
      if (!(options.isCancelledReadLeaking === true && context.timeoutMs < READ_WORK_MS)) {
        pool.release(session)
      }
    }
  }
  const ok = <T>(data: T): AdminReadOutcome<T> => ({ status: 'ok', data })
  return {
    storeSize: (context) =>
      withConnection(context, () => {
        applyWrite(server, options)
        return ok({ store: 'scripted_store', totalBytes: 4096, dataBytes: 3072, indexBytes: 1024 })
      }),
    datasets: (params, context) =>
      withConnection(context, () => {
        applyWrite(server, options)
        const sorted = [...server.datasets].sort(
          (left, right) =>
            (params.sortBy === 'record_estimate'
              ? right.records - left.records
              : right.records * 100 - left.records * 100) || left.name.localeCompare(right.name)
        )
        return ok({
          items: sorted.map((dataset) => ({
            namespace: 'public',
            name: dataset.name,
            kind: 'table' as const,
            totalBytes: dataset.records * 100 + 1024,
            dataBytes: dataset.records * 100,
            indexBytes: 1024,
            recordEstimate: dataset.records
          })),
          isScanTruncated: false
        })
      }),
    sessions: (params, context) =>
      withConnection(context, () => {
        const counts = new Map<SessionState, number>()
        const clients = new Map<string, number>()
        for (const session of server.sessions) {
          const state: SessionState =
            session.state === 'idle'
              ? 'idle'
              : session.pool.name === 'admin'
                ? 'active'
                : 'idle_in_transaction'
          counts.set(state, (counts.get(state) ?? 0) + 1)
          const client = `192.0.2.${String([...server.pools].indexOf(session.pool) + 1)}`
          clients.set(client, (clients.get(client) ?? 0) + 1)
        }
        return ok({
          total: server.sessions.size,
          limit: 100,
          byState: (['active', 'idle', 'idle_in_transaction', 'other', 'unknown'] as const).map(
            (state) => ({ state, count: counts.get(state) ?? 0 })
          ),
          waitingOnLock: 0,
          byClient:
            options.capabilities?.hasSessionClients === false
              ? null
              : [...clients]
                  .map(([address, count]) => ({ address, count }))
                  .sort(
                    (left, right) =>
                      right.count - left.count || left.address.localeCompare(right.address)
                  )
                  .slice(0, params.clientAddressLimit + 1)
        })
      }),
    adminAccess: (context) =>
      withConnection(context, () =>
        ok({ isSuperuser: false, canWrite: kind === 'read_only' ? false : true })
      ),
    slowOperationSource: (context) =>
      withConnection(context, () => ({
        source: 'fake_statements',
        state: options.sourceState ?? 'available',
        version: null,
        remedy: options.sourceState === 'source_not_installed' ? 'install_source' : null
      })),
    serverVersion: (context) => withConnection(context, () => SCRIPTED_SERVER_VERSION),
    slowOperations: (params, context) =>
      withConnection(context, () => {
        applyWrite(server, options)
        if (options.sourceState === 'source_not_installed') {
          return {
            status: 'not_available',
            reason: 'source_not_installed',
            remedy: 'install_source'
          } as const
        }
        const items = [...server.operations.values()]
          .filter((operation) => operation.calls >= params.minCalls)
          .map((operation) => {
            const hasConstant = operation.text?.includes("'") === true
            const text =
              operation.text === null || hasConstant
                ? null
                : operation.text.slice(0, params.textMaxLength + 1)
            return {
              id: operation.id,
              text,
              isTextTruncated:
                text !== null &&
                operation.text !== null &&
                operation.text.length > params.textMaxLength,
              textWithheldReason:
                text !== null
                  ? null
                  : hasConstant
                    ? ('possible_literal' as const)
                    : ('not_recorded' as const),
              calls: operation.calls,
              totalTimeMs: operation.totalTimeMs,
              meanTimeMs: operation.totalTimeMs / operation.calls,
              records: null,
              target: null
            }
          })
        return ok({
          items: orderOperations(items, params.sortBy),
          since: server.statisticsSince,
          evictions: 0,
          hasHiddenOperations: false
        })
      }),
    section: (_sectionId, _params, context) => withConnection(context, () => ok({})),
    ...options.reads
  }
}

/**
 * Applies the write a flawed reader performs.
 *
 * @param server - The scripted server.
 * @param options - The scripted options.
 */
function applyWrite(server: SimulatedServer, options: ScriptedOptions): void {
  if (options.readerWrites === 'dataset') {
    server.datasets.push({ name: `written_${String(server.datasets.length)}`, records: 1 })
  } else if (options.readerWrites === 'since') {
    server.statisticsSince = new Date(Date.parse(server.statisticsSince) + 1000).toISOString()
  }
}

export { LONG_OPERATION_TEXT }
