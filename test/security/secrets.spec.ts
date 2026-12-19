/**
 * The secrets test of §18.3 over the `pg` double and the fake adapter.
 *
 * Layer: security (no socket). Sentinels are planted in every credential-bearing option, every
 * public method of every subpath is called through success and through each way a read can fail,
 * and no sentinel may appear in any returned value, any thrown exception's message, `details` or
 * response body, any event field other than the raw `error`, any metric line, any health detail or
 * any entry of the admin cache. A sentinel found is a defect of the library to fix in `src/`, never
 * a reason to narrow the scanner.
 * Mocks: `pg` is replaced by a module whose pool is the double; time is faked only where a read is
 * made to hang.
 */
import 'reflect-metadata'

import { Test } from '@nestjs/testing'
import { Registry } from '@prometheus-io/client'

import {
  BymaxDatabaseModule,
  DATABASE_ERROR_CODES,
  DatabaseException,
  DatabaseService
} from '@bymax-one/nest-database'
import { BymaxDatabaseAdminModule, DatabaseAdminService } from '@bymax-one/nest-database/admin'
import {
  DatabaseHealthIndicator,
  DatabasePoolMetrics
} from '@bymax-one/nest-database/observability'
import {
  getPostgresPoolToken,
  postgresAdapter,
  providePostgresPool
} from '@bymax-one/nest-database/postgres'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { AdminReadCache } from '../../src/admin/cache/admin-read-cache'
import { asDouble } from '../support/casts'
import { createMockPgModule, mockPgState, resetMockPg } from '../support/pg-adapter-helpers'
import {
  OutputLog,
  exercisePublicSurface,
  outageErrorWith,
  publicMethodsOf,
  withoutRawError
} from './exercise'
import { armFailure, scriptSuccess, type FailureKind } from './pg-script'
import {
  SENTINEL_ADMIN_CONNECTION_STRING,
  SENTINEL_ADMIN_HOST,
  SENTINEL_ADMIN_PASSWORD,
  SENTINEL_ADMIN_USER,
  SENTINEL_CONNECTION_STRING,
  SENTINEL_HOST,
  SENTINEL_PASSWORD,
  SENTINEL_PATTERN,
  SENTINEL_TLS_KEY,
  SENTINEL_USER,
  UNIT_SENTINELS
} from './sentinels'

import type { RecordingPool } from '../support/pg-adapter-helpers'
import type { SecurityRig } from './exercise'
import type { DatabaseConnectionOptions } from '@bymax-one/nest-database'
import type { BymaxDatabaseAdminModuleOptions } from '@bymax-one/nest-database/admin'
import type { TestingModule } from '@nestjs/testing'

jest.mock('pg', () => createMockPgModule())

/** A message that names every secret, as a driver's or a server's message may. */
const LEAK = [
  `password authentication failed for user "${SENTINEL_USER}"`,
  `connect ECONNREFUSED ${SENTINEL_HOST}:5999`,
  `password=${SENTINEL_PASSWORD}`,
  `admin=${SENTINEL_ADMIN_PASSWORD}@${SENTINEL_ADMIN_HOST}`,
  `key=${SENTINEL_TLS_KEY}`,
  `url=${SENTINEL_CONNECTION_STRING}`
].join(' ')

/** The statement cap the admin module is given, small enough for a text to exceed it. */
const TEXT_CAP = 200

/** The ways a read can fail, besides the server being up and answering. */
const FAILURES: readonly FailureKind[] = ['server_error', 'timeout', 'outage', 'hang']

/** The code the library raises for each way of failing, which proves the failure was exercised. */
const EXPECTED_CODE: Readonly<Record<FailureKind, string>> = {
  server_error: DATABASE_ERROR_CODES.ADMIN_READ_FAILED,
  timeout: DATABASE_ERROR_CODES.READ_TIMEOUT,
  outage: DATABASE_ERROR_CODES.UNAVAILABLE,
  hang: DATABASE_ERROR_CODES.ADMIN_BUSY
}

/** Whether the fake connection's server is reachable. */
interface ReplicaServer {
  /** `true` makes every call of the fake adapter fail as an outage whose message holds secrets. */
  isDown: boolean
}

