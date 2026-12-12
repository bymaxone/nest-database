/**
 * Public entry of the engine-neutral core: the NestJS module, `DatabaseService`, the outage interceptor, the errors and the adapter contract.
 */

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
export type {
  AdminAccess,
  AdminReadOutcome,
  DatabaseAcquireObservation,
  DatabaseAcquireOutcome,
  DatabaseAdminReadName,
  DatabaseAdminReadObservation,
  DatabaseAdminReadOutcome,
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
