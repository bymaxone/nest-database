/**
 * The tests of the threat matrix, T11 to T21 (§13.2).
 *
 * Layer: security. Each `describe` is one threat, and its test fails when the mitigation named in
 * `threat-matrix.ts` is taken away; `pnpm check:threats` proves that by removing the mitigation in
 * a temporary copy of the repository. The first group is about what the adapter and the core let
 * out (T11, T12, T13), the second about what the admin service does with what an adapter returns
 * (T14 to T21).
 * Mocks: `pg` is replaced by the double of the driver's pool.
 */
import 'reflect-metadata'

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Test } from '@nestjs/testing'
import { Registry } from '@prometheus-io/client'

import {
  BymaxDatabaseModule,
  DATABASE_ERROR_CODES,
  DATABASE_OUTAGE_REASONS,
  DATABASE_POOL_EVENT_NAMES,
  DatabaseService,
  DEFAULT_DATABASE_CONNECTION,
  MAX_DATABASE_CONNECTIONS
} from '@bymax-one/nest-database'
import { engineSectionKey } from '@bymax-one/nest-database/admin'
import { DatabasePoolMetrics } from '@bymax-one/nest-database/observability'
import { postgresAdapter } from '@bymax-one/nest-database/postgres'
import {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES
} from '@bymax-one/nest-database/shared'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { ADMIN_ACCESS_ROLE } from '../../src/postgres/sql/admin-access.sql'
import { STORE_SIZE } from '../../src/postgres/sql/store-size.sql'
import { createMockPgModule, mockPgState, resetMockPg } from '../support/pg-adapter-helpers'
import { scriptSuccess } from './pg-script'
import {
  dataOfEnvelope,
  scriptSlowOperations,
  startAdapterApp,
  startPostgresApp,
  stopApp
} from './threat-harness'

import type {
  DatabaseAdapterContext,
  DatabaseConnectionOptions,
  IDatabaseAdapter
} from '@bymax-one/nest-database'
import type { DatasetStats, SlowOperation } from '@bymax-one/nest-database/shared'

jest.mock('pg', () => createMockPgModule())

const REPO_ROOT = join(__dirname, '..', '..')

/** What a driver or a server says in a message: nothing of it may reach a response. */
const DRIVER_MESSAGE = 'connect ECONNREFUSED 10.9.8.7:5432 as threat_app, password=hunter2'

/**
 * Reads the code an exception carries.
 *
 * @param error - What a call rejected with.
 * @returns The code, or the string `not a library error`.
 */
function codeOf(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : 'not a library error'
}

describe('T11 A hostile schema name reaches statement text', () => {
  /** A schema the server reports in a shape `quote_ident` cannot produce refuses the read. */
  it('refuses a schema outside the quote_ident shape and sends no statement completed with it', async () => {
    // Arrange
    const schemas = ['public; DROP TABLE users', 'a"b" UNION SELECT 1', 'pg_catalog.pg_authid --']
    const outcomes: string[] = []
    const completed: string[] = []

    // Act
    for (const schema of schemas) {
      const app = await startPostgresApp()
      scriptSlowOperations(app.adminPool, [{ id: '1', text: 'SELECT 1' }], schema)
      outcomes.push(await app.admin.listSlowOperations({ limit: 5 }).then(() => 'resolved', codeOf))
      completed.push(
        ...app.adminPool.board.statements
          .map(({ text }) => text)
          .filter((text) => text.includes(schema) || /DROP|UNION|pg_authid/.test(text))
      )
    }

    // Assert
    expect(outcomes).toStrictEqual(schemas.map(() => DATABASE_ERROR_CODES.ADMIN_READ_FAILED))
    expect(completed).toStrictEqual([])
  })
})

