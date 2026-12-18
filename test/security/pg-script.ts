/**
 * What the `pg` double answers during the secrets test.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). A pool
 * double answers each statement text from a queue, one outcome per execution, so a scenario queues
 * as many copies of every answer as its passes can consume. {@link scriptSuccess} queues the
 * answers of a healthy server, among them operation texts that hold a sentinel in a literal and a
 * sentinel as a plain identifier; {@link armFailure} queues one of the ways a read fails.
 */
import {
  ADMIN_ACCESS_ROLE,
  ADMIN_ACCESS_SCHEMAS,
  ADMIN_ACCESS_SWITCHABLE,
  ADMIN_ACCESS_TABLES
} from '../../src/postgres/sql/admin-access.sql'
import {
  DATASETS_BY_RECORD_ESTIMATE,
  DATASETS_BY_TOTAL_BYTES
} from '../../src/postgres/sql/datasets.sql'
import { PING } from '../../src/postgres/sql/ping.sql'
import {
  SECTION_BUFFER_CACHE,
  SECTION_DATABASE_ACTIVITY,
  SECTION_SERVER,
  SECTION_VACUUM
} from '../../src/postgres/sql/sections.sql'
import { SERVER_VERSION } from '../../src/postgres/sql/server-version.sql'
import {
  SESSION_LIMIT,
  SESSIONS_BY_CLIENT,
  SESSIONS_BY_STATE
} from '../../src/postgres/sql/sessions.sql'
import {
  completeWithSchema,
  SLOW_OPERATION_SOURCE,
  SLOW_OPERATION_SOURCE_PROBE,
  SLOW_OPERATION_STATEMENTS,
  SLOW_OPERATIONS_INFO
} from '../../src/postgres/sql/slow-operations.sql'
import { STORE_SIZE } from '../../src/postgres/sql/store-size.sql'
import { SENTINEL_HOST, SENTINEL_PASSWORD, SENTINEL_PATTERN } from './sentinels'

import type { StatementOutcome } from '../doubles/pg.double'
import type { RecordingPool } from '../support/pg-adapter-helpers'

/** The ways a read fails. */
export type FailureKind = 'server_error' | 'timeout' | 'outage' | 'hang'

/** The schema the extension is installed in, as the server's `quote_ident` returns it. */
const SCHEMA = 'public'

/** A moment the counters were reset. */
const MOMENT = new Date('2026-12-01T10:00:00.000Z')

/** The answer of every statement, keyed by its text. */
const ANSWERS: ReadonlyMap<string, StatementOutcome> = new Map<string, StatementOutcome>([
  [STORE_SIZE, { rows: [{ store: 'shop', total_bytes: '8388608' }] }],
  [
    DATASETS_BY_TOTAL_BYTES,
    {
      rows: [
        {
          namespace: 'public',
          name: 'orders',
          total_bytes: '1048576',
          data_bytes: '786432',
          index_bytes: '262144',
          record_estimate: '5000'
        }
      ]
    }
  ],
  [
    DATASETS_BY_RECORD_ESTIMATE,
    {
      rows: [
        {
          namespace: 'public',
          name: 'orders',
          total_bytes: '1048576',
          data_bytes: '786432',
          index_bytes: '262144',
          record_estimate: '5000'
        }
      ]
    }
  ],
  [
    SESSIONS_BY_STATE,
    {
      rows: [
        { state: 'active', sessions: '3', waiting_on_lock: '1' },
        { state: 'idle', sessions: '5', waiting_on_lock: '0' }
      ]
    }
  ],
  [SESSION_LIMIT, { rows: [{ session_limit: '100' }] }],
  [
    SESSIONS_BY_CLIENT,
    {
      rows: [
        { address: '198.51.100.7', sessions: '4' },
        { address: '203.0.113.42', sessions: '3' },
        { address: '2001:db8::1', sessions: '1' }
      ]
    }
  ],
  [SLOW_OPERATION_SOURCE, { rows: [{ version: '1.11', quoted_schema: SCHEMA }] }],
  [completeWithSchema(SLOW_OPERATION_SOURCE_PROBE, SCHEMA), { rows: [{ '?column?': 1 }] }],
  [completeWithSchema(SLOW_OPERATIONS_INFO, SCHEMA), { rows: [{ since: MOMENT, evictions: '3' }] }],
  [
    SECTION_VACUUM,
    {
      rows: [
        {
          namespace: 'public',
          name: 'orders',
          live_estimate: '70',
          dead_estimate: '30',
          last_vacuum: MOMENT,
          last_autovacuum: MOMENT,
          last_analyze: MOMENT,
          last_autoanalyze: MOMENT,
          vacuum_count: '2',
          autovacuum_count: '9'
        }
      ]
    }
  ],
  [SECTION_BUFFER_CACHE, { rows: [{ blocks_hit: '90', blocks_read: '10', stats_reset: MOMENT }] }],
  [
    SECTION_DATABASE_ACTIVITY,
    {
      rows: [
        {
          numbackends: 4,
          xact_commit: '10',
          xact_rollback: '1',
          deadlocks: '0',
          conflicts: '0',
          temp_files: '0',
          temp_bytes: '0',
          stats_reset: MOMENT
        }
      ]
    }
  ],
  [
    SECTION_SERVER,
    {
      rows: [
        {
          version: '18.1',
          version_number: '180001',
          is_in_recovery: false,
          started_at: MOMENT
        }
      ]
    }
  ],
  [SERVER_VERSION, { rows: [{ server_version: '18.1' }] }],
  [
    ADMIN_ACCESS_ROLE,
    {
      rows: [
        {
          is_superuser: false,
          can_create_role: false,
          can_create_database: false,
          can_write_all_data: false,
          can_write_server_files: false,
          can_create_in_database: false
        }
      ]
    }
  ],
  [ADMIN_ACCESS_SCHEMAS, { rows: [{ examined: '3', can_create: false }] }],
  [
    ADMIN_ACCESS_TABLES,
    { rows: [{ examined: '40', can_write: false, can_write_sequence: false }] }
  ],
  [
    ADMIN_ACCESS_SWITCHABLE,
    {
      rows: [
        {
          roles_examined: '0',
          relations_examined: '40',
          pairs_examined: '0',
          owned_relations_examined: '40',
          owned_schemas_examined: '0',
          owned_functions_examined: '0',
          can_switch_to_privileged: false,
          can_switch_to_write: false,
          has_owned_object: false,
          can_switch_to_owning: false
        }
      ]
    }
  ]
])

