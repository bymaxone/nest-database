/**
 * Unit tests for the PostgreSQL adapter: the factory, the lifecycle, the handle, the figures, the
 * description and the close.
 *
 * Layer: unit.
 * Goal: the factory validates and opens nothing; `pg` is loaded only when `open` runs; every row of
 * the state table holds; the handle is the pool the adapter builds and disposes; the pools carry
 * the resolved options and report to the observer; and `close` is idempotent, never rejects and
 * absorbs a pool the application already ended.
 * Mocks: `pg` is replaced by a module whose pool is the double; time is advanced with fake timers
 * where a deadline matters.
 */
import {
  DATABASE_ADAPTER_CONTRACT_VERSION,
  DATABASE_ERROR_CODES,
  DatabaseException
} from '@bymax-one/nest-database'

import { PoolDouble } from '../../test/doubles/pg.double'
import { asPool } from '../../test/support/casts'
import {
  createMockPgModule,
  createObserverSpy,
  mockPgState,
  openOnDouble,
  readContextOf,
  resetMockPg,
  stubPoolEnd
} from '../../test/support/pg-adapter-helpers'
import { readDriverVersion } from './load-driver'
import { postgresAdapter } from './postgres-adapter'
import { POSTGRES_CAPABILITIES } from './postgres-capabilities'
import { resolvePostgresOptions } from './postgres-options'

import type { PostgresAdapterOptions } from './postgres-options'
import type { IDatabaseAdapter } from '@bymax-one/nest-database'
import type { Pool } from 'pg'

jest.mock('pg', () => createMockPgModule())

/** The options most specs use: a host and nothing else. */
const BASIC: PostgresAdapterOptions = { host: 'db.example.test' }

/** The reasons of the `not_ready` refusals. */
type NotReadyReason = 'not_open' | 'closed'

/**
 * Asserts that a call refuses with `database.not_ready` and the given reason.
 *
 * @param failure - What the call rejected or threw with.
 * @param reason - The reason it must carry.
 */
function expectNotReady(failure: unknown, reason: NotReadyReason): void {
  expect(failure).toBeInstanceOf(DatabaseException)
  const exception = failure as DatabaseException
  expect(exception.code).toBe(DATABASE_ERROR_CODES.NOT_READY)
  expect(exception.details).toStrictEqual({ reason })
}

/**
 * Reads what a synchronous call threw.
 *
 * @param call - The call.
 * @returns The thrown value.
 * @throws Error when the call returned.
 */
function thrownBy(call: () => unknown): unknown {
  try {
    call()
  } catch (error) {
    return error
  }
  throw new Error('The call returned, and a throw was expected.')
}

/**
 * Builds a missing-driver error as Node reports it.
 *
 * @returns The error.
 */
function missingDriver(): Error {
  return Object.assign(new Error("Cannot find package 'pg' imported from /srv/app/index.mjs"), {
    code: 'ERR_MODULE_NOT_FOUND'
  })
}