describe('T12 Error messages aid reconnaissance', () => {
  /** An outage carries a reason from the closed set and a connection name, and nothing the driver said. */
  it('builds an outage response from the closed set, without the driver message', async () => {
    // Arrange
    const app = await startPostgresApp()
    const refused = Object.assign(new Error(DRIVER_MESSAGE), { code: 'ECONNREFUSED' })

    // Act
    const exception = app.database.translateOutage(refused)

    // Assert
    expect(exception?.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    const response = JSON.stringify(exception?.getResponse())
    expect(response).not.toMatch(/ECONNREFUSED|10\.9\.8\.7|threat_app|hunter2/)
    expect(exception?.message).not.toMatch(/ECONNREFUSED|10\.9\.8\.7|threat_app|hunter2/)
    expect(Object.keys(exception?.details ?? {}).sort()).toStrictEqual(['connection', 'reason'])
    expect(DATABASE_OUTAGE_REASONS).toContain(exception?.details?.reason)
    expect(exception?.cause).toBe(refused)
  })

  /** A refused login names the user and the database in the driver's message; only `cause` keeps it. */
  it.each([
    ['28P01', 'authentication_failed'],
    ['28000', 'authentication_failed'],
    ['3D000', 'store_not_found']
  ])(
    'translates %s into %s without the user or database name outside cause',
    async (code, reason) => {
      // Arrange
      const message = `password authentication failed for user "role_x7" (database "db_y9", 10.9.8.7)`
      const refusal = Object.assign(new Error(message), { code })
      const events: unknown[] = []
      const moduleRef = await Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [
              {
                adapter: postgresAdapter({
                  host: 'threat-db.invalid',
                  user: 'role_x7',
                  password: 'threat-password',
                  database: 'db_y9'
                })
              }
            ],
            events: { onEvent: (event, data): number => events.push({ event, ...data }) }
          })
        ]
      }).compile()
      await moduleRef.init()
      const database = moduleRef.get(DatabaseService)

      // Act
      const exception = database.translateOutage(refusal)
      const unavailable = events.filter(
        (entry) => (entry as { event: string }).event === 'unavailable'
      )
      await moduleRef.close()

      // Assert
      expect(exception?.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
      expect(exception?.details).toStrictEqual({ connection: 'default', reason })
      const visible = JSON.stringify([
        exception?.getResponse(),
        exception?.message,
        exception?.details
      ])
      expect(visible).not.toMatch(/role_x7|db_y9|10\.9\.8\.7|threat-password/)
      expect(exception?.cause).toBe(refusal)
      expect(unavailable).toHaveLength(1)
      const { error, ...withoutRawError } = unavailable[0] as Record<string, unknown>
      expect(error).toBe(refusal)
      expect(JSON.stringify(withoutRawError)).not.toMatch(
        /role_x7|db_y9|10\.9\.8\.7|threat-password/
      )
    }
  )

  /** A statement the server refuses becomes a read failure whose response says only that. */
  it('answers a refused statement with a response that names no server message', async () => {
    // Arrange
    const app = await startPostgresApp()
    const refusal = Object.assign(new Error(DRIVER_MESSAGE), { code: '42P01' })
    app.adminPool.scriptStatement(STORE_SIZE, { error: refusal })

    // Act
    const error: unknown = await app.admin.getStoreSize().then(
      () => undefined,
      (rejection: unknown) => rejection
    )

    // Assert
    expect(codeOf(error)).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    const { message, response } = error as { message: string; response: unknown }
    expect(`${message} ${JSON.stringify(response)}`).not.toMatch(/ECONNREFUSED|10\.9\.8\.7|hunter2/)
    expect((error as { cause?: unknown }).cause).toBe(refusal)
  })
})