/** The application of one scenario. */
interface UnitApp {
  readonly moduleRef: TestingModule
  readonly rig: SecurityRig
  readonly log: OutputLog
  readonly replica: ReplicaServer
  readonly stored: jest.SpyInstance
  /** The names of the events the application reported through `events.onEvent`. */
  readonly eventNames: string[]
  /** The application and admin pool doubles of the two PostgreSQL connections. */
  readonly pools: readonly RecordingPool[]
}

/**
 * Builds a fake connection whose server a test can take down.
 *
 * @param server - The switch.
 * @returns The adapter.
 */
function replicaAdapter(server: ReplicaServer): DatabaseConnectionOptions['adapter'] {
  const failure = (): never => {
    throw outageErrorWith(LEAK)
  }
  return createFakeAdapter({
    engine: 'replica_engine',
    ping: () => (server.isDown ? Promise.reject(outageErrorWith(LEAK)) : Promise.resolve()),
    classifyError: (error) =>
      error instanceof Error && 'code' in error && error.code === 'ECONNREFUSED'
        ? 'unreachable'
        : null,
    reads: {
      storeSize: () =>
        server.isDown
          ? failure()
          : Promise.resolve({
              status: 'ok',
              data: { store: 'replica_store', totalBytes: 10, dataBytes: 6, indexBytes: 4 }
            }),
      sessions: () =>
        server.isDown
          ? failure()
          : Promise.resolve({
              status: 'ok',
              data: {
                total: 3,
                limit: 100,
                byState: [{ state: 'active', count: 3 }],
                waitingOnLock: 0,
                byClient: [{ address: '198.51.100.7', count: 3 }]
              }
            })
    }
  })
}

/**
 * The postgres connection written with a connection string, a password, a TLS key and an admin
 * connection string with its own password.
 *
 * @returns The connection.
 */
function stringConnection(): DatabaseConnectionOptions {
  return {
    name: 'default',
    adapter: postgresAdapter({
      connectionString: SENTINEL_CONNECTION_STRING,
      password: SENTINEL_PASSWORD,
      ssl: { key: SENTINEL_TLS_KEY },
      admin: {
        connectionString: SENTINEL_ADMIN_CONNECTION_STRING,
        maxConnections: 2
      }
    })
  }
}

/**
 * The postgres connection written with a host and separate user, password and admin role.
 *
 * @returns The connection.
 */
function hostConnection(): DatabaseConnectionOptions {
  return {
    name: 'analytics',
    adapter: postgresAdapter({
      host: SENTINEL_HOST,
      port: 5999,
      user: SENTINEL_USER,
      password: SENTINEL_PASSWORD,
      database: 'sentinel_db',
      ssl: { key: SENTINEL_TLS_KEY },
      admin: { user: SENTINEL_ADMIN_USER, password: SENTINEL_ADMIN_PASSWORD }
    })
  }
}

/**
 * Compiles the application of a scenario and opens it.
 *
 * @param admin - Options of the admin module beyond the sentinel pattern.
 * @returns The application, its record and the doubles it runs on.
 */
async function startApp(admin: BymaxDatabaseAdminModuleOptions = {}): Promise<UnitApp> {
  resetMockPg()
  const log = new OutputLog()
  const replica: ReplicaServer = { isDown: false }
  const stored = jest.spyOn(AdminReadCache.prototype, 'set')
  const eventNames: string[] = []
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxDatabaseModule.forRoot({
        connections: [
          stringConnection(),
          hostConnection(),
          { name: 'replica', adapter: replicaAdapter(replica), isRequiredForReadiness: false }
        ],
        events: {
          onEvent: (event, data): void => {
            eventNames.push(event)
            log.keep(`event ${event}`, { event, ...withoutRawError(data) })
          }
        }
      }),
      BymaxDatabaseAdminModule.forRoot({
        additionalSensitivePatterns: [SENTINEL_PATTERN],
        statementTextMaxLength: TEXT_CAP,
        ...admin
      })
    ],
    providers: [DatabaseHealthIndicator, DatabasePoolMetrics, providePostgresPool('default')]
  }).compile()
  await moduleRef.init()
  const database = moduleRef.get(DatabaseService)
  const registry = new Registry()
  const metrics = moduleRef.get(DatabasePoolMetrics)
  await log.run('DatabasePoolMetrics.registerMetrics', 'first registry', () => {
    metrics.registerMetrics(registry)
  })
  await log.run('DatabasePoolMetrics.registerMetrics', 'a registry that has the names', () => {
    metrics.registerMetrics(registry)
  })
  const rig: SecurityRig = {
    database,
    admin: moduleRef.get(DatabaseAdminService),
    health: moduleRef.get(DatabaseHealthIndicator),
    registry,
    connections: database.connectionNames(),
    sections: new Map(
      database.connectionNames().map((name) => [
        name,
        database
          .adapter(name)
          .describeCapabilities()
          .sections.map((section) => section.id)
      ])
    )
  }
  return { moduleRef, rig, log, replica, stored, eventNames, pools: [...mockPgState.pools] }
}

