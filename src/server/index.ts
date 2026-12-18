/**
 * Public entry of the engine-neutral core: the NestJS module, `DatabaseService`, the outage interceptor, the errors and the adapter contract.
 */

export { BymaxDatabaseModule } from './bymax-database.module'
export { DatabaseService } from './services/database.service'
export { DatabaseOutageInterceptor } from './outage/database-outage.interceptor'
export {
  BYMAX_DATABASE_EVENTS,
  BYMAX_DATABASE_OPTIONS,
  DATABASE_ADAPTER_CONTRACT_VERSION,
  DEFAULT_DATABASE_CONNECTION,
  MAX_DATABASE_CONNECTIONS
} from './bymax-database.constants'
export { validatePoolOptions } from './config/validate-pool-options'
export { DATABASE_ERROR_CODES, DATABASE_ERROR_MESSAGES } from './errors/database-error-codes'
export { DatabaseException } from './errors/database.exception'
export type { DatabaseErrorCode } from './errors/database-error-codes'
export type {
  DatabaseAdapterContext,
  DatabaseAdapterDescription,
  DatabaseCapabilities,
  DatabaseCloseResult,
  DatabaseEngineSectionDescriptor,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdapterObserver,
  IDatabaseAdminReader
} from './interfaces/database-adapter.interface'
export type { IDatabaseEvents } from './interfaces/database-events.interface'
export type {
  BymaxDatabaseModuleAsyncOptions,
  BymaxDatabaseModuleOptions,
  DatabaseConnectionOptions,
  DatabasePoolOptions,
  ResolvedDatabasePoolOptions
} from './interfaces/database-module-options.interface'
export type { DatabaseOutageClassifier } from './outage/classify'

// Re-exported from the shared subpath for convenience.
export {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_CANCEL_NOT_SENT_REASONS,
  DATABASE_ENGINES,
  DATABASE_EVENT_NAMES,
  DATABASE_OUTAGE_REASONS,
  DATABASE_POOL_EVENT_NAMES
} from '../shared'
export type {
  AdminAccess,
  AdminReadOutcome,
  DatabaseAcquireObservation,
  DatabaseAcquireOutcome,
  DatabaseAdminReadName,
  DatabaseAdminReadObservation,
  DatabaseAdminReadOutcome,
  DatabaseCancelNotSentReason,
  DatabaseConnectionName,
  DatabaseEngine,
  DatabaseEventName,
  DatabaseOutageReason,
  DatabasePoolEventName,
  DatabasePoolFigures,
  DatabasePoolName,
  DatabasePoolSnapshot,
  DatabasePoolTally,
  DatabaseTallySnapshot,
  DatasetStats,
  OperationTextWithheldReason,
  SessionClientGroups,
  SessionsByState,
  SlowOperation,
  SlowOperationSourceState,
  StoreSize
} from '../shared'
