/**
 * The pipeline every admin server read passes through.
 *
 * Layer: service support. `AdminReadRunner.run` is the single point where a read gets its deadline,
 * calls the reader, is translated, reused and counted, so that the read methods of the service are
 * thin calls into it and the result cache has one place. The runner owns the cache and the reads in
 * flight: a finished result is kept for `cacheTtlMs` and an identical read in that time is answered
 * from it. It holds no counter and imports no metrics client: every call ends in exactly one
 * `DatabaseService.recordAdminRead` call.
 */
import { MAX_ADMIN_CACHE_ENTRIES } from '../bymax-database-admin.constants'
import { AdminReadCache } from '../cache/admin-read-cache'
import { adminReadKey } from '../cache/admin-read-key'
import { cachedRead, isAbortOf } from '../cache/cached-read'
import { InFlightReads } from '../cache/in-flight-reads'
import { createReadDeadline } from '../utils/deadline'
import { toReadOutcome, translateAdminError } from './translate-admin-error'

import type { CachedReadEnd, SharedRead } from '../cache/cached-read'
import type { ResolvedDatabaseAdminOptions } from '../interfaces/database-admin-options.interface'
import type {
  AdminReadOutcome,
  DatabaseAdminReadName,
  DatabaseAdminReadOutcome,
  DatabaseReadContext,
  DatabaseService,
  IDatabaseAdminReader
} from '@bymax-one/nest-database'
import type { AdminReadEnvelope } from '@bymax-one/nest-database/shared'

/** The members of `DatabaseService` the runner calls. */
export type AdminReadHost = Pick<
  DatabaseService,
  'adapter' | 'engineOf' | 'recordAdminRead' | 'toUnavailable'
>

/** The options the runner reads. */
export type AdminReadRunnerOptions = Pick<
  ResolvedDatabaseAdminOptions,
  'readTimeoutMs' | 'deadlineGraceMs' | 'cacheTtlMs'
>

/** One read, described for the runner. */
export interface AdminReadRequest<TRaw, TResult> {
  /** The registered connection the read addresses. */
  connection: string
  /** The read name the observation is counted under. */
  read: DatabaseAdminReadName
  /** Whether the connection's capabilities say the engine answers this read. */
  isSupported: boolean
  /** The caller's signal, when it gave one. */
  signal: AbortSignal | undefined
  /** Whether the caller asked for a result read now. */
  shouldBypassCache: boolean
  /**
   * The identity of the read for the result cache, built after every default was applied; `null`
   * marks a read whose caller caches it as part of a larger result, as `describeConfig` caches its
   * live reads together as one entry. The runner never looks such a read up, joins it or stores it
   * on its own.
   */
  cacheKey: readonly (string | number | null)[] | null
  /** Calls the reader with the context the runner built. */
  execute: (
    reader: IDatabaseAdminReader,
    context: DatabaseReadContext
  ) => Promise<AdminReadOutcome<TRaw>>
  /** Turns what the reader returned into what the read returns; called on `ok` data only. */
  finish: (data: TRaw) => TResult
}

/** The members every envelope shares. */
type EnvelopeBase = Omit<AdminReadEnvelope<never>, 'status'>

/**
 * Cuts a list the adapter was asked to return with one row too many.
 *
 * @param rows - What the adapter returned.
 * @param limit - The bound the caller asked for.
 * @returns At most `limit` rows, and whether any were dropped. An adapter that returned more than
 *   `limit + 1` rows cannot exceed the bound.
 */
export function truncateRows<T>(
  rows: readonly T[],
  limit: number
): { items: readonly T[]; isTruncated: boolean } {
  const isTruncated = rows.length > limit
  return { items: isTruncated ? rows.slice(0, limit) : rows, isTruncated }
}

/**
 * Builds the envelope of what a reader answered.
 *
 * @param base - The members every envelope shares.
 * @param outcome - What the reader resolved.
 * @param finish - Turns the data of an `ok` outcome into the read's result.
 * @returns The envelope.
 * @throws TypeError when the reader resolved a status that is not one of the three.
 */
