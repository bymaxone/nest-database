/**
 * The live members of a connection's configuration, reused as one entry.
 *
 * Layer: service support. The three live reads of `describeConfig` are stored together, as one
 * entry under `[connection, 'describe_config']`, and never one by one, so a result whose reads did
 * not all answer cannot leave a part of itself behind. A call answered from the entry, or by
 * joining the read in flight, sends no statement and records each live read with `isCached: true`;
 * a call rejected before any lookup records each as `error`; the call that runs the reads leaves
 * their observations to the reads themselves.
 */
import { adminReadKey } from '../cache/admin-read-key'
import { cachedRead } from '../cache/cached-read'
import { readLiveConfig } from './read-live-config'

import type { SharedRead } from '../cache/cached-read'
import type { AdminReadRunner } from './admin-read-runner'
import type { LiveConfigMembers, LiveConfigRequest } from './read-live-config'
import type { DatabaseService } from '@bymax-one/nest-database'

/** The live members as the cache holds them: what a result carries and nothing else. */
export type StoredLiveConfig = Omit<LiveConfigMembers, 'hasRejectedRead'> & {
  /** When the live members were read, ISO 8601. */
  readAt: string
}

/** The live members as a caller receives them. */
export interface CachedLiveConfig {
  /** The live members, shared and frozen at every depth. */
  readonly members: StoredLiveConfig
  /** `true` when this call sent no statement. */
  readonly isCached: boolean
}

/** The members of `DatabaseService` the read calls. */
export type LiveConfigHost = Pick<DatabaseService, 'recordAdminRead'>

/**
 * Reads the live members of one connection's configuration, from the entry when there is one.
 *
 * @param runner - The read pipeline, whose cache, reads in flight and closed flag the entry uses.
 * @param host - The core service that counts the reads.
 * @param request - The connection, its capabilities and the caller's wishes.
 * @param ttlMs - The lifetime of a cached result.
 * @returns The members and whether this call sent a statement. The entry is stored only when at
 *   least one live read resolved and none rejected, so a server that is down, or a read that timed
 *   out, is asked again by the next call.
 * @throws The caller's abort reason when it aborted before the lookup or while the reads ran.
 */
export async function readCachedLiveConfig(
  runner: AdminReadRunner,
  host: LiveConfigHost,
  request: LiveConfigRequest,
  ttlMs: number
): Promise<CachedLiveConfig> {
  const { connection, capabilities, signal, shouldBypassCache } = request
  // The results of the read this call runs that had a live read reject: not storable.
  const incomplete = new WeakSet<StoredLiveConfig>()
  // Whether this call ran the live reads, which then record themselves.
  const progress = { hasRun: false }
  const answer = await cachedRead<StoredLiveConfig>(
    {
      key: adminReadKey([connection, 'describe_config']),
      callerSignal: signal,
      shouldBypassCache,
      isStorable: (members) => !runner.isClosed && members.isReachable && !incomplete.has(members),
      serverRead: async (shared): Promise<SharedRead<StoredLiveConfig>> => {
        progress.hasRun = true
        const startedAt = performance.now()
        const live = await readLiveConfig(runner, {
          connection,
          capabilities,
          signal: shared,
          shouldBypassCache
        })
        const readAtMs = Date.now()
        // Built member by member: the flag that decides storing is not part of the entry.
        const members: StoredLiveConfig = {
          isReachable: live.isReachable,
          slowOperationSource: live.slowOperationSource,
          serverVersion: live.serverVersion,
          adminAccess: live.adminAccess,
          readAt: new Date(readAtMs).toISOString()
        }
        if (live.hasRejectedRead) {
          incomplete.add(members)
        }
        return { result: members, readAtMs, durationMs: performance.now() - startedAt }
      }
    },
    {
      cache: runner.cache,
      inFlight: runner.inFlight,
      ttlMs,
      record: (isCached, end) => {
        if (isCached) {
          recordLiveReads(host, request, end.isRejected ? 'error' : 'ok', true)
        } else if (!progress.hasRun) {
          // Rejected before the live reads ran, as a signal already aborted is.
          recordLiveReads(host, request, 'error', false)
        }
      }
    }
  )
  return { members: answer.result, isCached: answer.isCached }
}

/**
 * Records every live read of a call that sent no statement.
 *
 * @param host - The core service that counts the reads.
 * @param request - The connection and its capabilities.
 * @param outcome - `ok` for a call that was answered, `error` for one that rejected.
 * @param isCached - `true` for a hit or a join, `false` for a call rejected before any lookup.
 */
function recordLiveReads(
  host: LiveConfigHost,
  request: LiveConfigRequest,
  outcome: 'ok' | 'error',
  isCached: boolean
): void {
  const { connection, capabilities } = request
  const reads: ('server_version' | 'slow_operation_source' | 'admin_access')[] = ['server_version']
  if (capabilities.commonReads.slow_operations) {
    reads.push('slow_operation_source')
  }
  if (capabilities.commonReads.admin_access) {
    reads.push('admin_access')
  }
  for (const read of reads) {
    host.recordAdminRead({ connection, read, outcome, isCached })
  }
}