/**
 * Builds a ranked row of the slow-operation read.
 *
 * @param id - The operation's id.
 * @param text - The text the server shows.
 * @returns The row.
 */
function ranked(id: string, text: string | null): Record<string, unknown> {
  return {
    hidden_entries: '0',
    id,
    text,
    calls: '10',
    total_time_ms: 250.5,
    mean_time_ms: 25.05,
    records: '10'
  }
}

/** The texts the extension shows: a clean one, three the library must withhold and one too long. */
const OPERATION_ROWS: readonly Record<string, unknown>[] = Object.freeze([
  ranked('1', 'select id from orders where id = $1'),
  ranked('2', `select ${SENTINEL_PATTERN} from orders`),
  ranked('3', `select 1 from nodes where host = '${SENTINEL_HOST}'`),
  ranked('4', `select 1 from roles where password = '${SENTINEL_PASSWORD}'`),
  ranked('5', `select ${'column_name, '.repeat(60)}1 from orders`),
  ranked('6', null)
])

/**
 * Queues the answers of a healthy server on a pool.
 *
 * @param pool - A pool double, application or admin.
 * @param copies - How many executions of each statement to answer.
 */
export function scriptSuccess(pool: RecordingPool, copies: number): void {
  for (let copy = 0; copy < copies; copy += 1) {
    for (const [text, outcome] of ANSWERS) {
      pool.scriptStatement(text, outcome)
    }
    for (const statement of Object.values(SLOW_OPERATION_STATEMENTS)) {
      pool.scriptStatement(completeWithSchema(statement, SCHEMA), { rows: OPERATION_ROWS })
    }
  }
}

/** The statements a read starts with, which a failure of the server interrupts. */
const FIRST_STATEMENTS: readonly string[] = [
  PING,
  STORE_SIZE,
  DATASETS_BY_TOTAL_BYTES,
  SESSIONS_BY_STATE,
  SLOW_OPERATION_SOURCE,
  SECTION_VACUUM,
  SECTION_BUFFER_CACHE,
  SECTION_DATABASE_ACTIVITY,
  SECTION_SERVER,
  SERVER_VERSION,
  ADMIN_ACCESS_ROLE
]

/** How long a connection that nobody answers takes, in milliseconds: longer than any read's limit. */
const HANG_MS = 3_600_000

/** SQLSTATE `query_canceled`, which the server raises at its `statement_timeout`. */
const QUERY_CANCELED = '57014'

/**
 * Queues one way for a pool to fail.
 *
 * @param pool - A pool double, application or admin.
 * @param kind - How it fails: the server answers a statement with an error, the statement hits the
 *   server's time limit, the connection is refused, or nobody answers the connection.
 * @param message - The message of the error, which names every secret.
 * @param copies - How many executions or connections to fail.
 * @param onError - Called with every error built, so a run can tell the raw driver error it handed
 *   to the library from an error the library made.
 */
export function armFailure(
  pool: RecordingPool,
  kind: FailureKind,
  message: string,
  copies: number,
  onError: (error: Error) => void = () => undefined
): void {
  for (let copy = 0; copy < copies; copy += 1) {
    const error = Object.assign(new Error(message), {
      code: kind === 'timeout' ? QUERY_CANCELED : kind === 'outage' ? 'ECONNREFUSED' : '42P01'
    })
    onError(error)
    switch (kind) {
      case 'outage':
        pool.queueConnect({ kind: 'error', error })
        break
      case 'hang':
        pool.queueConnect({ kind: 'client', delayMs: HANG_MS })
        break
      case 'server_error':
      case 'timeout':
        for (const text of FIRST_STATEMENTS) {
          pool.scriptStatement(text, { error })
        }
        break
    }
  }
}
