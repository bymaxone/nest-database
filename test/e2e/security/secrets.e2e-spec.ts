/**
 * The secrets test of §18.3 against a real PostgreSQL server.
 *
 * Layer: end-to-end. The server's superuser password is the sentinel password and the monitoring
 * role's password is the sentinel admin password, so a leak of either is a leak of a credential
 * that really opens the server. A second connection points at an unresolvable host that is a
 * sentinel, on a lazy connection, so its every failure names the host. Every public method runs
 * through success, then the server is stopped and every method runs through failure, then the
 * application is closed and every method runs once more. No sentinel may appear in any output. The
 * TLS-key sentinel is planted on the unit run over the driver double only: this server has no TLS
 * key to plant (roadmap G60).
 */
import 'reflect-metadata'

import { Test } from '@nestjs/testing'
import { Registry } from '@prometheus-io/client'
import { Client } from 'pg'

import { BymaxDatabaseModule, DatabaseService } from '@bymax-one/nest-database'
import { BymaxDatabaseAdminModule, DatabaseAdminService } from '@bymax-one/nest-database/admin'
import {
  DatabaseHealthIndicator,
  DatabasePoolMetrics
} from '@bymax-one/nest-database/observability'
import { postgresAdapter, providePostgresPool } from '@bymax-one/nest-database/postgres'

import { OutputLog, exercisePublicSurface, withoutRawError } from '../../security/exercise'
import {
  SENTINEL_ADMIN_PASSWORD,
  SENTINEL_HOST,
  SENTINEL_PASSWORD,
  SENTINEL_PATTERN
} from '../../security/sentinels'
import { startPostgres } from '../support/postgres-container'

import type { SecurityRig } from '../../security/exercise'
import type { PostgresServer } from '../support/postgres-container'
import type { TestingModule } from '@nestjs/testing'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one test may take: every public method, twice over, on a server and a dead host. */
const TEST_TIMEOUT_MS = 240_000

/** A message that names every secret, for the errors the exercise hands the library itself. */
const LEAK = `password=${SENTINEL_PASSWORD} admin=${SENTINEL_ADMIN_PASSWORD} host=${SENTINEL_HOST}`

/**
 * Runs statements the extension records as they are written.
 *
 * @param client - A superuser client.
 */
async function plantTexts(client: Client): Promise<void> {
  await client.query(`CREATE SCHEMA IF NOT EXISTS ${SENTINEL_PATTERN}`)
  await client.query(`COMMENT ON DATABASE ${client.database ?? 'app'} IS '${SENTINEL_PASSWORD}'`)
  await client.query(`COMMENT ON DATABASE ${client.database ?? 'app'} IS '${SENTINEL_HOST}'`)
}

