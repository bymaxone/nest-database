/**
 * The pipeline every admin server read passes through.
 *
 * Layer: service support. `AdminReadRunner.run` is the single point where a read gets its deadline,
 * calls the reader, is translated and counted, so that the read methods of the service are thin
 * calls into it and a result cache has one place to be inserted. It holds no counter and imports no
 * metrics client: every read ends in exactly one `DatabaseService.recordAdminRead` call.
 */
import { createReadDeadline } from '../utils/deadline'
import { toReadOutcome, translateAdminError } from './translate-admin-error'

import type { ResolvedDatabaseAdminOptions } from '../interfaces/database-admin-options.interface'
import type { ReadDeadline } from '../utils/deadline'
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
  'readTimeoutMs' | 'deadlineGraceMs'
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

/** Runs the reads of one admin service. */
export class AdminReadRunner {
  readonly #host: AdminReadHost
  readonly #options: AdminReadRunnerOptions

  /**
   * Builds the runner.
   *
   * @param host - The core service that holds the adapters and the tally.
   * @param options - The resolved options the runner reads: the server and the client time limits.
   */
  constructor(host: AdminReadHost, options: AdminReadRunnerOptions) {
    this.#host = host
    this.#options = options
  }

  /**
   * Runs one read: the single point every server read passes through.
   *
   * @param request - The read.
   * @returns The envelope of what the reader answered. A capability that is `false` resolves
   *   `not_supported` with no reader call.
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
    const deadline = createReadDeadline({
      timeoutMs: this.#options.readTimeoutMs,
      graceMs: this.#options.deadlineGraceMs,
      callerSignal: signal,
      connection
    })
    let envelope: AdminReadEnvelope<TResult>
    try {
      envelope = await this.#execute(request, deadline)
    } catch (error) {
      const translated = translateAdminError(error, {
        connection,
        deadline,
        databaseService: this.#host
      })
      const outcome = toReadOutcome(translated, deadline.isCallerAbort())
      throw this.#fail(connection, read, translated, outcome)
    } finally {
      deadline.dispose()
    }
    return this.#answer(connection, read, envelope)
  }

  /**
   * Calls the reader and builds the envelope.
   *
   * @param request - The read.
   * @param deadline - The deadline of the read.
   * @returns The envelope.
   */
  async #execute<TRaw, TResult>(
    request: AdminReadRequest<TRaw, TResult>,
    deadline: ReadDeadline
  ): Promise<AdminReadEnvelope<TResult>> {
    const reader = this.#host.adapter(request.connection).admin()
    const startedAt = performance.now()
    const outcome = await deadline.race(
      request.execute(reader, { timeoutMs: this.#options.readTimeoutMs, signal: deadline.signal })
    )
    return toEnvelope(
      this.#base(request.connection, performance.now() - startedAt),
      outcome,
      request.finish
    )
  }

  /**
   * Builds the members every envelope shares.
   *
   * @param connection - The registered connection name.
   * @param durationMs - How long the read took.
   * @returns The members, stamped with the time of the answer.
   */
  #base(connection: string, durationMs: number): EnvelopeBase {
    return {
      connection,
      engine: this.#host.engineOf(connection),
      readAt: new Date().toISOString(),
      durationMs,
      isCached: false
    }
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
