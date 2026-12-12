/**
 * `DatabaseOutageInterceptor`: the automatic translation of a database outage for route handlers.
 *
 * Layer: outage. It acts on the error path of the handler's stream only, asks the service to apply
 * the outage rule across every registered connection, and rethrows. It never renders a response:
 * the application's exception filter answers. `rxjs` is imported here and nowhere else in the core.
 */
import { HttpException, Inject, Injectable } from '@nestjs/common'
import { catchError, defer, throwError } from 'rxjs'

import { DatabaseService } from '../services/database.service'

import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common'
import type { Observable } from 'rxjs'

/**
 * Tells whether an error is an `HttpException`, a `DatabaseException` included.
 *
 * @param error - Any thrown value, including a Proxy whose `getPrototypeOf` trap throws.
 * @returns `true` for an `HttpException`; `false` for anything else and for a value that cannot
 *   be told apart. Never throws, so the interceptor can always rethrow what it was given.
 */
function isHttpException(error: unknown): boolean {
  try {
    return error instanceof HttpException
  } catch {
    return false
  }
}

/**
 * Applies the outage rule of `DatabaseService.translateOutage` to every route handler.
 *
 * The core module binds one instance under `APP_INTERCEPTOR`, so the application registers
 * nothing; an application that wants the translation on some controllers only sets
 * `isOutageTranslationEnabled: false` and applies the class with `@UseInterceptors`. The class
 * reads no option and always translates; the module chooses what it binds. It is a singleton: it
 * is not request-scoped and keeps no state between calls.
 *
 * It does not reach middleware and guards, which NestJS runs before interceptors, nor anything
 * that is not a request: a queue worker, a scheduled job, a lifecycle hook. That work calls
 * `DatabaseService.guard`. Using both is safe: `guard` translates first and the interceptor passes
 * a `DatabaseException` through.
 *
 * What it does with an error:
 *
 * - a `DatabaseException`, whatever its code, is rethrown by identity;
 * - any other `HttpException` is rethrown by identity, without its `cause` being inspected: it is
 *   a chosen answer;
 * - anything else in which a registered connection recognises an outage becomes the
 *   `database.unavailable` exception, the original error on `cause`, and one `unavailable` event;
 * - anything else is rethrown by identity: a defect stays a 500.
 */
@Injectable()
export class DatabaseOutageInterceptor implements NestInterceptor {
  /**
   * Builds the interceptor.
   *
   * @param database - The service whose `translateOutage` applies the rule.
   */
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  /**
   * Wraps the handler's stream so that an error leaves it translated when it is an outage.
   *
   * @param _context - The execution context; not inspected.
   * @param next - The rest of the pipeline.
   * @returns The handler's stream. On an error it fails with the outage exception when a
   *   registered connection recognises an outage in it, and with the error itself otherwise. A
   *   handler that throws synchronously while the stream is built is treated like a stream that
   *   errors.
   */
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return defer(() => next.handle()).pipe(
      catchError((error: unknown) => throwError(() => this.#decide(error)))
    )
  }

  /**
   * Chooses what the stream fails with.
   *
   * @param error - The error the handler's stream ended with.
   * @returns `error` itself for an `HttpException` and for anything no connection recognises; the
   *   outage exception otherwise.
   */
  #decide(error: unknown): unknown {
    if (isHttpException(error)) {
      return error
    }
    return this.database.translateOutage(error) ?? error
  }
}
