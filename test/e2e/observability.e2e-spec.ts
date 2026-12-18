/**
 * Readiness and metrics through `@bymax-one/nest-core`'s real health and metrics modules, against
 * a real PostgreSQL server: the indicator is discovered and goes `down` without a message, and a
 * scrape of the real endpoint shows the seven metrics of the specification with their names,
 * types, label names, buckets and one sample for every label combination, on the registry the
 * metrics module served and nowhere else.
 */
import { register } from '@prometheus-io/client'

import { parseExposition, select } from './support/exposition'
import { createNestCoreApp, FIRST_CONNECTION, SECOND_CONNECTION } from './support/nest-core-app'
import { startPostgres } from './support/postgres-container'

import type { Exposition } from './support/exposition'
import type { NestCoreApp } from './support/nest-core-app'
import type { PostgresServer } from './support/postgres-container'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one test may take, a server restart included. */
const TEST_TIMEOUT_MS = 120_000

/** The indicator's own time limit for one connection, in milliseconds. */
const INDICATOR_TIMEOUT_MS = 2000

/** The longest a readiness probe may take when the server answers nothing: the aggregator's limit. */
const AGGREGATOR_TIMEOUT_MS = 5000

/** The histogram's buckets, in seconds, as the specification gives them. */
const BUCKETS = [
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
  '10'
]

/** The closed sets the labels draw from. */
const CONNECTIONS = [FIRST_CONNECTION, SECOND_CONNECTION]
const ENGINES = ['postgres']
const POOLS = ['application', 'admin']
const STATES = ['in_use', 'idle']
const OUTCOMES = ['acquired', 'timeout', 'error']
const EVENTS = ['connection_opened', 'connection_closed', 'idle_error', 'cancel_not_sent']
const READS = [
  'store_size',
  'datasets',
  'sessions',
  'slow_operations',
  'admin_access',
  'slow_operation_source',
  'server_version',
  'section'
]
const READ_OUTCOMES = [
  'ok',
  'not_supported',
  'not_available',
  'timeout',
  'busy',
  'unavailable',
  'error'
]

/** What the spec says one metric is. */
interface MetricShape {
  /** The metric name. */
  readonly name: string
  /** `gauge`, `counter` or `histogram`. */
  readonly type: string
  /** The label names in the order the specification lists them. */
  readonly labelNames: readonly string[]
  /** The values each label draws from. */
  readonly values: Readonly<Record<string, readonly string[]>>
}

const COMMON = { connection: CONNECTIONS, engine: ENGINES }

/** The seven metrics of section 9.2. */
const METRICS: readonly MetricShape[] = [
  {
    name: 'bymax_database_pool_connections',
    type: 'gauge',
    labelNames: ['connection', 'engine', 'pool', 'state'],
    values: { ...COMMON, pool: POOLS, state: STATES }
  },
  {
    name: 'bymax_database_pool_waiting',
    type: 'gauge',
    labelNames: ['connection', 'engine', 'pool'],
    values: { ...COMMON, pool: POOLS }
  },
  {
    name: 'bymax_database_pool_limit',
    type: 'gauge',
    labelNames: ['connection', 'engine', 'pool'],
    values: { ...COMMON, pool: POOLS }
  },
  {
    name: 'bymax_database_pool_acquire_duration_seconds',
    type: 'histogram',
    labelNames: ['connection', 'engine', 'pool', 'outcome'],
    values: { ...COMMON, pool: POOLS, outcome: OUTCOMES }
  },
  {
    name: 'bymax_database_pool_events_total',
    type: 'counter',
    labelNames: ['connection', 'engine', 'pool', 'event'],
    values: { ...COMMON, pool: POOLS, event: EVENTS }
  },
  {
    name: 'bymax_database_admin_reads_total',
    type: 'counter',
    labelNames: ['connection', 'engine', 'read', 'outcome'],
    values: { ...COMMON, read: READS, outcome: READ_OUTCOMES }
  },
  {
    name: 'bymax_database_admin_cache_hits_total',
    type: 'counter',
    labelNames: ['connection', 'engine', 'read'],
    values: { ...COMMON, read: READS }
  }
]

/**
 * Builds every combination of the label values of a metric, as sorted `name=value,...` strings.
 *
 * @param shape - The metric.
 * @returns The combinations.
 */