/**
 * Lets pool events happen: a connection opens and closes, and an idle one fails with a message that
 * names every secret.
 *
 * @param app - The application.
 */
function stirPools(app: UnitApp): void {
  const [application, admin] = app.pools
  application?.emitConnect()
  admin?.emitConnect()
  application?.emitIdleError(new Error(LEAK))
  admin?.emitRemove()
}

/**
 * Runs the exercise while the clock is faked, advancing it so that a read made to hang ends.
 *
 * @param run - The exercise.
 * @returns Resolves when the exercise is done.
 */
async function withAdvancingClock(run: () => Promise<void>): Promise<void> {
  jest.useFakeTimers()
  try {
    const state = { isDone: false }
    const running = run().finally(() => {
      state.isDone = true
    })
    while (!state.isDone) {
      await jest.advanceTimersByTimeAsync(5000)
    }
    await running
  } finally {
    jest.useRealTimers()
  }
}

/**
 * Describes the findings of a log for a failure message.
 *
 * @param log - The record of a run.
 * @returns One line per finding.
 */
function findingsOf(log: OutputLog): string[] {
  return log
    .findings(UNIT_SENTINELS)
    .map((finding) => `${finding.label} -> ${finding.path} holds ${finding.sentinel}`)
}

describe('the secrets test: success', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  /** The server answers every read, and every read is made twice so the second is a cache hit. */
  it('keeps every sentinel out of every output of a healthy application', async () => {
    // Scenario: §18.3 on the success path, through a result cache that serves the second read.
    const app = await startApp()
    for (const pool of app.pools) {
      scriptSuccess(pool, 60)
    }
    stirPools(app)

    await exercisePublicSurface(
      app.rig,
      app.log,
      { name: 'success', isBypassingCache: false },
      LEAK
    )

    expect(findingsOf(app.log)).toStrictEqual([])
    expect(app.log.detailViolations()).toStrictEqual([])
    expect(app.log.size).toBeGreaterThan(200)
    // Pool events reached the application's hook, each carrying the raw error that names secrets.
    expect(app.eventNames).toContain('idle_error')
    // The server answered: the reads returned data, so the scan looked at real results.
    expect([...app.log.statuses]).toEqual(
      expect.arrayContaining([
        'DatabaseAdminService.getStoreSize: ok',
        'DatabaseAdminService.listDatasets: ok',
        'DatabaseAdminService.listSlowOperations: ok',
        'DatabaseAdminService.getSessionsByState: ok',
        'DatabaseAdminService.getEngineSection: ok',
        'DatabaseHealthIndicator.check: up'
      ])
    )
    await app.moduleRef.close()
  })

  /** The cache holds finished, masked and capped results and no sentinel. */
  it('keeps every sentinel out of every entry of the admin cache', async () => {
    // Scenario: the entries `AdminReadCache.set` was given, key and value, after a full pass.
    const app = await startApp()
    for (const pool of app.pools) {
      scriptSuccess(pool, 60)
    }

    await exercisePublicSurface(
      app.rig,
      app.log,
      { name: 'success', isBypassingCache: false },
      LEAK
    )
    const entries = app.stored.mock.calls as unknown[][]

    expect(entries.length).toBeGreaterThan(10)
    for (const [index, entry] of entries.entries()) {
      app.log.keep(`cache entry ${String(index)}`, entry)
    }
    expect(findingsOf(app.log)).toStrictEqual([])
    await app.moduleRef.close()
  })

  /** Every public method of the four classes is called by the exercise. */
  it('calls every public method of every service', async () => {
    // Scenario: a method added to a public class needs a line in the exercise, or this fails.
    const app = await startApp()
    for (const pool of app.pools) {
      scriptSuccess(pool, 60)
    }
    await exercisePublicSurface(
      app.rig,
      app.log,
      { name: 'success', isBypassingCache: false },
      LEAK
    )
    for (const hook of [
      'DatabaseAdminService.onApplicationShutdown',
      'DatabasePoolMetrics.onApplicationShutdown'
    ]) {
      app.log.markExercised(hook)
    }
    const expected = [
      ...publicMethodsOf(DatabaseService, 'DatabaseService'),
      ...publicMethodsOf(DatabaseAdminService, 'DatabaseAdminService'),
      ...publicMethodsOf(DatabaseHealthIndicator, 'DatabaseHealthIndicator'),
      ...publicMethodsOf(DatabasePoolMetrics, 'DatabasePoolMetrics')
    ]

    const missing = expected.filter((method) => !app.log.exercised.has(method))

    expect(missing).toStrictEqual([])
    expect(expected.length).toBeGreaterThan(25)
    await app.moduleRef.close()
  })
})

