/**
 * Type-level test: the contract as built is the one the engine comparison of the specification
 * (section 15) validated, so a member that only PostgreSQL could fill fails the compilation.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run). Part one asserts the thirteen points
 * of the verdict (section 15.8); part two asserts the neutral member each row of the mapping tables
 * (sections 15.1 to 15.7) names, under the same name and with the same nullability. The runtime
 * half, the closed sets, is `src/server/interfaces/contract-neutrality.spec.ts`.
 */
import type { Equal, Expect } from './equal'
import type {
  AdminAccess,
  AdminReadOutcome,
  DatabaseCapabilities,
  DatabaseEngineSectionDescriptor,
  DatabaseOutageReason,
  DatabasePoolFigures,
  DatabasePoolOptions,
  DatabasePoolSnapshot,
  DatabaseReadContext,
  DatasetStats,
  IDatabaseAdapter,
  IDatabaseAdapterObserver,
  IDatabaseAdminReader,
  SessionsByState,
  SlowOperation,
  SlowOperationSourceState,
  StoreSize,
  validatePoolOptions
} from '@bymax-one/nest-database'
import type {
  AdminUnavailableReason,
  DatasetKind,
  DatasetSortKey,
  OperationTextWithheldReason,
  RawDatasets,
  RawSessions,
  RawSlowOperations,
  SessionState,
  SlowOperationSortKey
} from '@bymax-one/nest-database/shared'

type Adapter = IDatabaseAdapter
type Reader = IDatabaseAdminReader
type AcquireObservation = Parameters<IDatabaseAdapterObserver['acquire']>[0]
type PoolConstraints = NonNullable<Parameters<typeof validatePoolOptions>[1]>

/** `true` when `Member` is part of `Union`. */
type Includes<Union, Member> = [Member] extends [Union] ? true : false

/** Every key of a type at every depth, through arrays and objects. */
type KeysDeep<T, Depth extends unknown[] = []> = Depth['length'] extends 6
  ? never
  : T extends readonly (infer Element)[]
    ? KeysDeep<Element, [...Depth, 0]>
    : T extends object
      ? { [K in keyof T & string]: K | KeysDeep<T[K], [...Depth, 0]> }[keyof T & string]
      : never

/** The words of an engine internal that no common member may carry in its name. */
type EngineInternal =
  | 'vacuum'
  | 'cache'
  | 'buffer'
  | 'replication'
  | 'replica'
  | 'wiredtiger'
  | 'innodb'
  | 'deadlock'
  | 'recovery'
  | 'uptime'
  | 'hitratio'

/** The keys of `T`, at any depth, whose lower-cased name holds an engine internal. */
type InternalKeys<T> = Extract<Lowercase<KeysDeep<T>>, `${string}${EngineInternal}${string}`>