function combinationsOf(shape: MetricShape): string[] {
  let combinations: string[][] = [[]]
  for (const label of shape.labelNames) {
    const values = shape.values[label] ?? []
    combinations = combinations.flatMap((prefix) =>
      values.map((value) => [...prefix, `${label}=${value}`])
    )
  }
  return combinations.map((parts) => parts.join(',')).sort()
}

/**
 * Lists the label combinations a metric's samples carry, without `le`.
 *
 * @param exposition - The parsed scrape.
 * @param shape - The metric.
 * @returns The distinct combinations, sorted.
 */
function observedCombinations(exposition: Exposition, shape: MetricShape): string[] {
  const suffixes = shape.type === 'histogram' ? ['_bucket', '_sum', '_count'] : ['']
  const seen = new Set<string>()
  for (const suffix of suffixes) {
    for (const sample of select(exposition, `${shape.name}${suffix}`)) {
      seen.add(
        shape.labelNames.map((label) => `${label}=${sample.labels[label] ?? '<absent>'}`).join(',')
      )
    }
  }
  return [...seen].sort()
}

describe('readiness and metrics through the nest-core modules', () => {
  let started: PostgresServer | undefined
  let application: NestCoreApp | undefined

  /**
   * Narrows the server `beforeAll` started.
   *
   * @returns The running server.
   */
  function server(): PostgresServer {
    if (started === undefined) {
      throw new Error('The PostgreSQL server did not start')
    }
    return started
  }

  /**
   * Narrows the application a test started.
   *
   * @returns The running application.
   */
  function app(): NestCoreApp {
    if (application === undefined) {
      throw new Error('The application did not start')
    }
    return application
  }

  /**
   * Scrapes the metrics endpoint.
   *
   * @returns The parsed exposition.
   */
  async function scrape(): Promise<Exposition> {
    const result = await app().get('/metrics')
    expect(result.status).toBe(200)
    expect(typeof result.body).toBe('string')
    return parseExposition(String(result.body))
  }

  beforeAll(async () => {
    started = await startPostgres(19)
  }, SUITE_SETUP_TIMEOUT_MS)

  beforeEach(async () => {
    application = await createNestCoreApp({
      server: server(),
      connectionCount: 2,
      hasObservability: true
    })
  }, TEST_TIMEOUT_MS)

  afterEach(async () => {
    await application?.close()
    application = undefined
    await started?.unpause()
    await started?.startServer()
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    await started?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  describe('readiness', () => {
    it(
      'reports the discovered indicator up while the server runs',
      async () => {
        const result = await app().get('/health/ready')

        expect(result.status).toBe(200)
        expect(result.body).toStrictEqual({
          status: 'ok',
          checks: [
            {
              name: 'database',
              status: 'up',
              details: { connections: { orders: 'up', billing: 'up' } }
            }
          ]
        })
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports it down within the indicator time limit when the server is stopped, with no message',
      async () => {
        await server().stopServer()
        const startedAt = Date.now()

        const result = await app().get('/health/ready')

        const elapsed = Date.now() - startedAt
        expect(elapsed).toBeLessThan(INDICATOR_TIMEOUT_MS)
        expect(result.status).toBe(503)
        expect(result.body).toStrictEqual({
          status: 'error',
          checks: [
            {
              name: 'database',
              status: 'down',
              details: {
                connections: { orders: 'down', billing: 'down' },
                reasons: { orders: 'unreachable', billing: 'unreachable' }
              }
            }
          ]
        })
        const text = JSON.stringify(result.body)
        for (const forbidden of [
          server().host,
          String(server().port),
          'ECONNREFUSED',
          'stack',
          ' at '
        ]) {
          expect(text).not.toContain(forbidden)
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports it down at the indicator time limit, not the aggregator limit, when the server answers nothing',
      async () => {
        // Scenario: a paused server accepts the bytes and never replies, so only the indicator's own
        // time limit can end the probe, and it ends it with its own reason.
        await server().pause()
        const startedAt = Date.now()

        const result = await app().get('/health/ready')

        const elapsed = Date.now() - startedAt
        expect(elapsed).toBeGreaterThanOrEqual(INDICATOR_TIMEOUT_MS - 100)
        expect(elapsed).toBeLessThan(AGGREGATOR_TIMEOUT_MS)
        expect(result.status).toBe(503)
        expect(result.body).toStrictEqual({
          status: 'error',
          checks: [
            {
              name: 'database',
              status: 'down',
              details: {
                connections: { orders: 'down', billing: 'down' },
                reasons: { orders: 'timeout', billing: 'timeout' }
              }
            }
          ]
        })
      },
      TEST_TIMEOUT_MS
    )
  })

  describe('a scrape', () => {
    it(
      'shows the seven metrics with their types, label names and one sample per combination on the first scrape',
      async () => {
        const exposition = await scrape()

        for (const shape of METRICS) {
          expect(exposition.types.get(shape.name)).toBe(shape.type)
          expect(observedCombinations(exposition, shape)).toStrictEqual(combinationsOf(shape))
        }
        for (const sample of exposition.samples.filter((entry) =>
          entry.name.startsWith('bymax_database_')
        )) {
          const shape = METRICS.find((entry) => sample.name.startsWith(entry.name))
          const expected = [...(shape?.labelNames ?? [])]
          if (sample.name.endsWith('_bucket')) {
            expected.push('le')
          }
          expect(Object.keys(sample.labels).sort()).toStrictEqual(expected.sort())
        }
      },
      TEST_TIMEOUT_MS
    )

    it(
      'gives the histogram its twelve buckets and the +Inf bucket for every series',
      async () => {
        const exposition = await scrape()

        const name = 'bymax_database_pool_acquire_duration_seconds'
        const series = CONNECTIONS.length * POOLS.length * OUTCOMES.length
        const buckets = select(exposition, `${name}_bucket`)
        expect(buckets).toHaveLength(series * (BUCKETS.length + 1))
        const first = buckets.filter(
          (sample) =>
            sample.labels.connection === FIRST_CONNECTION &&
            sample.labels.pool === 'application' &&
            sample.labels.outcome === 'acquired'
        )
        expect(first.map((sample) => sample.labels.le)).toStrictEqual([...BUCKETS, '+Inf'])
        expect(select(exposition, `${name}_sum`)).toHaveLength(series)
        expect(select(exposition, `${name}_count`)).toHaveLength(series)
      },
      TEST_TIMEOUT_MS
    )

    it(
      'reports the admin counters at zero for every combination, since the application makes no admin read',
      async () => {
        const exposition = await scrape()

        const reads = select(exposition, 'bymax_database_admin_reads_total')
        const hits = select(exposition, 'bymax_database_admin_cache_hits_total')
        expect(reads).toHaveLength(CONNECTIONS.length * READS.length * READ_OUTCOMES.length)
        expect(hits).toHaveLength(CONNECTIONS.length * READS.length)
        expect([...reads, ...hits].every((sample) => sample.value === 0)).toBe(true)
      },
      TEST_TIMEOUT_MS
    )

    it(
      'registers the seven metrics on the registry nest-core handed over and none on the default registry',
      async () => {
        const registry = app().registry
        expect(registry).toBeDefined()
        expect(registry).not.toBe(register)

        for (const shape of METRICS) {
          expect(registry?.getSingleMetric(shape.name)).toBeDefined()
          expect(register.getSingleMetric(shape.name)).toBeUndefined()
        }
        const globalText = await register.metrics()
        expect(globalText).not.toContain('bymax_database_')
      },
      TEST_TIMEOUT_MS
    )

    it(
      'counts every query through the injected pool as one timed acquisition',
      async () => {
        const name = 'bymax_database_pool_acquire_duration_seconds_count'
        const labels = {
          connection: FIRST_CONNECTION,
          engine: 'postgres',
          pool: 'application',
          outcome: 'acquired'
        }
        const before = select(await scrape(), name, labels)[0]?.value ?? Number.NaN
        const queries = 5

        for (let count = 0; count < queries; count += 1) {
          expect((await app().get('/query')).status).toBe(200)
        }
        const after = select(await scrape(), name, labels)[0]?.value ?? Number.NaN

        expect(after - before).toBeGreaterThanOrEqual(queries)
      },
      TEST_TIMEOUT_MS
    )
  })
})
