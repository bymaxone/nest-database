/**
 * `DatabaseAdminService`: the read-only administration surface over the registered connections.
 *
 * Layer: service. The service is read-only, platform-wide and operator-only: it reads statistics
 * and configuration, never writes, and answers for every connection of the application, so the
 * application must put it behind its own authorization. It ships no controller and no guard. Every
 * server read goes through one pipeline (`AdminReadRunner`) that validates the parameters, bounds
 * the read in time and rows, translates every failure and counts the read once; the service holds
 * no counter and imports no metrics client.
 */
import { Inject, Injectable } from '@nestjs/common'

import {
  BYMAX_DATABASE_OPTIONS,
  DATABASE_ERROR_CODES,
  DEFAULT_DATABASE_CONNECTION,
  DatabaseException,
  DatabaseService
} from '@bymax-one/nest-database'

import {
  BYMAX_DATABASE_ADMIN_OPTIONS,
  MAX_ADMIN_CACHE_ENTRIES
} from '../bymax-database-admin.constants'
import {
  resolveConnectionName,
  readCommonParams,
  readLimit,
  readMinCalls,
  readSortBy,
  refuseParameter
} from '../config/validate-read-params'
import { engineSectionKey } from '../types/engine-section-key'
import { groupClientAddresses } from '../utils/group-client-addresses'
import { AdminReadRunner, truncateRows } from './admin-read-runner'
import { finishSlowOperation } from './finish-slow-operations'
import { readCachedLiveConfig } from './read-cached-live-config'

import type { ResolvedDatabaseAdminOptions } from '../interfaces/database-admin-options.interface'
import type {
  DatasetListParams,
  EngineSectionParams,
  SessionsParams,
  SlowOperationListParams,
  StoreSizeParams
} from '../types'
import type { EngineSectionKey } from '../types/engine-section-key'
import type {
  BymaxDatabaseModuleOptions,
  DatabaseCapabilities,
  DatabaseEngineSectionDescriptor,
  DatabasePoolSnapshot,
  StoreSize
} from '@bymax-one/nest-database'
import type {
  AdminReadEnvelope,
  DatabaseAdminBounds,
  DatabaseAdminConfig,
  DatabaseConnectionSummary,
  DatasetListResult,
  DatasetSortKey,
  DatasetStats,
  SessionsByState,
  SlowOperationListResult,
  SlowOperationSortKey
} from '@bymax-one/nest-database/shared'
import type { OnApplicationShutdown } from '@nestjs/common'

/** The sort key `listDatasets` uses when the caller names none. */
const DEFAULT_DATASET_SORT: DatasetSortKey = 'total_bytes'

/** The members `listDatasets` accepts besides the common ones. */
const DATASET_KEYS: readonly string[] = Object.freeze(['limit', 'sortBy'])

/** The sort key `listSlowOperations` uses when the caller names none. */
const DEFAULT_SLOW_OPERATION_SORT: SlowOperationSortKey = 'total_time'

/** The members `getEngineSection` accepts besides the common ones. */
const SECTION_KEYS: readonly string[] = Object.freeze(['limit'])

/** The members `listSlowOperations` accepts besides the common ones. */
const SLOW_OPERATION_KEYS: readonly string[] = Object.freeze(['limit', 'sortBy', 'minCalls'])

/**
 * Copies the declared members of a dataset, so that a member the adapter added never reaches the
 * caller.
 *
 * @param dataset - A dataset as the adapter returned it.
 * @returns The dataset with exactly the members of `DatasetStats`.
 */
function toDatasetStats(dataset: DatasetStats): DatasetStats {
  const { namespace, name, kind, totalBytes, dataBytes, indexBytes, recordEstimate } = dataset
  return { namespace, name, kind, totalBytes, dataBytes, indexBytes, recordEstimate }
}

