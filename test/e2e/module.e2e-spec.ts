/**
 * The module against a real PostgreSQL server: every registration form with one, two and eight
 * connections, the boot with the server down, a lazy connection, and a boot with a wrong password.
 */
import { Inject, Injectable, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { DatabaseError } from 'pg'

import {
  BymaxDatabaseModule,
  DATABASE_ERROR_CODES,
  DatabaseException,
  DatabaseService,
  MAX_DATABASE_CONNECTIONS
} from '@bymax-one/nest-database'
import { postgresAdapter } from '@bymax-one/nest-database/postgres'

import { adapterOptions } from './support/postgres-adapter'
import { startPostgres } from './support/postgres-container'

import type { PostgresServer } from './support/postgres-container'
import type {
  BymaxDatabaseModuleOptions,
  DatabaseConnectionOptions
} from '@bymax-one/nest-database'
import type { DynamicModule } from '@nestjs/common'
import type { TestingModule } from '@nestjs/testing'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one test may take, a server restart included. */
const TEST_TIMEOUT_MS = 120_000

/** What the factory classes read the connection count from. */
const SETTINGS = Symbol('E2E_SETTINGS')

/** What a settings provider carries. */
interface Settings {
  /** How many connections to register. */
  readonly count: number
  /** The server the adapters connect to. */
  readonly server: PostgresServer
}

/**
 * Names `count` connections `c1`, `c2` and so on.
 *
 * @param count - How many names.
 * @returns The names, in order.
 */
function namesOf(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `c${String(index + 1)}`)
}

/**
 * Builds the connections of a registration: one unnamed, or `count` named ones, each its own
 * adapter to the same server.
 *
 * @param server - The server.
 * @param count - How many connections.
 * @returns The connection options.
 */
function connectionsOf(server: PostgresServer, count: number): DatabaseConnectionOptions[] {
  if (count === 1) {
    return [{ adapter: postgresAdapter(adapterOptions(server)) }]
  }
  return namesOf(count).map((name) => ({
    name,
    adapter: postgresAdapter(adapterOptions(server))
  }))
}

/** Builds the options the factory classes hand out. */
@Injectable()
class OptionsFactory {
  /**
   * @param settings - How many connections to register, and where.
   */
  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  /**
   * Builds the options.
   *
   * @returns The module options.
   */
  create(): BymaxDatabaseModuleOptions {
    return { connections: connectionsOf(this.settings.server, this.settings.count) }
  }
}

/** Provides the settings, and the factory class `useExisting` points at. */
@Module({})
class SettingsModule {
  /**
   * Registers the settings.
   *
   * @param settings - What the factories read.
   * @returns The dynamic module.
   */
  static with(settings: Settings): DynamicModule {
    return {
      module: SettingsModule,
      providers: [{ provide: SETTINGS, useValue: settings }, OptionsFactory],
      exports: [SETTINGS, OptionsFactory]
    }
  }
}

/** How the module's options are produced. */
type Registration = 'forRoot' | 'useFactory' | 'useClass' | 'useExisting'

/**
 * Registers the module in one of its four forms.
 *
 * @param form - How the options are produced.
 * @param server - The server the adapters connect to.
 * @param count - How many connections.
 * @returns The testing module builder's imports.
 */
function registrationOf(
  form: Registration,
  server: PostgresServer,
  count: number
): DynamicModule[] {
  const settings = SettingsModule.with({ count, server })
  switch (form) {
    case 'forRoot':
      return [BymaxDatabaseModule.forRoot({ connections: connectionsOf(server, count) })]
    case 'useFactory':
      return [
        BymaxDatabaseModule.forRootAsync({
          imports: [settings],
          inject: [SETTINGS],
          useFactory: (config: unknown): BymaxDatabaseModuleOptions => {
            const { count: wanted } = config as Settings
            return { connections: connectionsOf(server, wanted) }
          }
        })
      ]
    case 'useClass':
      return [BymaxDatabaseModule.forRootAsync({ imports: [settings], useClass: OptionsFactory })]
    case 'useExisting':
      return [
        BymaxDatabaseModule.forRootAsync({ imports: [settings], useExisting: OptionsFactory })
      ]
  }
}

