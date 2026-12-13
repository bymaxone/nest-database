/**
 * Smoke suite: every pinned image starts, answers through `postgresAdapter`, survives a server
 * stop and start on the same adapter, and is removed afterwards.
 */
import { postgresAdapter } from '@bymax-one/nest-database/postgres'

import { POSTGRES_MAJORS } from './support/images'
import { startPostgres } from './support/postgres-container'

import type { PostgresServer } from './support/postgres-container'
import type {
  DatabaseAdapterContext,
  DatabaseReadContext,
  IDatabaseAdapterObserver
} from '@bymax-one/nest-database'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** A read context with a generous deadline. */
function readContext(): DatabaseReadContext {
  return { timeoutMs: 10_000, signal: new AbortController().signal }
}

/** Narrows the server a `beforeAll` started; a missing one means setup failed. */
function requireServer(server: PostgresServer | undefined): PostgresServer {
  if (server === undefined) {
    throw new Error('The PostgreSQL server did not start')
  }
  return server
}

describe.each(POSTGRES_MAJORS)('PostgreSQL %i smoke', (major) => {
  let started: PostgresServer | undefined

  beforeAll(async () => {
    started = await startPostgres(major)
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await started?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  it('answers SELECT version(), survives a stop and a start, and closes', async () => {
    // Scenario: one adapter is opened, queried, left across a server restart and pinged again.
    const server = requireServer(started)
    const acquisitions: unknown[] = []
    const observer: IDatabaseAdapterObserver = {
      acquire: (observation) => acquisitions.push(observation),
      event: () => undefined
    }
    const context: DatabaseAdapterContext = { connectionName: 'smoke', observer }
    const adapter = postgresAdapter({
      host: server.host,
      port: server.port,
      user: server.superuser.user,
      password: server.superuser.password,
      database: server.database,
      pool: { max: 4, acquireTimeoutMs: 10_000 }
    })
    await adapter.open(context)
    try {
      await adapter.ping(readContext())
      const version = await adapter.handle().query<{ version: string }>('SELECT version()')
      expect(version.rows[0]?.version).toContain(`PostgreSQL ${String(major)}`)
      expect(acquisitions.length).toBeGreaterThan(0)

      await server.stopServer()
      await expect(adapter.ping(readContext())).rejects.toBeDefined()
      await server.startServer()
      await adapter.ping(readContext())
    } finally {
      await adapter.close({ deadlineMs: 5_000 })
    }
  })
})
