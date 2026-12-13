/**
 * Unit tests for `BymaxDatabaseAdminModule`.
 *
 * Layer: unit.
 * Goal: `forRoot()`, `forRoot(options)` and `forRootAsync` all wire; the module is global only
 * when asked; a malformed option fails the boot with `database.invalid_options`; and wiring
 * performs no read, so a server that is down never stops the application.
 * Mocks: fake adapters.
 */
import 'reflect-metadata'

import { Inject, Injectable, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BymaxDatabaseModule,
  DATABASE_ERROR_CODES,
  DatabaseException
} from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { BYMAX_DATABASE_ADMIN_OPTIONS } from './bymax-database-admin.constants'
import { BymaxDatabaseAdminModule } from './bymax-database-admin.module'
import { DatabaseAdminService } from './services/database-admin.service'

import type {
  BymaxDatabaseAdminModuleOptions,
  ResolvedDatabaseAdminOptions
} from './interfaces/database-admin-options.interface'
import type { DynamicModule } from '@nestjs/common'
import type { TestingModule } from '@nestjs/testing'

/** Where a test's fake adapter counts the reads it was asked for. */
interface ReadCount {
  reads: number
}

/**
 * Builds a core module on one fake adapter whose every read rejects and is counted.
 *
 * @param count - Incremented by every read.
 * @param isLazy - Whether the boot-time ping is skipped.
 * @param ping - What the adapter's ping does.
 * @returns The core module.
 */
function coreModule(
  count: ReadCount,
  isLazy = false,
  ping: () => Promise<void> = () => Promise.resolve()
): DynamicModule {
  const fail = (): Promise<never> => {
    count.reads += 1
    return Promise.reject(new Error('the server is down'))
  }
  const adapter = createFakeAdapter({
    ping,
    reads: {
      storeSize: fail,
      datasets: fail,
      sessions: fail,
      adminAccess: fail,
      slowOperationSource: fail,
      serverVersion: fail,
      slowOperations: fail,
      section: fail
    }
  })
  return BymaxDatabaseModule.forRoot({ connections: [{ adapter, isLazy }] })
}

/**
 * Compiles a testing module of the core and one admin registration.
 *
 * @param admin - The admin registration.
 * @param count - Where the adapter counts reads.
 * @returns The compiled module.
 */
async function compile(
  admin: DynamicModule,
  count: ReadCount = { reads: 0 }
): Promise<TestingModule> {
  return Test.createTestingModule({ imports: [coreModule(count), admin] }).compile()
}

/**
 * Returns what a promise rejects with.
 *
 * @param promise - The promise to await.
 * @returns The rejection, or `undefined` when the promise resolved.
 */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  return undefined
}

