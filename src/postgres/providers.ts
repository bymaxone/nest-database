/**
 * The providers that make a connection's `pg.Pool` injectable by a typed token.
 *
 * Layer: PostgreSQL adapter, NestJS integration. The token is a `Symbol` per connection name, the
 * provider resolves the pool through `DatabaseService.handle(name)` after checking that the
 * connection's engine is `postgres`, and the parameter decorator injects by that token. The core is
 * imported by package specifier, and every injection names its token explicitly because the build
 * emits no decorator metadata. `pg` appears here only in a type-only export.
 */
import { Inject } from '@nestjs/common'

import { DATABASE_ERROR_CODES, DatabaseException, DatabaseService } from '@bymax-one/nest-database'

import type { FactoryProvider } from '@nestjs/common'
import type { Pool } from 'pg'

export type { Pool, PoolClient } from 'pg'

/** The name every helper uses when none is given. */
const DEFAULT_CONNECTION_NAME = 'default'

/** The engine this adapter speaks. */
const POSTGRES_ENGINE = 'postgres'

/** One `Symbol` per connection name, created on first use. */
const POOL_TOKENS = new Map<string, symbol>()

/**
 * The injection token of a connection's pool.
 *
 * One `Symbol` per name, the same on every call and never a `Symbol.for` registry entry. The name
 * is not validated here: the registry validated the names it registered, and a name that is not
 * registered fails when the provider resolves.
 *
 * @param name - The connection name. Default: `'default'`.
 * @returns The token.
 */
export function getPostgresPoolToken(name: string = DEFAULT_CONNECTION_NAME): symbol {
  const existing = POOL_TOKENS.get(name)
  if (existing !== undefined) {
    return existing
  }
  const created = Symbol(`BYMAX_DATABASE_POSTGRES_POOL:${name}`)
  POOL_TOKENS.set(name, created)
  return created
}

/**
 * A provider resolving the pool of a connection from `DatabaseService`.
 *
 * The provider returns the adapter's own pool object, the one the library disposes. Registering it
 * against a connection of another engine fails the boot.
 *
 * @param name - The connection name. Default: `'default'`.
 * @returns The provider, injecting `DatabaseService` by its class token.
 * @throws DatabaseException `database.connection_not_found` for a name that is not registered and
 *   `database.invalid_options` (`details`: `connection` and `engine`) for a connection whose engine
 *   is not `postgres`, both when the provider resolves.
 */
export function providePostgresPool(name: string = DEFAULT_CONNECTION_NAME): FactoryProvider<Pool> {
  return {
    provide: getPostgresPoolToken(name),
    inject: [DatabaseService],
    useFactory: (database: DatabaseService): Pool => {
      const engine = database.engineOf(name)
      if (engine !== POSTGRES_ENGINE) {
        throw new DatabaseException(DATABASE_ERROR_CODES.INVALID_OPTIONS, {
          connection: name,
          engine
        })
      }
      return database.handle<Pool>(name)
    }
  }
}

/**
 * Parameter decorator that injects the pool of a connection: `@Inject(getPostgresPoolToken(name))`.
 *
 * @param name - The connection name. Default: `'default'`.
 * @returns The decorator.
 */
export function InjectPostgresPool(name?: string): ParameterDecorator {
  return Inject(getPostgresPoolToken(name))
}
