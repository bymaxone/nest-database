/**
 * The tests of the threat matrix, T1 to T10 (§13.2).
 *
 * Layer: security. Each `describe` is one threat, and its test fails when the mitigation named in
 * `threat-matrix.ts` is taken away; `pnpm check:threats` proves that by removing the mitigation in
 * a temporary copy of the repository. T3 is the secrets test, which lives in `secrets.spec.ts`.
 * Mocks: `pg` is replaced by the double of the driver's pool; time is faked only where a read is
 * made to outlast its deadline.
 */
import 'reflect-metadata'

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { DATABASE_ERROR_CODES } from '@bymax-one/nest-database'
import * as core from '@bymax-one/nest-database'
import * as admin from '@bymax-one/nest-database/admin'
import { engineSectionKey } from '@bymax-one/nest-database/admin'
import * as observability from '@bymax-one/nest-database/observability'
import * as postgres from '@bymax-one/nest-database/postgres'
import * as shared from '@bymax-one/nest-database/shared'
import * as testing from '@bymax-one/nest-database/testing'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { checkStatement } from '../../scripts/check-admin-readonly.mjs'
import { ENVELOPE_DEADLINE_GRACE_MS, runInReadEnvelope } from '../../src/postgres/read-envelope'
import { PoolDouble } from '../doubles/pg.double'
import { asPool } from '../support/casts'
import { createMockPgModule } from '../support/pg-adapter-helpers'
import { scriptSuccess } from './pg-script'
import { RAW_STATEMENTS, SENDABLE_STATEMENTS } from './sql-constants'
import {
  dataOfEnvelope,
  runAdminPass,
  scriptSlowOperations,
  startAdapterApp,
  startPostgresApp
} from './threat-harness'

import type { PostgresThreatApp } from './threat-harness'
import type { DatasetListParams } from '@bymax-one/nest-database/admin'

jest.mock('pg', () => createMockPgModule())

/** The members of a parameter object a caller gives. */
type Params = Record<string, unknown>

/** A call of the admin service with parameters a caller built. */
type Call = (extra: Params) => Promise<unknown>

const REPO_ROOT = join(__dirname, '..', '..')

/** The hostile strings a caller of the admin reads may try. */
const HOSTILE = Object.freeze([
  "total_bytes'; DROP TABLE users; --",
  '5; DELETE FROM users',
  "x' OR '1'='1"
])

/**
 * Scripts the answers a dashboard pass needs on an application.
 *
 * @param app - The application over the `pg` double.
 */
function scriptPass(app: PostgresThreatApp): void {
  scriptSuccess(app.adminPool, 12)
  scriptSuccess(app.application, 2)
}

describe('T1 SQL injection through an admin parameter', () => {
  /** A full pass and a set of hostile calls: every statement sent is a constant of `src/postgres/sql/`. */
  it('sends only statement constants and carries every caller value as a bind value', async () => {
    // Arrange
    const app = await startPostgresApp()
    scriptPass(app)
    await runAdminPass(app)

    // Act
    const refusals = await Promise.allSettled([
      app.admin.listDatasets({ sortBy: HOSTILE[0] } as unknown as DatasetListParams),
      app.admin.listDatasets({ limit: HOSTILE[1] } as unknown as DatasetListParams),
      app.admin.listSlowOperations({ sortBy: HOSTILE[2] } as never),
      app.admin.listSlowOperations({ minCalls: HOSTILE[1] } as never),
      app.admin.getStoreSize({ connection: HOSTILE[2] ?? '' })
    ])

    // Assert
    const codes = refusals.map((refusal) =>
      refusal.status === 'rejected' ? (refusal.reason as { code: string }).code : 'resolved'
    )
    expect(codes).toStrictEqual([
      DATABASE_ERROR_CODES.INVALID_QUERY,
      DATABASE_ERROR_CODES.INVALID_QUERY,
      DATABASE_ERROR_CODES.INVALID_QUERY,
      DATABASE_ERROR_CODES.INVALID_QUERY,
      DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND
    ])
    const sent = app.adminPool.board.statements
    expect(sent.length).toBeGreaterThan(30)
    expect(
      sent.filter(({ text }) => !SENDABLE_STATEMENTS.has(text)).map(({ text }) => text)
    ).toStrictEqual([])
    const valuesSent = sent.flatMap(({ values }) => values ?? [])
    expect(
      valuesSent.every((value) => typeof value === 'number' || /^\d+$/.test(String(value)))
    ).toBe(true)
    for (const hostile of HOSTILE) {
      expect(JSON.stringify(sent)).not.toContain(hostile)
    }
    // A limit of five is bound as six, the extra row that tells the service the list was cut.
    const ranking = sent.find(
      ({ text }) =>
        text === RAW_STATEMENTS.find((t) => t.includes('pg_total_relation_size(s.relid) DESC'))
    )
    expect(ranking?.values).toStrictEqual([6])
  })
})

