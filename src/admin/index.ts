/**
 * Public entry of the read-only admin service, its result cache and its result types.
 */

export { BymaxDatabaseAdminModule } from './bymax-database-admin.module'
export { DatabaseAdminService } from './services/database-admin.service'
export {
  BUILT_IN_SENSITIVE_PATTERNS,
  BYMAX_DATABASE_ADMIN_OPTIONS,
  MAX_ADDITIONAL_SENSITIVE_PATTERNS,
  MAX_ADMIN_CACHE_ENTRIES
} from './bymax-database-admin.constants'
export type {
  BymaxDatabaseAdminModuleAsyncOptions,
  BymaxDatabaseAdminModuleOptions
} from './interfaces/database-admin-options.interface'
export type {
  AdminReadEnvelope,
  DatabaseAdminBounds,
  DatabaseAdminConfig,
  DatabaseConnectionSummary,
  DatasetListParams,
  DatasetListResult,
  EngineSectionParams,
  SessionsParams,
  SlowOperationListParams,
  SlowOperationListResult,
  StoreSizeParams
} from './types'
