/**
 * Unit tests for the PostgreSQL capabilities.
 *
 * Layer: unit.
 * Goal: the capabilities equal the table of the specification (§7.7) field by field, written out
 * here independently of the constant, and the value is frozen at every depth.
 * Mocks: none.
 */
import { DATABASE_ADAPTER_CONTRACT_VERSION } from '@bymax-one/nest-database'

import { POSTGRES_CAPABILITIES } from './postgres-capabilities'
import { POSTGRES_SECTION_DESCRIPTORS } from './sections/section-keys'

/**
 * Collects every object and array reachable from a value.
 *
 * @param value - The root.
 * @returns The root and everything below it that is an object.
 */
function objectsBelow(value: unknown): object[] {
  if (typeof value !== 'object' || value === null) {
    return []
  }
  return [value, ...Object.values(value).flatMap(objectsBelow)]
}

describe('POSTGRES_CAPABILITIES', () => {
  /** Identity: the engine and the contract version the core checks. */
  it('names the engine and the contract version', () => {
    // Scenario: the registry refuses an adapter whose contract version is not the core's.
    expect(POSTGRES_CAPABILITIES.engine).toBe('postgres')
    expect(POSTGRES_CAPABILITIES.contractVersion).toBe(DATABASE_ADAPTER_CONTRACT_VERSION)
  })

  /** Every common read is answered. */
  it('answers all five common reads', () => {
    // Scenario: no common read is `not_supported` on PostgreSQL.
    expect(POSTGRES_CAPABILITIES.commonReads).toStrictEqual({
      store_size: true,
      datasets: true,
      sessions: true,
      slow_operations: true,
      admin_access: true
    })
  })

  /** The dataset facts. */
  it('describes the datasets as tables grouped by schema with all three figures', () => {
    // Scenario: the dashboard labels a dataset "table" and groups it under a schema.
    expect(POSTGRES_CAPABILITIES.datasetKinds).toStrictEqual(['table'])
    expect(POSTGRES_CAPABILITIES.datasetNamespaceKind).toBe('schema')
    expect(POSTGRES_CAPABILITIES.datasetFigures).toStrictEqual({
      dataBytes: true,
      indexBytes: true,
      recordEstimate: true
    })
    expect(POSTGRES_CAPABILITIES.datasetSortKeys).toStrictEqual(['total_bytes', 'record_estimate'])
  })

  /** The session facts. */
  it('lists the five session states and reports client addresses', () => {
    // Scenario: sessions group by state and by client address.
    expect(POSTGRES_CAPABILITIES.sessionStates).toStrictEqual([
      'active',
      'idle',
      'idle_in_transaction',
      'other',
      'unknown'
    ])
    expect(POSTGRES_CAPABILITIES.hasSessionClients).toBe(true)
  })

  /** The slow-operation facts. */
  it('names pg_stat_statements as an aggregated source that needs server setup', () => {
    // Scenario: the source is an extension, aggregated per statement shape.
    expect(POSTGRES_CAPABILITIES.slowOperations).toStrictEqual({
      source: 'pg_stat_statements',
      isAggregated: true,
      sortKeys: ['total_time', 'mean_time', 'calls'],
      hasRecordCount: true,
      needsServerSetup: true
    })
  })

  /** The sections are the four descriptors of the section module. */
  it('lists the four section descriptors', () => {
    // Scenario: the service validates a section id against this list.
    expect(POSTGRES_CAPABILITIES.sections).toBe(POSTGRES_SECTION_DESCRIPTORS)
    expect(POSTGRES_CAPABILITIES.sections.map((section) => section.id)).toStrictEqual([
      'postgres.vacuum',
      'postgres.buffer_cache',
      'postgres.database_activity',
      'postgres.server'
    ])
  })

  /** The capability keys are exactly the contract's: nothing is added. */
  it('carries exactly the members of the capabilities contract', () => {
    // Scenario: an extra member would be an undocumented public field.
    expect(Object.keys(POSTGRES_CAPABILITIES).sort()).toStrictEqual(
      [
        'commonReads',
        'contractVersion',
        'datasetFigures',
        'datasetKinds',
        'datasetNamespaceKind',
        'datasetSortKeys',
        'engine',
        'hasSessionClients',
        'sections',
        'sessionStates',
        'slowOperations'
      ].sort()
    )
  })

  /** The value is frozen at every depth, so no caller can change what every adapter reports. */
  it('is frozen at every depth', () => {
    // Scenario: the object is shared by every adapter instance, so it must not be mutable.
    const unfrozen = objectsBelow(POSTGRES_CAPABILITIES).filter(
      (member) => !Object.isFrozen(member)
    )

    expect(unfrozen).toStrictEqual([])
  })
})