function toEnvelope<TRaw, TResult>(
  base: EnvelopeBase,
  outcome: AdminReadOutcome<TRaw>,
  finish: (data: TRaw) => TResult
): AdminReadEnvelope<TResult> {
  switch (outcome.status) {
    case 'ok':
      return { ...base, status: 'ok', data: finish(outcome.data) }
    case 'not_supported':
      return { ...base, status: 'not_supported' }
    case 'not_available':
      return { ...base, status: 'not_available', reason: outcome.reason, remedy: outcome.remedy }
    default:
      throw new TypeError('The admin reader resolved an unknown status.')
  }
}

/**
 * Tells whether a finished envelope may be stored: `ok` and `not_available` are facts about the
 * server; `not_supported` is answered from the capabilities and never reaches a server.
 *
 * @param envelope - The finished envelope.
 * @returns `true` for `ok` and `not_available`.
 */
function isStorableEnvelope(envelope: AdminReadEnvelope<unknown>): boolean {
  return envelope.status === 'ok' || envelope.status === 'not_available'
}

/** Runs the reads of one admin service. */
export class AdminReadRunner {
  readonly #host: AdminReadHost
  readonly #options: AdminReadRunnerOptions
  readonly #cache: AdminReadCache<unknown>
  readonly #inFlight = new InFlightReads<SharedRead<unknown>>()
  #isClosed = false