describe('the secrets test against a real server', () => {
  let server: PostgresServer | undefined
  let moduleRef: TestingModule | undefined
  let rig: SecurityRig | undefined
  let sentinels: readonly string[] = []
  let workload: Client | undefined
  const log = new OutputLog()

  beforeAll(async () => {
    server = await startPostgres(19, {
      superuserPassword: SENTINEL_PASSWORD,
      monitorPassword: SENTINEL_ADMIN_PASSWORD
    })
    sentinels = [
      SENTINEL_PASSWORD,
      SENTINEL_ADMIN_PASSWORD,
      SENTINEL_HOST,
      SENTINEL_PATTERN,
      // The server's own address is no sentinel, but it is as private. Its role names are not
      // asked of an operation text, which the server may legitimately show: `GRANT … TO <role>`.
      server.host
    ]
    moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [
            {
              name: 'default',
              adapter: postgresAdapter({
                host: server.host,
                port: server.port,
                user: server.superuser.user,
                password: SENTINEL_PASSWORD,
                database: server.database,
                pool: { max: 4, acquireTimeoutMs: 10_000 },
                admin: { user: server.monitor.user, password: SENTINEL_ADMIN_PASSWORD }
              })
            },
            {
              name: 'unreachable',
              adapter: postgresAdapter({
                host: SENTINEL_HOST,
                user: server.superuser.user,
                password: SENTINEL_PASSWORD,
                database: server.database,
                pool: { max: 2, acquireTimeoutMs: 3000 }
              }),
              isLazy: true,
              isRequiredForReadiness: false
            }
          ],
          events: {
            onEvent: (event, data): void => {
              log.keep(`event ${event}`, { event, ...withoutRawError(data) })
            }
          }
        }),
        BymaxDatabaseAdminModule.forRoot({
          additionalSensitivePatterns: [SENTINEL_PATTERN],
          readTimeoutMs: 5000
        })
      ],
      providers: [DatabaseHealthIndicator, DatabasePoolMetrics, providePostgresPool('default')]
    }).compile()
    await moduleRef.init()
    const database = moduleRef.get(DatabaseService)
    const registry = new Registry()
    moduleRef.get(DatabasePoolMetrics).registerMetrics(registry)
    rig = {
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
    workload = new Client({
      host: server.host,
      port: server.port,
      database: server.database,
      user: server.superuser.user,
      password: SENTINEL_PASSWORD
    })
    await workload.connect()
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    try {
      await workload?.end().catch(() => undefined)
      await moduleRef?.close().catch(() => undefined)
    } finally {
      await server?.close()
    }
  }, SUITE_SETUP_TIMEOUT_MS)

  /**
   * Reads what the suite built, failing the test when it did not.
   *
   * @returns The server, the rig and the workload client.
   */
  function built(): { server: PostgresServer; rig: SecurityRig; workload: Client } {
    if (server === undefined || rig === undefined || workload === undefined) {
      throw new Error('The suite did not start.')
    }
    return { server, rig, workload }
  }

  /** Every public method on a server that answers. */
  it(
    'keeps every sentinel out of every output while the server answers',
    async () => {
      // Scenario: the extension records utility statements as written, so the server holds a text
      // that names the sentinel pattern and two that hold a sentinel in a literal; the setup's
      // `CREATE ROLE … PASSWORD` holds the admin password the same way.
      const parts = built()
      await plantTexts(parts.workload)

      await exercisePublicSurface(
        parts.rig,
        log,
        { name: 'success', isBypassingCache: false },
        LEAK
      )

      const findings = log
        .findings(sentinels)
        .map((finding) => `${finding.label} -> ${finding.path} holds ${finding.sentinel}`)
      expect(findings).toStrictEqual([])
      expect(log.detailViolations()).toStrictEqual([])
      expect([...log.statuses]).toEqual(
        expect.arrayContaining([
          'DatabaseAdminService.getStoreSize: ok',
          'DatabaseAdminService.listDatasets: ok',
          'DatabaseAdminService.getSessionsByState: ok',
          'DatabaseAdminService.listSlowOperations: ok',
          'DatabaseAdminService.getEngineSection: ok',
          'DatabaseHealthIndicator.check: up'
        ])
      )
      // The host that does not resolve failed through the library's own translation.
      expect([...log.codes]).toEqual(expect.arrayContaining(['database.unavailable']))
    },
    TEST_TIMEOUT_MS
  )

  /** The sentinel pattern withholds the text that carries it, on the real extension. */
  it(
    'withholds the operation text that carries the sentinel pattern',
    async () => {
      // Scenario: the server returns `CREATE SCHEMA <pattern>`; only the application's pattern
      // can withhold it, because the text has no literal.
      const parts = built()
      await plantTexts(parts.workload)

      const outcome = await parts.rig.admin.listSlowOperations({
        connection: 'default',
        limit: 50,
        shouldBypassCache: true
      })

      expect(outcome.status).toBe('ok')
      const items = outcome.status === 'ok' ? outcome.data.items : []
      const reasons = items.map((item) => item.textWithheldReason)
      expect(reasons).toContain('sensitive_pattern')
      // The setup's `CREATE ROLE … PASSWORD '<admin password>'` is on the server as written.
      expect(reasons).toContain('possible_literal')
      for (const item of items) {
        expect(item.text ?? '').not.toContain(SENTINEL_PATTERN)
        expect(item.text ?? '').not.toContain(SENTINEL_ADMIN_PASSWORD)
      }
    },
    TEST_TIMEOUT_MS
  )

  /** Every public method with the server stopped. */
  it(
    'keeps every sentinel out of every output while the server is down',
    async () => {
      // Scenario: the driver's own errors name the server's address and the roles.
      const parts = built()
      await parts.workload.end().catch(() => undefined)
      await parts.server.stopServer()

      await exercisePublicSurface(
        parts.rig,
        log,
        { name: 'server stopped', isBypassingCache: true },
        LEAK
      )

      const findings = log
        .findings(sentinels)
        .map((finding) => `${finding.label} -> ${finding.path} holds ${finding.sentinel}`)
      expect(findings).toStrictEqual([])
      expect(log.detailViolations()).toStrictEqual([])
      expect([...log.statuses]).toEqual(
        expect.arrayContaining(['DatabaseHealthIndicator.check: down'])
      )
    },
    TEST_TIMEOUT_MS
  )

  /** Every public method after shutdown. */
  it(
    'keeps every sentinel out of every output after shutdown',
    async () => {
      // Scenario: `database.not_ready` with reason `closed`.
      const parts = built()
      await moduleRef?.close()

      await exercisePublicSurface(parts.rig, log, { name: 'closed', isBypassingCache: true }, LEAK)

      const findings = log
        .findings(sentinels)
        .map((finding) => `${finding.label} -> ${finding.path} holds ${finding.sentinel}`)
      expect(findings).toStrictEqual([])
      expect(log.detailViolations()).toStrictEqual([])
      expect([...log.codes]).toEqual(expect.arrayContaining(['database.not_ready']))
    },
    TEST_TIMEOUT_MS
  )
})
