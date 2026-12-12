/**
 * Type-level test: the shapes of the pool figures, the tally, the capabilities, the common read
 * model and the admin results are the ones the specification makes load-bearing.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import type {
  DatabaseAdminReadName,
  DatabaseAdminReadOutcome
} from '../../src/shared/constants/tally'
import type { DatabaseAdapterDescription } from '../../src/shared/types/adapter-description'
import type { AdminReadOutcome, AdminUnavailableReason } from '../../src/shared/types/admin-read'
import type { AdminReadEnvelope, DatabaseAdminConfig } from '../../src/shared/types/admin-results'
import type { DatabaseCapabilities, DatabaseCommonRead } from '../../src/shared/types/capabilities'
import type {
  DatabasePoolOptions,
  ResolvedDatabasePoolOptions
} from '../../src/shared/types/pool-options'
import type {
  DatasetStats,
  RawDatasets,
  RawSessions,
  RawSlowOperations,
  SessionClientGroups,
  SessionsByState,
  SlowOperationSourceState,
  StoreSize
} from '../../src/shared/types/read-model'
import type { DatabaseTallySnapshot } from '../../src/shared/types/tally'
import type { Equal, Expect } from './equal'

/** The masked session read replaces `byClient` and keeps every other member of the raw read. */
export type SessionChecks = [
  Expect<Equal<SessionsByState['byClient'], SessionClientGroups | null>>,
  Expect<Equal<Omit<SessionsByState, 'byClient'>, Omit<RawSessions, 'byClient'>>>
]

/** An outcome narrows on `status`. */
type OkArm = Extract<AdminReadOutcome<number>, { status: 'ok' }>
type NotSupportedArm = Extract<AdminReadOutcome<number>, { status: 'not_supported' }>
type NotAvailableArm = Extract<AdminReadOutcome<number>, { status: 'not_available' }>

export type OutcomeChecks = [
  Expect<Equal<OkArm['data'], number>>,
  Expect<Equal<keyof NotSupportedArm, 'status'>>,
  Expect<Equal<NotAvailableArm['reason'], AdminUnavailableReason>>,
  Expect<Equal<NotAvailableArm['remedy'], string | null>>,
  Expect<
    Equal<
      AdminUnavailableReason,
      | 'source_not_installed'
      | 'source_not_loaded'
      | 'source_disabled'
      | 'insufficient_privilege'
      | 'not_a_member'
    >
  >
]

/** The capabilities key the common reads by exactly the five names. */
export type CapabilityChecks = [
  Expect<
    Equal<
      keyof DatabaseCapabilities['commonReads'],
      'store_size' | 'datasets' | 'sessions' | 'slow_operations' | 'admin_access'
    >
  >,
  Expect<Equal<keyof DatabaseCapabilities['commonReads'], DatabaseCommonRead>>,
  Expect<
    Equal<
      keyof DatabaseCapabilities['datasetFigures'],
      'dataBytes' | 'indexBytes' | 'recordEstimate'
    >
  >
]

/** The tally is keyed by every read and, within a read, by every outcome. */
type AdminReads = DatabaseTallySnapshot['adminReads']

export type TallyChecks = [
  Expect<Equal<keyof AdminReads, DatabaseAdminReadName>>,
  Expect<Equal<keyof AdminReads[DatabaseAdminReadName], DatabaseAdminReadOutcome>>,
  Expect<Equal<keyof DatabaseTallySnapshot['adminCacheHits'], DatabaseAdminReadName>>
]

/** Every optional figure admits `null`. */
export type NullableFigureChecks = [
  Expect<Equal<StoreSize['dataBytes'], number | null>>,
  Expect<Equal<StoreSize['indexBytes'], number | null>>,
  Expect<Equal<DatasetStats['dataBytes'], number | null>>,
  Expect<Equal<DatasetStats['indexBytes'], number | null>>,
  Expect<Equal<DatasetStats['recordEstimate'], number | null>>,
  Expect<Equal<DatasetStats['namespace'], string | null>>
]

/** The raw reads keep the members that tell a truncated ranking from a complete one. */
export type RawReadChecks = [
  Expect<Equal<RawDatasets['items'], readonly DatasetStats[]>>,
  Expect<Equal<RawDatasets['isScanTruncated'], boolean>>,
  Expect<Equal<RawSlowOperations['hasHiddenOperations'], boolean | null>>
]

/** The resolved pool budget is the five members, all required, readonly numbers. */
export type PoolBudgetChecks = [
  Expect<
    Equal<
      keyof ResolvedDatabasePoolOptions,
      'max' | 'min' | 'acquireTimeoutMs' | 'idleTimeoutMs' | 'maxLifetimeMs'
    >
  >,
  Expect<Equal<keyof ResolvedDatabasePoolOptions, keyof DatabasePoolOptions>>,
  Expect<
    Equal<
      ResolvedDatabasePoolOptions,
      {
        readonly max: number
        readonly min: number
        readonly acquireTimeoutMs: number
        readonly idleTimeoutMs: number
        readonly maxLifetimeMs: number
      }
    >
  >,
  Expect<Equal<DatabaseAdapterDescription['pool'], ResolvedDatabasePoolOptions>>
]

/** The configuration read holds the adapter description and a nullable server version. */
export type ConfigChecks = [
  Expect<Equal<DatabaseAdminConfig['adapter'], DatabaseAdapterDescription>>,
  Expect<Equal<DatabaseAdminConfig['serverVersion'], string | null>>,
  Expect<Equal<DatabaseAdminConfig['slowOperationSource'], SlowOperationSourceState | null>>
]

/** The envelope narrows on `status`. */
type EnvelopeOk = Extract<AdminReadEnvelope<StoreSize>, { status: 'ok' }>
type EnvelopeNotAvailable = Extract<AdminReadEnvelope<StoreSize>, { status: 'not_available' }>

export type EnvelopeChecks = [
  Expect<Equal<EnvelopeOk['data'], StoreSize>>,
  Expect<Equal<EnvelopeNotAvailable['reason'], AdminUnavailableReason>>,
  Expect<Equal<EnvelopeNotAvailable['remedy'], string | null>>,
  Expect<Equal<EnvelopeOk['isCached'], boolean>>
]
