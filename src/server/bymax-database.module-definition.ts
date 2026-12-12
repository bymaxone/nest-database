/**
 * The module definition built by `ConfigurableModuleBuilder`.
 *
 * Layer: module. The builder generates the static `forRoot` and `forRootAsync` of the module and
 * the provider of the options the application gave, under `BYMAX_DATABASE_OPTIONS`. `isGlobal` is
 * an extra: the builder strips it from the options provider and hands it to the transform, which
 * maps it onto `DynamicModule.global`, so the flag is decided at the call site, before any factory
 * resolves, and never through `@Global()`.
 */
import { ConfigurableModuleBuilder } from '@nestjs/common'

import { BYMAX_DATABASE_OPTIONS } from './bymax-database.constants'

import type { BymaxDatabaseModuleOptions } from './interfaces/database-module-options.interface'

/** The members of the registration that shape the module and are not options. */
export interface BymaxDatabaseModuleExtras {
  /** Whether the module is global. Default: `true`. */
  isGlobal?: boolean
}

/**
 * What the builder generates: the base class of the module, and two types that exist only to be
 * named (reading either as a value throws).
 */
export const {
  ConfigurableModuleClass: BymaxDatabaseModuleBase,
  OPTIONS_TYPE: BYMAX_DATABASE_OPTIONS_TYPE,
  ASYNC_OPTIONS_TYPE: BYMAX_DATABASE_ASYNC_OPTIONS_TYPE
} = new ConfigurableModuleBuilder<BymaxDatabaseModuleOptions>({
  optionsInjectionToken: BYMAX_DATABASE_OPTIONS
})
  .setClassMethodName('forRoot')
  .setExtras<BymaxDatabaseModuleExtras>({ isGlobal: true }, (definition, extras) => ({
    ...definition,
    // The extras are merged over the default, so an `isGlobal` given as `undefined` replaces it:
    // the module is global unless the application said `false`.
    global: extras.isGlobal ?? true
  }))
  .build()
