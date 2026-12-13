/**
 * `BymaxDatabaseAdminModule`: the dynamic module of the admin subpath.
 *
 * Layer: module. It resolves the options into the frozen object the service reads and performs no
 * read: a database that is down, a role without privileges or an absent extension never stop the
 * boot, and only a malformed option does.
 */
import { Module } from '@nestjs/common'

import { BYMAX_DATABASE_ADMIN_OPTIONS } from './bymax-database-admin.constants'
import { BymaxDatabaseAdminModuleBase } from './bymax-database-admin.module-definition'
import { resolveAdminOptions } from './config/resolve-admin-options'
import { BYMAX_DATABASE_ADMIN_RAW_OPTIONS } from './internal-tokens'
import { DatabaseAdminService } from './services/database-admin.service'

import type {
  BYMAX_DATABASE_ADMIN_ASYNC_OPTIONS_TYPE,
  BYMAX_DATABASE_ADMIN_OPTIONS_TYPE
} from './bymax-database-admin.module-definition'
import type {
  BymaxDatabaseAdminModuleOptions,
  ResolvedDatabaseAdminOptions
} from './interfaces/database-admin-options.interface'
import type { DynamicModule } from '@nestjs/common'

/**
 * The admin module of the application.
 *
 * `BymaxDatabaseModule` must be resolvable from the importing module: the module is global by
 * default, otherwise import it where the admin module is imported. The admin module is not global
 * unless `isGlobal: true` is passed.
 *
 * ```typescript
 * @Module({
 *   imports: [
 *     BymaxDatabaseModule.forRoot({ connections: [{ adapter }] }),
 *     BymaxDatabaseAdminModule.forRoot({ maxLimit: 50 })
 *   ]
 * })
 * export class AppModule {}
 * ```
 *
 * It ships no controller, no guard and no authentication: the application exposes the service
 * behind its own authorization.
 */
@Module({
  providers: [
    {
      provide: BYMAX_DATABASE_ADMIN_OPTIONS,
      inject: [BYMAX_DATABASE_ADMIN_RAW_OPTIONS],
      useFactory: (options: unknown): ResolvedDatabaseAdminOptions =>
        resolveAdminOptions(options as BymaxDatabaseAdminModuleOptions | undefined)
    },
    DatabaseAdminService
  ],
  exports: [BYMAX_DATABASE_ADMIN_OPTIONS, DatabaseAdminService]
})
export class BymaxDatabaseAdminModule extends BymaxDatabaseAdminModuleBase {
  /**
   * Registers the module with options known now.
   *
   * The options are validated when the providers are built, so a malformed one fails the boot
   * with `database.invalid_options`.
   *
   * @param options - The module options; omitted means every default. `isGlobal` (default
   *   `false`) decides whether the module is global.
   * @returns The dynamic module.
   */
  static override forRoot(options: typeof BYMAX_DATABASE_ADMIN_OPTIONS_TYPE = {}): DynamicModule {
    return super.forRoot(options)
  }

  /**
   * Registers the module with options resolved by a factory, a class or an existing provider.
   *
   * The result is validated the same way as the options of `forRoot`.
   *
   * @param options - What builds the options. `isGlobal` (default `false`) is read here, at the
   *   call site, because the flag must be known before the factory resolves.
   * @returns The dynamic module.
   */
  static override forRootAsync(
    options: typeof BYMAX_DATABASE_ADMIN_ASYNC_OPTIONS_TYPE
  ): DynamicModule {
    return super.forRootAsync(options)
  }
}