describe('the secrets test: what the admin cache holds', () => {
  /** AC-50 on the double: raw addresses in, masked addresses in the cache; withheld texts as null. */
  it('holds only masked addresses, no withheld text and no text beyond the cap', async () => {
    // Scenario: the by-client rows carry three raw addresses and the ranking carries a clean text,
    // a text that holds the sentinel pattern, two that hold a literal, one past the cap and one the
    // extension did not record.
    const app = await startApp()
    for (const pool of app.pools) {
      scriptSuccess(pool, 4)
    }

    await app.rig.admin.getSessionsByState({ connection: 'default' })
    await app.rig.admin.listSlowOperations({ connection: 'default', limit: 10 })
    const stored = asDouble<[string, { value: unknown }][]>(app.stored.mock.calls)
    const serialised = JSON.stringify(stored)
    const sessions = (
      stored.find(([key]) => key.includes('sessions'))?.[1].value as {
        data: { byClient: { groups: { address: string }[] } | null }
      }
    ).data
    const operations = (
      stored.find(([key]) => key.includes('slow_operations'))?.[1].value as {
        data: { items: { text: string | null; textWithheldReason: string | null }[] }
      }
    ).data

    expect(stored).toHaveLength(2)
    for (const raw of ['198.51.100.7', '203.0.113.42', '2001:db8::1']) {
      expect(serialised).not.toContain(raw)
    }
    expect(sessions.byClient?.groups.map((group) => group.address)).toStrictEqual(
      expect.arrayContaining(['198.51.100.x', '203.0.113.x'])
    )
    expect(operations.items.map((item) => item.textWithheldReason)).toStrictEqual([
      null,
      'sensitive_pattern',
      'possible_literal',
      'possible_literal',
      null,
      'not_recorded'
    ])
    for (const item of operations.items) {
      expect(item.text === null || item.text.length <= TEXT_CAP).toBe(true)
      expect(item.textWithheldReason === null).toBe(item.text !== null)
    }
    const log = new OutputLog()
    log.keep('cache entries', stored)
    expect(findingsOf(log)).toStrictEqual([])
    await app.moduleRef.close()
  })
})

