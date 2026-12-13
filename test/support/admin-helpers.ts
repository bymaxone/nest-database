/**
 * Helpers shared by the specs of the admin subpath.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). The core
 * is registered through its own module and the package specifier, as an application does.
 */
import { Test } from '@nestjs/testing'

import { BymaxDatabaseModule, DatabaseService } from '@bymax-one/nest-database'

import type { IDatabaseAdapter } from '@bymax-one/nest-database'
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
