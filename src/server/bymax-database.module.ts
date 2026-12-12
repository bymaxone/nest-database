/**
 * `BymaxDatabaseModule`: the dynamic module of the core.
 *
 * Layer: module. It registers one to eight connections, opens their pools while its providers are
 * constructed, pings them at `OnModuleInit`, and closes them at `OnApplicationShutdown`, after
 * the HTTP server has stopped.
 */
import { Inject, Module } from '@nestjs/common'

import { BYMAX_DATABASE_EVENTS, BYMAX_DATABASE_OPTIONS } from './bymax-database.constants'
import { BymaxDatabaseModuleBase } from './bymax-database.module-definition'
import { createCoreProviders } from './bymax-database.providers'
import { validateOptions } from './config/validate-options'
import { createBootVerification } from './connection/boot-verification'
import { closeConnections, verifyConnectionsAtBoot } from './connection/connection-lifecycle'
import { BYMAX_DATABASE_REGISTRY } from './internal-tokens'
import { OUTAGE_INTERCEPTOR_PROVIDER } from './outage/outage-interceptor.provider'
import { DatabaseService } from './services/database.service'

import type {
  BYMAX_DATABASE_ASYNC_OPTIONS_TYPE,
  BYMAX_DATABASE_OPTIONS_TYPE
} from './bymax-database.module-definition'
import type { ConnectionRegistry } from './connection/connection-registry'
import type { DynamicModule, OnApplicationShutdown, OnModuleInit } from '@nestjs/common'

/**
 * The database module of the application.
 *
 * Register it once, with `forRoot` or `forRootAsync`, and inject `DatabaseService`:
 *
 * ```typescript
 * import { BymaxDatabaseModule } from '@bymax-one/nest-database'
 * import { createFakeAdapter } from '@bymax-one/nest-database/testing'
 *
 * @Module({
 *   imports: [
 *     BymaxDatabaseModule.forRootAsync({
 *       imports: [ConfigModule],
 *       inject: [ConfigService],
 *       useFactory: (config: ConfigService) => ({
 *         connections: [{ adapter: createFakeAdapter() }],
 *         shutdownTimeoutMs: config.get<number>('DATABASE_SHUTDOWN_MS')
 *       })
 *     })
 *   ]
 * })
 * export class AppModule {}
 * ```
 *
 * The module is global unless `isGlobal: false` is passed. It exports `DatabaseService`,
 * `BYMAX_DATABASE_OPTIONS` (the options the application gave) and `BYMAX_DATABASE_EVENTS`. It also
 * binds `DatabaseOutageInterceptor` to every route handler of the application, whatever `isGlobal`
 * says; `isOutageTranslationEnabled: false` makes that binding a pass-through.
 */
@Module({
  providers: [...createCoreProviders(), OUTAGE_INTERCEPTOR_PROVIDER],
  exports: [DatabaseService, BYMAX_DATABASE_OPTIONS, BYMAX_DATABASE_EVENTS]
})
export class BymaxDatabaseModule
  extends BymaxDatabaseModuleBase
  implements OnModuleInit, OnApplicationShutdown
{
  readonly #registry: ConnectionRegistry

  readonly #service: DatabaseService

  /**
   * Builds the module instance Nest keeps for its lifecycle hooks.
   *
   * @param registry - The registry; the module is constructed only after every adapter is open.
   * @param service - The service the boot ping runs through.
   */
  constructor(
    @Inject(BYMAX_DATABASE_REGISTRY) registry: ConnectionRegistry,
    @Inject(DatabaseService) service: DatabaseService
  ) {
    super()
    this.#registry = registry
    this.#service = service
  }

  /**
   * Registers the module with options known now.
   *
   * The options are validated here, before any provider exists, so a malformed registration fails
   * where it is written, with `database.invalid_options` or `database.adapter_incompatible`.
   *
   * @param options - The module options; `isGlobal` (default `true`) decides whether the module is
   *   global.
   * @returns The dynamic module.
   * @throws DatabaseException when the options are invalid.
   */
  static override forRoot(options: typeof BYMAX_DATABASE_OPTIONS_TYPE): DynamicModule {
    validateOptions(options)
    return super.forRoot(options)
  }

  /**
   * Registers the module with options resolved by a factory, a class or an existing provider.
   *
   * The options are validated when the factory resolves, before any adapter's `open` runs, so an
   * invalid registration fails the module's initialisation and opens nothing.
   *
   * @param options - What builds the options. `isGlobal` (default `true`) is read here, at the
   *   call site, because the flag must be known before the factory resolves.
   * @returns The dynamic module.
   */
  static override forRootAsync(options: typeof BYMAX_DATABASE_ASYNC_OPTIONS_TYPE): DynamicModule {
    return super.forRootAsync(options)
  }

  /**
   * Pings every connection that is not lazy, in declaration order.
   *
   * @throws DatabaseException `database.unavailable` naming the connection when a ping fails as an
   *   outage; any other failure is rethrown unchanged, by identity.
   */
  async onModuleInit(): Promise<void> {
    await verifyConnectionsAtBoot(
      this.#registry,
      createBootVerification(this.#registry, (name) => this.#service.ping({ connection: name }))
    )
  }

  /**
   * Closes every connection in reverse declaration order within `shutdownTimeoutMs`. Nest runs
   * this after the HTTP server has stopped, which is why `OnModuleDestroy` is not used: it runs
   * before, and a pool closed there fails every request still in flight.
   *
   * @returns Resolves once every connection is closed or given up on; never rejects.
   */
  async onApplicationShutdown(): Promise<void> {
    await closeConnections(this.#registry)
  }
}