describe('the secrets test: failure', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  /** Each way a read can fail carries a message with every secret in it. */
  it.each(FAILURES)(
    'keeps every sentinel out of every output when the server fails: %s',
    async (kind) => {
      // Scenario: the server error, the statement timeout, the refused connection and the connection
      // nobody answers all name the secrets in the error the driver raises.
      const app = await startApp()
      app.replica.isDown = true
      for (const pool of app.pools) {
        armFailure(pool, kind, LEAK, 80, (error) => app.log.injected.add(error))
      }
      stirPools(app)
      const exercise = (): Promise<void> =>
        exercisePublicSurface(
          app.rig,
          app.log,
          { name: `failure ${kind}`, isBypassingCache: true },
          LEAK
        )

      await (kind === 'hang' ? withAdvancingClock(exercise) : exercise())

      expect(findingsOf(app.log)).toStrictEqual([])
      expect(app.log.detailViolations()).toStrictEqual([])
      // The failure really happened: the library raised the code the kind stands for.
      expect([...app.log.codes]).toEqual(expect.arrayContaining([EXPECTED_CODE[kind]]))
      await app.moduleRef.close()
    }
  )

  /** The pools end and every call is refused. */
  it('keeps every sentinel out of every output after shutdown', async () => {
    // Scenario: `database.not_ready` with reason `closed` from every method that needs a server.
    const app = await startApp()
    await app.moduleRef.close()

    await exercisePublicSurface(app.rig, app.log, { name: 'closed', isBypassingCache: true }, LEAK)

    expect(findingsOf(app.log)).toStrictEqual([])
    expect(app.log.detailViolations()).toStrictEqual([])
  })
})

describe('the secrets test: the providers', () => {
  /** The pool provider hands the native handle out and refuses a connection of another engine. */
  it('resolves the pool and refuses a connection of another engine without a sentinel', async () => {
    // Scenario: the handle is the application's own and carries the credentials by nature; the
    // refusal that names the wrong engine is a library output.
    const app = await startApp()
    const resolved = app.moduleRef.get<unknown>(getPostgresPoolToken('default'))
    const log = new OutputLog()
    resetMockPg()
    const refusal = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [{ name: 'replica', adapter: replicaAdapter({ isDown: false }) }]
        })
      ],
      providers: [providePostgresPool('replica')]
    })
      .compile()
      .catch((error: unknown) => error)

    log.keep('providePostgresPool refusal', refusal)

    expect(resolved).toBe(app.pools[0])
    expect(refusal).toBeInstanceOf(DatabaseException)
    expect((refusal as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(log.findings(UNIT_SENTINELS)).toStrictEqual([])
    await app.moduleRef.close()
  })
})

describe('the secrets test: the sensitive patterns', () => {
  /** An entry refused at boot is named by its position and never repeated. */
  it('refuses a pattern with a control character without echoing it', async () => {
    // Scenario: AC-38: the sentinel pattern plus a control character is refused by option path.
    const refusal = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [{ adapter: replicaAdapter({ isDown: false }) }]
        }),
        BymaxDatabaseAdminModule.forRoot({
          additionalSensitivePatterns: [`${SENTINEL_PATTERN}\u0001`]
        })
      ]
    })
      .compile()
      .catch((error: unknown) => error)

    expect(refusal).toBeInstanceOf(DatabaseException)
    const exception = refusal as DatabaseException
    expect(exception.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(exception.details).toStrictEqual({
      option: 'additionalSensitivePatterns[0]',
      rule: expect.any(String) as string
    })
    const log = new OutputLog()
    log.keep('refusal', exception)
    expect(log.findings([SENTINEL_PATTERN, `${SENTINEL_PATTERN}\u0001`])).toStrictEqual([])
    expect(exception.message).not.toContain(SENTINEL_PATTERN)
  })

  /** A sentinel as a sensitive pattern withholds the text that holds it. */
  it('withholds an operation text that holds the sentinel pattern', async () => {
    // Scenario: the text is a plain identifier, so only the application's pattern can withhold it.
    const app = await startApp()
    for (const pool of app.pools) {
      scriptSuccess(pool, 10)
    }

    const outcome = await app.rig.admin.listSlowOperations({
      connection: 'default',
      limit: 10,
      shouldBypassCache: true
    })

    expect(outcome.status).toBe('ok')
    const items = outcome.status === 'ok' ? outcome.data.items : []
    const held = items.filter((item) => item.textWithheldReason === 'sensitive_pattern')
    expect(held).toHaveLength(1)
    expect(held[0]?.text).toBeNull()
    await app.moduleRef.close()
  })
})