describe('T13 Metric cardinality explosion', () => {
  /** @returns Eight fake connections, the most the core accepts. */
  const fakes = (count: number): IDatabaseAdapter[] =>
    Array.from({ length: count }, () => createFakeAdapter())

  /** A ninth connection and a bad name are refused; the labels of eight connections are closed sets. */
  it('refuses a ninth connection and an invalid name, and scrapes only closed label sets', async () => {
    // Arrange
    const registry = new Registry()
    const app = await startAdapterApp(fakes(MAX_DATABASE_CONNECTIONS), {}, [DatabasePoolMetrics])
    app.moduleRef.get(DatabasePoolMetrics).registerMetrics(registry)
    const connections: DatabaseConnectionOptions[] = [...fakes(MAX_DATABASE_CONNECTIONS + 1)].map(
      (adapter, index) => ({ name: `store_${String(index)}`, adapter })
    )

    // Act
    const ninth = await Promise.resolve()
      .then(() => BymaxDatabaseModule.forRoot({ connections }))
      .then(
        () => 'accepted',
        (error: unknown) => codeOf(error)
      )
    const badName = await Promise.resolve()
      .then(() =>
        BymaxDatabaseModule.forRoot({
          connections: [{ name: 'a"b{c}', adapter: createFakeAdapter() }]
        })
      )
      .then(
        () => 'accepted',
        (error: unknown) => codeOf(error)
      )
    const scrape = await registry.metrics()

    // Assert
    expect(ninth).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(badName).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    const names = app.database.connectionNames()
    const closed: Readonly<Record<string, readonly string[]>> = {
      connection: names,
      engine: ['fake'],
      pool: ['application', 'admin'],
      state: ['in_use', 'idle'],
      event: DATABASE_POOL_EVENT_NAMES,
      read: DATABASE_ADMIN_READ_NAMES,
      outcome: [...DATABASE_ADMIN_READ_OUTCOMES, ...DATABASE_ACQUIRE_OUTCOMES],
      // The buckets of the acquisition histogram, which the scrape writes as a label.
      le: [
        '0.001',
        '0.005',
        '0.01',
        '0.025',
        '0.05',
        '0.1',
        '0.25',
        '0.5',
        '1',
        '2.5',
        '5',
        '10',
        '+Inf'
      ]
    }
    const stray: string[] = []
    let samples = 0
    for (const [, labels] of scrape.matchAll(/^\w+\{([^}]*)\}/gm)) {
      for (const [, name, value] of String(labels).matchAll(/(\w+)="([^"]*)"/g)) {
        samples += 1
        if (!(closed[String(name)] ?? []).includes(String(value))) {
          stray.push(`${String(name)}=${String(value)}`)
        }
      }
    }
    expect(names).toHaveLength(MAX_DATABASE_CONNECTIONS)
    expect(samples).toBeGreaterThan(100)
    expect(stray).toStrictEqual([])
    await stopApp(app)
  })
})

describe('T14 A tenant sees platform-wide statistics', () => {
  /** The class says the surface is operator-only, the README says so, and no parameter narrows by tenant. */
  it('documents the surface as operator-only and accepts no tenant parameter', async () => {
    // Arrange
    const source = readFileSync(
      join(REPO_ROOT, 'src', 'admin', 'services', 'database-admin.service.ts'),
      'utf8'
    )
    const readme = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8')
    const classDoc =
      /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*@Injectable\(\)\s*export class DatabaseAdminService/.exec(
        source
      )?.[1]
    const app = await startAdapterApp([createFakeAdapter()])

    // Act
    const refusals = await Promise.all(
      [
        app.admin.getStoreSize({ tenant: 'acme' } as never),
        app.admin.listDatasets({ tenantId: 'acme' } as never),
        app.admin.getSessionsByState({ tenant: 'acme' } as never),
        app.admin.listSlowOperations({ tenantId: 'acme' } as never)
      ].map((call) => call.then(() => 'resolved', codeOf))
    )

    // Assert
    expect(classDoc).toMatch(/operator-only/)
    expect(classDoc).toMatch(/tenant/)
    expect(readme).toMatch(/### The admin surface is operator-only/)
    expect(readme).toMatch(/No parameter narrows a read to a\s+tenant/)
    expect(new Set(refusals)).toStrictEqual(new Set([DATABASE_ERROR_CODES.INVALID_QUERY]))
  })
})

/**
 * Builds the datasets a third-party adapter returns.
 *
 * @param count - How many.
 * @returns The datasets.
 */
function datasets(count: number): DatasetStats[] {
  return Array.from({ length: count }, (_, index) => ({
    namespace: 'public',
    name: `table_${String(index)}`,
    kind: 'table',
    totalBytes: 1000 - index,
    dataBytes: 600,
    indexBytes: 400,
    recordEstimate: 10
  }))
}

/**
 * Builds the operations a third-party adapter returns, among them an over-long text and a sensitive
 * one.
 *
 * @param count - How many.
 * @param cap - The text cap the application configured.
 * @returns The operations.
 */
function operations(count: number, cap: number): SlowOperation[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(index),
    text:
      index === 0
        ? 'x'.repeat(cap + 500)
        : index === 1
          ? 'SELECT ledger_secret_marker FROM accounts'
          : 'SELECT 1 FROM orders',
    isTextTruncated: false,
    textWithheldReason: null,
    calls: 5,
    totalTimeMs: 10,
    meanTimeMs: 2,
    records: 5,
    target: null
  }))
}

