/**
 * The admin configuration carries no store name, host or role name (AC-48).
 *
 * Layer: security. Two proofs. By type, no key anywhere in `DatabaseAdminConfig` or
 * `DatabaseAdapterDescription` names a store, a host, a port, a user or a role. By value, on the
 * `pg` double with a known database name, host, port and roles, the JSON of what the admin service
 * describes holds none of them.
 * Mocks: `pg` is replaced by the double of the driver's pool.
 */
import 'reflect-metadata'

import { postgresAdapter } from '@bymax-one/nest-database/postgres'

import { createMockPgModule, mockPgState } from '../support/pg-adapter-helpers'
import { scriptSuccess } from './pg-script'
import { startAdapterApp, stopApp } from './threat-harness'

import type { Equal, Expect } from '../types/equal'
import type {
  DatabaseAdapterDescription,
  DatabaseCapabilities,
  DatabasePoolSnapshot
} from '@bymax-one/nest-database'
import type {
  DatabaseAdminBounds,
  DatabaseAdminConfig,
  DatabaseConnectionSummary
} from '@bymax-one/nest-database/admin'

jest.mock('pg', () => createMockPgModule())

/** The recursion limit of {@link KeysDeep}. */
type Depth = [0, 0, 0, 0, 0, 0]

/** Every key of a type at every depth, through arrays and objects. */
type KeysDeep<T, D extends unknown[] = []> = D['length'] extends Depth['length']
  ? never
  : T extends readonly (infer Element)[]
    ? KeysDeep<Element, [...D, 0]>
    : T extends object
      ? { [K in keyof T & string]: K | KeysDeep<T[K], [...D, 0]> }[keyof T & string]
      : never

/** The keys that would name a store, a host, a port, a user or a role. */
type NamingKeys =
  | 'store'
  | 'storeName'
  | 'database'
  | 'databaseName'
  | 'host'
  | 'hostname'
  | 'port'
  | 'user'
  | 'userName'
  | 'username'
  | 'role'
  | 'roleName'
  | 'password'
  | 'connectionString'

/** No type the admin service describes has a key that names one. */
export type SurfaceChecks = [
  Expect<Equal<Extract<KeysDeep<DatabaseAdminConfig>, NamingKeys>, never>>,
  Expect<Equal<Extract<KeysDeep<DatabaseAdapterDescription>, NamingKeys>, never>>,
  Expect<Equal<Extract<KeysDeep<DatabaseAdminBounds>, NamingKeys>, never>>,
  Expect<Equal<Extract<KeysDeep<DatabaseConnectionSummary>, NamingKeys>, never>>,
  Expect<Equal<Extract<KeysDeep<DatabaseCapabilities>, NamingKeys>, never>>,
  Expect<Equal<Extract<KeysDeep<DatabasePoolSnapshot>, NamingKeys>, never>>,
  // The check sees a key when there is one.
  Expect<Equal<Extract<KeysDeep<{ a: { host: string }[] }>, NamingKeys>, 'host'>>
]

/** What the connection is written with, and what the double must therefore never be heard saying. */
const KNOWN = Object.freeze({
  host: 'db-7.internal.example',
  port: 5499,
  database: 'acme_prod_ledger',
  user: 'acme_ledger_app',
  adminUser: 'acme_ledger_monitor',
  password: 'acme-ledger-pass-9d3f'
})

describe('the admin configuration surface', () => {
  /** The service describes a server it reached, and none of what it was written with leaves. */
  it('holds no store name, host, port or role name in what the service describes', async () => {
    // Arrange
    const app = await startAdapterApp([
      postgresAdapter({
        host: KNOWN.host,
        port: KNOWN.port,
        database: KNOWN.database,
        user: KNOWN.user,
        password: KNOWN.password,
        admin: { user: KNOWN.adminUser, password: KNOWN.password }
      })
    ])
    const [, adminPool] = mockPgState.pools
    if (adminPool === undefined) {
      throw new Error('The adapter did not build an admin pool.')
    }
    scriptSuccess(adminPool, 4)

    // Act
    const config = await app.admin.describeConfig({ shouldBypassCache: true })
    const described = JSON.stringify({
      config,
      connections: app.admin.listConnections(),
      capabilities: app.admin.describeCapabilities(),
      figures: app.admin.getPoolFigures()
    })

    // Assert
    expect(config.isReachable).toBe(true)
    expect(config.serverVersion).not.toBeNull()
    expect(config.adminAccess).not.toBeNull()
    expect(config.adapter.hasDedicatedAdminCredentials).toBe(true)
    for (const value of Object.values(KNOWN)) {
      expect(described).not.toContain(String(value))
    }
    expect(Object.keys(config).sort()).toStrictEqual([
      'adapter',
      'adminAccess',
      'bounds',
      'capabilities',
      'connection',
      'engine',
      'isCached',
      'isReachable',
      'readAt',
      'serverVersion',
      'slowOperationSource'
    ])
    await stopApp(app)
  })
})
