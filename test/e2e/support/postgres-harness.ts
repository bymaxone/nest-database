/**
 * The PostgreSQL implementation of the conformance kit's harness.
 *
 * The harness builds adapters through `postgresAdapter` only. Everything the cases need from the
 * server beyond the adapter (a table, its statistics) is set up through the superuser client, never
 * through the library. The adapters are built with the neutral pool options a case may override and
 * no other, so `pool.unsupported-option-refused` sees the library's own defaults.
 */
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'

import { postgresAdapter } from '@bymax-one/nest-database/postgres'

import { withSuperuserClient } from './admin-client'

import type { PostgresServer } from './postgres-container'
import type { Pool } from '@bymax-one/nest-database/postgres'
import type { AdapterConformanceHarness } from '@bymax-one/nest-database/testing'

/** The pool size when a case does not override it. */
const DEFAULT_POOL_MAX = 10

/** The acquisition limit when a case does not override it. */
const DEFAULT_ACQUIRE_TIMEOUT_MS = 10_000

/** The loopback host an unreachable adapter points at. */
const UNREACHABLE_HOST = '127.0.0.1'

/**
 * Generates a lowercase alphanumeric token, safe to write inline in a statement.
 *
 * @param bytes - Random bytes behind the token.
 * @returns Hexadecimal characters.
 */
function token(bytes: number): string {
  return randomBytes(bytes).toString('hex')
}

/** Absorbs an `error` event of a client the harness holds; the statement in flight carries it. */
function absorbHeldClientError(): void {
  // Nothing to do: the failure reaches whoever runs a statement on the client.
}

/**
 * Finds a port on which nothing listens: listen on port 0, read the port, close.
 *
 * @returns A closed port on the loopback interface.
 */
export async function pickClosedPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, UNREACHABLE_HOST, () => {
      const address = probe.address()
      probe.close(() => {
        if (address !== null && typeof address === 'object') {
          resolve(address.port)
        } else {
          reject(new Error('The probe server has no numeric address'))
        }
      })
    })
  })
}

/**
 * Builds the harness for one running server.
 *
 * The harness is built asynchronously because the unreachable address needs a port that nothing
 * listens on, found by opening and closing a listener, and the kit asks for the adapter that uses
 * it synchronously.
 *
 * @param server - The server the harness's adapters connect to.
 * @returns The harness the conformance kit's cases run against.
 */
export async function createPostgresHarness(
  server: PostgresServer
): Promise<AdapterConformanceHarness<Pool>> {
  const closedPort = await pickClosedPort()
  const connection = {
    host: server.host,
    port: server.port,
    user: server.superuser.user,
    password: server.superuser.password,
    database: server.database
  }
  return {
    createAdapter: (overrides) =>
      postgresAdapter({
        ...connection,
        pool: {
          max: overrides?.poolMax ?? DEFAULT_POOL_MAX,
          acquireTimeoutMs: overrides?.acquireTimeoutMs ?? DEFAULT_ACQUIRE_TIMEOUT_MS
        }
      }),
    createAdapterWithReadOnlyAdmin: () =>
      postgresAdapter({
        ...connection,
        pool: { max: DEFAULT_POOL_MAX, acquireTimeoutMs: DEFAULT_ACQUIRE_TIMEOUT_MS },
        admin: { user: server.monitor.user, password: server.monitor.password }
      }),
    createUnreachableAdapter: () =>
      postgresAdapter({
        ...connection,
        host: UNREACHABLE_HOST,
        port: closedPort,
        pool: { max: DEFAULT_POOL_MAX, acquireTimeoutMs: DEFAULT_ACQUIRE_TIMEOUT_MS }
      }),
    async holdConnection(adapter): Promise<() => Promise<void>> {
      const client = await adapter.handle().connect()
      // The pool removes its own `error` listener while a client is checked out, and the driver
      // emits `error` on the client when the server drops the socket; with no listener that event
      // is an uncaught exception. The caller of a held client owns this, so the harness absorbs it.
      client.on('error', absorbHeldClientError)
      return () => {
        client.removeListener('error', absorbHeldClientError)
        client.release()
        return Promise.resolve()
      }
    },
    async seedDataset(records): Promise<string> {
      const name = `e2e_ds_${token(6)}`
      await withSuperuserClient(server, async (client) => {
        await client.query(`CREATE TABLE ${name} (id integer PRIMARY KEY, payload text NOT NULL)`)
        await client.query(
          `INSERT INTO ${name} SELECT g, 'row-' || g FROM generate_series(1, $1::integer) AS g`,
          [records]
        )
      })
      // The inserting session has ended, so its pending counts are flushed; ANALYZE then sets the
      // live-row estimate the dataset read reports.
      await withSuperuserClient(server, (client) => client.query(`ANALYZE ${name}`))
      return name
    },
    async runRecordedOperation(adapter, marker): Promise<void> {
      await adapter.handle().query('SELECT $1::text AS marker', [marker])
    },
    async runOperationWithInlineConstant(adapter, marker): Promise<void> {
      // The marker is generated alphanumeric by the case, so writing it inline is safe here.
      await adapter.handle().query(`SELECT '${marker}'::text AS marker`)
    },
    async stopServer(): Promise<() => Promise<void>> {
      await server.stopServer()
      return () => server.startServer()
    },
    secrets: [
      server.superuser.password,
      server.monitor.password,
      server.connectionString('superuser'),
      server.connectionString('monitor'),
      server.host,
      UNREACHABLE_HOST
    ]
  }
}