/**
 * Wraps an adapter whose reads ignore every bound the core asked for.
 *
 * @param cap - The text cap the application configured.
 * @returns An adapter that returns five rows more than the limit, with raw addresses and texts.
 */
function unboundedAdapter(cap: number): IDatabaseAdapter {
  const fake = createFakeAdapter()
  const reader = fake.admin()
  return {
    ...fake,
    admin: () => ({
      ...reader,
      readDatasets: (params) =>
        Promise.resolve({
          status: 'ok',
          data: { items: datasets(params.limit + 5), isScanTruncated: false }
        }),
      readSessions: () =>
        Promise.resolve({
          status: 'ok',
          data: {
            total: 3,
            limit: 100,
            byState: [{ state: 'active', count: 3 }],
            waitingOnLock: 0,
            byClient: [
              { address: '192.0.2.77', count: 2 },
              { address: '2001:db8:aaaa:bbbb::5', count: 1 }
            ]
          }
        }),
      readSlowOperations: (params) =>
        Promise.resolve({
          status: 'ok',
          data: {
            items: operations(params.limit + 5, cap),
            since: null,
            evictions: null,
            hasHiddenOperations: false
          }
        })
    })
  }
}

describe('T15 A third-party adapter breaks a guarantee', () => {
  /** The core bounds, caps, masks and withholds whatever an adapter hands it. */
  it('bounds, caps, masks and withholds what an adapter returns beyond its contract', async () => {
    // Arrange
    const cap = 100
    const app = await startAdapterApp([unboundedAdapter(cap)], {
      statementTextMaxLength: cap,
      additionalSensitivePatterns: ['ledger_secret_marker']
    })

    // Act
    const listed = dataOfEnvelope(await app.admin.listDatasets({ limit: 3 }))
    const sessions = dataOfEnvelope(await app.admin.getSessionsByState())
    const slow = dataOfEnvelope(await app.admin.listSlowOperations({ limit: 4 }))

    // Assert
    expect(listed.items).toHaveLength(3)
    expect(listed.isTruncated).toBe(true)
    expect(slow.items).toHaveLength(4)
    expect(slow.isTruncated).toBe(true)
    expect(slow.items[0]?.text).toHaveLength(cap)
    expect(slow.items[0]?.isTextTruncated).toBe(true)
    expect(slow.items[1]).toMatchObject({ text: null, textWithheldReason: 'sensitive_pattern' })
    expect(sessions.byClient?.groups.map(({ address }) => address)).toStrictEqual([
      '192.0.2.x',
      '2001:db8:aaaa:x'
    ])
    expect(JSON.stringify([listed, sessions, slow])).not.toMatch(/192\.0\.2\.77|bbbb|ledger_secret/)
  })
})