/**
 * Closes a testing module, tolerating one that never started.
 *
 * @param moduleRef - The module, when it was built.
 * @returns Resolves when the module is closed.
 */
async function closeQuietly(moduleRef: TestingModule | undefined): Promise<void> {
  if (moduleRef !== undefined) {
    await moduleRef.close().catch(() => undefined)
  }
}

/**
 * Returns how a promise ended.
 *
 * @param promise - The promise.
 * @returns The rejection, or `undefined` when it resolved.
 */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error
  )
}

describe('the module against PostgreSQL 19', () => {
  let started: PostgresServer | undefined
  let moduleRef: TestingModule | undefined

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
    started = await startPostgres(19)
  }, SUITE_SETUP_TIMEOUT_MS)

  afterEach(async () => {
    await closeQuietly(moduleRef)
    moduleRef = undefined
    // A test that stopped the server leaves it running for the next one.
    await started?.startServer()
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    await started?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  describe.each<Registration>(['forRoot', 'useFactory', 'useClass', 'useExisting'])(
    'registered with %s',
    (form) => {
      it.each([1, 2, MAX_DATABASE_CONNECTIONS])(
        'registers %i connection(s), each answering a ping',
        async (count) => {
          // Scenario: the registration form boots against the real server and every connection
          // answers on its own pool.
          moduleRef = await Test.createTestingModule({
            imports: registrationOf(form, server(), count)
          }).compile()
          await moduleRef.init()
          const database = moduleRef.get(DatabaseService)

          const names = namesOf(count)
          const expected = count === 1 ? ['default'] : names
          expect(database.connectionNames()).toStrictEqual(expected)
          for (const connection of expected) {
            await database.ping({ connection })
            expect(database.engineOf(connection)).toBe('postgres')
          }
        },
        TEST_TIMEOUT_MS
      )
    }
  )

  it(
    'fails the boot of a connection that is not lazy with database.unavailable naming it and no host',
    async () => {
      // Scenario: the server is down at boot; the failure names the connection and carries no host.
      await server().stopServer()
      moduleRef = await Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [{ name: 'orders', adapter: postgresAdapter(adapterOptions(server())) }]
          })
        ]
      }).compile()

      const failure = await rejectionOf(moduleRef.init())

      expect(failure).toBeInstanceOf(DatabaseException)
      const exception = failure as DatabaseException
      expect(exception.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
      expect(exception.details?.connection).toBe('orders')
      const visible = JSON.stringify({ message: exception.message, details: exception.details })
      expect(visible).not.toContain(server().host)
      expect(visible).not.toContain(String(server().port))
    },
    TEST_TIMEOUT_MS
  )

  it(
    'boots a lazy connection with the server down and fails its first use with database.unavailable',
    async () => {
      // Scenario: isLazy skips the boot ping, so the outage shows at the first use.
      await server().stopServer()
      moduleRef = await Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [
              { name: 'orders', isLazy: true, adapter: postgresAdapter(adapterOptions(server())) }
            ]
          })
        ]
      }).compile()
      await moduleRef.init()

      const failure = await rejectionOf(
        moduleRef.get(DatabaseService).ping({ connection: 'orders' })
      )

      expect(failure).toBeInstanceOf(DatabaseException)
      expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'fails the boot with database.unavailable and the authentication error on cause for a wrong password',
    async () => {
      // Scenario: the typed reason is the signal; the driver's message names the user and stays on cause.
      moduleRef = await Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [
              {
                adapter: postgresAdapter(adapterOptions(server(), { password: 'not-the-password' }))
              }
            ]
          })
        ]
      }).compile()

      const failure = await rejectionOf(moduleRef.init())

      expect(failure).toBeInstanceOf(DatabaseException)
      const exception = failure as DatabaseException
      expect(exception.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
      expect(exception.details).toStrictEqual({
        connection: 'default',
        reason: 'authentication_failed'
      })
      expect(exception.cause).toBeInstanceOf(DatabaseError)
      expect((exception.cause as DatabaseError).code).toBe('28P01')
      expect(JSON.stringify([exception.message, exception.details])).not.toContain(
        server().superuser.user
      )
    },
    TEST_TIMEOUT_MS
  )
})
