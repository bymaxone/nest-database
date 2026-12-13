/**
 * Builds `postgresAdapter` options for a running test server.
 *
 * Suites that exercise the module and the pools build their adapters here so every one of them
 * names its sessions: a generated application name tells this run's sessions from any other on the
 * same server.
 */
import { randomBytes } from 'node:crypto'

import type { PostgresServer } from './postgres-container'
import type { PostgresAdapterOptions } from '@bymax-one/nest-database/postgres'

/**
 * Generates an application name that is unique to one run.
 *
 * @returns `e2e_` followed by random hexadecimal characters.
 */
export function uniqueApplicationName(): string {
  return `e2e_${randomBytes(6).toString('hex')}`
}

/**
 * Builds the options of an adapter that connects to a test server as its superuser.
 *
 * @param server - The server.
 * @param overrides - Options that replace or extend the defaults.
 * @returns The adapter options.
 */
export function adapterOptions(
  server: PostgresServer,
  overrides: Partial<PostgresAdapterOptions> = {}
): PostgresAdapterOptions {
  return {
    host: server.host,
    port: server.port,
    user: server.superuser.user,
    password: server.superuser.password,
    database: server.database,
    pool: { max: 5, acquireTimeoutMs: 10_000 },
    ...overrides
  }
}