describe('T2 A caller runs arbitrary SQL', () => {
  /** Every read that takes a parameter object refuses a member that could carry SQL. */
  it('refuses an unknown property on every parameter object with database.invalid_query', async () => {
    // Arrange
    const app = await startAdapterApp([createFakeAdapter()])
    const members = ['where', 'sql', 'query', 'command', 'filter', 'table', 'connectionString']
    const calls: readonly Call[] = [
      (extra: Params): Promise<unknown> => app.admin.getStoreSize(extra),
      (extra: Params): Promise<unknown> => app.admin.listDatasets({ limit: 5, ...extra }),
      (extra: Params): Promise<unknown> => app.admin.getSessionsByState(extra),
      (extra: Params): Promise<unknown> => app.admin.listSlowOperations({ limit: 5, ...extra }),
      (extra: Params): Promise<unknown> =>
        app.admin.getEngineSection(engineSectionKey('any.section'), extra),
      (extra: Params): Promise<unknown> => app.admin.describeConfig(extra)
    ]

    // Act
    const codes: string[] = []
    for (const call of calls) {
      for (const member of members) {
        codes.push(
          await call({ [member]: '1=1' }).then(
            () => 'resolved',
            (error: unknown) => (error as { code: string }).code
          )
        )
      }
    }

    // Assert
    expect(new Set(codes)).toStrictEqual(new Set([DATABASE_ERROR_CODES.INVALID_QUERY]))
    expect(codes).toHaveLength(calls.length * members.length)
  })
})

describe('T4 Statement text leaks literal values', () => {
  /** An operation text with an inline constant is withheld by the adapter, with its figures kept. */
  it('returns an inline-constant operation with text null and possible_literal', async () => {
    // Arrange
    const app = await startPostgresApp()
    scriptSlowOperations(app.adminPool, [
      { id: '1', text: 'SELECT id FROM orders WHERE id = $1' },
      { id: '2', text: "SELECT * FROM users WHERE email = 'ada@example.com'" },
      { id: '3', text: 'SELECT 1 FROM orders WHERE total > 42' }
    ])

    // Act
    const data = dataOfEnvelope(await app.admin.listSlowOperations({ limit: 5 }))

    // Assert
    expect(
      data.items.map(({ id, text, textWithheldReason }) => [id, text, textWithheldReason])
    ).toStrictEqual([
      ['1', 'SELECT id FROM orders WHERE id = $1', null],
      ['2', null, 'possible_literal'],
      ['3', null, 'possible_literal']
    ])
    expect(data.items[1]?.calls).toBe(10)
  })

  /** The text of a running session is never selected, only counts. */
  it('selects no statement text from pg_stat_activity', () => {
    // Arrange
    const sessionStatements = RAW_STATEMENTS.filter((text) => text.includes('pg_stat_activity'))

    // Assert
    expect(sessionStatements.length).toBeGreaterThan(1)
    expect(sessionStatements.filter((text) => /\bquery\b/i.test(text))).toStrictEqual([])
  })
})

