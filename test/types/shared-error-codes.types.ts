/**
 * Type-level test: `DatabaseErrorCode` is the union of the thirteen catalog values, and the
 * catalog keeps its literal types.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import type {
  DATABASE_ERROR_CODES,
  DatabaseErrorCode
} from '../../src/shared/constants/error-codes'
import type { Equal, Expect, NotAssignable } from './equal'

/** The union holds exactly the thirteen values of the specification. */
export type CodeUnionChecks = [
  Expect<
    Equal<
      DatabaseErrorCode,
      | 'database.invalid_options'
      | 'database.adapter_incompatible'
      | 'database.driver_missing'
      | 'database.connection_not_found'
      | 'database.not_ready'
      | 'database.unavailable'
      | 'database.invalid_query'
      | 'database.limit_exceeded'
      | 'database.unknown_section'
      | 'database.read_timeout'
      | 'database.admin_busy'
      | 'database.admin_read_failed'
      | 'database.shutdown_timeout'
    >
  >,
  Expect<NotAssignable<'database.other', DatabaseErrorCode>>
]

/** The catalog keeps readonly literal members. */
export type CatalogChecks = [
  Expect<Equal<(typeof DATABASE_ERROR_CODES)['NOT_READY'], 'database.not_ready'>>,
  Expect<
    Equal<
      keyof typeof DATABASE_ERROR_CODES,
      | 'INVALID_OPTIONS'
      | 'ADAPTER_INCOMPATIBLE'
      | 'DRIVER_MISSING'
      | 'CONNECTION_NOT_FOUND'
      | 'NOT_READY'
      | 'UNAVAILABLE'
      | 'INVALID_QUERY'
      | 'LIMIT_EXCEEDED'
      | 'UNKNOWN_SECTION'
      | 'READ_TIMEOUT'
      | 'ADMIN_BUSY'
      | 'ADMIN_READ_FAILED'
      | 'SHUTDOWN_TIMEOUT'
    >
  >
]
