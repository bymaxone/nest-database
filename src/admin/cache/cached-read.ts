/**
 * The cache-aware flow of one admin read.
 *
 * Layer: service support. For one validated read it decides whether to answer from the store, to
 * join an identical read in flight or to start a server read; it lets a caller withdraw without
 * cancelling a read others still wait on; and it stores only what the caller is about to receive.
 * It knows nothing of NestJS, of the adapter or of a server: what it handles are finished results.
 */
import { deepFreeze } from './deep-freeze'

import type { AdminReadCache } from './admin-read-cache'
import type { InFlightRead, InFlightReads } from './in-flight-reads'

/** A finished result with when the server read that produced it ended and how long it took. */
export interface SharedRead<TResult> {
  /** The finished result. */
  readonly result: TResult
  /** When the server read finished, in milliseconds since the epoch. */
  readonly readAtMs: number
  /** How long the server read took, in milliseconds. */
  readonly durationMs: number
}

/** What a caller receives: the shared read and whether this call sent a statement. */
export interface CachedReadAnswer<TResult> extends SharedRead<TResult> {
  /** `true` when this call sent no statement: a store hit, or a join of a read in flight. */
  readonly isCached: boolean
}

/** How a call ended, for the observation of the caller. */
export type CachedReadEnd<TResult> =
  | { readonly isRejected: false; readonly result: TResult }
  | {
      readonly isRejected: true
      /** What the call rejects with. */
      readonly error: unknown
      /** Whether the caller's own signal ended it. */
      readonly isAbort: boolean
    }

/** One read, described for the flow. */
export interface CachedReadRequest<TResult> {
  /** The key of the read, built after validation and defaults. */
  readonly key: string
  /** The caller's signal, when it gave one. */
  readonly callerSignal: AbortSignal | undefined
  /** Whether the caller asked for a result read now. */
  readonly shouldBypassCache: boolean
  /** Tells whether a finished result may be stored. */
  isStorable(result: TResult): boolean
  /**
   * Runs the server read. Called with the signal of the shared read, which aborts when its last
   * waiter has left, or with the caller's own signal when nothing is shared.
   */
  serverRead(signal: AbortSignal | undefined): Promise<SharedRead<TResult>>
}

/** What the flow works with. */
export interface CachedReadDeps<TResult> {
  /** The store; it holds the finished results of every read. */
  readonly cache: AdminReadCache<unknown>
  /** The reads in flight. */
  readonly inFlight: InFlightReads<SharedRead<unknown>>
  /** The lifetime of an entry; `0` stores nothing and shares nothing. */
  readonly ttlMs: number
  /**
   * Records the call, exactly once, with whether it sent a statement: `false` for the call that
   * ran the server read, `true` for a hit and for a call that joined a read in flight.
   */
  record(isCached: boolean, end: CachedReadEnd<TResult>): void
}

/**
 * Tells whether a rejection is the caller's own abort.
 *
 * @param signal - The caller's signal.
 * @param error - What the call rejected with.
 * @returns `true` when the signal aborted and `error` is its reason.
 */
export function isAbortOf(signal: AbortSignal | undefined, error: unknown): boolean {
  return signal?.aborted === true && error === signal.reason
}

/**
 * Waits for a read in flight, or for the caller to withdraw, whichever comes first.
 *
 * @param read - The read in flight.
 * @param request - The read the caller asked for.
 * @param inFlight - The registry the read belongs to.
 * @returns How the wait ended. A caller that withdraws leaves the read and gets its own reason; a
 *   read that rejects ends every waiter that remains with that rejection. Never rejects.
 */
function waitFor<TResult>(
  read: InFlightRead<SharedRead<unknown>>,
  request: CachedReadRequest<TResult>,
  inFlight: InFlightReads<SharedRead<unknown>>
): Promise<CachedReadEnd<SharedRead<unknown>>> {
  const { key, callerSignal } = request
  return new Promise((resolve) => {
    const onAbort = (): void => {
      inFlight.leave(key, read)
      resolve({ isRejected: true, error: callerSignal?.reason, isAbort: true })
    }
    callerSignal?.addEventListener('abort', onAbort)
    const settle = (end: CachedReadEnd<SharedRead<unknown>>): void => {
      callerSignal?.removeEventListener('abort', onAbort)
      resolve(end)
    }
    read.promise.then(
      (shared) => {
        settle({ isRejected: false, result: shared })
      },
      (error: unknown) => {
        settle({ isRejected: true, error, isAbort: false })
      }
    )
  })
}

