/**
 * Helpers shared by the specs of the admin subpath.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). The core
 * is registered through its own module and the package specifier, as an application does.
 */
import { Test } from '@nestjs/testing'

import { BymaxDatabaseModule, DatabaseService } from '@bymax-one/nest-database'
import { BymaxDatabaseAdminModule, DatabaseAdminService } from '@bymax-one/nest-database/admin'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import type { IDatabaseAdapter } from '@bymax-one/nest-database'
import type { BymaxDatabaseAdminModuleOptions } from '@bymax-one/nest-database/admin'
import type { AdminReadEnvelope } from '@bymax-one/nest-database/shared'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'
import type { DynamicModule } from '@nestjs/common'
import type { TestingModule } from '@nestjs/testing'

/** One connection a test registers. */
export interface CoreConnection {
  /** The registered name; `default` when omitted. */
  readonly name?: string
  /** The adapter. */
  readonly adapter: IDatabaseAdapter
  /** Whether the readiness probe counts the connection. */
  readonly isRequiredForReadiness?: boolean
}

/** The core, compiled. */
export interface CoreRig {
  /** The testing module; close it when the test ends. */
  readonly moduleRef: TestingModule
  /** The core service resolved from it. */
  readonly databaseService: DatabaseService
}

/**
 * Compiles the core module on the given connections, with any extra modules beside it.
 *
 * @param connections - The connections, in declaration order.
 * @param extraImports - Modules compiled with it, such as the admin module.
 * @returns The testing module and the core service.
 */
export async function compileCore(
  connections: readonly CoreConnection[],
  extraImports: readonly DynamicModule[] = []
): Promise<CoreRig> {
  const moduleRef = await Test.createTestingModule({
    imports: [BymaxDatabaseModule.forRoot({ connections }), ...extraImports]
  }).compile()
  return { moduleRef, databaseService: moduleRef.get(DatabaseService) }
}

/**
 * Returns what a promise rejects with.
 *
 * @param promise - The promise to await.
 * @returns The rejection, or `undefined` when the promise resolved.
 */
export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  return undefined
}

/**
 * Returns what a call throws.
 *
 * @param run - The call.
 * @returns The thrown value, or `undefined`.
 */
export function thrownBy(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

/** The admin service on a core, with what a test needs to inspect it. */
export interface AdminRig extends CoreRig {
  /** The service under test. */
  readonly admin: DatabaseAdminService
  /** The observations the service recorded on the core. */
  readonly recorded: jest.SpyInstance
}

/**
 * Compiles the core and the admin module on the given connections.
 *
 * @param connections - The connections, in declaration order.
 * @param options - The admin options.
 * @returns The service and the core it runs on.
 */
export async function compileAdmin(
  connections: readonly CoreConnection[],
  options: BymaxDatabaseAdminModuleOptions = {}
): Promise<AdminRig> {
  const rig = await compileCore(connections, [BymaxDatabaseAdminModule.forRoot(options)])
  return {
    ...rig,
    admin: rig.moduleRef.get(DatabaseAdminService),
    recorded: jest.spyOn(rig.databaseService, 'recordAdminRead')
  }
}

/** The adapters of the two-connection rig the service specs run on. */
export interface TwoConnections {
  /** The adapter registered as `default`. */
  readonly primary: IDatabaseAdapter
  /** The adapter registered as `replica`, not required for readiness. */
  readonly replica: IDatabaseAdapter
}

/**
 * Builds the two connections of the service specs: `default`, and `replica` on another engine and
 * not required for readiness.
 *
 * @param primary - How the default adapter is scripted.
 * @param replica - How the replica adapter is scripted.
 * @returns The adapters and the connection list to register them with.
 */
export function twoConnections(
  primary: FakeAdapterOptions = {},
  replica: FakeAdapterOptions = {}
): TwoConnections & { readonly connections: readonly CoreConnection[] } {
  const first = createFakeAdapter(primary)
  const second = createFakeAdapter({ engine: 'replica_engine', ...replica })
  return {
    primary: first,
    replica: second,
    connections: [
      { name: 'default', adapter: first },
      { name: 'replica', adapter: second, isRequiredForReadiness: false }
    ]
  }
}

/**
 * Reads the data of an envelope that is `ok`.
 *
 * @param envelope - The envelope.
 * @returns Its data.
 * @throws Error when the status is not `ok`, which fails the test that expected data.
 */
export function dataOf<T>(envelope: AdminReadEnvelope<T>): T {
  if (envelope.status !== 'ok') {
    throw new Error(`expected an ok envelope, got ${envelope.status}`)
  }
  return envelope.data
}
