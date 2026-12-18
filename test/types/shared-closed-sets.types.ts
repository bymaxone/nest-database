/**
 * Type-level test: every closed set of `./shared` derives its union from its array, and
 * `DatabaseEngine` stays open while `DatabaseOutageReason` stays closed.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import type { DATABASE_ENGINES, DatabaseEngine } from '../../src/shared/constants/engines'
import type {
  DATABASE_EVENT_NAMES,
  DatabaseEventName
} from '../../src/shared/constants/event-names'
import type {
  DATABASE_OUTAGE_REASONS,
  DatabaseOutageReason
} from '../../src/shared/constants/outage-reasons'
import type {
  DATASET_KINDS,
  DatasetKind,
  OPERATION_TEXT_WITHHELD_REASONS,
  OperationTextWithheldReason,
  SESSION_STATES,
  SessionState
} from '../../src/shared/constants/read-model'
import type {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_CANCEL_NOT_SENT_REASONS,
  DATABASE_POOL_EVENT_NAMES,
  DatabaseAcquireOutcome,
  DatabaseAdminReadName,
  DatabaseAdminReadOutcome,
  DatabaseCancelNotSentReason,
  DatabasePoolEventName
} from '../../src/shared/constants/tally'
import type { DatabaseConnectionName, DatabasePoolName } from '../../src/shared/types/names'
import type { Assignable, Equal, Expect, NotAssignable } from './equal'

/** Every array is a readonly tuple whose members are literal types. */
export type TupleChecks = [
  Expect<Equal<typeof DATABASE_ENGINES, readonly ['postgres', 'mongodb', 'mysql']>>,
  Expect<
    Equal<
      typeof DATABASE_OUTAGE_REASONS,
      readonly [
        'unreachable',
        'timeout',
        'pool_exhausted',
        'connection_lost',
        'server_unavailable',
        'too_many_connections',
        'read_only',
        'closed',
        'authentication_failed',
        'store_not_found'
      ]
    >
  >,
  Expect<
    Equal<
      typeof DATABASE_EVENT_NAMES,
      readonly [
        'pool_opened',
        'ready',
        'connection_opened',
        'connection_closed',
        'idle_error',
        'cancel_not_sent',
        'unavailable',
        'closing',
        'closed',
        'shutdown_timeout',
        'hook_failed'
      ]
    >
  >,
  Expect<Equal<typeof DATABASE_ACQUIRE_OUTCOMES, readonly ['acquired', 'timeout', 'error']>>,
  Expect<Equal<typeof DATABASE_CANCEL_NOT_SENT_REASONS, readonly ['unsupported', 'failed']>>,
  Expect<
    Equal<
      typeof DATABASE_POOL_EVENT_NAMES,
      readonly ['connection_opened', 'connection_closed', 'idle_error', 'cancel_not_sent']
    >
  >,
  Expect<
    Equal<
      typeof DATABASE_ADMIN_READ_NAMES,
      readonly [
        'store_size',
        'datasets',
        'sessions',
        'slow_operations',
        'admin_access',
        'slow_operation_source',
        'server_version',
        'section'
      ]
    >
  >,
  Expect<
    Equal<
      typeof DATABASE_ADMIN_READ_OUTCOMES,
      readonly ['ok', 'not_supported', 'not_available', 'timeout', 'busy', 'unavailable', 'error']
    >
  >,
  Expect<Equal<typeof DATASET_KINDS, readonly ['table', 'collection']>>,
  Expect<
    Equal<
      typeof SESSION_STATES,
      readonly ['active', 'idle', 'idle_in_transaction', 'other', 'unknown']
    >
  >,
  Expect<
    Equal<
      typeof OPERATION_TEXT_WITHHELD_REASONS,
      readonly ['server_withheld', 'not_recorded', 'possible_literal', 'sensitive_pattern']
    >
  >
]

/** Every union type equals the literal union of its members. */
export type UnionChecks = [
  Expect<
    Equal<
      DatabaseOutageReason,
      | 'unreachable'
      | 'timeout'
      | 'pool_exhausted'
      | 'connection_lost'
      | 'server_unavailable'
      | 'too_many_connections'
      | 'read_only'
      | 'closed'
      | 'authentication_failed'
      | 'store_not_found'
    >
  >,
  Expect<
    Equal<
      DatabaseEventName,
      | 'pool_opened'
      | 'ready'
      | 'connection_opened'
      | 'connection_closed'
      | 'idle_error'
      | 'cancel_not_sent'
      | 'unavailable'
      | 'closing'
      | 'closed'
      | 'shutdown_timeout'
      | 'hook_failed'
    >
  >,
  Expect<Equal<DatabaseAcquireOutcome, 'acquired' | 'timeout' | 'error'>>,
  Expect<Equal<DatabaseCancelNotSentReason, 'unsupported' | 'failed'>>,
  Expect<
    Equal<
      DatabasePoolEventName,
      'connection_opened' | 'connection_closed' | 'idle_error' | 'cancel_not_sent'
    >
  >,
  Expect<
    Equal<
      DatabaseAdminReadName,
      | 'store_size'
      | 'datasets'
      | 'sessions'
      | 'slow_operations'
      | 'admin_access'
      | 'slow_operation_source'
      | 'server_version'
      | 'section'
    >
  >,
  Expect<
    Equal<
      DatabaseAdminReadOutcome,
      'ok' | 'not_supported' | 'not_available' | 'timeout' | 'busy' | 'unavailable' | 'error'
    >
  >,
  Expect<Equal<DatasetKind, 'table' | 'collection'>>,
  Expect<Equal<SessionState, 'active' | 'idle' | 'idle_in_transaction' | 'other' | 'unknown'>>,
  Expect<
    Equal<
      OperationTextWithheldReason,
      'server_withheld' | 'not_recorded' | 'possible_literal' | 'sensitive_pattern'
    >
  >,
  Expect<Equal<DatabasePoolName, 'application' | 'admin'>>,
  Expect<Equal<DatabaseConnectionName, string>>
]

/** `DatabaseEngine` is open, `DatabaseOutageReason` is closed. */
export type OpennessChecks = [
  Expect<Assignable<'postgres', DatabaseEngine>>,
  Expect<Assignable<'other_engine', DatabaseEngine>>,
  Expect<NotAssignable<'sql', DatabaseOutageReason>>,
  Expect<NotAssignable<'sql', DatabasePoolEventName>>
]