describe('T16 The cache serves a result to someone who should not see it', () => {
  /** What the cache keeps is what the caller was given: masked addresses and withheld texts. */
  it('stores only masked addresses and withheld texts', async () => {
    // Arrange
    const app = await startPostgresApp({ additionalSensitivePatterns: ['ledger_secret_marker'] })
    scriptSlowOperations(app.adminPool, [
      { id: '1', text: 'SELECT ledger_secret_marker FROM accounts' },
      { id: '2', text: "SELECT * FROM users WHERE email = 'ada@example.com'" },
      { id: '3', text: 'SELECT id FROM orders WHERE id = $1' }
    ])
    scriptSuccess(app.adminPool, 3)

    // Act
    await app.admin.getSessionsByState()
    await app.admin.listSlowOperations({ limit: 5 })

    // Assert
    const entries = app.stored.mock.calls.map(
      ([key, entry]) =>
        [
          JSON.parse(String(key)) as readonly string[],
          JSON.stringify((entry as { value: unknown }).value)
        ] as const
    )
    expect(entries.map(([key]) => key[1])).toStrictEqual(['sessions', 'slow_operations'])
    const [sessions, slow] = entries.map(([, value]) => value)
    expect(sessions).toContain('198.51.100.x')
    expect(sessions).not.toMatch(/198\.51\.100\.7|203\.0\.113\.42|2001:db8::1/)
    expect(slow).toContain('SELECT id FROM orders WHERE id = $1')
    expect(slow).not.toMatch(/ledger_secret_marker|ada@example\.com/)
    expect(slow).toContain('sensitive_pattern')
    expect(slow).toContain('possible_literal')
  })
})

describe('T17 A stale result hides an incident', () => {
  /** A read that failed is not remembered: the next identical read goes to the adapter. */
  it('does not store a rejection and reaches the adapter again', async () => {
    // Arrange
    const app = await startPostgresApp()
    app.adminPool.scriptStatement(STORE_SIZE, { error: new Error('server went away') })
    scriptSuccess(app.adminPool, 3)

    // Act
    const first = await app.admin.getStoreSize().then(() => 'resolved', codeOf)
    const second = await app.admin.getStoreSize()
    const third = await app.admin.getStoreSize()
    const bypassed = await app.admin.getStoreSize({ shouldBypassCache: true })

    // Assert
    expect(first).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect([second.status, second.isCached]).toStrictEqual(['ok', false])
    expect([third.isCached, bypassed.isCached]).toStrictEqual([true, false])
    expect(typeof second.readAt).toBe('string')
    const sent = app.adminPool.board.statements.filter(({ text }) => text === STORE_SIZE)
    expect(sent).toHaveLength(3)
    expect(app.stored.mock.calls).toHaveLength(2)
  })

  /** The lifetime is at most a minute and five seconds by default. */
  it('refuses a cache lifetime above a minute and defaults to five seconds', async () => {
    // Arrange
    const app = await startAdapterApp([createFakeAdapter()])

    // Act
    const tooLong = await startAdapterApp([createFakeAdapter()], { cacheTtlMs: 60_001 }).then(
      () => 'accepted',
      codeOf
    )
    const config = await app.admin.describeConfig()

    // Assert
    expect(tooLong).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(config.bounds.cacheTtlMs).toBe(5000)
  })
})

