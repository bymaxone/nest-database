/**
 * Type-level test: the admin parameter types have exactly the members of the table of section
 * 10.3, refuse an unknown member, and `src/admin/types` carries the result shapes `./shared`
 * defines.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import type {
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
} from '../../src/admin/types'
import type { Equal, Expect } from './equal'
import type {
  AdminReadEnvelope as SharedEnvelope,
  DatabaseAdminBounds as SharedBounds,
  DatabaseAdminConfig as SharedConfig,
  DatabaseConnectionSummary as SharedSummary,
  DatasetListResult as SharedDatasetList,
  DatasetSortKey,
  SlowOperationListResult as SharedSlowList,
  SlowOperationSortKey,
  StoreSize
} from '@bymax-one/nest-database/shared'

/** The members every parameter type has. */
type Common = 'connection' | 'signal' | 'shouldBypassCache'

/** Every parameter type has exactly the members the table gives its method. */
export type ParamMemberChecks = [
  Expect<Equal<keyof StoreSizeParams, Common>>,
  Expect<Equal<keyof SessionsParams, Common>>,
  Expect<Equal<keyof DatasetListParams, Common | 'limit' | 'sortBy'>>,
  Expect<Equal<keyof SlowOperationListParams, Common | 'limit' | 'sortBy' | 'minCalls'>>,
  Expect<Equal<keyof EngineSectionParams, Common | 'limit'>>
]

/** The types of the members. */
export type ParamTypeChecks = [
  Expect<Equal<DatasetListParams['sortBy'], DatasetSortKey | undefined>>,
  Expect<Equal<SlowOperationListParams['sortBy'], SlowOperationSortKey | undefined>>,
  Expect<Equal<StoreSizeParams['signal'], AbortSignal | undefined>>,
  Expect<Equal<StoreSizeParams['shouldBypassCache'], boolean | undefined>>,
  Expect<Equal<SlowOperationListParams['minCalls'], number | undefined>>
]

/** `true` when `Name` is a member of `Params`. */
type Has<Params, Name extends string> = Name extends keyof Params ? true : false

/**
 * No parameter type has an unknown member such as `where`, `schema` or `query`, so an object
 * literal that names one does not compile (an excess property is refused for a fresh literal).
 * Members that belong to another parameter type are absent too.
 */
export type UnknownMemberChecks = [
  Expect<Equal<Has<StoreSizeParams, 'where' | 'schema' | 'query'>, false>>,
  Expect<Equal<Has<SessionsParams, 'where' | 'schema' | 'query'>, false>>,
  Expect<Equal<Has<DatasetListParams, 'where' | 'schema' | 'query' | 'minCalls'>, false>>,
  Expect<Equal<Has<SlowOperationListParams, 'where' | 'schema' | 'query'>, false>>,
  Expect<Equal<Has<EngineSectionParams, 'where' | 'schema' | 'query' | 'sortBy'>, false>>
]

/** The result shapes of `src/admin/types` are the ones `./shared` defines. */
export type ResultReexportChecks = [
  Expect<Equal<AdminReadEnvelope<StoreSize>, SharedEnvelope<StoreSize>>>,
  Expect<Equal<DatasetListResult, SharedDatasetList>>,
  Expect<Equal<SlowOperationListResult, SharedSlowList>>,
  Expect<Equal<DatabaseConnectionSummary, SharedSummary>>,
  Expect<Equal<DatabaseAdminBounds, SharedBounds>>,
  Expect<Equal<DatabaseAdminConfig, SharedConfig>>
]

/** The envelope of a store size narrows on `status`. */
type Envelope = AdminReadEnvelope<StoreSize>
type OkEnvelope = Extract<Envelope, { status: 'ok' }>
type NotAvailableEnvelope = Extract<Envelope, { status: 'not_available' }>
type NotSupportedEnvelope = Extract<Envelope, { status: 'not_supported' }>

/** A narrowing on `status` exposes `data`, or `reason` and `remedy`, and nothing else. */
export type EnvelopeNarrowingChecks = [
  Expect<Equal<OkEnvelope['data'], StoreSize>>,
  Expect<Equal<keyof NotAvailableEnvelope & ('reason' | 'remedy' | 'data'), 'reason' | 'remedy'>>,
  Expect<Equal<keyof NotSupportedEnvelope & ('reason' | 'remedy' | 'data'), never>>
]
