/**
 * The parameter objects of the admin reads.
 *
 * Layer: types. Every member is optional, and an unknown member is refused at run time with
 * `database.invalid_query`: a caller that passes `where`, `schema` or `query` learns at once that
 * no such parameter exists. A member whose value is `undefined` counts as absent. Nothing is
 * coerced: a string is never read as a number or a boolean.
 */
import type { DatasetSortKey, SlowOperationSortKey } from '@bymax-one/nest-database/shared'

/** The parameters of `getStoreSize`; the members every server read accepts. */
export interface StoreSizeParams {
  /** A registered connection name. Default: `'default'`. An unknown name is refused. */
  connection?: string
  /** Cancels the read when it aborts; a signal already aborted rejects before anything is sent. */
  signal?: AbortSignal
  /**
   * `true` asks for a result read now instead of one kept for an identical earlier read.
   * Default: `false`.
   */
  shouldBypassCache?: boolean
}

/** The parameters of `getSessionsByState`; the members every server read accepts. */
export interface SessionsParams {
  /** A registered connection name. Default: `'default'`. An unknown name is refused. */
  connection?: string
  /** Cancels the read when it aborts; a signal already aborted rejects before anything is sent. */
  signal?: AbortSignal
  /**
   * `true` asks for a result read now instead of one kept for an identical earlier read.
   * Default: `false`.
   */
  shouldBypassCache?: boolean
}

/** The parameters of `listDatasets`. */
export interface DatasetListParams extends StoreSizeParams {
  /** Rows to return: an integer from 1 to `maxLimit`. Default: `defaultLimit`. Never clamped. */
  limit?: number
  /** The ranking key: one of `capabilities.datasetSortKeys`. Default: `'total_bytes'`. */
  sortBy?: DatasetSortKey
}

/** The parameters of `listSlowOperations`. */
export interface SlowOperationListParams extends StoreSizeParams {
  /** Rows to return: an integer from 1 to `maxLimit`. Default: `defaultLimit`. Never clamped. */
  limit?: number
  /** The ranking key: one of `capabilities.slowOperations.sortKeys`. Default: `'total_time'`. */
  sortBy?: SlowOperationSortKey
  /** The fewest executions an operation needs to be ranked: an integer from 1 to 1000000. Default: `minCallsDefault`. */
  minCalls?: number
}

/** The parameters of `getEngineSection`. */
export interface EngineSectionParams extends StoreSizeParams {
  /**
   * Rows to return: an integer from 1 to `maxLimit`. Accepted only when the section's descriptor
   * has `isList: true`; on any other section it is refused with `database.invalid_query`.
   */
  limit?: number
}