describe('T18 An application-supplied pattern becomes an injection or a denial of service', () => {
  /** A pattern is a literal substring: metacharacters match themselves, nothing is compiled or sent. */
  it('matches patterns literally, sends none to the server and refuses a 51st', async () => {
    // Arrange
    const patterns = ['a.c', '(unbalanced', 'select.*from', '[xy']
    const app = await startPostgresApp({ additionalSensitivePatterns: patterns })
    scriptSlowOperations(app.adminPool, [
      { id: '1', text: 'SELECT abc FROM t WHERE x = $1' },
      { id: '2', text: 'SELECT a.c FROM t WHERE x = $1' },
      { id: '3', text: 'SELECT id FROM t WHERE x = $1' },
      { id: '4', text: 'SELECT (unbalanced FROM t WHERE x = $1' },
      { id: '5', text: 'SELECT y FROM [xy WHERE x = $1' }
    ])
    const fiftyOne = Array.from({ length: 51 }, (_, index) => `pattern_${String(index)}`)

    // Act
    const { items } = dataOfEnvelope(await app.admin.listSlowOperations({ limit: 5 }))
    const refused = await startPostgresApp({ additionalSensitivePatterns: fiftyOne }).then(
      () => 'accepted',
      codeOf
    )

    // Assert
    expect(items.map(({ id, textWithheldReason }) => [id, textWithheldReason])).toStrictEqual([
      ['1', null],
      ['2', 'sensitive_pattern'],
      ['3', null],
      ['4', 'sensitive_pattern'],
      ['5', 'sensitive_pattern']
    ])
    const sent = JSON.stringify(app.adminPool.board.statements)
    expect(patterns.filter((pattern) => sent.includes(pattern))).toStrictEqual([])
    expect(refused).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
  })
})

describe('T19 The monitoring role is over-privileged and nobody notices', () => {
  /** A role that is a superuser is reported as one, with the ability to write. */
  it('reports a superuser admin role from the server catalogs', async () => {
    // Arrange
    const app = await startPostgresApp()
    const superuser = {
      rows: [
        {
          is_superuser: true,
          can_create_role: true,
          can_create_database: true,
          can_write_all_data: true,
          can_write_server_files: false,
          can_create_in_database: true
        }
      ]
    }
    app.adminPool.scriptStatement(ADMIN_ACCESS_ROLE, superuser)
    app.adminPool.scriptStatement(ADMIN_ACCESS_ROLE, superuser)
    scriptSuccess(app.adminPool, 2)
    const harmless = await startPostgresApp()
    scriptSuccess(harmless.adminPool, 2)

    // Act
    const config = await app.admin.describeConfig({ shouldBypassCache: true })
    const monitoring = await harmless.admin.describeConfig({ shouldBypassCache: true })
    const section = dataOfEnvelope(
      await app.admin.getEngineSection(engineSectionKey('postgres.server'))
    )

    // Assert
    expect(config.adminAccess).toStrictEqual({ isSuperuser: true, canWrite: true })
    expect(monitoring.adminAccess).toStrictEqual({ isSuperuser: false, canWrite: false })
    expect(JSON.stringify(section)).toContain('"adminRole":{"isSuperuser":true')
    expect(DEFAULT_DATABASE_CONNECTION).toBe(config.connection)
  })
})