  /**
   * Builds the runner and its cache.
   *
   * @param host - The core service that holds the adapters and the tally.
   * @param options - The resolved options the runner reads: the server and the client time limits
   *   and the lifetime of a cached result.
   */
  constructor(host: AdminReadHost, options: AdminReadRunnerOptions) {
    this.#host = host
    this.#options = options
    this.#cache = new AdminReadCache({
      ttlMs: options.cacheTtlMs,
      maxEntries: MAX_ADMIN_CACHE_ENTRIES,
      now: (): number => Date.now()
    })
  }

  /**
   * The store of finished results, for every read of the service together. Internal: the service
   * keeps the live members of `describeConfig` in it as one entry.
   */
  get cache(): AdminReadCache<unknown> {
    return this.#cache
  }

  /** The reads in flight, for every read of the service together. Internal, as `cache`. */
  get inFlight(): InFlightReads<SharedRead<unknown>> {
    return this.#inFlight
  }

  /** Whether the runner was closed: once it was, nothing is stored. Internal, as `cache`. */
  get isClosed(): boolean {
    return this.#isClosed
  }

  /**
   * Closes the runner at application shutdown: the cache is emptied and nothing is stored from now
   * on, not even by a read that was in flight. Reads in flight are not cancelled: the adapter
   * rejects them.
   */
  close(): void {
    this.#isClosed = true
    this.#cache.clear()
  }

  /**
   * Runs one read: the single point every server read passes through.
   *
   * @param request - The read.
   * @returns The envelope of what the reader answered, or of what an earlier call or one in flight
   *   answered, with this call's own `isCached`. A capability that is `false` resolves
   *   `not_supported` with no reader call. A result is shared and frozen at every depth.
   * @throws The caller's abort reason when its signal was aborted before or during the read;
   *   `database.read_timeout` at the client deadline; `database.unavailable` for an outage;
   *   `database.admin_read_failed` for anything else, with the original on `cause`; a
   *   `DatabaseException` the reader raised, by identity.
   */
  async run<TRaw, TResult>(
    request: AdminReadRequest<TRaw, TResult>
  ): Promise<AdminReadEnvelope<TResult>> {
    const { connection, read, signal } = request
    if (signal?.aborted === true) {
      throw this.#fail(connection, read, signal.reason, 'error')
    }
    if (!request.isSupported) {
      return this.#answer(connection, read, {
        ...this.#base(connection, 0),
        status: 'not_supported'
      })
    }
    if (request.cacheKey === null) {
      return this.#runUncached(request)
    }
    const answer = await cachedRead<AdminReadEnvelope<TResult>>(
      {
        key: adminReadKey(request.cacheKey),
        callerSignal: signal,
        shouldBypassCache: request.shouldBypassCache,
        isStorable: (envelope) => !this.#isClosed && isStorableEnvelope(envelope),
        serverRead: (shared) => this.#serverRead(request, shared)
      },
      {
        cache: this.#cache,
        inFlight: this.#inFlight,
        ttlMs: this.#options.cacheTtlMs,
        record: (isCached, end) => {
          this.#host.recordAdminRead({
            connection,
            read,
            outcome: this.#outcomeOf(end),
            isCached
          })
        }
      }
    )
    return { ...answer.result, isCached: answer.isCached }
  }

  /**
   * Runs a read whose caller caches it as part of a larger result: it is never looked up, joined
   * or stored here.
   *
   * @param request - The read.
   * @returns The envelope, counted once with `isCached: false`.
   */
  async #runUncached<TRaw, TResult>(
    request: AdminReadRequest<TRaw, TResult>
  ): Promise<AdminReadEnvelope<TResult>> {
    const { connection, read, signal } = request
    let finished: SharedRead<AdminReadEnvelope<TResult>>
    try {
      finished = await this.#serverRead(request, signal)
    } catch (error) {
      throw this.#fail(connection, read, error, toReadOutcome(error, isAbortOf(signal, error)))
    }
    return this.#answer(connection, read, finished.result)
  }

  /**
   * Calls the reader under its own deadline and builds the finished envelope.
   *
   * @param request - The read.
   * @param signal - What aborts the read: the caller's signal, or the signal of a shared read.
   * @returns The envelope, with when it was read and how long the read took.
   * @throws What the read rejects with, translated.
   */
  async #serverRead<TRaw, TResult>(
    request: AdminReadRequest<TRaw, TResult>,
    signal: AbortSignal | undefined
  ): Promise<SharedRead<AdminReadEnvelope<TResult>>> {
    const { connection } = request
    const deadline = createReadDeadline({
      timeoutMs: this.#options.readTimeoutMs,
      graceMs: this.#options.deadlineGraceMs,
      callerSignal: signal,
      connection
    })
    try {
      const reader = this.#host.adapter(connection).admin()
      const startedAt = performance.now()
      const outcome = await deadline.race(
        request.execute(reader, { timeoutMs: this.#options.readTimeoutMs, signal: deadline.signal })
      )
      const durationMs = performance.now() - startedAt
      const readAtMs = Date.now()
      return {
        result: toEnvelope(this.#base(connection, durationMs, readAtMs), outcome, request.finish),
        readAtMs,
        durationMs
      }
    } catch (error) {
      throw translateAdminError(error, { connection, deadline, databaseService: this.#host })
    } finally {
      deadline.dispose()
    }
  }

  /**
   * Builds the members every envelope shares.
   *
   * @param connection - The registered connection name.
   * @param durationMs - How long the read took.
   * @param readAtMs - When the read finished, in milliseconds since the epoch.
   * @returns The members, stamped with the time of the answer.
   */
  #base(connection: string, durationMs: number, readAtMs = Date.now()): EnvelopeBase {
    return {
      connection,
      engine: this.#host.engineOf(connection),
      readAt: new Date(readAtMs).toISOString(),
      durationMs,
      isCached: false
    }
  }

  /**
   * Maps how a call ended to the outcome it is counted under.
   *
   * @param end - How the call ended.
   * @returns The status of the envelope, or the outcome of the rejection.
   */
  #outcomeOf(end: CachedReadEnd<AdminReadEnvelope<unknown>>): DatabaseAdminReadOutcome {
    return end.isRejected ? toReadOutcome(end.error, end.isAbort) : end.result.status
  }

  /**
   * Counts a read that answered and hands the envelope back.
   *
   * @param connection - The registered connection name.
   * @param read - The read name.
   * @param envelope - What the read answered.
   * @returns The envelope, unchanged.
   */
  #answer<TResult>(
    connection: string,
    read: DatabaseAdminReadName,
    envelope: AdminReadEnvelope<TResult>
  ): AdminReadEnvelope<TResult> {
    this.#host.recordAdminRead({ connection, read, outcome: envelope.status, isCached: false })
    return envelope
  }

  /**
   * Counts a read that was rejected and hands the rejection back.
   *
   * @param connection - The registered connection name.
   * @param read - The read name.
   * @param rejection - What the read rejects with.
   * @param outcome - The outcome it is counted under.
   * @returns The rejection, unchanged, for the caller to throw.
   */
  #fail(
    connection: string,
    read: DatabaseAdminReadName,
    rejection: unknown,
    outcome: DatabaseAdminReadOutcome
  ): unknown {
    this.#host.recordAdminRead({ connection, read, outcome, isCached: false })
    return rejection
  }
}
