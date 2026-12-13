/**
 * The live members of a connection's configuration.
 *
 * Layer: service support. The slow-operation source, the admin access and the server version are
 * read concurrently, each through `AdminReadRunner` so that each has its own deadline, its own
 * translation and exactly one observation. A read that rejects leaves its member `null` and never
 * fails the call: a dashboard must render the configuration of a server that is down. Only the
 * caller withdrawing, by aborting its signal, rejects the call. Every read runs with `cacheKey: null`
 * because the live members are stored only together, as one entry, never one by one (see
 * `readCachedLiveConfig`).
 */
import type { AdminReadRequest, AdminReadRunner } from './admin-read-runner'
import type { AdminReadOutcome } from '@bymax-one/nest-database'
import type {
  AdminAccess,
  AdminReadEnvelope,
  DatabaseCapabilities,
  SlowOperationSourceState
} from '@bymax-one/nest-database/shared'

/** What a connection's live reads answered. */
export interface LiveConfigMembers {
  /** True when at least one live read resolved. */
  isReachable: boolean
  /** True when any live read that was made rejected, whatever its member says. */
  hasRejectedRead: boolean
  /** The slow-operation source, or `null`. */
  slowOperationSource: SlowOperationSourceState | null
  /** The server version, or `null`. */
  serverVersion: string | null
  /** What the admin account may do beyond reading, or `null`. */
  adminAccess: AdminAccess | null
}

/** What `readLiveConfig` needs to know about the call. */
export interface LiveConfigRequest {
  /** The registered connection. */
  connection: string
  /** What the adapter answers. */
  capabilities: DatabaseCapabilities
  /** The caller's signal, when it gave one. */
  signal: AbortSignal | undefined
  /** Whether the caller asked for a result read now. */
  shouldBypassCache: boolean
}

/** How one live read ended: it resolved an envelope, or it rejected. */
type Settled<T> = { isRejected: false; envelope: AdminReadEnvelope<T> } | { isRejected: true }

/**
 * Waits for one live read without letting its rejection escape.
 *
 * @param read - The read, or `null` when the engine does not answer it.
 * @returns How it ended, or `null` when it was not made.
 */
async function settle<T>(read: Promise<AdminReadEnvelope<T>> | null): Promise<Settled<T> | null> {
  if (read === null) {
    return null
  }
  try {
    return { isRejected: false, envelope: await read }
  } catch {
    return { isRejected: true }
  }
}

/**
 * Reads the data of a live read that answered `ok`.
 *
 * @param settled - How the read ended.
 * @returns The data, or `null` when the read was not made, rejected or did not answer `ok`.
 */
function dataOf<T>(settled: Settled<T> | null): T | null {
  return settled !== null && !settled.isRejected && settled.envelope.status === 'ok'
    ? settled.envelope.data
    : null
}

/** The fields every live read of a connection shares. */
type LiveCommon = Pick<
  AdminReadRequest<never, never>,
  'connection' | 'isSupported' | 'signal' | 'shouldBypassCache' | 'cacheKey'
>

/**
 * Reads the slow-operation source, keeping the whole state for the member.
 *
 * @param runner - The read pipeline.
 * @param common - The fields every live read shares.
 * @param held - Where the state is kept: the runner's outcome carries only the reason of a state
 *   that is not available, and the member keeps the source name and version too.
 * @returns The envelope of the read.
 */
function readSource(
  runner: AdminReadRunner,
  common: LiveCommon,
  held: { source: SlowOperationSourceState | null }
): Promise<AdminReadEnvelope<SlowOperationSourceState>> {
  return runner.run({
    ...common,
    read: 'slow_operation_source',
    execute: async (reader, context) => {
      const state = await reader.readSlowOperationSource(context)
      held.source = {
        source: state.source,
        state: state.state,
        version: state.version,
        remedy: state.remedy
      }
      return outcomeOfSource(state)
    },
    finish: (state) => state
  })
}

/**
 * Adapts a source state to the outcome the runner counts.
 *
 * @param state - What the adapter reported.
 * @returns `ok` for an available source, `not_available` with its reason and remedy otherwise.
 */
function outcomeOfSource(
  state: SlowOperationSourceState
): AdminReadOutcome<SlowOperationSourceState> {
  return state.state === 'available'
    ? { status: 'ok', data: state }
    : { status: 'not_available', reason: state.state, remedy: state.remedy }
}

/**
 * Reads what the admin account may do, copying the two members.
 *
 * @param runner - The read pipeline.
 * @param common - The fields every live read shares.
 * @returns The envelope of the read.
 */
function readAccess(
  runner: AdminReadRunner,
  common: LiveCommon
): Promise<AdminReadEnvelope<AdminAccess>> {
  return runner.run({
    ...common,
    read: 'admin_access',
    execute: (reader, context) => reader.readAdminAccess(context),
    finish: ({ isSuperuser, canWrite }) => ({ isSuperuser, canWrite })
  })
}

/**
 * Reads the server version: a string is `ok`, `null` is `not_supported`.
 *
 * @param runner - The read pipeline.
 * @param common - The fields every live read shares.
 * @returns The envelope of the read.
 */
function readVersion(
  runner: AdminReadRunner,
  common: LiveCommon
): Promise<AdminReadEnvelope<string>> {
  return runner.run({
    ...common,
    read: 'server_version',
    execute: async (reader, context) => {
      const value = await reader.readServerVersion(context)
      return value === null ? { status: 'not_supported' } : { status: 'ok', data: value }
    },
    finish: (value) => value
  })
}

/**
 * Reads the live members of one connection's configuration.
 *
 * @param runner - The read pipeline.
 * @param request - The connection, its capabilities and the caller's wishes.
 * @returns The members read, each `null` when its read was not made, rejected or did not answer.
 * @throws The caller's abort reason when the caller aborted while the reads ran.
 */
export async function readLiveConfig(
  runner: AdminReadRunner,
  request: LiveConfigRequest
): Promise<LiveConfigMembers> {
  const { connection, capabilities, signal, shouldBypassCache } = request
  const common: LiveCommon = {
    connection,
    isSupported: true,
    signal,
    shouldBypassCache,
    cacheKey: null
  }
  const held: { source: SlowOperationSourceState | null } = { source: null }
  const hasSource = capabilities.commonReads.slow_operations
  const hasAccess = capabilities.commonReads.admin_access
  const [source, access, version] = await Promise.all([
    settle(hasSource ? readSource(runner, common, held) : null),
    settle(hasAccess ? readAccess(runner, common) : null),
    settle(readVersion(runner, common))
  ])
  const settledReads = [source, access, version]
  const hasRejectedRead = settledReads.some((read) => read?.isRejected === true)
  if (signal?.aborted === true && hasRejectedRead) {
    throw signal.reason
  }
  return {
    isReachable: settledReads.some((read) => read !== null && !read.isRejected),
    hasRejectedRead,
    slowOperationSource: source?.isRejected === false ? held.source : null,
    serverVersion: dataOf(version),
    adminAccess: dataOf(access)
  }
}