describe('T5 The dashboard starves the application of connections', () => {
  /** With the application pool held, every read still resolves, on the admin pool alone. */
  it('serves every read from the admin pool while the application pool is exhausted', async () => {
    // Arrange
    const app = await startPostgresApp()
    scriptPass(app)
    const connectsBefore = app.application.connectCalls
    const statementsBefore = app.application.board.statements.length
    app.application.setCounts({ total: 10, idle: 0, waiting: 25 })
    for (let held = 0; held < 20; held += 1) {
      app.application.queueConnect({ kind: 'error', error: new Error('pool exhausted') })
    }

    // Act
    const envelopes = [
      await app.admin.getStoreSize(),
      await app.admin.listDatasets(),
      await app.admin.getSessionsByState(),
      await app.admin.listSlowOperations()
    ]

    // Assert
    expect(envelopes.map(({ status }) => status)).toStrictEqual(['ok', 'ok', 'ok', 'ok'])
    expect(app.application.connectCalls).toBe(connectsBefore)
    expect(app.application.board.statements).toHaveLength(statementsBefore)
    expect(app.adminPool.board.statements.length).toBeGreaterThan(0)
  })
})

describe('T6 A slow statistics read holds a connection or loads the server', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  /** A read that outlives its client deadline is abandoned and its connection destroyed. */
  it('releases the connection with the destroy flag past the client deadline', async () => {
    // Arrange
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] })
    const double = new PoolDouble()
    const pending = Promise.withResolvers<null>()
    const timeoutMs = 30_000
    const outcome = runInReadEnvelope(
      asPool(double),
      { timeoutMs, signal: new AbortController().signal },
      () => pending.promise
    ).then(
      () => 'resolved',
      (error: unknown) => (error as { code: string }).code
    )

    // Act
    await jest.advanceTimersByTimeAsync(timeoutMs + ENVELOPE_DEADLINE_GRACE_MS)

    // Assert
    expect(await outcome).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
    expect(double.board.releases).toStrictEqual([{ isDestroyed: true }])
    pending.resolve(null)
  })
})

describe('T7 The admin surface is used to change the database', () => {
  /** Every read opens a read-only transaction first and ends it, and the build gate reads none as a write. */
  it('begins every read as BEGIN TRANSACTION READ ONLY and passes the read-only gate', async () => {
    // Arrange
    const app = await startPostgresApp()
    scriptPass(app)
    await runAdminPass(app)
    const texts = app.adminPool.board.statements.map(({ text }) => text)

    // Act: the gate's check runs on the statements the modules export, read from the loaded
    // modules, so that the specs stay valid in the mutation runner, which instruments the sources.
    const violations = RAW_STATEMENTS.flatMap((text) => checkStatement(text))

    // Assert
    const begins = texts.filter((text) => text === 'BEGIN TRANSACTION READ ONLY').length
    expect(begins).toBeGreaterThan(10)
    expect(texts.filter((text) => text === 'COMMIT')).toHaveLength(begins)
    expect(
      texts.filter((text) => /^BEGIN\b/i.test(text) && text !== 'BEGIN TRANSACTION READ ONLY')
    ).toStrictEqual([])
    expect(violations).toStrictEqual([])
    expect(RAW_STATEMENTS.length).toBeGreaterThan(15)
    expect(checkStatement('INSERT INTO accounts VALUES (1)')).not.toStrictEqual([])
    expect(
      checkStatement('WITH moved AS (DELETE FROM accounts RETURNING 1) SELECT 1')
    ).not.toStrictEqual([])
    expect(checkStatement('SELECT pg_terminate_backend(1)')).not.toStrictEqual([])
  })
})

