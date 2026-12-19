/**
 * Runs the parity scenarios on the hand-written double: the same scenarios, with the same expected
 * observations, that the end-to-end suite runs on the real driver. No server is needed: the double
 * scripts its connections.
 */
import { PARITY_SCENARIOS } from '../e2e/support/pg-parity-scenarios'
import { poolDoubleClass } from './pg.double'

import type { ParityDriver } from '../e2e/support/pg-parity-scenarios'
import type { PoolDouble } from './pg.double'
import type { Pool, PoolClient, PoolConfig } from 'pg'

/** A statement a scenario scripts is answered once per run; the scenarios run each statement once. */
const DOUBLE_DRIVER: ParityDriver = {
  Pool: poolDoubleClass(),
  poolConfig: (settings: PoolConfig): PoolConfig => ({
    user: 'parity',
    password: 'parity-secret',
    ...settings
  }),
  scriptRows: (pool: Pool, text: string, rows): void => {
    ;(pool as unknown as PoolDouble).scriptStatement(text, { rows })
  },
  failIdleClient: (pool: Pool, client: PoolClient): Promise<void> => {
    ;(pool as unknown as PoolDouble).failIdleClient(client, new Error('terminating connection'))
    return Promise.resolve()
  }
}

describe('the pg double against the driver scenarios', () => {
  it.each(PARITY_SCENARIOS)('$name', async (scenario) => {
    // Scenario: the double produces the observation the real driver produces.
    expect(await scenario.run(DOUBLE_DRIVER)).toStrictEqual(scenario.expected)
  })
})
