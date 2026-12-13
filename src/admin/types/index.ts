/**
 * The parameter types of the admin reads and the result shapes `./shared` defines, so that one
 * module names every type the admin entry publishes.
 */

export type {
  DatasetListParams,
  EngineSectionParams,
  SessionsParams,
  SlowOperationListParams,
  StoreSizeParams
} from './admin-params'
export type {
  AdminReadEnvelope,
  DatabaseAdminBounds,
  DatabaseAdminConfig,
  DatabaseConnectionSummary,
  DatasetListResult,
  SlowOperationListResult
} from '@bymax-one/nest-database/shared'
