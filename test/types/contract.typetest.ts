/**
 * Type-level test: the exported adapter contract is the one the specification writes.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run). The declarations of the
 * specification's `IDatabaseAdapter` (section 6.1), `AdminReadOutcome`, `AdminUnavailableReason` and
 * `IDatabaseAdminReader` (section 6.4) are copied here, member for member, under other names. The
 * exported types must be equal to the copies, and mutually assignable, so a member added, dropped,
 * retyped, made optional or made writable fails the compilation. The copies are written from the
 * specification, never derived from the exports they check.
 */
import type { Equal, Expect } from './equal'
import type {
  AdminAccess,
  AdminReadOutcome,
  DatabaseAdapterContext,
  DatabaseAdapterDescription,
  DatabaseCapabilities,
  DatabaseCloseResult,
  DatabaseEngine,
  DatabaseOutageReason,
  DatabasePoolSnapshot,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdminReader,
  SlowOperationSourceState,
  StoreSize
} from '@bymax-one/nest-database'
import type {
  AdminUnavailableReason,
  DatasetSortKey,
  RawDatasets,
  RawSessions,
  RawSlowOperations,
  SlowOperationSortKey
} from '@bymax-one/nest-database/shared'

/** Section 6.1, verbatim, under another name. */
interface SpecAdapter<THandle = unknown> {
  readonly engine: DatabaseEngine
  readonly contractVersion: number
  describe(): DatabaseAdapterDescription
  open(context: DatabaseAdapterContext): Promise<void>
  handle(): THandle
  ping(context: DatabaseReadContext): Promise<void>
  poolSnapshot(): Omit<DatabasePoolSnapshot, 'connection'>
  classifyError(error: unknown): DatabaseOutageReason | null
  describeCapabilities(): DatabaseCapabilities
  admin(): SpecReader
  close(options: { deadlineMs: number }): Promise<DatabaseCloseResult>
}

/** Section 6.4, verbatim, under another name. */
type SpecUnavailableReason =
  | 'source_not_installed'
  | 'source_not_loaded'
  | 'source_disabled'
  | 'insufficient_privilege'
  | 'not_a_member'

/** Section 6.4, verbatim, under another name. */
type SpecOutcome<T> =
  | { status: 'ok'; data: T }
  | { status: 'not_supported' }
  | { status: 'not_available'; reason: SpecUnavailableReason; remedy: string | null }

/** Section 6.4, verbatim, under another name. */
interface SpecReader {
  readStoreSize(context: DatabaseReadContext): Promise<SpecOutcome<StoreSize>>
  readDatasets(
    params: { limit: number; sortBy: DatasetSortKey },
    context: DatabaseReadContext
  ): Promise<SpecOutcome<RawDatasets>>
  readSessions(
    params: { clientAddressLimit: number },
    context: DatabaseReadContext
  ): Promise<SpecOutcome<RawSessions>>
  readAdminAccess(context: DatabaseReadContext): Promise<SpecOutcome<AdminAccess>>
  readSlowOperationSource(context: DatabaseReadContext): Promise<SlowOperationSourceState>
  readServerVersion(context: DatabaseReadContext): Promise<string | null>
  readSlowOperations(
    params: {
      limit: number
      sortBy: SlowOperationSortKey
      minCalls: number
      textMaxLength: number
    },
    context: DatabaseReadContext
  ): Promise<SpecOutcome<RawSlowOperations>>
  readSection(
    sectionId: string,
    params: { limit: number },
    context: DatabaseReadContext
  ): Promise<SpecOutcome<unknown>>
}

/** A stand-in for a driver's pool handle. */
interface Handle {
  readonly query: () => void
}

/** Whether each type is assignable to the other. */
type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

/** The exported contract equals the specification's, for the default handle and for a given one. */
export type ContractChecks = [
  Expect<Equal<IDatabaseAdapter, SpecAdapter>>,
  Expect<Equal<IDatabaseAdapter<Handle>, SpecAdapter<Handle>>>,
  Expect<Mutual<IDatabaseAdapter, SpecAdapter>>,
  Expect<Mutual<IDatabaseAdapter<Handle>, SpecAdapter<Handle>>>,
  Expect<Equal<IDatabaseAdminReader, SpecReader>>,
  Expect<Mutual<IDatabaseAdminReader, SpecReader>>,
  Expect<Equal<AdminUnavailableReason, SpecUnavailableReason>>,
  Expect<Equal<AdminReadOutcome<StoreSize>, SpecOutcome<StoreSize>>>,
  Expect<Equal<AdminReadOutcome<unknown>, SpecOutcome<unknown>>>
]
