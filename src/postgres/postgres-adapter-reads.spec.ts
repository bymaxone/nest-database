/**
 * Unit tests for the ping and the reader of the PostgreSQL adapter, as the adapter wires them.
 *
 * Layer: unit.
 * Goal: the ping runs the constant statement on the application pool and classifies its timeout;
 * every member of the reader runs on the admin pool only, even while every connection of the
 * application pool is held; and an unknown section id reaches no statement.
 * Mocks: `pg` is replaced by a module whose pool is the double; time is advanced with fake timers.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  createMockPgModule,
  mockPgState,
  openOnDouble,
  readContextOf,
  resetMockPg
} from '../../test/support/pg-adapter-helpers'
import { postgresAdapter } from './postgres-adapter'
import { PostgresPingTimeoutError } from './postgres-ping'
import { PING } from './sql/ping.sql'
import { STORE_SIZE } from './sql/store-size.sql'

import type { OpenedAdapter } from '../../test/support/pg-adapter-helpers'
import type { PostgresAdapterOptions } from './postgres-options'
import type { IDatabaseAdminReader } from '@bymax-one/nest-database'

jest.mock('pg', () => createMockPgModule())

/** The options these specs use: a small application pool, which a test can hold entirely. */
const SMALL_POOL: PostgresAdapterOptions = { host: 'db.example.test', pool: { max: 2 } }

/**
 * Holds every connection of the application pool.
 *
 * @param opened - The opened adapter.
 * @returns How many connections are held.
 */
async function holdApplicationPool(opened: OpenedAdapter): Promise<number> {
  await opened.application.connect()
  await opened.application.connect()
  return opened.application.connectCalls
}

/** One call per member of the reader, each with the context of a fresh read. */
const READ_CALLS: readonly (readonly [
  string,
  (reader: IDatabaseAdminReader) => Promise<unknown>
])[] = [
  ['readStoreSize', (reader): Promise<unknown> => reader.readStoreSize(readContextOf().context)],
  [
    'readDatasets',
    (reader): Promise<unknown> =>
      reader.readDatasets({ limit: 5, sortBy: 'total_bytes' }, readContextOf().context)
  ],
  [
    'readSessions',
    (reader): Promise<unknown> =>
      reader.readSessions({ clientAddressLimit: 3 }, readContextOf().context)
  ],
  [
    'readAdminAccess',
    (reader): Promise<unknown> => reader.readAdminAccess(readContextOf().context)
  ],
  [
    'readSlowOperationSource',
    (reader): Promise<unknown> => reader.readSlowOperationSource(readContextOf().context)
  ],
  [
    'readServerVersion',
    (reader): Promise<unknown> => reader.readServerVersion(readContextOf().context)
  ],
  [
    'readSlowOperations',
    (reader): Promise<unknown> =>
      reader.readSlowOperations(
        { limit: 5, sortBy: 'total_time', minCalls: 1, textMaxLength: 100 },
        readContextOf().context
      )
  ],
  ...[
    'postgres.vacuum',
    'postgres.buffer_cache',
    'postgres.database_activity',
    'postgres.server'
  ].map((id): readonly [string, (reader: IDatabaseAdminReader) => Promise<unknown>] => [
    `readSection ${id}`,
    (reader): Promise<unknown> => reader.readSection(id, { limit: 5 }, readContextOf().context)
  ])
]

