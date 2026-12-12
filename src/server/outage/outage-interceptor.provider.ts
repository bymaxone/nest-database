/**
 * The global binding of the outage interceptor.
 *
 * Layer: outage. The core module lists one factory provider under NestJS's `APP_INTERCEPTOR`.
 * NestJS applies a provider bound under that token to every handler of the application whichever
 * module declares it, so the translation does not depend on `isGlobal`. The factory returns the
 * interceptor, or a pass-through when the application turned the global translation off.
 */
import { APP_INTERCEPTOR } from '@nestjs/core'

import { BYMAX_DATABASE_OPTIONS } from '../bymax-database.constants'
import { DatabaseService } from '../services/database.service'
import { DatabaseOutageInterceptor } from './database-outage.interceptor'

import type { BymaxDatabaseModuleOptions } from '../interfaces/database-module-options.interface'
import type {
  CallHandler,
  ExecutionContext,
  FactoryProvider,
  NestInterceptor
} from '@nestjs/common'
import type { Observable } from 'rxjs'

/**
 * The interceptor registered when `isOutageTranslationEnabled` is `false`: it returns the
 * handler's stream, the very object it was given, and touches nothing else.
 */
const PASS_THROUGH_INTERCEPTOR: NestInterceptor = {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle()
  }
}

/**
 * Chooses what the module registers globally.
 *
 * @param database - The service the interceptor translates through.
 * @param options - The options the application gave; only `isOutageTranslationEnabled` is read.
 * @returns The pass-through when the option is `false`; a `DatabaseOutageInterceptor` otherwise.
 */
function chooseInterceptor(
  database: DatabaseService,
  options: BymaxDatabaseModuleOptions
): NestInterceptor {
  return options.isOutageTranslationEnabled === false
    ? PASS_THROUGH_INTERCEPTOR
    : new DatabaseOutageInterceptor(database)
}

/**
 * The provider the core module binds under `APP_INTERCEPTOR`.
 *
 * `DatabaseOutageInterceptor` itself reads no option and always translates: the option selects
 * only what the module registers globally. With `false` an instance an application binds with
 * `@UseInterceptors` still translates, and so does `DatabaseService.guard`. The provider is a
 * singleton: it has no `scope` key, so no request builds an instance.
 */
export const OUTAGE_INTERCEPTOR_PROVIDER: FactoryProvider<NestInterceptor> = {
  provide: APP_INTERCEPTOR,
  useFactory: chooseInterceptor,
  inject: [DatabaseService, BYMAX_DATABASE_OPTIONS]
}
