/**
 * The PostgreSQL adapter: the factory of `./postgres` and the object it returns.
 *
 * Layer: PostgreSQL adapter. {@link postgresAdapter} validates and resolves its options and opens
 * nothing. `open` loads the driver, builds the application pool and the admin pool, and moves the
 * adapter through the four states of the lifecycle (created, open, closing, closed); an adapter
 * is single-use. `handle`, `ping` and every read refuse to run outside the `open` state with
 * `database.not_ready`. `describe` carries no host, port, user name, password, connection string
 * or TLS key: the options that hold them never leave the resolved configuration. `pg` is imported
 * as a type only; the driver is loaded by `./load-driver` when `open` runs.
 */
import {
  DATABASE_ADAPTER_CONTRACT_VERSION,
  DATABASE_ERROR_CODES,
  DatabaseException
} from '@bymax-one/nest-database'

import { loadPg, readDriverVersion } from './load-driver'
import { createPostgresAdminReader } from './postgres-admin-reader'
import { POSTGRES_CAPABILITIES } from './postgres-capabilities'
import { resolvePostgresOptions } from './postgres-options'
import { classifyPostgresError } from './postgres-outage'
import { pingPool } from './postgres-ping'
import { buildPools, closePools, livePoolFigures, noPoolFigures } from './postgres-pools'
import { readAdminAccess } from './reads/admin-access.read'

import type { PostgresAdapterOptions, ResolvedPostgresOptions } from './postgres-options'
import type { PoolPair } from './postgres-pools'
import type {
  DatabaseAdapterContext,
  DatabaseAdapterDescription,
  DatabaseCloseResult,
  DatabasePoolSnapshot,
  DatabaseReadContext,
  IDatabaseAdapter
} from '@bymax-one/nest-database'
import type { Pool } from 'pg'

/** Where the adapter is in its lifecycle, with the pools from the moment they exist. */
type Phase =
  | { readonly state: 'created' | 'closed' }
  | { readonly state: 'open' | 'closing'; readonly pools: PoolPair }

/** What changes while the adapter lives. */
interface Runtime {
  /** The state of the lifecycle. */
  phase: Phase
  /** The version of the driver that was loaded, `null` until `open` and when it cannot be read. */
  driverVersion: string | null
  /** The one `open`; a second call returns it. */
  opening: Promise<void> | undefined
  /** The one `close`; a second call returns it. */
  closing: Promise<DatabaseCloseResult> | undefined
}

/**
 * Builds the refusal of a use outside the `open` state.
 *
 * @param state - The state the adapter is in.
 * @returns `not_ready` with `reason: 'not_open'` before `open`, `reason: 'closed'` from `close`.
 */
function notReady(state: Phase['state']): DatabaseException {
  return new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, {
    reason: state === 'created' ? 'not_open' : 'closed'
  })
}

/**
 * Returns the pools of an open adapter.
 *
 * @param runtime - The state of the adapter.
 * @returns The pools.
 * @throws DatabaseException `database.not_ready` outside the `open` state.
 */
function openPools(runtime: Runtime): PoolPair {
  const { phase } = runtime
  if (phase.state !== 'open') {
    throw notReady(phase.state)
  }
  return phase.pools
}

/**
 * Chooses the error a failed read reaches its caller with.
 *
 * A read that settles once the close began lost its connection to the close, so the caller gets
 * `database.not_ready` and not the driver's error about the destroyed connection.
 *
 * @param runtime - The state of the adapter.
 * @param error - What the read rejected with.
 * @returns `not_ready` while the adapter is closing or closed; the error itself otherwise.
 */
function failureOf(runtime: Runtime, error: unknown): unknown {
  const { state } = runtime.phase
  return state === 'closing' || state === 'closed' ? notReady(state) : error
}

/** How long the check of the admin role at `open` may take, in milliseconds. */
const ADMIN_ROLE_CHECK_TIMEOUT_MS = 10_000

/**
 * Refuses an admin role that is a superuser or can write, when the options ask for it.
 *
 * An answer the server could not give, a role the read was refused for or a figure that stayed
 * `null`, does not refuse: only a `true` does. The pools are closed before the refusal leaves.
 *
 * A connection the server or the network refused leaves as `database.unavailable` with the closed
 * reason, never as the driver's error, whose message names the host, the role or the database.
 *
 * @param pools - The pools just built.
 * @param connectionName - The name this adapter was registered under.
 * @throws DatabaseException `database.invalid_options` naming `admin.shouldRefuseWritableRole`
 *   when the role is a superuser or can write; `database.unavailable` with the driver's error on
 *   `cause` when the error is a recognised outage; the read's own error otherwise.
 */
async function refuseWritableAdminRole(pools: PoolPair, connectionName: string): Promise<void> {
  try {
    const outcome = await readAdminAccess(pools.admin, {
      timeoutMs: ADMIN_ROLE_CHECK_TIMEOUT_MS,
      signal: new AbortController().signal
    })
    if (outcome.status === 'ok' && outcome.data.canWrite === true) {
      throw new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, {
        option: 'admin.shouldRefuseWritableRole',
        rule: 'the admin role must be read-only: it is a superuser or can write'
      })
    }
  } catch (error) {
    await closePools(pools, 0)
    const reason = classifyPostgresError(error)
    if (reason === null) {
      throw error
    }
    throw new DatabaseException(
      DATABASE_ERROR_CODES.UNAVAILABLE,
      { connection: connectionName, reason },
      undefined,
      { cause: error }
    )
  }
}

