/**
 * Type-level test: the methods of `DatabaseAdminService` return the types the table of section
 * 10.3 lists, `getEngineSection` carries the key's type into its envelope, and the result shapes
 * the admin entry exports are the ones `./shared` exports under the same name.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import { engineSectionKey } from '@bymax-one/nest-database/admin'

import type { Equal, Expect } from './equal'
import type { DatabaseCapabilities, DatabasePoolSnapshot } from '@bymax-one/nest-database'
import type {
  AdminReadEnvelope,
  BUILT_IN_SENSITIVE_PATTERNS,
  DatabaseAdminBounds,
  DatabaseAdminConfig,
  DatabaseAdminService,
  DatabaseConnectionSummary,
  DatasetListResult,
  EngineSectionKey,
  SlowOperationListResult,
  StoreSizeParams
} from '@bymax-one/nest-database/admin'
import type {
  AdminReadEnvelope as SharedEnvelope,
  DatabaseAdminBounds as SharedBounds,
  DatabaseAdminConfig as SharedConfig,
  DatabaseConnectionSummary as SharedSummary,
  DatasetListResult as SharedDatasetList,
  SessionsByState,
  SlowOperationListResult as SharedSlowList,
  StoreSize
} from '@bymax-one/nest-database/shared'

declare const admin: DatabaseAdminService

/** The result of a section read, typed by its key. */
export const sectionRead = admin.getEngineSection(engineSectionKey<{ n: number }>('x'))

/** The result of resolving a section id received as a string. */
export const resolvedKey = admin.resolveEngineSection(undefined, 'x')

type Method = keyof DatabaseAdminService

/** The return type of a method of the service. */
type Returned<TName extends Method> = DatabaseAdminService[TName] extends (
  ...args: never[]
) => infer TResult
  ? TResult
  : never

/** Each method returns what the table of section 10.3 lists. */
export type ReturnTypeChecks = [
  Expect<Equal<Returned<'listConnections'>, readonly DatabaseConnectionSummary[]>>,
  Expect<Equal<Returned<'describeCapabilities'>, DatabaseCapabilities>>,
  Expect<Equal<Returned<'describeConfig'>, Promise<DatabaseAdminConfig>>>,
  Expect<Equal<Returned<'getPoolFigures'>, DatabasePoolSnapshot>>,
  Expect<Equal<Returned<'getStoreSize'>, Promise<AdminReadEnvelope<StoreSize>>>>,
  Expect<Equal<Returned<'listDatasets'>, Promise<AdminReadEnvelope<DatasetListResult>>>>,
  Expect<Equal<Returned<'getSessionsByState'>, Promise<AdminReadEnvelope<SessionsByState>>>>,
  Expect<
    Equal<Returned<'listSlowOperations'>, Promise<AdminReadEnvelope<SlowOperationListResult>>>
  >,
  Expect<Equal<Returned<'resolveEngineSection'>, EngineSectionKey<unknown>>>
]

/**
 * The service has these public methods and no other: the reads and `onApplicationShutdown`, the
 * lifecycle hook that empties the result cache.
 */
export type MethodSetChecks = [
  Expect<
    Equal<
      Method,
      | 'listConnections'
      | 'describeCapabilities'
      | 'describeConfig'
      | 'getPoolFigures'
      | 'getStoreSize'
      | 'listDatasets'
      | 'getSessionsByState'
      | 'listSlowOperations'
      | 'getEngineSection'
      | 'resolveEngineSection'
      | 'onApplicationShutdown'
    >
  >
]

/** `describeConfig` takes the parameters of the store-size read. */
export type DescribeConfigParamChecks = [
  Expect<
    Equal<
      Parameters<DatabaseAdminService['describeConfig']>,
      [params?: StoreSizeParams | undefined]
    >
  >
]

/** A section read is typed by the key it was given, and a resolved key carries no shape. */
export type SectionChecks = [
  Expect<Equal<typeof sectionRead, Promise<AdminReadEnvelope<{ n: number }>>>>,
  Expect<Equal<typeof resolvedKey, EngineSectionKey<unknown>>>
]

/** The built-in patterns are a read-only list. */
export type PatternChecks = [Expect<Equal<typeof BUILT_IN_SENSITIVE_PATTERNS, readonly string[]>>]

/** The result shapes the admin entry exports are the ones `./shared` exports. */
export type ResultReexportChecks = [
  Expect<Equal<AdminReadEnvelope<StoreSize>, SharedEnvelope<StoreSize>>>,
  Expect<Equal<DatasetListResult, SharedDatasetList>>,
  Expect<Equal<SlowOperationListResult, SharedSlowList>>,
  Expect<Equal<DatabaseConnectionSummary, SharedSummary>>,
  Expect<Equal<DatabaseAdminBounds, SharedBounds>>,
  Expect<Equal<DatabaseAdminConfig, SharedConfig>>
]