/**
 * The read-only admin service.
 *
 * Every method that takes a connection name resolves an omitted name to `default` and refuses an
 * unknown name with `database.connection_not_found`. Every parameter object refuses an unknown
 * member and every value of the wrong type with `database.invalid_query`; nothing is coerced.
 *
 * The surface is operator-only: every read describes a whole database, and no parameter narrows a
 * read to a tenant. It belongs behind the application's platform-administrator guard, never behind
 * a tenant-level one.
 */
@Injectable()
export class DatabaseAdminService implements OnApplicationShutdown {
  readonly #databaseService: DatabaseService
  readonly #moduleOptions: BymaxDatabaseModuleOptions
  readonly #options: ResolvedDatabaseAdminOptions
  readonly #runner: AdminReadRunner

  /**
   * Builds the service.
   *
   * @param databaseService - The core service that holds the adapters and the tally.
   * @param moduleOptions - The options the core module was registered with, read for
   *   `isRequiredForReadiness`, which `DatabaseService` does not expose.
   * @param options - The resolved, frozen admin options.
   */
  constructor(
    @Inject(DatabaseService) databaseService: DatabaseService,
    @Inject(BYMAX_DATABASE_OPTIONS) moduleOptions: BymaxDatabaseModuleOptions,
    @Inject(BYMAX_DATABASE_ADMIN_OPTIONS) options: ResolvedDatabaseAdminOptions
  ) {
    this.#databaseService = databaseService
    this.#moduleOptions = moduleOptions
    this.#options = options
    this.#runner = new AdminReadRunner(databaseService, options)
  }

  /**
   * Empties the result cache at application shutdown and stores nothing from then on.
   *
   * Reads in flight are not cancelled: the core closes the pools, and the adapter rejects them with
   * `database.not_ready`, as it rejects every read made after.
   */
  onApplicationShutdown(): void {
    this.#runner.close()
  }

