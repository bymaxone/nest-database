/**
 * Runs the parity scenarios on the real `pg.Pool` against a PostgreSQL 19 container: the scenarios
 * the unit suite runs on the hand-written double, with the same expected observations. A scenario
 * that passes on the double and fails here is a drift of the double.
 */
import { Pool } from 'pg'

import { runSetup } from './support/admin-client'
import { PARITY_SCENARIOS } from './support/pg-parity-scenarios'
import { startPostgres } from './support/postgres-container'

import type { ParityDriver } from './support/pg-parity-scenarios'
import type { PostgresServer } from './support/postgres-container'
import type { PoolConfig } from 'pg'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

describe('the real pg driver against the parity scenarios', () => {
  let server: PostgresServer | undefined

  beforeAll(async () => {
    server = await startPostgres(19)
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await server?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  /**
   * Builds the driver the scenarios run on: the real class, connecting to the container.
   *
   * @returns The driver description.
   */
  function realDriver(): ParityDriver {
    if (server === undefined) {
      throw new Error('The PostgreSQL server did not start')
    }
    const target = server
    return {
      Pool,
      poolConfig: (settings: PoolConfig): PoolConfig => ({
        host: target.host,
        port: target.port,
        database: target.database,
        user: target.superuser.user,
        password: target.superuser.password,
        ...settings
      }),
      // The real driver answers for itself.
      scriptRows: (): void => undefined,
      async failIdleClient(_pool, _client, backendPid): Promise<void> {
        await runSetup(target, 'SELECT pg_terminate_backend($1::integer)', [backendPid])
      }
    }
  }

  it.each(PARITY_SCENARIOS)('$name', async (scenario) => {
    // Scenario: the real driver produces the observation the double is held to.
    expect(await scenario.run(realDriver())).toStrictEqual(scenario.expected)
  })
})
