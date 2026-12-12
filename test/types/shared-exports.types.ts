/**
 * Type-level test: every type name `./shared` publishes resolves through the package specifier, so
 * a name dropped from the entry fails `pnpm test:types`.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import type {
  AdminAccess,
  AdminReadEnvelope,
  AdminReadOutcome,
  AdminUnavailableReason,
  DatabaseAcquireObservation,
  DatabaseAcquireOutcome,
  DatabaseAdapterDescription,
  DatabaseAdminBounds,
  DatabaseAdminConfig,
  DatabaseAdminReadName,
  DatabaseAdminReadObservation,
  DatabaseAdminReadOutcome,
  DatabaseCapabilities,
  DatabaseCommonRead,
  DatabaseConnectionName,
  DatabaseConnectionSummary,
  DatabaseEngine,
  DatabaseEngineSectionDescriptor,
  DatabaseErrorCode,
  DatabaseEventName,
  DatabaseOutageReason,
  DatabasePoolEventName,
  DatabasePoolFigures,
  DatabasePoolName,
  DatabasePoolOptions,
  DatabasePoolSnapshot,
  DatabasePoolTally,
  DatabaseTallySnapshot,
  DatasetKind,
  DatasetListResult,
  DatasetSortKey,
  DatasetStats,
  OperationTextWithheldReason,
  RawDatasets,
  RawSessions,
  RawSlowOperations,
  ResolvedDatabasePoolOptions,
  SessionClientGroups,
  SessionState,
  SessionsByState,
  SlowOperation,
  SlowOperationListResult,
  SlowOperationSortKey,
  SlowOperationSourceState,
  StoreSize
} from '@bymax-one/nest-database/shared'

export type AdminAccessAlias = AdminAccess
export type AdminReadEnvelopeAlias = AdminReadEnvelope<unknown>
export type AdminReadOutcomeAlias = AdminReadOutcome<unknown>
export type AdminUnavailableReasonAlias = AdminUnavailableReason
export type DatabaseAcquireObservationAlias = DatabaseAcquireObservation
export type DatabaseAcquireOutcomeAlias = DatabaseAcquireOutcome
export type DatabaseAdapterDescriptionAlias = DatabaseAdapterDescription
export type DatabaseAdminBoundsAlias = DatabaseAdminBounds
export type DatabaseAdminConfigAlias = DatabaseAdminConfig
export type DatabaseAdminReadNameAlias = DatabaseAdminReadName
export type DatabaseAdminReadObservationAlias = DatabaseAdminReadObservation
export type DatabaseAdminReadOutcomeAlias = DatabaseAdminReadOutcome
export type DatabaseCapabilitiesAlias = DatabaseCapabilities
export type DatabaseCommonReadAlias = DatabaseCommonRead
export type DatabaseConnectionNameAlias = DatabaseConnectionName
export type DatabaseConnectionSummaryAlias = DatabaseConnectionSummary
export type DatabaseEngineAlias = DatabaseEngine
export type DatabaseEngineSectionDescriptorAlias = DatabaseEngineSectionDescriptor
export type DatabaseErrorCodeAlias = DatabaseErrorCode
export type DatabaseEventNameAlias = DatabaseEventName
export type DatabaseOutageReasonAlias = DatabaseOutageReason
export type DatabasePoolEventNameAlias = DatabasePoolEventName
export type DatabasePoolFiguresAlias = DatabasePoolFigures
export type DatabasePoolNameAlias = DatabasePoolName
export type DatabasePoolOptionsAlias = DatabasePoolOptions
export type DatabasePoolSnapshotAlias = DatabasePoolSnapshot
export type DatabasePoolTallyAlias = DatabasePoolTally
export type DatabaseTallySnapshotAlias = DatabaseTallySnapshot
export type DatasetKindAlias = DatasetKind
export type DatasetListResultAlias = DatasetListResult
export type DatasetSortKeyAlias = DatasetSortKey
export type DatasetStatsAlias = DatasetStats
export type OperationTextWithheldReasonAlias = OperationTextWithheldReason
export type RawDatasetsAlias = RawDatasets
export type RawSessionsAlias = RawSessions
export type RawSlowOperationsAlias = RawSlowOperations
export type ResolvedDatabasePoolOptionsAlias = ResolvedDatabasePoolOptions
export type SessionClientGroupsAlias = SessionClientGroups
export type SessionStateAlias = SessionState
export type SessionsByStateAlias = SessionsByState
export type SlowOperationAlias = SlowOperation
export type SlowOperationListResultAlias = SlowOperationListResult
export type SlowOperationSortKeyAlias = SlowOperationSortKey
export type SlowOperationSourceStateAlias = SlowOperationSourceState
export type StoreSizeAlias = StoreSize
