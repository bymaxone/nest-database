/**
 * What the PostgreSQL adapter can answer, declared statically.
 *
 * Layer: PostgreSQL adapter. The value is fixed when the module loads and needs no connection and
 * no server state: the table of the specification (§7.7), field by field. A figure the server may
 * not report is `null` at read time; the capability only says the adapter asks for it.
 */
import { DATABASE_ADAPTER_CONTRACT_VERSION } from '@bymax-one/nest-database'

import { POSTGRES_SECTION_DESCRIPTORS } from './sections/section-keys'

import type { DatabaseCapabilities } from '@bymax-one/nest-database'

/**
 * The capabilities of every PostgreSQL adapter, frozen at every depth.
 *
 * Internal to `./postgres`: the adapter returns it from `describeCapabilities()`.
 */
export const POSTGRES_CAPABILITIES: DatabaseCapabilities = Object.freeze({
  engine: 'postgres',
  contractVersion: DATABASE_ADAPTER_CONTRACT_VERSION,
  commonReads: Object.freeze({
    store_size: true,
    datasets: true,
    sessions: true,
    slow_operations: true,
    admin_access: true
  }),
  datasetKinds: Object.freeze(['table'] as const),
  datasetNamespaceKind: 'schema',
  datasetFigures: Object.freeze({ dataBytes: true, indexBytes: true, recordEstimate: true }),
  datasetSortKeys: Object.freeze(['total_bytes', 'record_estimate'] as const),
  sessionStates: Object.freeze([
    'active',
    'idle',
    'idle_in_transaction',
    'other',
    'unknown'
  ] as const),
  hasSessionClients: true,
  slowOperations: Object.freeze({
    source: 'pg_stat_statements',
    isAggregated: true,
    sortKeys: Object.freeze(['total_time', 'mean_time', 'calls'] as const),
    hasRecordCount: true,
    needsServerSetup: true
  }),
  sections: POSTGRES_SECTION_DESCRIPTORS
})