/**
 * Answers a call that waited on a shared read.
 *
 * @param read - The read in flight.
 * @param isCached - `true` for a call that joined the read.
 * @param request - The read the caller asked for.
 * @param deps - The store, the registry and the observation.
 * @returns The shared read as this caller receives it.
 * @throws The rejection of the shared read, or the caller's own reason when it withdrew.
 */
async function answerFrom<TResult>(
  read: InFlightRead<SharedRead<unknown>>,
  isCached: boolean,
  request: CachedReadRequest<TResult>,
  deps: CachedReadDeps<TResult>
): Promise<CachedReadAnswer<TResult>> {
  const end = await waitFor(read, request, deps.inFlight)
  if (end.isRejected) {
    deps.record(isCached, end)
    throw end.error
  }
  const shared = end.result as SharedRead<TResult>
  deps.record(isCached, { isRejected: false, result: shared.result })
  return { ...shared, isCached }
}

/**
 * Starts the server read every identical call shares.
 *
 * @param request - The read the caller asked for.
 * @param deps - The store, the registry and the observation.
 * @returns The read in flight, with the caller as its only waiter.
 */
function startShared<TResult>(
  request: CachedReadRequest<TResult>,
  deps: CachedReadDeps<TResult>
): InFlightRead<SharedRead<unknown>> {
  const { key } = request
  return deps.inFlight.start(
    key,
    async (signal) => {
      const shared = await request.serverRead(signal)
      // Every caller of the shared read receives this object, so no one may change it.
      deepFreeze(shared.result)
      return shared
    },
    // The store belongs to the shared read, not to a waiter, and only a read that is still
    // current gets here: a cancelled read never writes over a newer result.
    (shared) => {
      const result = shared.result as TResult
      if (request.isStorable(result)) {
        deps.cache.set(key, {
          value: result,
          readAtMs: shared.readAtMs,
          durationMs: shared.durationMs
        })
      }
    }
  )
}

/**
 * Runs a read that nothing shares and nothing stores.
 *
 * @param request - The read the caller asked for.
 * @param deps - The observation.
 * @returns The read, `isCached: false`.
 * @throws What the server read rejects with.
 */
async function runAlone<TResult>(
  request: CachedReadRequest<TResult>,
  deps: CachedReadDeps<TResult>
): Promise<CachedReadAnswer<TResult>> {
  const { callerSignal } = request
  let shared: SharedRead<TResult>
  try {
    shared = await request.serverRead(callerSignal)
  } catch (error) {
    deps.record(false, { isRejected: true, error, isAbort: isAbortOf(callerSignal, error) })
    throw error
  }
  deps.record(false, { isRejected: false, result: shared.result })
  return { ...shared, isCached: false }
}

/**
 * Answers one read: from the store, by joining a read in flight, or by starting a server read.
 *
 * @param request - The read: its key, the caller's wishes and how to run and judge it.
 * @param deps - The store, the registry, the lifetime and the observation.
 * @returns The shared result with the call's own `isCached`.
 * @throws The caller's abort reason when its signal was aborted before the lookup or while it
 *   waited; whatever the server read rejects with otherwise. A rejection is never stored.
 */
export async function cachedRead<TResult>(
  request: CachedReadRequest<TResult>,
  deps: CachedReadDeps<TResult>
): Promise<CachedReadAnswer<TResult>> {
  const { key, callerSignal, shouldBypassCache } = request
  if (callerSignal?.aborted === true) {
    deps.record(false, { isRejected: true, error: callerSignal.reason, isAbort: true })
    throw callerSignal.reason
  }
  if (deps.ttlMs === 0) {
    return runAlone(request, deps)
  }
  if (!shouldBypassCache) {
    const hit = deps.cache.get(key)
    if (hit !== undefined) {
      const result = hit.value as TResult
      deps.record(true, { isRejected: false, result })
      return { result, readAtMs: hit.readAtMs, durationMs: hit.durationMs, isCached: true }
    }
  }
  const joined = deps.inFlight.join(key)
  if (joined !== undefined) {
    return answerFrom(joined, true, request, deps)
  }
  return answerFrom(startShared(request, deps), false, request, deps)
}