describe('BymaxDatabaseAdminModule: registration', () => {
  /**
   * `forRoot()` with no argument.
   *
   * Every option has a default, so the application can register the module bare and the options
   * provider resolves to the defaults.
   */
  it('wires with no argument and resolves the defaults', async () => {
    // Arrange / Act
    const moduleRef = await compile(BymaxDatabaseAdminModule.forRoot())
    const options = moduleRef.get<ResolvedDatabaseAdminOptions>(BYMAX_DATABASE_ADMIN_OPTIONS)

    // Assert
    expect(options.maxLimit).toBe(100)
    expect(options.defaultLimit).toBe(20)
    await moduleRef.close()
  })

  /**
   * `forRoot(options)`.
   *
   * A given option replaces its default and the others keep theirs.
   */
  it('wires with options and resolves them', async () => {
    // Arrange / Act
    const moduleRef = await compile(BymaxDatabaseAdminModule.forRoot({ maxLimit: 50 }))
    const options = moduleRef.get<ResolvedDatabaseAdminOptions>(BYMAX_DATABASE_ADMIN_OPTIONS)

    // Assert
    expect(options.maxLimit).toBe(50)
    expect(options.readTimeoutMs).toBe(2000)
    await moduleRef.close()
  })

  /**
   * `forRootAsync({ useFactory })`.
   *
   * The factory's result is validated and resolved like the options of `forRoot`.
   */
  it('wires with an async factory', async () => {
    // Arrange
    const admin = BymaxDatabaseAdminModule.forRootAsync({
      useFactory: () => Promise.resolve({ clientLimit: 3 })
    })

    // Act
    const moduleRef = await compile(admin)
    const options = moduleRef.get<ResolvedDatabaseAdminOptions>(BYMAX_DATABASE_ADMIN_OPTIONS)

    // Assert
    expect(options.clientLimit).toBe(3)
    await moduleRef.close()
  })

  /**
   * `forRootAsync({ imports, inject, useFactory, isGlobal })`.
   *
   * The factory receives what it injects from an imported module.
   */
  it('wires with imports, inject and isGlobal', async () => {
    // Arrange
    const SETTINGS = Symbol('SETTINGS')
    const settings: DynamicModule = {
      module: class SettingsModule {
        readonly name = 'settings'
      },
      providers: [{ provide: SETTINGS, useValue: { limit: 7 } }],
      exports: [SETTINGS]
    }
    const admin = BymaxDatabaseAdminModule.forRootAsync({
      imports: [settings],
      inject: [SETTINGS],
      useFactory: (...args: unknown[]) => ({ maxLimit: (args[0] as { limit: number }).limit * 10 }),
      isGlobal: true
    })

    // Act
    const moduleRef = await compile(admin)
    const options = moduleRef.get<ResolvedDatabaseAdminOptions>(BYMAX_DATABASE_ADMIN_OPTIONS)

    // Assert
    expect(admin.global).toBe(true)
    expect(options.maxLimit).toBe(70)
    await moduleRef.close()
  })

  /**
   * The global flag.
   *
   * Not global unless `isGlobal: true`, in `forRoot` and in `forRootAsync`.
   */
  it('is global only when isGlobal is true', () => {
    // Arrange / Act / Assert
    expect(BymaxDatabaseAdminModule.forRoot().global).toBe(false)
    expect(BymaxDatabaseAdminModule.forRoot({ isGlobal: false }).global).toBe(false)
    expect(BymaxDatabaseAdminModule.forRoot({ isGlobal: true }).global).toBe(true)
    expect(BymaxDatabaseAdminModule.forRootAsync({ useFactory: () => ({}) }).global).toBe(false)
    expect(
      BymaxDatabaseAdminModule.forRootAsync({ useFactory: () => ({}), isGlobal: true }).global
    ).toBe(true)
  })

  /**
   * `isGlobal: undefined` is not `true`.
   *
   * A JavaScript caller can pass `undefined`, which replaces the default in the merge, and the
   * module stays private.
   */
  it('is not global when isGlobal is given as undefined', () => {
    // Arrange
    const options = { isGlobal: undefined } as unknown as BymaxDatabaseAdminModuleOptions

    // Act
    const registration = BymaxDatabaseAdminModule.forRoot(options)

    // Assert
    expect(registration.global).toBe(false)
  })

  /**
   * The options flag is not an option.
   *
   * The builder strips `isGlobal` before the options provider, so it never reaches the resolver and
   * the resolved options carry no such member.
   */
  it('keeps isGlobal out of the resolved options', async () => {
    // Arrange / Act
    const moduleRef = await compile(BymaxDatabaseAdminModule.forRoot({ isGlobal: true }))
    const options = moduleRef.get<ResolvedDatabaseAdminOptions>(BYMAX_DATABASE_ADMIN_OPTIONS)

    // Assert
    expect(Object.keys(options)).not.toContain('isGlobal')
    await moduleRef.close()
  })
})

