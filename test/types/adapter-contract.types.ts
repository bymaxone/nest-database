/**
 * Type-level test: the adapter contract has exactly the members, parameters and results of the
 * specification, so a member added, dropped or retyped fails `pnpm test:types`.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import type { Equal, Expect } from './equal'
import type {
  AdminAccess,
  AdminReadOutcome,
  DatabaseAcquireOutcome,
  DatabaseAdapterContext,
  DatabaseAdapterDescription,
  DatabaseCancelNotSentReason,
  DatabaseCapabilities,
  DatabaseCloseResult,
  DatabaseEngine,
  DatabaseOutageReason,
  DatabasePoolEventName,
  DatabasePoolName,
  DatabasePoolSnapshot,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdapterObserver,
  IDatabaseAdminReader,
  SlowOperationSourceState,
  StoreSize
} from '@bymax-one/nest-database'
import type {
  DatasetSortKey,
  RawDatasets,
  RawSessions,
  RawSlowOperations,
  SlowOperationSortKey
} from '@bymax-one/nest-database/shared'

/** A stand-in for a driver's pool handle. */
interface FakePool {
  readonly query: () => void
}

type Adapter = IDatabaseAdapter
type Reader = IDatabaseAdminReader
type Observer = IDatabaseAdapterObserver

/** The adapter has the eleven members of the specification and no other. */
export type AdapterMemberChecks = [
  Expect<
    Equal<
      keyof Adapter,
      | 'engine'
      | 'contractVersion'
      | 'describe'
      | 'open'
      | 'handle'
      | 'ping'
      | 'poolSnapshot'
      | 'classifyError'
      | 'describeCapabilities'
      | 'admin'
      | 'close'
    >
  >,
  Expect<Equal<Adapter['engine'], DatabaseEngine>>,
  Expect<Equal<Adapter['contractVersion'], number>>
]

/** Each method takes and returns what the specification writes. */
export type AdapterSignatureChecks = [
  Expect<Equal<Parameters<Adapter['describe']>, []>>,
  Expect<Equal<ReturnType<Adapter['describe']>, DatabaseAdapterDescription>>,
  Expect<Equal<Parameters<Adapter['open']>, [context: DatabaseAdapterContext]>>,
  Expect<Equal<ReturnType<Adapter['open']>, Promise<void>>>,
  Expect<Equal<Parameters<Adapter['handle']>, []>>,
  Expect<Equal<ReturnType<Adapter['handle']>, unknown>>,
  Expect<Equal<Parameters<Adapter['ping']>, [context: DatabaseReadContext]>>,
  Expect<Equal<ReturnType<Adapter['ping']>, Promise<void>>>,
  Expect<Equal<Parameters<Adapter['poolSnapshot']>, []>>,
  Expect<Equal<ReturnType<Adapter['poolSnapshot']>, Omit<DatabasePoolSnapshot, 'connection'>>>,
  Expect<Equal<Parameters<Adapter['classifyError']>, [error: unknown]>>,
  Expect<Equal<ReturnType<Adapter['classifyError']>, DatabaseOutageReason | null>>,
  Expect<Equal<Parameters<Adapter['describeCapabilities']>, []>>,
  Expect<Equal<ReturnType<Adapter['describeCapabilities']>, DatabaseCapabilities>>,
  Expect<Equal<Parameters<Adapter['admin']>, []>>,
  Expect<Equal<ReturnType<Adapter['admin']>, IDatabaseAdminReader>>,
  Expect<Equal<Parameters<Adapter['close']>, [options: { deadlineMs: number }]>>,
  Expect<Equal<ReturnType<Adapter['close']>, Promise<DatabaseCloseResult>>>
]

/** The type argument is what `handle()` returns. */
export type HandleChecks = [
  Expect<Equal<ReturnType<IDatabaseAdapter<FakePool>['handle']>, FakePool>>
]

/** The reader has the eight methods of the specification and no other. */
export type ReaderMemberChecks = [
  Expect<
    Equal<
      keyof Reader,
      | 'readStoreSize'
      | 'readDatasets'
      | 'readSessions'
      | 'readAdminAccess'
      | 'readSlowOperationSource'
      | 'readServerVersion'
      | 'readSlowOperations'
      | 'readSection'
    >
  >
]

