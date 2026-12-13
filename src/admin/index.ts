/**
 * Public entry of the read-only admin service, its result cache and its result types.
 *
 * The subpath is read-only and operator-only: it reads statistics and configuration and never
 * writes, and it answers for every connection of the application. It ships no controller, no guard
 * and no authentication; the application puts the service behind its own authorization. It imports
 * the core by package specifier, so the published bundle shares the core's classes and tokens.
 */

export { BymaxDatabaseAdminModule } from './bymax-database-admin.module'
export { DatabaseAdminService } from './services/database-admin.service'
export {
  BUILT_IN_SENSITIVE_PATTERNS,
  BYMAX_DATABASE_ADMIN_OPTIONS,
  MAX_ADDITIONAL_SENSITIVE_PATTERNS,
  MAX_ADMIN_CACHE_ENTRIES
} from './bymax-database-admin.constants'
export { engineSectionKey } from './types/engine-section-key'
export type { EngineSectionKey } from './types/engine-section-key'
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