describe('the ping of the adapter', () => {
  beforeEach(() => {
    resetMockPg()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  /** A read cut short with no cancel to send reaches the observer as a `cancel_not_sent` event. */
  it('reports cancel_not_sent on the admin pool when an aborted read had no cancel to send', async () => {
    // Scenario: the statement keeps running on the server, so the host is told, with the reason only.
    jest.useFakeTimers()
    const opened = await openOnDouble(postgresAdapter(SMALL_POOL))
    const client = opened.admin.createClient()
    Object.assign(client, { query: () => new Promise<never>(() => undefined) })
    opened.admin.queueConnect({ kind: 'client', client })
    const { context, controller } = readContextOf(60_000)
    const outcome = opened.adapter
      .admin()
      .readStoreSize(context)
      .catch((error: unknown) => error)
    await jest.advanceTimersByTimeAsync(1)

    controller.abort(new Error('caller left'))
    await outcome

    expect(opened.events.filter((event) => event.event === 'cancel_not_sent')).toStrictEqual([
      { pool: 'admin', event: 'cancel_not_sent', reason: 'failed' }
    ])
  })

  /** A read cut short while the pools drain still reaches the observer. */
  it('reports cancel_not_sent for a read aborted while the adapter is closing', async () => {
    // Scenario: the close waits for checked-out clients, so an in-flight read can still be aborted.
    jest.useFakeTimers()
    const opened = await openOnDouble(postgresAdapter(SMALL_POOL))
    const client = opened.admin.createClient()
    Object.assign(client, { query: () => new Promise<never>(() => undefined) })
    opened.admin.queueConnect({ kind: 'client', client })
    const { context, controller } = readContextOf(60_000)
    const outcome = opened.adapter
      .admin()
      .readStoreSize(context)
      .catch((error: unknown) => error)
    await jest.advanceTimersByTimeAsync(1)
    const closing = opened.adapter.close({ deadlineMs: 5000 })

    controller.abort(new Error('caller left'))
    await outcome
    await jest.advanceTimersByTimeAsync(5000)
    await closing

    expect(opened.events.filter((event) => event.event === 'cancel_not_sent')).toStrictEqual([
      { pool: 'admin', event: 'cancel_not_sent', reason: 'failed' }
    ])
  })

  /** A read cut short after the adapter closed has no pool to report through. */
  it('reports nothing for a read aborted after the adapter closed, and still rejects it', async () => {
    // Scenario: the close deadline passed and the pools are gone; the original error is not lost.
    jest.useFakeTimers()
    const opened = await openOnDouble(postgresAdapter(SMALL_POOL))
    const client = opened.admin.createClient()
    Object.assign(client, { query: () => new Promise<never>(() => undefined) })
    opened.admin.queueConnect({ kind: 'client', client })
    const { context, controller } = readContextOf(60_000)
    const outcome = opened.adapter
      .admin()
      .readStoreSize(context)
      .catch((error: unknown) => error)
    await jest.advanceTimersByTimeAsync(1)
    const closing = opened.adapter.close({ deadlineMs: 0 })
    await jest.advanceTimersByTimeAsync(0)
    await closing

    controller.abort(new Error('caller left'))
    const failure = await outcome

    expect(failure).toBeInstanceOf(Error)
    expect(opened.events.filter((event) => event.event === 'cancel_not_sent')).toStrictEqual([])
  })

  /** The ping is the constant statement on a client of the application pool. */
  it('sends SELECT 1 on the application pool and never touches the admin pool', async () => {
    // Scenario: readiness is a statement about the pool requests use (§2.4).
    const { adapter, application, admin } = await openOnDouble(postgresAdapter(SMALL_POOL))

    await adapter.ping(readContextOf().context)

    expect(application.board.statements).toStrictEqual([{ text: PING, values: undefined }])
    expect(application.board.releases).toStrictEqual([{ isDestroyed: false }])
    expect(admin.connectCalls).toBe(0)
  })

  /** A ping that outlasts its limit is a timeout the classifier recognises. */
  it('rejects with an error that classifies as timeout when the deadline passes', async () => {
    // Scenario: G49: §5.3 promises database.unavailable for a ping that times out.
    jest.useFakeTimers()
    const { adapter, application } = await openOnDouble(postgresAdapter(SMALL_POOL))
    application.queueConnect({ kind: 'client', delayMs: 10_000 })
    const outcome = adapter.ping(readContextOf(2000).context).catch((error: unknown) => error)

    await jest.advanceTimersByTimeAsync(2000)
    const failure = await outcome

    expect(failure).toBeInstanceOf(PostgresPingTimeoutError)
    expect(adapter.classifyError(failure)).toBe('timeout')
  })

  /** An abort is the same timeout error and releases what arrives later. */
  it('rejects with the ping timeout when the caller aborts', async () => {
    // Scenario: the core aborts the signal at its own deadline.
    jest.useFakeTimers()
    const { adapter, application } = await openOnDouble(postgresAdapter(SMALL_POOL))
    application.queueConnect({ kind: 'client', delayMs: 10_000 })
    const { context, controller } = readContextOf(60_000)
    const outcome = adapter.ping(context).catch((error: unknown) => error)

    controller.abort(new Error('caller gave up'))
    const failure = await outcome
    await jest.advanceTimersByTimeAsync(10_000)

    expect(failure).toBeInstanceOf(PostgresPingTimeoutError)
    expect(application.board.releases).toStrictEqual([{ isDestroyed: true }])
  })

  /** A refused connection is the driver's own error, which the core translates. */
  it('rejects with the driver error when the connection is refused', async () => {
    // Scenario: the adapter adds nothing to a driver failure.
    const { adapter, application } = await openOnDouble(postgresAdapter(SMALL_POOL))
    const refusal = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
    application.queueConnect({ kind: 'error', error: refusal })

    const failure = await adapter.ping(readContextOf().context).catch((error: unknown) => error)

    expect(failure).toBe(refusal)
    expect(adapter.classifyError(failure)).toBe('unreachable')
  })

  /** A statement failure is the driver's own error and destroys the client. */
  it('rejects with the driver error when the statement fails', async () => {
    // Scenario: a connection that failed a ping is not returned to the pool.
    const { adapter, application } = await openOnDouble(postgresAdapter(SMALL_POOL))
    const failure = new Error('Connection terminated unexpectedly')
    application.scriptStatement(PING, { error: failure })

    const outcome = await adapter.ping(readContextOf().context).catch((error: unknown) => error)

    expect(outcome).toBe(failure)
    expect(application.board.releases).toStrictEqual([{ isDestroyed: true }])
  })
})

describe('the reader of the adapter', () => {
  beforeEach(() => {
    resetMockPg()
  })

  /** A read resolves with its data while every application connection is held. */
  it('answers a read while every connection of the application pool is held', async () => {
    // Scenario: §6.7 rule 5: the admin pool is separate, so a saturated application pool cannot
    // starve the dashboard that would show the saturation.
    const opened = await openOnDouble(postgresAdapter(SMALL_POOL))
    const held = await holdApplicationPool(opened)
    opened.admin.scriptStatement(STORE_SIZE, { rows: [{ store: 'shop', total_bytes: '4096' }] })

    const outcome = await opened.adapter.admin().readStoreSize(readContextOf().context)

    expect(outcome).toStrictEqual({
      status: 'ok',
      data: { store: 'shop', totalBytes: 4096, dataBytes: null, indexBytes: null }
    })
    expect(opened.application.connectCalls).toBe(held)
    expect(opened.application.board.statements).toStrictEqual([])
  })

  /** No member of the reader reaches the application pool. */
  it.each(READ_CALLS)('runs %s on the admin pool only', async (_name, call) => {
    // Scenario: with every application connection held, the read still starts on the admin pool
    // (its first statement is the envelope's BEGIN) and sends nothing to the application pool.
    const opened = await openOnDouble(postgresAdapter(SMALL_POOL))
    const held = await holdApplicationPool(opened)

    await call(opened.adapter.admin()).catch(() => undefined)

    expect(opened.admin.connectCalls).toBeGreaterThanOrEqual(1)
    expect(opened.admin.board.statements.length).toBeGreaterThanOrEqual(1)
    expect(opened.application.connectCalls).toBe(held)
    expect(opened.application.board.statements).toStrictEqual([])
  })

  /** An id outside the four is refused before any statement. */
  it('sends no statement for an unknown section id', async () => {
    // Scenario: the service already refused it; the reader refuses again, to no pool.
    const opened = await openOnDouble(postgresAdapter(SMALL_POOL))

    const failure = await opened.adapter
      .admin()
      .readSection('postgres.unknown', { limit: 5 }, readContextOf().context)
      .catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(opened.admin.connectCalls).toBe(0)
    expect(opened.application.connectCalls).toBe(0)
    expect(mockPgState.pools).toHaveLength(2)
  })

  /** The admin pool's acquisitions are reported against the admin pool. */
  it('reports the admin acquisitions against the admin pool', async () => {
    // Scenario: the metrics can tell the two pools apart.
    const opened = await openOnDouble(postgresAdapter(SMALL_POOL))
    opened.admin.scriptStatement(STORE_SIZE, { rows: [{ store: 's', total_bytes: '1' }] })

    await opened.adapter.admin().readStoreSize(readContextOf().context)

    expect(opened.acquires).toHaveLength(1)
    expect(opened.acquires[0]).toMatchObject({ pool: 'admin', outcome: 'acquired' })
  })

  /** A read still running when the close destroyed its connection rejects with not_ready. */
  it('rejects a read that settles after the close began with not_ready closed', async () => {
    // Scenario: §14.9: a read running at shutdown has its connection destroyed at the deadline;
    // the caller gets `database.not_ready`, not the driver's error about the destroyed socket.
    const opened = await openOnDouble(postgresAdapter(SMALL_POOL))
    const statement = Promise.withResolvers<never>()
    const client = opened.admin.createClient()
    jest.spyOn(client, 'query').mockImplementation((text: string) => {
      return text === STORE_SIZE ? statement.promise : Promise.resolve({ rows: [] } as never)
    })
    opened.admin.queueConnect({ kind: 'client', client })
    const reading = opened.adapter
      .admin()
      .readStoreSize(readContextOf().context)
      .catch((error: unknown) => error)
    await new Promise<void>((resolve) => {
      setImmediate(resolve)
    })

    const result = await opened.adapter.close({ deadlineMs: 0 })
    statement.reject(new Error('Connection terminated unexpectedly'))
    const failure = await reading

    expect(result).toStrictEqual({ isGraceful: false, destroyedConnections: 1 })
    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.NOT_READY)
    expect((failure as DatabaseException).details).toStrictEqual({ reason: 'closed' })
    expect(opened.admin.board.releases).toStrictEqual([{ isDestroyed: true }])
  })

  /** A read that fails while the close is still waiting for connections is translated as well. */
  it('rejects a read that fails while the adapter is closing with not_ready closed', async () => {
    // Scenario: the phase is `closing` until the pools have ended or the deadline passed.
    jest.useFakeTimers()
    const opened = await openOnDouble(postgresAdapter(SMALL_POOL))
    const statement = Promise.withResolvers<never>()
    const client = opened.admin.createClient()
    jest.spyOn(client, 'query').mockImplementation((text: string) => {
      return text === STORE_SIZE ? statement.promise : Promise.resolve({ rows: [] } as never)
    })
    opened.admin.queueConnect({ kind: 'client', client })
    const reading = opened.adapter
      .admin()
      .readStoreSize(readContextOf().context)
      .catch((error: unknown) => error)
    await jest.advanceTimersByTimeAsync(0)
    const closing = opened.adapter.close({ deadlineMs: 5000 })

    statement.reject(new Error('Connection terminated unexpectedly'))
    const failure = await reading
    await jest.advanceTimersByTimeAsync(5000)
    await closing

    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.NOT_READY)
    expect((failure as DatabaseException).details).toStrictEqual({ reason: 'closed' })
  })

  /** A read that fails while the adapter is open keeps the driver's error. */
  it('keeps the error of a read that fails while the adapter is open', async () => {
    // Scenario: only a failure that settles during or after the close is translated.
    const opened = await openOnDouble(postgresAdapter(SMALL_POOL))
    const failure = new Error('permission denied')
    opened.admin.scriptStatement(STORE_SIZE, { error: failure })

    const outcome = await opened.adapter
      .admin()
      .readStoreSize(readContextOf().context)
      .catch((error: unknown) => error)

    expect(outcome).toBe(failure)
  })
})
