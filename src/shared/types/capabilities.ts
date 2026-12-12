/**
 * What an engine and its adapter can do.
 *
 * Capabilities are static: they describe what the engine and the adapter can do, not what the
 * server at the other end has set up today. Whether a slow-operation source is installed is a fact
 * about a server, read by the adapter's source probe and published by the admin configuration read.
 * Keeping the two apart means capabilities need no connection and never fail.
 *
 * Layer: shared types. Types only; imports nothing outside `src/shared/`.
 */
import type { DatabaseEngine } from '../constants/engines'
import type { DatasetKind, SessionState } from '../constants/read-model'
import type { DatasetSortKey, SlowOperationSortKey } from './read-model'

/** A read every engine can be asked for; an engine that cannot answer one reports `not_supported`. */
export type DatabaseCommonRead =
  'store_size' | 'datasets' | 'sessions' | 'slow_operations' | 'admin_access'

/**
 * What an engine's adapter can answer. Static: no connection is needed to read it and it never
 * fails.
 */
export interface DatabaseCapabilities {
  /** The engine of the adapter. */
  engine: DatabaseEngine
  /** The version of the adapter contract the adapter implements. */
  contractVersion: number
  /** Which common reads this engine answers. A read listed `false` returns `not_supported`. */
  commonReads: Readonly<Record<DatabaseCommonRead, boolean>>
  /** What a dataset is called in this engine, for labels: 'table', 'collection'. */
  datasetKinds: readonly DatasetKind[]
  /** What groups datasets in this engine: 'schema' (PostgreSQL), 'database' (MySQL), `null` (none). */
  datasetNamespaceKind: 'schema' | 'database' | null
  /** Which optional dataset figures this engine reports; an unlisted one is always `null`. */
  datasetFigures: Readonly<Record<'dataBytes' | 'indexBytes' | 'recordEstimate', boolean>>
  /** Which sort keys `listDatasets` accepts on this engine. */
  datasetSortKeys: readonly DatasetSortKey[]
  /** The session states this engine can tell apart; a state not listed is never reported. */
  sessionStates: readonly SessionState[]
  /** Whether sessions can be grouped by client address. */
  hasSessionClients: boolean
  /** Where slow operations come from, and what that source can and cannot say. */
  slowOperations: {
    /** A stable name of the source: 'pg_stat_statements', 'profiler', 'performance_schema'. */
    source: string
    /** True when a row aggregates many executions; false when each row is one execution. */
    isAggregated: boolean
    /** Which sort keys `listSlowOperations` accepts on this engine. */
    sortKeys: readonly SlowOperationSortKey[]
    /** Whether the record count of an operation is reported. */
    hasRecordCount: boolean
    /** Whether the source must be set up on the server before it answers (§17). */
    needsServerSetup: boolean
  }
  /** The engine-specific sections this adapter offers (§10.6). */
  sections: readonly DatabaseEngineSectionDescriptor[]
}

/** The description of one engine-specific section an adapter offers. */
export interface DatabaseEngineSectionDescriptor {
  /** `<engine>.<snake_case>`, e.g. 'postgres.vacuum'. Unique within the adapter. */
  id: string
  /** A short English title for a dashboard heading. */
  title: string
  /** One sentence saying what the section reports. */
  description: string
  /** Whether the section is a list that honours `limit`. */
  isList: boolean
}