describe('T20 A read runs past its deadline on the server and nobody notices', () => {
  /** An aborted PostgreSQL read whose cancel cannot be sent reaches the hook and the scrape. */
  it('reports a cancel that was not sent with its reason only, in the hook and in the scrape', async () => {
    // Arrange: the double's connection cannot send a cancel, so sending fails and the reason is `failed`.
    resetMockPg()
    const adapter = postgresAdapter({
      host: 'threat-db.invalid',
      port: 5432,
      user: 'threat_app',
      password: 'threat-password',
      database: 'threat_db'
    })
    const events: { event: string; data: Record<string, unknown> }[] = []
    const registry = new Registry()
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [{ adapter }],
          events: { onEvent: (event, data): number => events.push({ event, data: { ...data } }) }
        })
      ],
      providers: [DatabasePoolMetrics]
    }).compile()
    await moduleRef.init()
    moduleRef.get(DatabasePoolMetrics).registerMetrics(registry)
    const adminPool = mockPgState.pools[1]
    const client = adminPool?.createClient()
    if (adminPool === undefined || client === undefined) {
      throw new Error('The adapter did not build an admin pool.')
    }
    Object.assign(client, { query: () => new Promise<never>(() => undefined) })
    adminPool.queueConnect({ kind: 'client', client })
    const controller = new AbortController()

    // Act: the caller leaves while the statement runs.
    const read = adapter
      .admin()
      .readStoreSize({ timeoutMs: 60_000, signal: controller.signal })
      .catch((error: unknown) => error)
    await new Promise<void>((resolve) => setImmediate(resolve))
    controller.abort(new Error('caller left'))
    await read
    const scrape = await registry.metrics()
    await moduleRef.close()

    // Assert
    const reported = events.filter(({ event }) => event === 'cancel_not_sent')
    expect(reported).toStrictEqual([
      {
        event: 'cancel_not_sent',
        data: { connection: 'default', engine: 'postgres', pool: 'admin', reason: 'failed' }
      }
    ])
    expect(JSON.stringify(reported)).not.toMatch(/threat-db|threat_app|threat-password/)
    expect(scrape).toMatch(/pool="admin",event="cancel_not_sent"\} 1\n/)
  })

  /** The event carries the closed-set reason and nothing the adapter handed over beside it. */
  it('drops everything an adapter hands over with a cancel_not_sent but its reason', async () => {
    // Arrange
    let observer: DatabaseAdapterContext['observer'] | undefined
    const events: { event: string; data: Record<string, unknown> }[] = []
    const registry = new Registry()
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [
            {
              adapter: createFakeAdapter({
                onOpen: (context): void => {
                  observer = context.observer
                }
              })
            }
          ],
          events: { onEvent: (event, data): number => events.push({ event, data: { ...data } }) }
        })
      ],
      providers: [DatabasePoolMetrics]
    }).compile()
    await moduleRef.init()
    moduleRef.get(DatabasePoolMetrics).registerMetrics(registry)
    const leak = new Error('connect ECONNREFUSED 10.9.8.7:5432 as threat_app, password=hunter2')

    // Act
    observer?.event({
      pool: 'admin',
      event: 'cancel_not_sent',
      reason: 'failed',
      error: leak,
      host: '10.9.8.7'
    } as never)
    const scrape = await registry.metrics()
    await moduleRef.close()

    // Assert
    const reported = events.filter(({ event }) => event === 'cancel_not_sent')
    expect(reported).toStrictEqual([
      {
        event: 'cancel_not_sent',
        data: { connection: 'default', engine: 'fake', pool: 'admin', reason: 'failed' }
      }
    ])
    expect(JSON.stringify(reported)).not.toMatch(/ECONNREFUSED|10\.9\.8\.7|threat_app|hunter2/)
    expect(scrape).toMatch(/event="cancel_not_sent"[^\n]* 1\n/)
    expect(scrape).not.toMatch(/ECONNREFUSED|10\.9\.8\.7|threat_app|hunter2|failed/)
  })
})

describe('T21 A statement that names a role reaches the response', () => {
  /**
   * A statement that names a role is withheld whether or not it holds a constant. Two checks do it,
   * the query allow-list and, behind it, the role check; every statement below fails the first, so
   * the matrix removes both together, and `postgres-text-check.spec.ts` judges the role check alone.
   */
  it('withholds a role-naming statement and keeps a query', async () => {
    // Arrange
    const app = await startPostgresApp()
    scriptSlowOperations(app.adminPool, [
      { id: '1', text: 'GRANT SELECT ON orders TO app_reader' },
      { id: '2', text: 'SET ROLE app_admin' },
      { id: '3', text: 'SELECT id FROM orders WHERE id = $1' }
    ])

    // Act
    const data = dataOfEnvelope(await app.admin.listSlowOperations({ limit: 5 }))

    // Assert
    expect(
      data.items.map(({ id, text, textWithheldReason }) => [id, text, textWithheldReason])
    ).toStrictEqual([
      ['1', null, 'sensitive_pattern'],
      ['2', null, 'sensitive_pattern'],
      ['3', 'SELECT id FROM orders WHERE id = $1', null]
    ])
    expect(JSON.stringify(data)).not.toMatch(/app_reader|app_admin/)
  })
})