/** The thirteen points of the verdict of section 15.8, in order. */
export type VerdictChecks = [
  // 1. `waiting` is nullable.
  Expect<Equal<DatabasePoolFigures['waiting'], number | null>>,
  Expect<Equal<DatabasePoolFigures['open'], number>>,
  // 2. The observer takes a duration, not a start and an end.
  Expect<Equal<AcquireObservation['durationMs'], number>>,
  Expect<Equal<keyof AcquireObservation, 'pool' | 'durationMs' | 'outcome'>>,
  // 3. `classifyError` returns a reason or `null`, and takes anything.
  Expect<Equal<ReturnType<Adapter['classifyError']>, DatabaseOutageReason | null>>,
  Expect<Equal<Parameters<Adapter['classifyError']>, [error: unknown]>>,
  // 4. `read_only` is an outage reason (the runtime half asserts the member).
  Expect<Includes<DatabaseOutageReason, 'read_only'>>,
  // 5. The split of a size and every optional dataset figure are nullable and declared.
  Expect<Equal<StoreSize['dataBytes'], number | null>>,
  Expect<Equal<StoreSize['indexBytes'], number | null>>,
  Expect<Equal<DatasetStats['dataBytes'], number | null>>,
  Expect<Equal<DatasetStats['indexBytes'], number | null>>,
  Expect<Equal<DatasetStats['recordEstimate'], number | null>>,
  Expect<
    Equal<
      keyof DatabaseCapabilities['datasetFigures'],
      'dataBytes' | 'indexBytes' | 'recordEstimate'
    >
  >,
  Expect<
    Equal<
      DatabaseCapabilities['datasetFigures'][keyof DatabaseCapabilities['datasetFigures']],
      boolean
    >
  >,
  // 6. `namespace` is nullable and its kind is declared.
  Expect<Equal<DatasetStats['namespace'], string | null>>,
  Expect<Equal<DatabaseCapabilities['datasetNamespaceKind'], 'schema' | 'database' | null>>,
  // 7. Session states, sort keys and client grouping are capabilities.
  Expect<Equal<DatabaseCapabilities['sessionStates'], readonly SessionState[]>>,
  Expect<Equal<DatabaseCapabilities['datasetSortKeys'], readonly DatasetSortKey[]>>,
  Expect<
    Equal<DatabaseCapabilities['slowOperations']['sortKeys'], readonly SlowOperationSortKey[]>
  >,
  Expect<Equal<DatabaseCapabilities['hasSessionClients'], boolean>>,
  // 8. `isAggregated` is declared, and a text can be withheld as a possible literal.
  Expect<Equal<DatabaseCapabilities['slowOperations']['isAggregated'], boolean>>,
  Expect<Includes<OperationTextWithheldReason, 'possible_literal'>>,
  Expect<Equal<SlowOperation['textWithheldReason'], OperationTextWithheldReason | null>>,
  // 9. A source can be switched off, and a read can need a cluster the server is not in.
  Expect<Includes<AdminUnavailableReason, 'source_disabled'>>,
  Expect<Includes<AdminUnavailableReason, 'not_a_member'>>,
  // 10. Engine internals are sections, not members of the common model.
  Expect<Equal<keyof DatabaseEngineSectionDescriptor, 'id' | 'title' | 'description' | 'isList'>>,
  Expect<Equal<DatabaseCapabilities['sections'], readonly DatabaseEngineSectionDescriptor[]>>,
  Expect<Equal<InternalKeys<StoreSize>, never>>,
  Expect<Equal<InternalKeys<DatasetStats>, never>>,
  Expect<Equal<InternalKeys<RawDatasets>, never>>,
  Expect<Equal<InternalKeys<RawSessions>, never>>,
  Expect<Equal<InternalKeys<SessionsByState>, never>>,
  Expect<Equal<InternalKeys<AdminAccess>, never>>,
  Expect<Equal<InternalKeys<SlowOperation>, never>>,
  Expect<Equal<InternalKeys<RawSlowOperations>, never>>,
  Expect<Equal<InternalKeys<SlowOperationSourceState>, never>>,
  Expect<Equal<InternalKeys<DatabaseCapabilities>, never>>,
  // The check sees an engine internal when there is one.
  Expect<Equal<InternalKeys<{ rows: { deadTuples: number; vacuumedAt: string }[] }>, 'vacuumedat'>>,
  // 11. An adapter can name the neutral options it cannot honour.
  Expect<Equal<PoolConstraints['unsupported'], readonly (keyof DatabasePoolOptions)[] | undefined>>,
  // 12. `isSuperuser` is nullable, and so is `canWrite`.
  Expect<Equal<AdminAccess['isSuperuser'], boolean | null>>,
  Expect<Equal<AdminAccess['canWrite'], boolean | null>>,
  // 13. The dataset read resolves `RawDatasets`, which says whether the scan was cut.
  Expect<Equal<ReturnType<Reader['readDatasets']>, Promise<AdminReadOutcome<RawDatasets>>>>,
  Expect<Equal<RawDatasets['isScanTruncated'], boolean>>
]

/** Sections 15.1 and 15.2: the pooling model and the pool figures. */
export type PoolingRows = [
  Expect<
    Equal<
      keyof DatabasePoolOptions,
      'max' | 'min' | 'acquireTimeoutMs' | 'idleTimeoutMs' | 'maxLifetimeMs'
    >
  >,
  Expect<Equal<keyof DatabasePoolFigures, 'limit' | 'open' | 'inUse' | 'idle' | 'waiting'>>,
  Expect<Equal<Parameters<IDatabaseAdapter['poolSnapshot']>, []>>,
  Expect<
    Equal<ReturnType<IDatabaseAdapter['poolSnapshot']>, Omit<DatabasePoolSnapshot, 'connection'>>
  >,
  Expect<Equal<ReturnType<IDatabaseAdapter['handle']>, unknown>>,
  Expect<Equal<AcquireObservation['outcome'], 'acquired' | 'timeout' | 'error'>>
]