/**
 * Opens the adapter: loads the driver and builds the pools. No socket is opened.
 *
 * @param runtime - The state of the adapter.
 * @param resolved - The resolved options.
 * @param context - What the core handed `open`.
 * @throws DatabaseException `database.driver_missing` when `pg` is not installed;
 *   `database.not_ready` when `close` began first.
 */
async function runOpen(
  runtime: Runtime,
  resolved: ResolvedPostgresOptions,
  context: DatabaseAdapterContext
): Promise<void> {
  const pg = await loadPg()
  if (runtime.phase.state !== 'created') {
    throw notReady(runtime.phase.state)
  }
  const pools = buildPools(pg.Pool, resolved, context.observer)
  // The pools are tracked before anything is awaited, so a `close` that begins during the role
  // check closes them, and the check cannot bring a closed adapter back.
  runtime.phase = { state: 'open', pools }
  if (resolved.shouldRefuseWritableAdminRole) {
    try {
      await refuseWritableAdminRole(pools, context.connectionName)
    } catch (error) {
      runtime.phase = { state: 'closed' }
      throw error
    }
    if (runtime.phase.state !== 'open') {
      throw notReady(runtime.phase.state)
    }
  }
  runtime.driverVersion = readDriverVersion()
}

/**
 * Closes the adapter once. It never rejects.
 *
 * @param runtime - The state of the adapter.
 * @param deadlineMs - How long checked-out connections may take to come back.
 * @returns How the close ended.
 */
async function runClose(runtime: Runtime, deadlineMs: number): Promise<DatabaseCloseResult> {
  const { phase } = runtime
  if (phase.state !== 'open') {
    runtime.phase = { state: 'closed' }
    return { isGraceful: true, destroyedConnections: 0 }
  }
  runtime.phase = { state: 'closing', pools: phase.pools }
  const result = await closePools(phase.pools, deadlineMs)
  runtime.phase = { state: 'closed' }
  return result
}

/**
 * Reads the figures of both pools.
 *
 * @param runtime - The state of the adapter.
 * @returns Live figures while open and closing; every figure `0`, `limit` included, otherwise.
 */
function snapshotPools(runtime: Runtime): Omit<DatabasePoolSnapshot, 'connection'> {
  const { phase } = runtime
  return {
    engine: 'postgres',
    ...('pools' in phase ? livePoolFigures(phase.pools) : noPoolFigures())
  }
}

/**
 * Describes the adapter.
 *
 * @param runtime - The state of the adapter.
 * @param resolved - The resolved options.
 * @returns The description. Only closed facts are read from the options: whether a dedicated admin
 *   role exists and whether TLS is requested, never what the role is or what the TLS key holds.
 */
function describeAdapter(
  runtime: Runtime,
  resolved: ResolvedPostgresOptions
): DatabaseAdapterDescription {
  return {
    engine: 'postgres',
    driver: { name: 'pg', version: runtime.driverVersion },
    pool: { ...resolved.pool },
    adminMaxConnections: resolved.adminMaxConnections,
    hasDedicatedAdminCredentials: resolved.hasDedicatedAdminCredentials,
    isTlsEnabled: resolved.isTlsEnabled
  }
}

/**
 * Builds a PostgreSQL adapter over the `pg` driver.
 *
 * The factory validates and resolves its options and opens nothing: `pg` is loaded, and the two
 * pools are built, when the core calls `open`. The handle is the application's `pg.Pool`; the
 * library owns its disposal, and a second `end` by the application is absorbed. `ssl` is passed to
 * the driver as given: the library never sets `rejectUnauthorized: false`.
 *
 * @param options - The connection, the pool budget and the admin pool.
 * @returns The adapter. It is single-use: after `close` it cannot be opened again.
 * @throws DatabaseException `database.invalid_options` for a malformed option, naming the option
 *   and a fixed rule and never the value.
 */
export function postgresAdapter(options: PostgresAdapterOptions): IDatabaseAdapter<Pool> {
  const resolved = resolvePostgresOptions(options)
  const runtime: Runtime = {
    phase: { state: 'created' },
    driverVersion: null,
    opening: undefined,
    closing: undefined
  }
  const reader = createPostgresAdminReader(
    () => openPools(runtime).admin,
    (error) => failureOf(runtime, error),
    (reason) => {
      // A read the close is still waiting for can be cut short, so `closing` reports as well.
      if ('pools' in runtime.phase) {
        runtime.phase.pools.reportCancelNotSent(reason)
      }
    }
  )
  return {
    engine: 'postgres',
    contractVersion: DATABASE_ADAPTER_CONTRACT_VERSION,
    describe: () => describeAdapter(runtime, resolved),
    open: (context): Promise<void> => {
      const { phase } = runtime
      if (phase.state === 'closing' || phase.state === 'closed') {
        return Promise.reject(notReady(phase.state))
      }
      runtime.opening ??= runOpen(runtime, resolved, context)
      return runtime.opening
    },
    handle: () => openPools(runtime).application,
    ping: async (context: DatabaseReadContext): Promise<void> =>
      pingPool(openPools(runtime).application, context),
    poolSnapshot: () => snapshotPools(runtime),
    classifyError: classifyPostgresError,
    describeCapabilities: () => POSTGRES_CAPABILITIES,
    admin: () => reader,
    close: ({ deadlineMs }): Promise<DatabaseCloseResult> => {
      runtime.closing ??= runClose(runtime, deadlineMs)
      return runtime.closing
    }
  }
}
