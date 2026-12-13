/**
 * Acquisition timing against a real PostgreSQL server: each way of obtaining a connection from the
 * handle produces one timed observation, a checkout refused at the limit is reported as a timeout
 * and classified as pool exhaustion, and the tally agrees with a listener.
 */
import { Test } from '@nestjs/testing'

import { BymaxDatabaseModule, DatabaseService } from '@bymax-one/nest-database'
import { postgresAdapter } from '@bymax-one/nest-database/postgres'

import { adapterOptions } from './support/postgres-adapter'
import { startPostgres } from './support/postgres-container'

import type { PostgresServer } from './support/postgres-container'
import type { DatabaseAcquireObservation } from '@bymax-one/nest-database'
import type { Pool } from '@bymax-one/nest-database/postgres'
import type { TestingModule } from '@nestjs/testing'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one test may take. */
const TEST_TIMEOUT_MS = 60_000

/** How long a checkout waits for a connection when the only one is held. */
const ACQUIRE_TIMEOUT_MS = 200

describe('acquisition timing against PostgreSQL 19', () => {
  let started: PostgresServer | undefined
  let moduleRef: TestingModule | undefined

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
   * Boots a module with one connection whose application pool holds one connection.
   *
   * @returns The service, the pool handle and the observations a listener collects from now on.
   */
  async function boot(): Promise<{
    database: DatabaseService
    pool: Pool
    observed: DatabaseAcquireObservation[]
  }> {
    moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [
            {
              adapter: postgresAdapter(
                adapterOptions(server(), {
                  pool: { max: 1, acquireTimeoutMs: ACQUIRE_TIMEOUT_MS }
                })
              )
            }
          ]
        })
      ]
    }).compile()
    await moduleRef.init()
    const database = moduleRef.get(DatabaseService)
    const observed: DatabaseAcquireObservation[] = []
    database.observeAcquisitions((observation) => observed.push(observation))
    return { database, pool: database.handle<Pool>(), observed }
  }

  beforeAll(async () => {
    started = await startPostgres(19)
  }, SUITE_SETUP_TIMEOUT_MS)

  afterEach(async () => {
    await moduleRef?.close().catch(() => undefined)
    moduleRef = undefined
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    await started?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'times one acquisition for the promise form, the callback form and pool.query',
    async () => {
      // Scenario: each form is one `acquired` observation with a finite, non-negative duration, and
      // the tally grows by the same count and the same total as the listener saw.
      const { database, pool, observed } = await boot()
      const before = database.tallySnapshot().application.acquisitions.acquired

      const client = await pool.connect()
      client.release()
      await new Promise<void>((resolve, reject) => {
        pool.connect((error, held, release) => {
          if (error !== undefined) {
            reject(error)
            return
          }
          expect(held).toBeDefined()
          release()
          resolve()
        })
      })
      await pool.query('SELECT 1')

      expect(observed).toHaveLength(3)
      for (const observation of observed) {
        expect(observation.pool).toBe('application')
        expect(observation.outcome).toBe('acquired')
        expect(Number.isFinite(observation.durationMs)).toBe(true)
        expect(observation.durationMs).toBeGreaterThanOrEqual(0)
      }
      const after = database.tallySnapshot().application.acquisitions.acquired
      expect(after.count - before.count).toBe(3)
      const listenerTotal = observed.reduce((sum, observation) => sum + observation.durationMs, 0)
      expect(after.totalMs - before.totalMs).toBeCloseTo(listenerTotal, 6)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'reports a checkout refused at the limit as a timeout and classifies it as pool_exhausted',
    async () => {
      // Scenario: the only connection is held, so the second checkout waits acquireTimeoutMs and is
      // refused with the driver's error.
      const { database, pool, observed } = await boot()
      const before = database.tallySnapshot().application.acquisitions.timeout
      const held = await pool.connect()
      try {
        const refusal = await pool.connect().then(
          () => undefined,
          (error: unknown) => error
        )

        expect(refusal).toBeInstanceOf(Error)
        expect(database.adapter().classifyError(refusal)).toBe('pool_exhausted')
        const timeouts = observed.filter((observation) => observation.outcome === 'timeout')
        expect(timeouts).toHaveLength(1)
        expect(Number.isFinite(timeouts[0]?.durationMs)).toBe(true)
        expect(timeouts[0]?.durationMs).toBeGreaterThanOrEqual(0)
        const after = database.tallySnapshot().application.acquisitions.timeout
        expect(after.count - before.count).toBe(1)
        expect(after.totalMs - before.totalMs).toBeCloseTo(timeouts[0]?.durationMs ?? NaN, 6)
      } finally {
        held.release()
      }
    },
    TEST_TIMEOUT_MS
  )
})