  /**
   * Lists every registered connection: its name, its engine and nothing that identifies a server.
   *
   * @returns One summary per connection in declaration order, in a frozen array.
   */
  listConnections(): readonly DatabaseConnectionSummary[] {
    // A connection counts for readiness unless it was registered with `false`.
    const required = new Map(
      this.#moduleOptions.connections.map((connection) => [
        connection.name ?? DEFAULT_DATABASE_CONNECTION,
        connection.isRequiredForReadiness
      ])
    )
    return Object.freeze(
      this.#databaseService.connectionNames().map((name) =>
        Object.freeze({
          name,
          engine: this.#databaseService.engineOf(name),
          isDefault: name === DEFAULT_DATABASE_CONNECTION,
          isRequiredForReadiness: required.get(name) !== false
        })
      )
    )
  }

  /**
   * Tells what a connection's engine and adapter can answer. Reads nothing from the server.
   *
   * @param connection - Connection name. Default: `'default'`.
   * @returns The adapter's capabilities.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   * @throws DatabaseException `database.invalid_query` when `connection` is not a string.
   */
  describeCapabilities(connection?: string): DatabaseCapabilities {
    return this.#capabilitiesOf(this.#nameOf(connection))
  }

  /**
   * Reads the counts of both pools of a connection. Reads nothing from the server.
   *
   * @param connection - Connection name. Default: `'default'`.
   * @returns The connection, its engine and the figures of both pools.
   * @throws DatabaseException `database.connection_not_found` for an unknown name.
   * @throws DatabaseException `database.invalid_query` when `connection` is not a string.
   */
  getPoolFigures(connection?: string): DatabasePoolSnapshot {
    return this.#databaseService.poolSnapshot(this.#nameOf(connection))
  }

  /**
   * Reads the size of the store a connection addresses.
   *
   * @param params - `connection`, `signal` and `shouldBypassCache`; nothing else is accepted.
   * @returns The envelope: the size, `not_supported` when the engine cannot answer, or
   *   `not_available` with a reason and a remedy.
   * @throws DatabaseException `database.invalid_query` for an unknown member or a value of the wrong
   *   type; `database.connection_not_found` for an unknown connection; `database.read_timeout`,
   *   `database.admin_busy`, `database.unavailable`, `database.not_ready` or
   *   `database.admin_read_failed` when the read fails; the abort reason of `signal`.
   */
  async getStoreSize(params?: StoreSizeParams): Promise<AdminReadEnvelope<StoreSize>> {
    const { connection, signal, shouldBypassCache } = this.#commonParams(params)
    const capabilities = this.#capabilitiesOf(connection)
    return this.#runner.run({
      connection,
      read: 'store_size',
      isSupported: capabilities.commonReads.store_size,
      signal,
      shouldBypassCache,
      cacheKey: [connection, 'store_size'],
      execute: (reader, context) => reader.readStoreSize(context),
      // Built member by member: a member the adapter added never reaches the caller.
      finish: ({ store, totalBytes, dataBytes, indexBytes }) => ({
        store,
        totalBytes,
        dataBytes,
        indexBytes
      })
    })
  }

  /**
   * Ranks the largest datasets of the store a connection addresses.
   *
   * @param params - `connection`, `signal`, `shouldBypassCache`, `limit` (an integer from 1 to
   *   `maxLimit`, default `defaultLimit`) and `sortBy` (one of `capabilities.datasetSortKeys`,
   *   default `'total_bytes'`).
   * @returns The envelope: at most `limit` datasets, the limit applied, whether more existed
   *   (`isTruncated`) and the key the ranking was ordered by.
   * @throws DatabaseException `database.invalid_query` for an unknown member, a value of the wrong
   *   type or a `sortBy` the engine does not support; `database.limit_exceeded` for a `limit` above
   *   `maxLimit`; `database.connection_not_found` for an unknown connection; the rejections of a
   *   failed read, as `getStoreSize`.
   */
  async listDatasets(params?: DatasetListParams): Promise<AdminReadEnvelope<DatasetListResult>> {
    const { connection, signal, shouldBypassCache, given } = this.#commonParams(
      params,
      DATASET_KEYS
    )
    const limit = readLimit(given.limit, this.#options.defaultLimit, this.#options.maxLimit)
    const capabilities = this.#capabilitiesOf(connection)
    const isSupported = capabilities.commonReads.datasets
    // An engine that cannot answer has no sort keys to check: the answer is `not_supported`.
    const sortBy = isSupported
      ? readSortBy(given.sortBy, capabilities.datasetSortKeys, DEFAULT_DATASET_SORT)
      : DEFAULT_DATASET_SORT
    return this.#runner.run({
      connection,
      read: 'datasets',
      isSupported,
      signal,
      shouldBypassCache,
      cacheKey: [connection, 'datasets', limit, sortBy],
      execute: (reader, context) => reader.readDatasets({ limit, sortBy }, context),
      finish: (raw) => {
        const { items, isTruncated } = truncateRows(raw.items, limit)
        return {
          items: items.map(toDatasetStats),
          limit,
          isTruncated: isTruncated || raw.isScanTruncated,
          sortBy
        }
      }
    })
  }

  /**
   * Ranks the slowest operations of the store a connection addresses.
   *
   * The adapter returns capped text that it established carries no constant. The service then cuts
   * every text at `statementTextMaxLength` again, whatever the adapter returned, without splitting a
   * surrogate pair, and withholds a text that matches a sensitive pattern, in any letter case, with
   * `textWithheldReason: 'sensitive_pattern'`. A withheld operation keeps every figure; a text the
   * adapter withheld is never restored. No pattern is sent to the server.
   *
   * @param params - `connection`, `signal`, `shouldBypassCache`, `limit` (an integer from 1 to
   *   `maxLimit`, default `defaultLimit`), `sortBy` (one of `capabilities.slowOperations.sortKeys`,
   *   default `'total_time'`) and `minCalls` (an integer from 1 to 1000000, default
   *   `minCallsDefault`).
   * @returns The envelope: at most `limit` operations, the parameters applied, the name of the
   *   source, when it started counting, how many shapes it evicted and whether it hid operations
   *   from the admin account (`hasHiddenOperations`, as the adapter reported it).
   * @throws DatabaseException `database.invalid_query` for an unknown member, a value of the wrong
   *   type or a `sortBy` the engine does not support; `database.limit_exceeded` for a `limit` above
   *   `maxLimit`; `database.connection_not_found` for an unknown connection; the rejections of a
   *   failed read, as `getStoreSize`.
   */
  async listSlowOperations(
    params?: SlowOperationListParams
  ): Promise<AdminReadEnvelope<SlowOperationListResult>> {
    const { connection, signal, shouldBypassCache, given } = this.#commonParams(
      params,
      SLOW_OPERATION_KEYS
    )
    const { defaultLimit, maxLimit, minCallsDefault, statementTextMaxLength, sensitivePatterns } =
      this.#options
    const limit = readLimit(given.limit, defaultLimit, maxLimit)
    const { commonReads, slowOperations } = this.#capabilitiesOf(connection)
    const isSupported = commonReads.slow_operations
    // An engine that cannot answer has no sort keys to check: the answer is `not_supported`.
    const sortBy = isSupported
      ? readSortBy(given.sortBy, slowOperations.sortKeys, DEFAULT_SLOW_OPERATION_SORT)
      : DEFAULT_SLOW_OPERATION_SORT
    const minCalls = readMinCalls(given.minCalls, minCallsDefault)
    return this.#runner.run({
      connection,
      read: 'slow_operations',
      isSupported,
      signal,
      shouldBypassCache,
      cacheKey: [connection, 'slow_operations', limit, sortBy, minCalls],
      execute: (reader, context) =>
        reader.readSlowOperations(
          { limit, sortBy, minCalls, textMaxLength: statementTextMaxLength },
          context
        ),
      // Built member by member: the operations pass the text rules and a member the adapter added
      // never reaches the caller.
      finish: (raw) => {
        const { items, isTruncated } = truncateRows(raw.items, limit)
        const rules = { maxLength: statementTextMaxLength, patterns: sensitivePatterns }
        return {
          items: items.map((item) => finishSlowOperation(item, rules)),
          limit,
          isTruncated,
          sortBy,
          minCalls,
          source: slowOperations.source,
          since: raw.since,
          evictions: raw.evictions,
          hasHiddenOperations: raw.hasHiddenOperations
        }
      }
    })
  }

  /**
   * Counts the sessions of the store a connection addresses, by state and by masked client.
   *
   * Client addresses are masked and grouped inside the call: no raw address is returned, logged,
   * recorded or kept.
   *
   * @param params - `connection`, `signal` and `shouldBypassCache`; nothing else is accepted.
   * @returns The envelope: `total`, the server's session `limit`, `byState`, `waitingOnLock` and
   *   `byClient` (`null` when the engine cannot group by client or `clientLimit` is `0`).
   * @throws DatabaseException `database.invalid_query` for an unknown member or a value of the wrong
   *   type; `database.connection_not_found` for an unknown connection; the rejections of a failed
   *   read, as `getStoreSize`.
   */
  async getSessionsByState(params?: SessionsParams): Promise<AdminReadEnvelope<SessionsByState>> {
    const { connection, signal, shouldBypassCache } = this.#commonParams(params)
    const { clientLimit, clientAddressLimit } = this.#options
    return this.#runner.run({
      connection,
      read: 'sessions',
      isSupported: this.#capabilitiesOf(connection).commonReads.sessions,
      signal,
      shouldBypassCache,
      cacheKey: [connection, 'sessions'],
      // `0` means "do not read addresses": the adapter then returns `byClient: null`.
      execute: (reader, context) =>
        reader.readSessions(
          { clientAddressLimit: clientLimit === 0 ? 0 : clientAddressLimit },
          context
        ),
      // The raw addresses exist only here: the result is built member by member and never holds
      // the adapter's rows.
      finish: (raw) => ({
        total: raw.total,
        limit: raw.limit,
        byState: raw.byState.map(({ state, count }) => ({ state, count })),
        waitingOnLock: raw.waitingOnLock,
        byClient:
          clientLimit === 0 || raw.byClient === null
            ? null
            : groupClientAddresses(raw.byClient, { clientLimit, clientAddressLimit })
      })
    })
  }

  /**
   * Reads one engine-specific section of the store a connection addresses.
   *
   * A section is read under the same bounds, deadline and error translation as a common read. Its
   * data is opaque to the service: it is returned as the adapter produced it, and any bound on a
   * list section is the adapter's, which receives `limit`.
   *
   * @param key - A typed key the connection's adapter exports.
   * @param params - `connection`, `signal`, `shouldBypassCache` and, on a section that is a list,
   *   `limit` (an integer from 1 to `maxLimit`, default `defaultLimit`).
   * @returns The envelope: the section's data, or `not_available` with a reason and a remedy.
   * @throws DatabaseException `database.unknown_section` when the connection's adapter does not
   *   declare the section, a key of another engine included, before anything is read;
   *   `database.invalid_query` for an unknown member, a value of the wrong type or a `limit` on a
   *   section that is not a list; `database.limit_exceeded` for a `limit` above `maxLimit`;
   *   `database.connection_not_found` for an unknown connection; the rejections of a failed read,
   *   as `getStoreSize`.
   */
  async getEngineSection<T>(
    key: EngineSectionKey<T>,
    params?: EngineSectionParams
  ): Promise<AdminReadEnvelope<T>> {
    const { connection, signal, shouldBypassCache, given } = this.#commonParams(
      params,
      SECTION_KEYS
    )
    const section = this.#findSection(connection, key)
    if (!section.isList && given.limit !== undefined) {
      throw refuseParameter('limit', 'is not a parameter of a section that is not a list')
    }
    // A section that is not a list ignores `limit`: the adapter gets the default.
    const limit = readLimit(given.limit, this.#options.defaultLimit, this.#options.maxLimit)
    return this.#runner.run({
      connection,
      read: 'section',
      isSupported: true,
      signal,
      shouldBypassCache,
      cacheKey: [connection, 'section', section.id, limit],
      execute: (reader, context) => reader.readSection(section.id, { limit }, context),
      // The data of a section is opaque to the service; its shape is the adapter's.
      finish: (data) => data as T
    })
  }

  /**
   * Turns a section id received as a string, such as a route parameter, into a key.
   *
   * The id is compared with the ids the connection's adapter declares, by strict equality: it is
   * never trimmed, case-folded, split or parsed. Reads nothing from the server.
   *
   * @param connection - Connection name. Default: `'default'`.
   * @param id - The section id.
   * @returns The key of the declared section.
   * @throws DatabaseException `database.unknown_section` when the adapter does not declare `id`;
   *   `database.invalid_query` when `id` is not a string; `database.connection_not_found` for an
   *   unknown connection.
   */
  resolveEngineSection(connection: string | undefined, id: string): EngineSectionKey<unknown> {
    return engineSectionKey<unknown>(this.#findSection(this.#nameOf(connection), id).id)
  }

  /**
   * Describes the admin configuration of a connection, with what its server answers just now.
   *
   * The bounds and the adapter's description are in memory; the slow-operation source, the server
   * version and the admin access are read live. A live read that fails leaves its member `null` and
   * never fails the call, so a dashboard can always render the configuration of a server that is
   * down. The result carries no store name, host or role name.
   *
   * @param params - `connection`, `signal` and `shouldBypassCache`; nothing else is accepted.
   * @returns The configuration, frozen. `isReachable` is `true` when at least one live read
   *   resolved. The live members are reused for `cacheTtlMs` as one entry, and only when every live
   *   read that was made resolved: `readAt` is when they were read and `isCached` says whether this
   *   call sent a statement.
   * @throws DatabaseException `database.invalid_query` for an unknown member or a value of the wrong
   *   type; `database.connection_not_found` for an unknown connection; the abort reason of `signal`
   *   when the caller aborts.
   */
  async describeConfig(params?: StoreSizeParams): Promise<DatabaseAdminConfig> {
    const { connection, signal, shouldBypassCache } = this.#commonParams(params)
    const adapter = this.#databaseService.adapter(connection)
    const description = adapter.describe()
    const capabilities = adapter.describeCapabilities()
    const { members, isCached } = await readCachedLiveConfig(
      this.#runner,
      this.#databaseService,
      { connection, capabilities, signal, shouldBypassCache },
      this.#options.cacheTtlMs
    )
    return Object.freeze({
      connection,
      engine: this.#databaseService.engineOf(connection),
      bounds: this.#boundsOf(description.adminMaxConnections),
      adapter: description,
      capabilities,
      isReachable: members.isReachable,
      slowOperationSource: members.slowOperationSource,
      serverVersion: members.serverVersion,
      adminAccess: members.adminAccess,
      readAt: members.readAt,
      isCached
    })
  }

  /**
   * Builds the bounds the admin service applies.
   *
   * @param maxConcurrentReads - The adapter's admin pool size.
   * @returns The bounds, built member by member.
   */
  #boundsOf(maxConcurrentReads: number): DatabaseAdminBounds {
    const options = this.#options
    return Object.freeze({
      defaultLimit: options.defaultLimit,
      maxLimit: options.maxLimit,
      readTimeoutMs: options.readTimeoutMs,
      deadlineGraceMs: options.deadlineGraceMs,
      statementTextMaxLength: options.statementTextMaxLength,
      clientLimit: options.clientLimit,
      clientAddressLimit: options.clientAddressLimit,
      cacheTtlMs: options.cacheTtlMs,
      cacheMaxEntries: MAX_ADMIN_CACHE_ENTRIES,
      sensitivePatternCount: options.sensitivePatterns.length,
      maxConcurrentReads
    })
  }

  /**
   * Validates the members every server read accepts and the ones the read adds.
   *
   * @param params - Whatever the caller passed.
   * @param extraKeys - The members the read accepts besides the common ones.
   * @returns The common members and every member given.
   */
  #commonParams(
    params: unknown,
    extraKeys: readonly string[] = []
  ): ReturnType<typeof readCommonParams> {
    return readCommonParams(params, extraKeys, (name) => this.#databaseService.hasConnection(name))
  }

  /**
   * Resolves the connection name of a method that takes one.
   *
   * @param connection - The name as given.
   * @returns The registered name.
   */
  #nameOf(connection: unknown): string {
    return resolveConnectionName(connection, (name) => this.#databaseService.hasConnection(name))
  }

  /**
   * Reads the capabilities of a registered connection.
   *
   * @param connection - A registered name.
   * @returns The capabilities.
   */
  #capabilitiesOf(connection: string): DatabaseCapabilities {
    return this.#databaseService.adapter(connection).describeCapabilities()
  }

  /**
   * Finds the declared section whose id is the one given.
   *
   * @param connection - A registered name.
   * @param id - The id as given; compared, never parsed.
   * @returns The adapter's descriptor of the section.
   * @throws DatabaseException `database.invalid_query` when `id` is not a string;
   *   `database.unknown_section`, with `details.section`, when the adapter declares no such id.
   */
  #findSection(connection: string, id: unknown): DatabaseEngineSectionDescriptor {
    if (typeof id !== 'string') {
      throw refuseParameter('id', 'must be a string')
    }
    const section = this.#capabilitiesOf(connection).sections.find(
      (candidate) => candidate.id === id
    )
    if (section === undefined) {
      throw new DatabaseException(DATABASE_ERROR_CODES.UNKNOWN_SECTION, { connection, section: id })
    }
    return section
  }
}
