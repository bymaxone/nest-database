/**
 * Integration tests of the observability entry with the real `@bymax-one/nest-core` module.
 *
 * Layer: integration (in process: the fake adapter, no socket, no database).
 * Goal: the application boots with the contributor and the indicator provided, the metrics module
 * calls `registerMetrics` on the registry its scrape endpoint serves, and the discovery of the
 * health module accepts the indicator.
 * Mocks: none.
 */
import { BYMAX_METRICS_REGISTRY, BymaxCoreModule } from '@bymax-one/nest-core'
import { Test } from '@nestjs/testing'

import { BymaxDatabaseModule } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { DATABASE_POOL_CONNECTIONS_METRIC, DATABASE_POOL_LIMIT_METRIC } from './constants'
import { DatabaseHealthIndicator } from './database-health-indicator'
import { DatabasePoolMetrics } from './database-pool-metrics'

import type { MetricsRegistry } from '@bymax-one/nest-core/metrics'
import type { INestApplication } from '@nestjs/common'

/** The application of the current test, closed after it. */
let application: INestApplication | undefined

/**
 * Boots an application with the nest-core module (metrics on, health discovery on), the database
 * module on one fake connection, and the two observability providers.
 *
 * @returns The initialised application.
 */
async function boot(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxCoreModule.forRoot({
        metrics: { enabled: true, collectDefaultMetrics: false },
        health: { autoDiscover: true }
      }),
      BymaxDatabaseModule.forRoot({ connections: [{ adapter: createFakeAdapter() }] })
    ],
    providers: [DatabaseHealthIndicator, DatabasePoolMetrics]
  }).compile()
  application = moduleRef.createNestApplication()
  await application.init()
  return application
}

describe('observability with the nest-core module', () => {
  afterEach(async () => {
    await application?.close()
    application = undefined
  })

  /**
   * Contributor discovery.
   *
   * The metrics module finds the marked contributor and hands it the registry its scrape endpoint
   * serves, so the seven metrics render from the first scrape.
   */
  it('registers the metrics on the registry the scrape endpoint serves', async () => {
    // Arrange
    const app = await boot()

    // Act
    const registry = app.get<MetricsRegistry>(BYMAX_METRICS_REGISTRY)
    const text = await registry.metrics()

    // Assert
    expect(text).toContain(`# TYPE ${DATABASE_POOL_CONNECTIONS_METRIC} gauge`)
    expect(text).toContain(
      `${DATABASE_POOL_LIMIT_METRIC}{connection="default",engine="fake",pool="application"}`
    )
  })

  /**
   * Indicator discovery.
   *
   * The health module's discovery accepts the marked indicator at bootstrap: a marked provider that
   * did not satisfy the contract would fail the boot, naming it.
   */
  it('boots with the indicator marked for discovery', async () => {
    // Arrange
    const app = await boot()

    // Act
    const indicator = app.get(DatabaseHealthIndicator)
    const result = await indicator.check()

    // Assert
    expect(indicator.name).toBe('database')
    expect(result.status).toBe('up')
  })
})