/** Section 15.4: the common reads. */
export type ReadRows = [
  // Store size: `totalBytes` is the one figure every engine answers.
  Expect<Equal<keyof StoreSize, 'store' | 'totalBytes' | 'dataBytes' | 'indexBytes'>>,
  Expect<Equal<StoreSize['totalBytes'], number>>,
  // Datasets.
  Expect<
    Equal<
      keyof DatasetStats,
      'namespace' | 'name' | 'kind' | 'totalBytes' | 'dataBytes' | 'indexBytes' | 'recordEstimate'
    >
  >,
  Expect<Equal<DatasetStats['kind'], DatasetKind>>,
  Expect<Equal<DatasetStats['totalBytes'], number>>,
  Expect<Equal<keyof RawDatasets, 'items' | 'isScanTruncated'>>,
  Expect<Equal<DatasetSortKey, 'total_bytes' | 'record_estimate'>>,
  // Sessions: a total, a ceiling that may be unreadable, a count per state, and two nullable parts.
  Expect<Equal<keyof RawSessions, 'total' | 'limit' | 'byState' | 'waitingOnLock' | 'byClient'>>,
  Expect<Equal<RawSessions['total'], number>>,
  Expect<Equal<RawSessions['limit'], number | null>>,
  Expect<Equal<RawSessions['waitingOnLock'], number | null>>,
  Expect<Equal<null extends RawSessions['byClient'] ? true : false, true>>,
  Expect<Equal<RawSessions['byState'][number]['state'], SessionState>>,
  Expect<
    Equal<
      SessionsByState['byClient'] extends infer Grouped
        ? null extends Grouped
          ? true
          : false
        : never,
      true
    >
  >,
  // Slow operations.
  Expect<
    Equal<
      keyof SlowOperation,
      | 'id'
      | 'text'
      | 'isTextTruncated'
      | 'textWithheldReason'
      | 'calls'
      | 'totalTimeMs'
      | 'meanTimeMs'
      | 'records'
      | 'target'
    >
  >,
  Expect<Equal<SlowOperation['text'], string | null>>,
  Expect<Equal<SlowOperation['records'], number | null>>,
  Expect<Equal<SlowOperation['target'], string | null>>,
  Expect<Equal<SlowOperation['totalTimeMs'], number>>,
  Expect<Equal<SlowOperation['meanTimeMs'], number>>,
  Expect<Equal<keyof RawSlowOperations, 'items' | 'since' | 'evictions' | 'hasHiddenOperations'>>,
  Expect<Equal<RawSlowOperations['since'], string | null>>,
  Expect<Equal<RawSlowOperations['evictions'], number | null>>,
  Expect<Equal<RawSlowOperations['hasHiddenOperations'], boolean | null>>,
  Expect<Equal<SlowOperationSortKey, 'total_time' | 'mean_time' | 'calls'>>,
  Expect<Equal<SlowOperationSourceState['state'], 'available' | AdminUnavailableReason>>,
  Expect<Equal<SlowOperationSourceState['remedy'], string | null>>,
  // Admin access.
  Expect<Equal<keyof AdminAccess, 'isSuperuser' | 'canWrite'>>,
  // The server version is a reader method of its own and resolves `null` when not reported.
  Expect<Equal<ReturnType<Reader['readServerVersion']>, Promise<string | null>>>,
  Expect<
    Equal<
      keyof DatabaseCapabilities['commonReads'],
      'store_size' | 'datasets' | 'sessions' | 'slow_operations' | 'admin_access'
    >
  >
]

/** Sections 15.5 to 15.7: sections, the bound of a read and the setup state. */
export type SectionAndBoundRows = [
  Expect<Equal<Parameters<Reader['readSection']>[0], string>>,
  Expect<Equal<Parameters<Reader['readSection']>[1], { limit: number }>>,
  Expect<Equal<ReturnType<Reader['readSection']>, Promise<AdminReadOutcome<unknown>>>>,
  Expect<Equal<keyof DatabaseReadContext, 'timeoutMs' | 'signal' | 'onCancelNotSent'>>,
  Expect<Equal<DatabaseReadContext['timeoutMs'], number>>,
  Expect<Equal<DatabaseReadContext['signal'], AbortSignal>>,
  Expect<Equal<DatabaseCapabilities['slowOperations']['needsServerSetup'], boolean>>,
  Expect<Equal<DatabaseCapabilities['slowOperations']['hasRecordCount'], boolean>>,
  Expect<Equal<keyof SlowOperationSourceState, 'source' | 'state' | 'version' | 'remedy'>>
]
