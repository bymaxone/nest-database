/**
 * `too_many_connections` for real: a server started with a small `max_connections` refuses the
 * clients of an ordinary role once its slots are taken, with SQLSTATE 53300.
 */
import { randomBytes } from 'node:crypto'

import { runSetup } from './support/admin-client'
import { bootService, codeOf, expectOutage, rejectionOf } from './support/outage-support'
import { adapterOptions } from './support/postgres-adapter'
import { startPostgres } from './support/postgres-container'

import type { BootedService } from './support/outage-support'
import type { PostgresServer } from './support/postgres-container'
import type { PoolClient } from '@bymax-one/nest-database/postgres'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one test may take. */
const TEST_TIMEOUT_MS = 60_000

/** The server's `max_connections`; three more slots are reserved for superusers by default. */
const MAX_CONNECTIONS = 10

/** The most attempts the test makes: more than the server has slots, so it must refuse. */
const MAX_ATTEMPTS = MAX_CONNECTIONS + 2

describe('too many connections against PostgreSQL 19', () => {
  let started: PostgresServer | undefined
  let booted: BootedService | undefined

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

  beforeAll(async () => {
    started = await startPostgres(19, { settings: { max_connections: String(MAX_CONNECTIONS) } })
  }, SUITE_SETUP_TIMEOUT_MS)

  afterEach(async () => {
    await booted?.moduleRef.close().catch(() => undefined)
    booted = undefined
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    await started?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'classifies 53300 when an ordinary role asks for a slot the server does not have',
    async () => {
      // Scenario: clients of a role that is not a superuser are opened until the server refuses.
      const password = randomBytes(18).toString('hex')
      await runSetup(server(), `CREATE ROLE ordinary LOGIN PASSWORD '${password}'`)
      booted = await bootService(
        adapterOptions(server(), {
          user: 'ordinary',
          password,
          pool: { max: MAX_ATTEMPTS, acquireTimeoutMs: 5000 }
        })
      )
      const held: PoolClient[] = []
      let refusal: unknown
      try {
        for (let attempt = 0; attempt < MAX_ATTEMPTS && refusal === undefined; attempt += 1) {
          const outcome = await rejectionOf(
            booted.pool.connect().then((client) => {
              client.on('error', () => undefined)
              held.push(client)
            })
          )
          refusal = outcome
        }

        expect(held.length).toBeGreaterThan(0)
        expect(held.length).toBeLessThan(MAX_CONNECTIONS)
        expect(codeOf(refusal)).toBe('53300')
        expectOutage(booted, refusal, 'too_many_connections', [server().host])
      } finally {
        for (const client of held) {
          client.release()
        }
      }
      await booted.database.ping()
    },
    TEST_TIMEOUT_MS
  )
})
