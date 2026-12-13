/**
 * The module definition built by `ConfigurableModuleBuilder`.
 *
 * Layer: module. The builder generates the static `forRoot` and `forRootAsync` of the module and
 * the provider of the options the application gave, under an internal token: the module resolves
 * those options into the frozen ones it publishes under `BYMAX_DATABASE_ADMIN_OPTIONS`. `isGlobal`
 * is an extra: the builder strips it from the options provider and hands it to the transform,
 * which maps it onto `DynamicModule.global`, so the flag is decided at the call site, before any
 * factory resolves, and never through `@Global()`.
 */
import { ConfigurableModuleBuilder } from '@nestjs/common'

import { BYMAX_DATABASE_ADMIN_RAW_OPTIONS } from './internal-tokens'

import type { BymaxDatabaseAdminModuleOptions } from './interfaces/database-admin-options.interface'

/** The members of the registration that shape the module and are not options. */
export interface BymaxDatabaseAdminModuleExtras {
  /** Whether the module is global. Default: `false`. */
  isGlobal?: boolean
}

/**
 * What the builder generates: the base class of the module, and two types that exist only to be
 * named (reading either as a value throws).
 */
export const {
  ConfigurableModuleClass: BymaxDatabaseAdminModuleBase,
  OPTIONS_TYPE: BYMAX_DATABASE_ADMIN_OPTIONS_TYPE,
  ASYNC_OPTIONS_TYPE: BYMAX_DATABASE_ADMIN_ASYNC_OPTIONS_TYPE
} = new ConfigurableModuleBuilder<BymaxDatabaseAdminModuleOptions>({
  optionsInjectionToken: BYMAX_DATABASE_ADMIN_RAW_OPTIONS
})
  .setClassMethodName('forRoot')
  .setExtras<BymaxDatabaseAdminModuleExtras>({ isGlobal: false }, (definition, extras) => ({
    ...definition,
    // The extras are merged over the default, so an `isGlobal` given as `undefined` replaces it:
    // the module is global only when the application said `true`.
    global: extras.isGlobal ?? false
  }))
  .build()
