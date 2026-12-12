/**
 * The deterministic defaults of the fake adapter: its capabilities and the data its reads resolve.
 *
 * Layer: test support. Every value is fixed, so a test that scripts nothing sees the same outcome
 * on every run. No value is a host, a port, a user name, a password or a connection string.
 */
import { SESSION_STATES } from '@bymax-one/nest-database/shared'

import type {
  AdminReadOutcome,
  DatabaseCapabilities,
  DatabaseEngine,
  IDatabaseAdminReader,
  SlowOperationSourceState
} from '@bymax-one/nest-database'
import type { RawDatasets, RawSlowOperations } from '@bymax-one/nest-database/shared'

/** Capabilities a test may override: everything except what identifies the adapter. */
export type FakeCapabilities = Partial<Omit<DatabaseCapabilities, 'engine' | 'contractVersion'>>

/**
 * The scripts of the reader, one per method, each with the signature of the method it replaces.
 *
 * `serverVersion` resolves a string or `null`; `datasets` resolves an outcome whose
 * `isScanTruncated` a test sets either way.
 */
export interface FakeReads {
  /** Replaces `readStoreSize`. */
  storeSize: IDatabaseAdminReader['readStoreSize']
  /** Replaces `readDatasets`; the adapter cuts its items to `limit + 1`. */
  datasets: IDatabaseAdminReader['readDatasets']
  /** Replaces `readSessions`; the adapter applies `clientAddressLimit`. */
  sessions: IDatabaseAdminReader['readSessions']
  /** Replaces `readAdminAccess`. */
  adminAccess: IDatabaseAdminReader['readAdminAccess']
  /** Replaces `readSlowOperationSource`. */
  slowOperationSource: IDatabaseAdminReader['readSlowOperationSource']
  /** Replaces `readServerVersion`: a string, or `null` when the engine reports none. */
  serverVersion: IDatabaseAdminReader['readServerVersion']
  /** Replaces `readSlowOperations`; the adapter cuts its items to `limit + 1`. */
  slowOperations: IDatabaseAdminReader['readSlowOperations']
  /** Replaces `readSection`. */
  section: IDatabaseAdminReader['readSection']
}

/**
 * Builds the capabilities every unscripted fake reports, with one non-list section and one list
 * section, both prefixed by the engine name.
 *
 * @param engine - The engine name the section ids are prefixed with.
 * @returns The capabilities without the identity fields, with nested values frozen.
 */
export function createDefaultCapabilities(engine: DatabaseEngine): Required<FakeCapabilities> {
  return {
    commonReads: Object.freeze({
      store_size: true,
      datasets: true,
      sessions: true,
      slow_operations: true,
      admin_access: true
    }),
    datasetKinds: Object.freeze(['table' as const]),
    datasetNamespaceKind: 'schema',
    datasetFigures: Object.freeze({ dataBytes: true, indexBytes: true, recordEstimate: true }),
    datasetSortKeys: Object.freeze(['total_bytes' as const, 'record_estimate' as const]),
    sessionStates: SESSION_STATES,
    hasSessionClients: true,
    slowOperations: Object.freeze({
      source: 'fake_statements',
      isAggregated: true,
      sortKeys: Object.freeze(['total_time' as const, 'mean_time' as const, 'calls' as const]),
      hasRecordCount: true,
      needsServerSetup: false
    }),
    sections: Object.freeze([
      Object.freeze({
        id: `${engine}.summary`,
        title: 'Summary',
        description: 'A fixed summary of the fake store.',
        isList: false
      }),
      Object.freeze({
        id: `${engine}.items`,
        title: 'Items',
        description: 'A fixed list of the fake store.',
        isList: true
      })
    ])
  }
}

/** A fixed operation of the fake: its text is always present. */
type FixedOperation = RawSlowOperations['items'][number] & { text: string }

/** The operations the unscripted fake reports, before the text cap of the read is applied. */
const SLOW_OPERATIONS: readonly FixedOperation[] = [
  {
    id: 'fake-operation-1',
    text: 'select name from alpha where id = $1',
    isTextTruncated: false,
    textWithheldReason: null,
    calls: 10,
    totalTimeMs: 50,
    meanTimeMs: 5,
    records: 10,
    target: 'alpha'
  },
  {
    id: 'fake-operation-2',
    text: 'select count(*) from beta',
    isTextTruncated: false,
    textWithheldReason: null,
    calls: 4,
    totalTimeMs: 8,
    meanTimeMs: 2,
    records: 4,
    target: 'beta'
  }
]