describe('BymaxDatabaseAdminModule: malformed options', () => {
  /**
   * A malformed option of `forRoot`.
   *
   * It fails the boot with `database.invalid_options` naming the path and not the value.
   */
  it('fails compile with database.invalid_options for a bad option', async () => {
    // Arrange
    const admin = BymaxDatabaseAdminModule.forRoot({ maxLimit: 501 })

    // Act
    const error = await rejectionOf(compile(admin))

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect((error as DatabaseException).details).toStrictEqual({
      option: 'maxLimit',
      rule: 'must be an integer from 1 to 500'
    })
  })

  /**
   * A malformed result of an async factory.
   *
   * The factory's result is validated the same way.
   */
  it('fails compile with database.invalid_options for a bad factory result', async () => {
    // Arrange
    const admin = BymaxDatabaseAdminModule.forRootAsync({
      useFactory: () => ({ additionalSensitivePatterns: ['ab'] })
    })

    // Act
    const error = await rejectionOf(compile(admin))

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect((error as DatabaseException).details).toStrictEqual({
      option: 'additionalSensitivePatterns[0]',
      rule: 'must have 3 to 64 UTF-16 units'
    })
  })
})

describe('BymaxDatabaseAdminModule: the service', () => {
  /**
   * The service resolves from DI.
   *
   * Registered beside the core module, the module provides `DatabaseAdminService`, built on the
   * core service, the core's options and the resolved admin options.
   */
  it('provides DatabaseAdminService', async () => {
    // Arrange / Act
    const moduleRef = await compile(BymaxDatabaseAdminModule.forRoot())

    // Assert
    expect(moduleRef.get(DatabaseAdminService)).toBeInstanceOf(DatabaseAdminService)
    expect(moduleRef.get(DatabaseAdminService).listConnections()).toHaveLength(1)
    await moduleRef.close()
  })

  /**
   * The service is exported.
   *
   * A module that imports the admin module can inject the service.
   */
  it('exports DatabaseAdminService to the modules that import it', async () => {
    // Arrange
    @Injectable()
    class Consumer {
      constructor(@Inject(DatabaseAdminService) readonly admin: DatabaseAdminService) {}
    }
    @Module({ imports: [BymaxDatabaseAdminModule.forRoot()], providers: [Consumer] })
    class FeatureModule {}

    // Act
    const moduleRef = await Test.createTestingModule({
      imports: [coreModule({ reads: 0 }), FeatureModule]
    }).compile()

    // Assert
    expect(moduleRef.get(Consumer).admin).toBeInstanceOf(DatabaseAdminService)
    await moduleRef.close()
  })

  /**
   * No core module in scope.
   *
   * Without `BymaxDatabaseModule` the service cannot resolve `DatabaseService` and the compile
   * fails.
   */
  it('fails to compile without BymaxDatabaseModule in scope', async () => {
    // Arrange
    const build = Test.createTestingModule({
      imports: [BymaxDatabaseAdminModule.forRoot()]
    }).compile()

    // Act
    const error = await rejectionOf(build)

    // Assert
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(DatabaseException)
  })
})

describe('BymaxDatabaseAdminModule: wiring performs no read', () => {
  /**
   * A server that rejects every read.
   *
   * The application boots, initialises and shuts down, and the adapter was asked for no admin
   * read at all.
   */
  it('initialises when every read of the adapter rejects', async () => {
    // Arrange
    const count: ReadCount = { reads: 0 }
    const moduleRef = await compile(BymaxDatabaseAdminModule.forRoot(), count)

    // Act
    await moduleRef.init()

    // Assert
    expect(count.reads).toBe(0)
    await moduleRef.close()
  })

  /**
   * A lazy connection whose ping fails.
   *
   * `isLazy` skips the boot ping, so the unreachable server does not stop the boot, and the admin
   * module adds no read of its own.
   */
  it('initialises with a lazy connection whose ping fails', async () => {
    // Arrange
    const count: ReadCount = { reads: 0 }
    const core = coreModule(count, true, () => Promise.reject(new Error('the server is down')))
    const moduleRef = await Test.createTestingModule({
      imports: [core, BymaxDatabaseAdminModule.forRoot()]
    }).compile()

    // Act
    await moduleRef.init()

    // Assert
    expect(count.reads).toBe(0)
    await moduleRef.close()
  })
})
