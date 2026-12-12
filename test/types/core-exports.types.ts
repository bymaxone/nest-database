/**
 * Type-level test: every type name the core entry publishes resolves through the package
 * specifier, and each is usable in an alias, so a name dropped from the entry fails
 * `pnpm test:types`.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import type {
  AdminAccess,
  AdminReadOutcome,
  BymaxDatabaseModuleAsyncOptions,
  BymaxDatabaseModuleOptions,
  DatabaseAcquireObservation,
  DatabaseAcquireOutcome,
  DatabaseAdapterContext,
  DatabaseAdapterDescription,
  DatabaseAdminReadName,
  DatabaseAdminReadObservation,
  DatabaseAdminReadOutcome,
  DatabaseCapabilities,
  DatabaseCloseResult,
  DatabaseConnectionName,
  DatabaseConnectionOptions,
  DatabaseEngine,
  DatabaseEngineSectionDescriptor,
  DatabaseErrorCode,
  DatabaseEventName,
  DatabaseOutageClassifier,
  DatabaseOutageReason,
  DatabasePoolEventName,
  DatabasePoolFigures,
  DatabasePoolName,
  DatabasePoolOptions,
  DatabasePoolSnapshot,
  DatabasePoolTally,
  DatabaseReadContext,
  DatabaseTallySnapshot,
  DatasetStats,
  IDatabaseAdapter,
  IDatabaseAdapterObserver,
  IDatabaseAdminReader,
  IDatabaseEvents,
  OperationTextWithheldReason,
  ResolvedDatabasePoolOptions,
  SessionClientGroups,
  SessionsByState,
  SlowOperation,
  SlowOperationSourceState,
  StoreSize
} from '@bymax-one/nest-database'

/** The module option types. */
export type ModuleOptionNames = [
  BymaxDatabaseModuleAsyncOptions,
  BymaxDatabaseModuleOptions,
  DatabaseConnectionOptions,
  DatabasePoolOptions,
  ResolvedDatabasePoolOptions
]

/** The event and classifier types. */
export type EventNames = [IDatabaseEvents, DatabaseOutageClassifier, DatabaseEventName]

/** The adapter contract types. */
export type ContractNames = [
  DatabaseAdapterContext,
  DatabaseAdapterDescription,
  DatabaseCapabilities,
  DatabaseCloseResult,
  DatabaseEngineSectionDescriptor,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdapterObserver,
  IDatabaseAdminReader
]

/** The error code and the closed-set union types. */
export type ClosedSetNames = [
  DatabaseErrorCode,
  DatabaseEngine,
  DatabaseOutageReason,
  DatabaseAcquireOutcome,
  DatabaseAdminReadName,
  DatabaseAdminReadOutcome,
  DatabasePoolEventName,
  DatabasePoolName,
  DatabaseConnectionName,
  OperationTextWithheldReason
]

/** The pool, tally and read-model types re-exported from the shared entry. */
export type SharedNames = [
  AdminAccess,
  AdminReadOutcome<unknown>,
  DatabaseAcquireObservation,
  DatabaseAdminReadObservation,
  DatabasePoolFigures,
  DatabasePoolSnapshot,
  DatabasePoolTally,
  DatabaseTallySnapshot,
  DatasetStats,
  SessionClientGroups,
  SessionsByState,
  SlowOperation,
  SlowOperationSourceState,
  StoreSize
]