/** Each read takes its parameters and the read context, and resolves the outcome of the spec. */
export type ReaderSignatureChecks = [
  Expect<Equal<Parameters<Reader['readStoreSize']>, [context: DatabaseReadContext]>>,
  Expect<Equal<ReturnType<Reader['readStoreSize']>, Promise<AdminReadOutcome<StoreSize>>>>,
  Expect<
    Equal<
      Parameters<Reader['readDatasets']>,
      [params: { limit: number; sortBy: DatasetSortKey }, context: DatabaseReadContext]
    >
  >,
  Expect<Equal<ReturnType<Reader['readDatasets']>, Promise<AdminReadOutcome<RawDatasets>>>>,
  Expect<
    Equal<
      Parameters<Reader['readSessions']>,
      [params: { clientAddressLimit: number }, context: DatabaseReadContext]
    >
  >,
  Expect<Equal<ReturnType<Reader['readSessions']>, Promise<AdminReadOutcome<RawSessions>>>>,
  Expect<Equal<Parameters<Reader['readAdminAccess']>, [context: DatabaseReadContext]>>,
  Expect<Equal<ReturnType<Reader['readAdminAccess']>, Promise<AdminReadOutcome<AdminAccess>>>>,
  Expect<Equal<Parameters<Reader['readSlowOperationSource']>, [context: DatabaseReadContext]>>,
  Expect<Equal<ReturnType<Reader['readSlowOperationSource']>, Promise<SlowOperationSourceState>>>,
  Expect<Equal<Parameters<Reader['readServerVersion']>, [context: DatabaseReadContext]>>,
  Expect<Equal<ReturnType<Reader['readServerVersion']>, Promise<string | null>>>,
  Expect<
    Equal<
      Parameters<Reader['readSlowOperations']>,
      [
        params: {
          limit: number
          sortBy: SlowOperationSortKey
          minCalls: number
          textMaxLength: number
        },
        context: DatabaseReadContext
      ]
    >
  >,
  Expect<
    Equal<ReturnType<Reader['readSlowOperations']>, Promise<AdminReadOutcome<RawSlowOperations>>>
  >,
  Expect<
    Equal<
      Parameters<Reader['readSection']>,
      [sectionId: string, params: { limit: number }, context: DatabaseReadContext]
    >
  >,
  Expect<Equal<ReturnType<Reader['readSection']>, Promise<AdminReadOutcome<unknown>>>>
]

/** The supporting types of the specification. */
export type SupportingTypeChecks = [
  Expect<Equal<keyof DatabaseAdapterContext, 'connectionName' | 'observer'>>,
  Expect<Equal<DatabaseAdapterContext['connectionName'], string>>,
  Expect<Equal<DatabaseAdapterContext['observer'], IDatabaseAdapterObserver>>,
  Expect<Equal<keyof DatabaseReadContext, 'timeoutMs' | 'signal' | 'onCancelNotSent'>>,
  Expect<Equal<DatabaseReadContext['timeoutMs'], number>>,
  Expect<Equal<DatabaseReadContext['signal'], AbortSignal>>,
  Expect<
    Equal<
      DatabaseReadContext['onCancelNotSent'],
      ((reason: DatabaseCancelNotSentReason) => void) | undefined
    >
  >,
  Expect<Equal<keyof DatabaseCloseResult, 'isGraceful' | 'destroyedConnections'>>,
  Expect<Equal<DatabaseCloseResult['isGraceful'], boolean>>,
  Expect<Equal<DatabaseCloseResult['destroyedConnections'], number>>
]

/** The observer's closed unions are the shared closed sets. */
export type ObserverChecks = [
  Expect<Equal<keyof Observer, 'acquire' | 'event'>>,
  Expect<Equal<Parameters<Observer['acquire']>[0]['outcome'], DatabaseAcquireOutcome>>,
  Expect<Equal<Parameters<Observer['acquire']>[0]['pool'], DatabasePoolName>>,
  Expect<Equal<Parameters<Observer['acquire']>[0]['durationMs'], number>>,
  Expect<Equal<Parameters<Observer['event']>[0]['event'], DatabasePoolEventName>>,
  Expect<Equal<Parameters<Observer['event']>[0]['pool'], DatabasePoolName>>,
  Expect<Equal<Parameters<Observer['event']>[0]['error'], unknown>>
]