describe('postgresAdapter', () => {
  beforeEach(() => {
    resetMockPg()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('the factory', () => {
    /** The factory builds an adapter of the right identity and nothing else. */
    it('names the engine and the contract version', () => {
      // Scenario: the registry checks both before it opens the adapter.
      const adapter = postgresAdapter(BASIC)
      expect(adapter.engine).toBe('postgres')
      expect(adapter.contractVersion).toBe(DATABASE_ADAPTER_CONTRACT_VERSION)
    })

    /** The factory validates its options and names the option, not the value. */
    it('refuses a malformed option with database.invalid_options', () => {
      // Scenario: a connection that names neither a host nor a connection string.
      const failure = thrownBy(() => postgresAdapter({}))

      expect(failure).toBeInstanceOf(DatabaseException)
      expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    })

    /** The factory opens nothing: no driver read, no pool, no connection. */
    it('loads no driver and builds no pool', () => {
      // Scenario: constructing an adapter that is never opened costs an object and no socket.
      postgresAdapter({ ...BASIC, pool: { max: 4 } })

      expect(mockPgState.poolReads).toBe(0)
      expect(mockPgState.pools).toHaveLength(0)
    })

    /** Importing the module does not require `pg`. */
    it('does not load pg when its module is imported', async () => {
      // Scenario: a process that never opens the adapter does not need the driver installed.
      const before = mockPgState.factoryRuns

      await jest.isolateModulesAsync(async () => {
        await import('./postgres-adapter')
      })

      expect(mockPgState.factoryRuns).toBe(before)
    })
  })

  describe('open', () => {
    /** `open` loads the driver and builds both pools without connecting. */
    it('loads the driver and builds two pools without opening a connection', async () => {
      // Scenario: the first socket is opened by the first ping or the first use of the handle.
      const adapter = postgresAdapter(BASIC)

      const { application, admin } = await openOnDouble(adapter)

      expect(mockPgState.poolReads).toBe(1)
      expect(mockPgState.pools).toHaveLength(2)
      expect(application.connectCalls).toBe(0)
      expect(admin.connectCalls).toBe(0)
    })

    /** The application pool receives the resolved application configuration. */
    it('builds the application pool from the resolved options', async () => {
      // Scenario: the budget, the keep-alive and the server-side timeouts reach the driver.
      const options: PostgresAdapterOptions = {
        host: 'db.example.test',
        port: 6543,
        user: 'app',
        database: 'shop',
        applicationName: 'shop-api',
        pool: {
          max: 12,
          min: 2,
          acquireTimeoutMs: 5000,
          idleTimeoutMs: 20_000,
          maxLifetimeMs: 90_000
        },
        maxUses: 500,
        keepAlive: false,
        keepAliveInitialDelayMs: 3000,
        statementTimeoutMs: 15_000,
        lockTimeoutMs: 2000,
        idleInTransactionSessionTimeoutMs: 30_000,
        queryTimeoutMs: 20_000
      }

      const { application } = await openOnDouble(postgresAdapter(options))

      // The double applies the driver's one default the resolution leaves out.
      expect(application.options).toStrictEqual({
        ...resolvePostgresOptions(options).application,
        allowExitOnIdle: false
      })
      expect(application.options).toMatchObject({
        max: 12,
        min: 2,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 20_000,
        maxLifetimeSeconds: 90,
        maxUses: 500,
        keepAlive: false,
        keepAliveInitialDelayMillis: 3000,
        statement_timeout: 15_000,
        lock_timeout: 2000,
        idle_in_transaction_session_timeout: 30_000,
        query_timeout: 20_000,
        application_name: 'shop-api'
      })
    })

    /** The admin pool is small, lazy and named apart. */
    it('builds the admin pool with its own budget and application name', async () => {
      // Scenario: §2.4: max from admin.maxConnections, no floor, 10 s idle, 30 s acquire backstop.
      const { admin } = await openOnDouble(
        postgresAdapter({ ...BASIC, applicationName: 'shop-api', admin: { maxConnections: 3 } })
      )

      expect(admin.options).toMatchObject({
        max: 3,
        min: 0,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 30_000,
        application_name: 'shop-api:admin'
      })
      expect(admin.options).not.toHaveProperty('statement_timeout')
      expect(admin.options).not.toHaveProperty('query_timeout')
    })

    /** Without an application name the admin sessions are still told apart. */
    it('names the admin sessions nest-database:admin when no application name is given', async () => {
      // Scenario: §7.2: the suffix is appended to the default name.
      const { admin } = await openOnDouble(postgresAdapter(BASIC))

      expect(admin.options.application_name).toBe('nest-database:admin')
    })

    /** Dedicated admin credentials reach only the admin pool. */
    it('gives the admin pool its own credentials and leaves the application pool its own', async () => {
      // Scenario: a monitoring role is used by the admin pool, never by the application pool.
      const { application, admin } = await openOnDouble(
        postgresAdapter({
          host: 'db.example.test',
          user: 'app',
          password: 'app-secret',
          admin: { user: 'monitor', password: 'monitor-secret' }
        })
      )

      expect(application.options).toMatchObject({ user: 'app', password: 'app-secret' })
      expect(admin.options).toMatchObject({ user: 'monitor', password: 'monitor-secret' })
    })

    /** `ssl` reaches both pools as given; the library never weakens certificate checks. */
    it.each([
      ['true', true],
      ['false', false],
      ['a TLS options object', { rejectUnauthorized: true, servername: 'db.example.test' }]
    ])('passes ssl as given when it is %s', async (_label, ssl) => {
      // Scenario: §14.7: no default added, none removed, never rejectUnauthorized: false.
      const { application, admin } = await openOnDouble(postgresAdapter({ ...BASIC, ssl }))

      expect(application.options.ssl).toBe(ssl)
      expect(admin.options.ssl).toBe(ssl)
    })

    /** Without `ssl` the pools carry no `ssl` member and no certificate setting. */
    it('adds no ssl setting when none is given', async () => {
      // Scenario: the decision is left to the driver and the connection string.
      const { application, admin } = await openOnDouble(postgresAdapter(BASIC))

      expect(application.options).not.toHaveProperty('ssl')
      expect(admin.options).not.toHaveProperty('ssl')
    })

    /** Both pools hold an `error` listener, so an idle failure is never an unhandled event. */
    it('attaches an error listener to both pools', async () => {
      // Scenario: emitting `error` on an emitter with no listener would throw.
      const { application, admin } = await openOnDouble(postgresAdapter(BASIC))

      expect(application.listenerCount('error')).toBe(1)
      expect(admin.listenerCount('error')).toBe(1)
    })

    /** `open` is called once: a second call returns the first promise and builds nothing more. */
    it('builds the pools once however often open is called', async () => {
      // Scenario: an adapter opens once; a repeated call is the same promise.
      const adapter = postgresAdapter(BASIC)
      const { observer } = createObserverSpy()
      const context = { connectionName: 'main', observer }

      const first = adapter.open(context)
      const second = adapter.open(context)
      await Promise.all([first, second])

      expect(second).toBe(first)
      expect(mockPgState.pools).toHaveLength(2)
      expect(mockPgState.poolReads).toBe(1)
    })

    /** A missing driver fails the open with the catalog code and names only the engine. */
    it('rejects with database.driver_missing when pg is not installed', async () => {
      // Scenario: the application did not install the optional peer.
      const cause = missingDriver()
      mockPgState.failure = { error: cause }
      const adapter = postgresAdapter(BASIC)
      const { observer } = createObserverSpy()

      const failure = await adapter
        .open({ connectionName: 'main', observer })
        .catch((error: unknown) => error)

      expect(failure).toBeInstanceOf(DatabaseException)
      const exception = failure as DatabaseException
      expect(exception.code).toBe(DATABASE_ERROR_CODES.DRIVER_MISSING)
      expect(exception.details).toStrictEqual({ engine: 'postgres' })
      expect(exception.cause).toBe(cause)
      expect(mockPgState.pools).toHaveLength(0)
    })

    /** An adapter whose open failed is still `created`: it refuses its handle as not open. */
    it('stays not open after a failed open', async () => {
      // Scenario: nothing was built, so there is nothing to hand out.
      mockPgState.failure = { error: missingDriver() }
      const adapter = postgresAdapter(BASIC)
      const { observer } = createObserverSpy()
      await adapter.open({ connectionName: 'main', observer }).catch(() => undefined)

      expectNotReady(
        thrownBy(() => adapter.handle()),
        'not_open'
      )
    })

    /** A failure of the driver other than a missing package is not hidden as one. */
    it('rejects with the failure itself when the driver fails to load for another reason', async () => {
      // Scenario: a defect inside the driver is not "not installed".
      const defect = new SyntaxError('Unexpected token')
      mockPgState.failure = { error: defect }
      const adapter = postgresAdapter(BASIC)
      const { observer } = createObserverSpy()

      const failure = await adapter
        .open({ connectionName: 'main', observer })
        .catch((error: unknown) => error)

      expect(failure).toBe(defect)
    })

    /** A closed adapter cannot be opened again. */
    it.each(['after close', 'while closing'] as const)('refuses to open %s', async (when) => {
      // Scenario: the adapter is single-use.
      const { adapter, application } = await openOnDouble(postgresAdapter(BASIC))
      const held = when === 'while closing' ? await application.connect() : undefined
      const closing = adapter.close({ deadlineMs: 5000 })
      if (when === 'after close') {
        await closing
      }
      const { observer } = createObserverSpy()

      const failure = await adapter
        .open({ connectionName: 'main', observer })
        .catch((error: unknown) => error)
      held?.release()
      await closing

      expectNotReady(failure, 'closed')
    })

    /** A close that begins while the driver loads wins: no pool is built. */
    it('builds no pool when close began while the driver was loading', async () => {
      // Scenario: shutdown during boot; the late open must not leave pools behind.
      const adapter = postgresAdapter(BASIC)
      const { observer } = createObserverSpy()
      const opening = adapter.open({ connectionName: 'main', observer })

      const result = await adapter.close({ deadlineMs: 5000 })
      const failure = await opening.catch((error: unknown) => error)

      expect(result).toStrictEqual({ isGraceful: true, destroyedConnections: 0 })
      expectNotReady(failure, 'closed')
      expect(mockPgState.pools).toHaveLength(0)
    })
  })

  describe('the state table', () => {
    /** Before `open` the handle, the ping and the readers refuse with `not_open`. */
    it('refuses handle, ping and readers with not_open before open', async () => {
      // Scenario: §6.6, row `created`.
      const adapter = postgresAdapter(BASIC)
      const { context } = readContextOf()

      expectNotReady(
        thrownBy(() => adapter.handle()),
        'not_open'
      )
      expectNotReady(await adapter.ping(context).catch((error: unknown) => error), 'not_open')
      expectNotReady(
        await adapter
          .admin()
          .readStoreSize(context)
          .catch((error: unknown) => error),
        'not_open'
      )
      expect(mockPgState.pools).toHaveLength(0)
    })

    /** While open every operation works. */
    it('serves handle, ping and readers while open', async () => {
      // Scenario: §6.6, row `open`.
      const { adapter, application } = await openOnDouble(postgresAdapter(BASIC))
      const { context } = readContextOf()

      await expect(adapter.ping(context)).resolves.toBeUndefined()
      expect(adapter.handle()).toBe(application)
    })

    /** Once close began every operation refuses with `closed`, and the figures stay live. */
    it('refuses with closed while closing, with live figures', async () => {
      // Scenario: §6.6, row `closing`: a client is still checked out, so the close is pending.
      const { adapter, application } = await openOnDouble(postgresAdapter(BASIC))
      const held = await application.connect()
      application.setCounts({ total: 1, idle: 0, waiting: 0 })
      const closing = adapter.close({ deadlineMs: 5000 })
      const { context } = readContextOf()

      expectNotReady(
        thrownBy(() => adapter.handle()),
        'closed'
      )
      expectNotReady(await adapter.ping(context).catch((error: unknown) => error), 'closed')
      expectNotReady(
        await adapter
          .admin()
          .readServerVersion(context)
          .catch((error: unknown) => error),
        'closed'
      )
      expect(adapter.poolSnapshot().application).toStrictEqual({
        limit: 10,
        open: 1,
        inUse: 1,
        idle: 0,
        waiting: 0
      })
      held.release()
      await closing
    })

    /** After the close every operation refuses with `closed` and the figures are zeros. */
    it('refuses with closed after close, with zeros', async () => {
      // Scenario: §6.6, row `closed`.
      const { adapter } = await openOnDouble(postgresAdapter(BASIC))
      await adapter.close({ deadlineMs: 5000 })
      const { context } = readContextOf()

      expectNotReady(
        thrownBy(() => adapter.handle()),
        'closed'
      )
      expectNotReady(await adapter.ping(context).catch((error: unknown) => error), 'closed')
      expectNotReady(
        await adapter
          .admin()
          .readAdminAccess(context)
          .catch((error: unknown) => error),
        'closed'
      )
      const zero = { limit: 0, open: 0, inUse: 0, idle: 0, waiting: 0 }
      expect(adapter.poolSnapshot()).toStrictEqual({
        engine: 'postgres',
        application: zero,
        admin: zero
      })
    })
  })

  describe('the handle', () => {
    /** The handle is the application pool, the same object on every call. */
    it('returns the pool the adapter built, the same object every time', async () => {
      // Scenario: AC-19: the application receives the pool the library disposes.
      const { adapter, application, admin } = await openOnDouble(postgresAdapter(BASIC))

      const first = adapter.handle()
      const second = adapter.handle()

      expect(first).toBe(second)
      expect(first).toBe(asPool(application))
      expect(first).not.toBe(asPool(admin))
    })

    /** The handle is the instrumented pool: an acquisition through it is observed. */
    it('reports the acquisitions made through the handle', async () => {
      // Scenario: pool.connect() on the handle is timed and reported against the application pool.
      const { adapter, acquires } = await openOnDouble(postgresAdapter(BASIC))

      const client = await adapter.handle().connect()
      client.release()

      expect(acquires).toHaveLength(1)
      expect(acquires[0]).toMatchObject({ pool: 'application', outcome: 'acquired' })
    })
  })

  describe('the pool events', () => {
    /** Each event of each pool is reported against that pool. */
    it.each(['application', 'admin'] as const)('maps the %s pool events', async (name) => {
      // Scenario: connect, remove and error become connection_opened, connection_closed, idle_error.
      const opened = await openOnDouble(postgresAdapter(BASIC))
      const pool = opened[name]
      const failure = new Error('idle failure')

      pool.emitConnect()
      pool.emitRemove()
      pool.emitIdleError(failure)

      expect(opened.events).toStrictEqual([
        { pool: name, event: 'connection_opened' },
        { pool: name, event: 'connection_closed' },
        { pool: name, event: 'idle_error', error: failure }
      ])
    })

    /** An idle error is reported and never rethrown. */
    it('never raises an unhandled error for an idle client failure', async () => {
      // Scenario: a server restart makes idle clients fail; the process must keep running.
      const { application, admin } = await openOnDouble(postgresAdapter(BASIC))

      expect(() => {
        application.emitIdleError(new Error('terminating connection'))
        admin.emitIdleError(new Error('terminating connection'))
      }).not.toThrow()
    })
  })

  describe('poolSnapshot', () => {
    /** Before `open` every figure is zero and so is the limit. */
    it('reports zeros, limit included, before open', () => {
      // Scenario: §6.6: zeros while the adapter is `created`.
      const zero = { limit: 0, open: 0, inUse: 0, idle: 0, waiting: 0 }

      expect(postgresAdapter(BASIC).poolSnapshot()).toStrictEqual({
        engine: 'postgres',
        application: zero,
        admin: zero
      })
    })

    /** While open the figures come from the counters and the resolved budgets. */
    it('reports live figures from the counters of both pools', async () => {
      // Scenario: §7.5: limit is the resolved max, open the total, in-use the difference.
      const { adapter, application, admin } = await openOnDouble(
        postgresAdapter({ ...BASIC, pool: { max: 8 }, admin: { maxConnections: 4 } })
      )
      application.setCounts({ total: 6, idle: 2, waiting: 3 })
      admin.setCounts({ total: 2, idle: 1, waiting: 0 })

      expect(adapter.poolSnapshot()).toStrictEqual({
        engine: 'postgres',
        application: { limit: 8, open: 6, inUse: 4, idle: 2, waiting: 3 },
        admin: { limit: 4, open: 2, inUse: 1, idle: 1, waiting: 0 }
      })
    })

    /** The snapshot never carries the connection name: the core adds it. */
    it('carries no connection name', async () => {
      // Scenario: the contract type omits `connection`.
      const { adapter } = await openOnDouble(postgresAdapter(BASIC))

      expect(adapter.poolSnapshot()).not.toHaveProperty('connection')
    })
  })

  describe('describe', () => {
    /** Before `open` the driver version is unknown. */
    it('reports a null driver version before open', () => {
      // Scenario: §6.2: `null` before `open`.
      expect(postgresAdapter(BASIC).describe().driver).toStrictEqual({ name: 'pg', version: null })
    })

    /** After `open` the version is the installed driver's. */
    it('reports the installed driver version after open', async () => {
      // Scenario: G50: read through createRequire from the driver's manifest.
      const { adapter } = await openOnDouble(postgresAdapter(BASIC))

      expect(adapter.describe().driver).toStrictEqual({ name: 'pg', version: readDriverVersion() })
      expect(adapter.describe().driver.version).toMatch(/^\d+\.\d+\.\d+/)
    })

    /** The version stays after close. */
    it('keeps the driver version after close', async () => {
      // Scenario: the description is callable in every state.
      const { adapter } = await openOnDouble(postgresAdapter(BASIC))
      await adapter.close({ deadlineMs: 5000 })

      expect(adapter.describe().driver.version).toBe(readDriverVersion())
    })

    /** The description carries the resolved budget and the admin facts. */
    it('describes the resolved pool, the admin pool and the credentials', () => {
      // Scenario: §14.7 and §6.2.
      const description = postgresAdapter({
        host: 'db.example.test',
        pool: { max: 15, min: 1 },
        admin: { maxConnections: 4, user: 'monitor', password: 'x' }
      }).describe()

      expect(description).toStrictEqual({
        engine: 'postgres',
        driver: { name: 'pg', version: null },
        pool: resolvePostgresOptions({ host: 'db.example.test', pool: { max: 15, min: 1 } }).pool,
        adminMaxConnections: 4,
        hasDedicatedAdminCredentials: true,
        isTlsEnabled: null
      })
    })

    /** A dedicated admin connection string counts as dedicated credentials. */
    it.each([
      [
        'an admin connection string',
        { admin: { connectionString: 'postgres://m@db.example.test/x' } },
        true
      ],
      ['an admin user', { admin: { user: 'm', password: 'p' } }, true],
      ['no admin section', {}, false],
      ['an admin size only', { admin: { maxConnections: 3 } }, false]
    ])('reports hasDedicatedAdminCredentials for %s', (_label, extra, isExpected) => {
      // Scenario: only a connection string or a user makes the credentials dedicated.
      const adapter = postgresAdapter({ host: 'db.example.test', ...extra })

      expect(adapter.describe().hasDedicatedAdminCredentials).toBe(isExpected)
    })

    /** `isTlsEnabled` follows §14.7. */
    it.each([
      ['true', true, true],
      ['an object', { rejectUnauthorized: true }, true],
      ['false', false, false],
      ['absent', undefined, null]
    ])('reports isTlsEnabled for ssl %s', (_label, ssl, isTlsExpected) => {
      // Scenario: absent means the decision is left to the connection string, which is not parsed.
      const adapter = postgresAdapter(ssl === undefined ? BASIC : { ...BASIC, ssl })

      expect(adapter.describe().isTlsEnabled).toBe(isTlsExpected)
    })

    /** A caller that edits the description changes nothing the adapter reports next. */
    it('hands out a description a caller cannot use to change the next one', () => {
      // Scenario: the pool budget is copied, never shared.
      const adapter = postgresAdapter(BASIC)

      Object.assign(adapter.describe().pool, { max: 999 })

      expect(adapter.describe().pool.max).toBe(10)
    })

    /** It never throws, in any state. */
    it('is callable in every state', async () => {
      // Scenario: §6.7 rule 7.
      const { adapter } = await openOnDouble(postgresAdapter(BASIC))
      const states: unknown[] = [adapter.describe()]
      const closing = adapter.close({ deadlineMs: 5000 })
      states.push(adapter.describe())
      await closing
      states.push(adapter.describe())

      expect(states).toHaveLength(3)
    })
  })

  describe('classifyError', () => {
    /** It is the classifier of the adapter. */
    it('classifies a driver error and returns null for anything else', () => {
      // Scenario: ECONNREFUSED is unreachable; a plain error is not an outage.
      const adapter = postgresAdapter(BASIC)

      expect(adapter.classifyError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBe(
        'unreachable'
      )
      expect(adapter.classifyError(new Error('x'))).toBeNull()
      expect(adapter.classifyError(null)).toBeNull()
    })
  })

  describe('capabilities and the reader', () => {
    /** The capabilities are static: the same object in every state. */
    it('returns the same capabilities before open and after close', async () => {
      // Scenario: §6.3: callable in any state, never throws.
      const adapter = postgresAdapter(BASIC)
      const before = adapter.describeCapabilities()
      await openOnDouble(adapter)
      const whileOpen = adapter.describeCapabilities()
      await adapter.close({ deadlineMs: 5000 })

      expect(before).toBe(POSTGRES_CAPABILITIES)
      expect(whileOpen).toBe(before)
      expect(adapter.describeCapabilities()).toBe(before)
    })

    /** The reader is one object, built with the adapter. */
    it('returns the same reader on every call, in every state', async () => {
      // Scenario: §6.1: the same object on every call.
      const adapter = postgresAdapter(BASIC)
      const before = adapter.admin()
      await openOnDouble(adapter)

      expect(adapter.admin()).toBe(before)
      await adapter.close({ deadlineMs: 5000 })
      expect(adapter.admin()).toBe(before)
    })
  })

  describe('close', () => {
    /** Closing an adapter that was never opened is graceful and ends it. */
    it('resolves gracefully on an adapter that was never opened', async () => {
      // Scenario: a process that built the adapter and never opened it still shuts down.
      const adapter = postgresAdapter(BASIC)

      const result = await adapter.close({ deadlineMs: 5000 })

      expect(result).toStrictEqual({ isGraceful: true, destroyedConnections: 0 })
      expectNotReady(
        thrownBy(() => adapter.handle()),
        'closed'
      )
    })

    /** Closing an open adapter ends both pools. */
    it('ends both pools', async () => {
      // Scenario: nothing is left open.
      const { adapter, application, admin } = await openOnDouble(postgresAdapter(BASIC))

      const result = await adapter.close({ deadlineMs: 5000 })

      expect(result).toStrictEqual({ isGraceful: true, destroyedConnections: 0 })
      expect(application.ended).toBe(true)
      expect(admin.ended).toBe(true)
    })

    /** A second call returns the first call's promise. */
    it('returns the first promise to a second call', async () => {
      // Scenario: §14.9: the second call returns the first result.
      const { adapter } = await openOnDouble(postgresAdapter(BASIC))
      const endSpy = jest.spyOn(PoolDouble.prototype, 'end')

      const first = adapter.close({ deadlineMs: 5000 })
      const second = adapter.close({ deadlineMs: 1 })
      await Promise.all([first, second])

      expect(second).toBe(first)
      expect(endSpy).toHaveBeenCalledTimes(2)
    })

    /** A second call after the close returns the first result as well. */
    it('returns the first result to a call made after the close', async () => {
      // Scenario: idempotent whenever it is called.
      const { adapter } = await openOnDouble(postgresAdapter(BASIC))
      const first = adapter.close({ deadlineMs: 5000 })
      await first

      await expect(adapter.close({ deadlineMs: 5000 })).resolves.toStrictEqual({
        isGraceful: true,
        destroyedConnections: 0
      })
    })

    /** Past the deadline the clients still checked out are destroyed and counted. */
    it('destroys what is checked out when the deadline passes and reports the count', async () => {
      // Scenario: §14.9: a connection still checked out at the deadline is destroyed.
      jest.useFakeTimers()
      const { adapter, application, admin } = await openOnDouble(postgresAdapter(BASIC))
      await application.connect()
      await admin.connect()
      const closing = adapter.close({ deadlineMs: 3000 })

      await jest.advanceTimersByTimeAsync(3000)
      const result = await closing

      expect(result).toStrictEqual({ isGraceful: false, destroyedConnections: 2 })
      expect(application.board.releases).toStrictEqual([{ isDestroyed: true }])
      expect(admin.board.releases).toStrictEqual([{ isDestroyed: true }])
      expect(adapter.poolSnapshot().application.limit).toBe(0)
    })

    /** A query in flight on the application pool when the deadline passes settles, throwing nothing. */
    it('settles a pool.query that was in flight when its client was destroyed', async () => {
      // Scenario: the driver's own query releases the destroyed client again when it fails; the
      // second release must not throw out of a place nobody can catch.
      const { adapter, application } = await openOnDouble(postgresAdapter(BASIC))
      const statement = Promise.withResolvers<never>()
      const client = application.createClient()
      jest.spyOn(client, 'query').mockReturnValue(statement.promise)
      application.queueConnect({ kind: 'client', client })
      const query = adapter.handle().query('SELECT 1')
      const settled = query.then(
        () => 'resolved',
        (error: unknown) => (error as Error).message
      )
      await new Promise<void>((resolve) => {
        setImmediate(resolve)
      })

      const result = await adapter.close({ deadlineMs: 0 })
      statement.reject(new Error('Connection terminated'))

      expect(result).toStrictEqual({ isGraceful: false, destroyedConnections: 1 })
      await expect(settled).resolves.toBe('Connection terminated')
      expect(application.board.releases).toStrictEqual([{ isDestroyed: true }])
    })

    /** A client that comes back in time keeps the close graceful. */
    it('is graceful when the held client comes back before the deadline', async () => {
      // Scenario: a request finishes during shutdown.
      jest.useFakeTimers()
      const { adapter, application } = await openOnDouble(postgresAdapter(BASIC))
      const held = await application.connect()
      const closing = adapter.close({ deadlineMs: 3000 })

      await jest.advanceTimersByTimeAsync(1000)
      held.release()
      const result = await closing

      expect(result).toStrictEqual({ isGraceful: true, destroyedConnections: 0 })
    })

    /** The application ended the pool itself: the adapter's close absorbs it. */
    it('absorbs a pool the application already ended', async () => {
      // Scenario: §7.4: the second `end` is absorbed and the close is graceful.
      const { adapter, application } = await openOnDouble(postgresAdapter(BASIC))
      const endSpy = jest.spyOn(PoolDouble.prototype, 'end')
      await adapter.handle().end()

      const result = await adapter.close({ deadlineMs: 5000 })

      expect(result).toStrictEqual({ isGraceful: true, destroyedConnections: 0 })
      expect(application.ended).toBe(true)
      expect(endSpy).toHaveBeenCalledTimes(2)
    })

    /** Even a pool that fails to end cannot make the close reject. */
    it('never rejects when a pool fails to end', async () => {
      // Scenario: §6.7 rule 7.
      const { adapter } = await openOnDouble(postgresAdapter(BASIC))
      stubPoolEnd(() => Promise.reject(new Error('socket hang up')))

      await expect(adapter.close({ deadlineMs: 5000 })).resolves.toStrictEqual({
        isGraceful: true,
        destroyedConnections: 0
      })
    })

    /** A close that began is not re-run by a later one with a different deadline. */
    it('keeps the deadline of the first call', async () => {
      // Scenario: the second call's deadline is ignored; the first call decides.
      jest.useFakeTimers()
      const { adapter, application } = await openOnDouble(postgresAdapter(BASIC))
      await application.connect()
      const first = adapter.close({ deadlineMs: 4000 })
      const second = adapter.close({ deadlineMs: 1 })

      await jest.advanceTimersByTimeAsync(10)
      const isSettledEarly = await Promise.race([second.then(() => true), Promise.resolve(false)])
      await jest.advanceTimersByTimeAsync(4000)

      expect(isSettledEarly).toBe(false)
      expect(await second).toStrictEqual(await first)
    })
  })

  describe('interface', () => {
    /** The returned object satisfies the adapter interface for a `pg.Pool` handle. */
    it('is an IDatabaseAdapter of pg.Pool', () => {
      // Scenario: the type is the contract the core reads.
      const adapter: IDatabaseAdapter<Pool> = postgresAdapter(BASIC)

      expect(Object.keys(adapter).sort()).toStrictEqual(
        [
          'admin',
          'classifyError',
          'close',
          'contractVersion',
          'describe',
          'describeCapabilities',
          'engine',
          'handle',
          'open',
          'ping',
          'poolSnapshot'
        ].sort()
      )
    })
  })
})
