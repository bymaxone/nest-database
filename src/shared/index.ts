/**
 * Public entry of the types and constants every subpath shares; it imports nothing.
 *
 * Every name is listed with the file that defines it: the surface is reviewed name by name, and
 * only what this file exports is public.
 */

export { DATABASE_ENGINES } from './constants/engines'
export { DATABASE_ERROR_CODES } from './constants/error-codes'
export { DATABASE_EVENT_NAMES } from './constants/event-names'
export { DATABASE_OUTAGE_REASONS } from './constants/outage-reasons'
export {
  DATASET_KINDS,
  OPERATION_TEXT_WITHHELD_REASONS,
  SESSION_STATES
} from './constants/read-model'
export {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_CANCEL_NOT_SENT_REASONS,
  DATABASE_POOL_EVENT_NAMES
} from './constants/tally'

export type { DatabaseEngine } from './constants/engines'
export type { DatabaseErrorCode } from './constants/error-codes'
export type { DatabaseEventName } from './constants/event-names'
export type { DatabaseOutageReason } from './constants/outage-reasons'
export type { DatasetKind, OperationTextWithheldReason, SessionState } from './constants/read-model'
export type {
  DatabaseAcquireOutcome,
  DatabaseAdminReadName,
  DatabaseAdminReadOutcome,
  DatabaseCancelNotSentReason,
  DatabasePoolEventName
} from './constants/tally'

export type { DatabaseAdapterDescription } from './types/adapter-description'
export type { AdminReadOutcome, AdminUnavailableReason } from './types/admin-read'
export type {
  AdminReadEnvelope,
  DatabaseAdminBounds,
  DatabaseAdminConfig,
  DatabaseConnectionSummary,
  DatasetListResult,
  SlowOperationListResult
} from './types/admin-results'
export type {
  DatabaseCapabilities,
  DatabaseCommonRead,
  DatabaseEngineSectionDescriptor
} from './types/capabilities'
export type { DatabaseConnectionName, DatabasePoolName } from './types/names'
export type { DatabasePoolFigures, DatabasePoolSnapshot } from './types/pool'
export type { DatabasePoolOptions, ResolvedDatabasePoolOptions } from './types/pool-options'
export type {
  AdminAccess,
  DatasetSortKey,
  DatasetStats,
  RawDatasets,
  RawSessions,
  RawSlowOperations,
  SessionClientGroups,
  SessionsByState,
  SlowOperation,
  SlowOperationSortKey,
  SlowOperationSourceState,
  StoreSize
} from './types/read-model'
export type {
  DatabaseAcquireObservation,
  DatabaseAdminReadObservation,
  DatabasePoolTally,
  DatabaseTallySnapshot
} from './types/tally'