describe('T8 The admin role reads application data', () => {
  /** The relations of every statement are the server's catalogs and the extension's views. */
  it('names only pg_catalog relations and the extension views in every statement', () => {
    // Arrange
    const relations = RAW_STATEMENTS.flatMap((raw) => {
      const text = raw.replaceAll('WITH RECURSIVE', 'WITH')
      const common = [
        ...text.matchAll(/(?:\bWITH|,)\s+(\w+)\s+AS\s+\(/gi),
        ...text.matchAll(/(?:\bWITH|,)\s+(\w+)\s+AS\s+MATERIALIZED\s+\(/gi)
      ].map(([, name]) => String(name))
      return [...text.matchAll(/\b(?:FROM|JOIN)\s+([A-Za-z_{][\w.{}$]*)/gi)]
        .map(([, name]) => String(name))
        .filter((name) => !common.includes(name))
    })

    // Assert
    const allowed = /^(pg_catalog\.\w+|\{schema\}\.pg_stat_statements(_info)?)$/
    expect(relations.length).toBeGreaterThan(15)
    expect(relations.filter((relation) => !allowed.test(relation))).toStrictEqual([])
  })
})

describe('T9 Client addresses of end users or of infrastructure are disclosed', () => {
  /** A sessions read returns masked addresses only, and `clientLimit: 0` never asks for them. */
  it('masks every address and reads none when clientLimit is zero', async () => {
    // Arrange
    const masked = await startPostgresApp()
    scriptSuccess(masked.adminPool, 2)
    const unmasked = await startPostgresApp({ clientLimit: 0 })
    scriptSuccess(unmasked.adminPool, 2)

    // Act
    const withClients = await masked.admin.getSessionsByState()
    const withoutClients = await unmasked.admin.getSessionsByState()

    // Assert
    const addresses =
      withClients.status === 'ok'
        ? withClients.data.byClient?.groups.map(({ address }) => address)
        : []
    expect(addresses).toStrictEqual(['198.51.100.x', '203.0.113.x', '2001:db8:0:x'])
    expect(JSON.stringify(withClients)).not.toMatch(/198\.51\.100\.7|203\.0\.113\.42|2001:db8::1/)
    expect(withoutClients.status === 'ok' ? withoutClients.data.byClient : 'missing').toBeNull()
    const asked = unmasked.adminPool.board.statements.map(({ text }) => text)
    expect(asked.some((text) => text.includes('host(a.client_addr)'))).toBe(false)
  })
})

describe('T10 An unauthenticated caller reaches the reads', () => {
  /** The library ships no route: no export is a controller, no handler is a route, no module mounts one. */
  it('exports no controller or route handler and says it does not authenticate', () => {
    // Arrange
    const entries = { core, admin, observability, postgres, shared, testing }
    const routeKeys = ['__controller__', 'path', 'method', 'host']
    const routed: string[] = []

    // Act
    for (const [entry, exported] of Object.entries(entries)) {
      for (const [name, value] of Object.entries(exported)) {
        if (typeof value !== 'function') {
          continue
        }
        const prototype = (value as { prototype?: object }).prototype ?? {}
        const handlers = Object.getOwnPropertyNames(prototype)
          .map((member) => (prototype as Record<string, unknown>)[member])
          .filter((member): member is object => typeof member === 'function')
        for (const holder of [value as object, ...handlers]) {
          if (routeKeys.some((key) => Reflect.hasMetadata(key, holder))) {
            routed.push(`${entry}.${name}`)
          }
        }
      }
    }

    // Assert
    expect(
      Object.values(entries).flatMap((exported) => Object.keys(exported)).length
    ).toBeGreaterThan(40)
    expect(routed).toStrictEqual([])
    expect(Reflect.getMetadata('controllers', core.BymaxDatabaseModule) ?? []).toStrictEqual([])
    expect(Reflect.getMetadata('controllers', admin.BymaxDatabaseAdminModule) ?? []).toStrictEqual(
      []
    )
    expect(admin.BymaxDatabaseAdminModule.forRoot({}).controllers ?? []).toStrictEqual([])
    expect(readFileSync(join(REPO_ROOT, 'README.md'), 'utf8')).toMatch(/It does not authenticate/)
  })
})