/**
 * Cuts an item's text at the cap of the read, as a conforming adapter returns it: never longer than
 * the cap, and marked as truncated when it was cut. The fixed texts are ASCII, so a cut never splits
 * a surrogate pair.
 *
 * @param item - A fixed operation of the fake.
 * @param textMaxLength - The cap, in UTF-16 units.
 * @returns A copy of the item, its text cut when it is longer than the cap.
 */
function capText(item: FixedOperation, textMaxLength: number): RawSlowOperations['items'][number] {
  return item.text.length <= textMaxLength
    ? { ...item }
    : { ...item, text: item.text.slice(0, textMaxLength), isTextTruncated: true }
}

/** The figures of a fixed dataset, before the capabilities decide which ones are reported. */
interface FixedFigures {
  totalBytes: number
  dataBytes: number
  indexBytes: number
  recordEstimate: number
}

/**
 * Builds a fixed dataset as the capabilities describe the engine: the first dataset kind, a
 * namespace only when the engine has one, and `null` for every figure it does not report.
 *
 * @param capabilities - The resolved capabilities of the adapter.
 * @param name - The dataset's name.
 * @param figures - Every figure, before the capabilities filter them.
 * @returns The dataset a conforming adapter with these capabilities could return.
 */
function fixedDataset(
  capabilities: DatabaseCapabilities,
  name: string,
  figures: FixedFigures
): RawDatasets['items'][number] {
  const { datasetFigures } = capabilities
  return {
    namespace: capabilities.datasetNamespaceKind === null ? null : 'public',
    name,
    kind: capabilities.datasetKinds[0] ?? 'table',
    totalBytes: figures.totalBytes,
    dataBytes: datasetFigures.dataBytes ? figures.dataBytes : null,
    indexBytes: datasetFigures.indexBytes ? figures.indexBytes : null,
    recordEstimate: datasetFigures.recordEstimate ? figures.recordEstimate : null
  }
}

/**
 * Reports a fixed operation as the source describes itself: one execution per row when it does not
 * aggregate, and no record count when it has none.
 *
 * @param item - A fixed operation of the fake.
 * @param source - The slow-operation capabilities of the adapter.
 * @returns The operation a conforming adapter with this source could return.
 */
function asReported(
  item: FixedOperation,
  source: DatabaseCapabilities['slowOperations']
): FixedOperation {
  return {
    ...item,
    calls: source.isAggregated ? item.calls : 1,
    meanTimeMs: source.isAggregated ? item.meanTimeMs : item.totalTimeMs,
    records: source.hasRecordCount ? item.records : null
  }
}

/**
 * Builds the reads every unscripted fake resolves, each with small fixed data of the declared
 * shape.
 *
 * @param capabilities - The capabilities the data must agree with (session states, source name).
 * @returns One script per reader method.
 */
export function createDefaultReads(capabilities: DatabaseCapabilities): FakeReads {
  const ok = <T>(data: T): Promise<AdminReadOutcome<T>> => Promise.resolve({ status: 'ok', data })
  const source: SlowOperationSourceState = {
    source: capabilities.slowOperations.source,
    state: 'available',
    version: null,
    remedy: null
  }
  return {
    storeSize: () =>
      ok({ store: 'fake_store', totalBytes: 3072, dataBytes: 2048, indexBytes: 1024 }),
    datasets: () =>
      ok({
        items: [
          fixedDataset(capabilities, 'alpha', {
            totalBytes: 2048,
            dataBytes: 1536,
            indexBytes: 512,
            recordEstimate: 120
          }),
          fixedDataset(capabilities, 'beta', {
            totalBytes: 1024,
            dataBytes: 512,
            indexBytes: 512,
            recordEstimate: 40
          })
        ],
        isScanTruncated: false
      }),
    sessions: () =>
      ok({
        total: capabilities.sessionStates.length,
        limit: 100,
        byState: capabilities.sessionStates.map((state) => ({ state, count: 1 })),
        waitingOnLock: 0,
        byClient: capabilities.hasSessionClients
          ? [{ address: '192.0.2.1', count: capabilities.sessionStates.length }]
          : null
      }),
    adminAccess: () => ok({ isSuperuser: false, canWrite: false }),
    slowOperationSource: () => Promise.resolve(source),
    serverVersion: () => Promise.resolve('fake-1.0.0'),
    slowOperations: (params) =>
      ok({
        items: SLOW_OPERATIONS.map((item) => asReported(item, capabilities.slowOperations))
          .filter((item) => item.calls >= params.minCalls)
          .map((item) => capText(item, params.textMaxLength)),
        since: null,
        evictions: null,
        hasHiddenOperations: false
      }),
    section: () => ok({})
  }
}
