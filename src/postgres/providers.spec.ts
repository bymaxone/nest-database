/**
 * Unit tests for the pool providers.
 *
 * Layer: unit.
 * Goal: the token is one `Symbol` per name and never a registry entry; the provider resolves the
 * adapter's own pool through `DatabaseService`, refuses a connection of another engine and an
 * unknown name at boot without a host, a URL or a credential in the error; and the parameter
 * decorator injects by that token in a Nest module.
 * Mocks: the core's fake adapter, declared as engine `postgres`, stands in for the real adapter.
 */
import 'reflect-metadata'

import { Inject, Injectable } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BymaxDatabaseModule,
  DATABASE_ERROR_CODES,
  DatabaseException,
  DatabaseService
} from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { asPool } from '../../test/support/casts'
import { getPostgresPoolToken, InjectPostgresPool, providePostgresPool } from './providers'

import type { Pool } from 'pg'

/** The pool object the fake adapter hands out for the default connection. */
const DEFAULT_POOL = asPool({ kind: 'default pool' })

/** The pool object of the connection named `replica`. */
const REPLICA_POOL = asPool({ kind: 'replica pool' })

/** A consumer of the default pool. */
@Injectable()
class DefaultPoolUser {
  constructor(@InjectPostgresPool() readonly pool: Pool) {}
}

/** A consumer of the pool named `replica`. */
@Injectable()
class ReplicaPoolUser {
  constructor(@InjectPostgresPool('replica') readonly pool: Pool) {}
}

/** A consumer that injects the default pool by the token itself. */
@Injectable()
class TokenUser {
  constructor(@Inject(getPostgresPoolToken()) readonly pool: Pool) {}
}

/**
 * Reads what compiling a module rejects with.
 *
 * @param compile - Compiles the module.
 * @returns The rejection reason.
 */
async function bootFailure(compile: () => Promise<unknown>): Promise<unknown> {
  try {
    await compile()
  } catch (error) {
    return error
  }
  throw new Error('The module compiled, and a boot failure was expected.')
}

describe('getPostgresPoolToken', () => {
  /** The token is a Symbol, the same on every call. */
  it('returns the same symbol on every call', () => {
    // Scenario: a provider and an injection site built apart meet on one token.
    const first = getPostgresPoolToken('main_db')
    const second = getPostgresPoolToken('main_db')

    expect(typeof first).toBe('symbol')
    expect(second).toBe(first)
  })

  /** Without a name the token is the one of `default`. */
  it('uses the name default when none is given', () => {
    // Scenario: the omitted name and the explicit `default` are one token.
    expect(getPostgresPoolToken()).toBe(getPostgresPoolToken('default'))
  })

  /** Two names are two tokens. */
  it('returns different symbols for different names', () => {
    // Scenario: two connections never share an injection token.
    expect(getPostgresPoolToken('alpha')).not.toBe(getPostgresPoolToken('beta'))
  })

  /** The token is never a `Symbol.for` registry entry. */
  it('is not a global registry symbol', () => {
    // Scenario: another package using Symbol.for with the same text cannot collide.
    const token = getPostgresPoolToken('registry_check')

    expect(Symbol.keyFor(token)).toBeUndefined()
    expect(token).not.toBe(Symbol.for(token.description ?? ''))
  })

  /** The description names the token's purpose and the connection. */
  it('describes the token by the connection name', () => {
    // Scenario: a missing-provider error from Nest names the token readably.
    expect(getPostgresPoolToken('billing').description).toBe('BYMAX_DATABASE_POSTGRES_POOL:billing')
    expect(getPostgresPoolToken().description).toBe('BYMAX_DATABASE_POSTGRES_POOL:default')
  })
})

describe('providePostgresPool', () => {
  /** The provider is a factory provider on the token, injecting the service by its class. */
  it('is a factory provider on the token of the name', () => {
    // Scenario: the shape Nest reads.
    const provider = providePostgresPool('replica')

    expect(provider.provide).toBe(getPostgresPoolToken('replica'))
    expect(provider.inject).toStrictEqual([DatabaseService])
    expect(typeof provider.useFactory).toBe('function')
    expect(provider).not.toHaveProperty('scope')
  })

  /** Without a name the provider is the one of `default`. */
  it('provides the default connection when no name is given', () => {
    // Scenario: the omitted name is `default`.
    expect(providePostgresPool().provide).toBe(getPostgresPoolToken('default'))
  })

  /** The adapter's own pool object reaches the consumer. */
  it('injects the very object the adapter hands out', async () => {
    // Scenario: AC-19: the application receives the pool the library disposes.
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [
            { adapter: createFakeAdapter({ engine: 'postgres', handle: DEFAULT_POOL }) }
          ]
        })
      ],
      providers: [providePostgresPool(), DefaultPoolUser]
    }).compile()

    expect(moduleRef.get(DefaultPoolUser).pool).toBe(DEFAULT_POOL)
    expect(moduleRef.get(getPostgresPoolToken())).toBe(DEFAULT_POOL)
    await moduleRef.close()
  })

  /** The decorator and the token are the same injection. */
  it('injects the same object through the decorator and through the token', async () => {
    // Scenario: `@InjectPostgresPool()` equals `@Inject(getPostgresPoolToken())`.
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [
            { adapter: createFakeAdapter({ engine: 'postgres', handle: DEFAULT_POOL }) }
          ]
        })
      ],
      providers: [providePostgresPool(), DefaultPoolUser, TokenUser]
    }).compile()

    expect(moduleRef.get(TokenUser).pool).toBe(moduleRef.get(DefaultPoolUser).pool)
    await moduleRef.close()
  })

  /** Two connections each give their own pool under their own name. */
  it('injects each connection its own pool by name', async () => {
    // Scenario: a primary and a replica never trade pools.
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [
            { adapter: createFakeAdapter({ engine: 'postgres', handle: DEFAULT_POOL }) },
            {
              name: 'replica',
              adapter: createFakeAdapter({ engine: 'postgres', handle: REPLICA_POOL })
            }
          ]
        })
      ],
      providers: [
        providePostgresPool(),
        providePostgresPool('replica'),
        DefaultPoolUser,
        ReplicaPoolUser
      ]
    }).compile()

    expect(moduleRef.get(DefaultPoolUser).pool).toBe(DEFAULT_POOL)
    expect(moduleRef.get(ReplicaPoolUser).pool).toBe(REPLICA_POOL)
    await moduleRef.close()
  })

  /** A connection of another engine fails the boot, naming the connection and the engine only. */
  it('fails the boot with invalid_options for a connection of another engine', async () => {
    // Scenario: §7.4: registering the provider against a non-PostgreSQL connection is a mistake.
    const compile = (): Promise<unknown> =>
      Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [
              { adapter: createFakeAdapter({ engine: 'mongodb', handle: DEFAULT_POOL }) }
            ]
          })
        ],
        providers: [providePostgresPool()]
      }).compile()

    const failure = await bootFailure(compile)

    expect(failure).toBeInstanceOf(DatabaseException)
    const exception = failure as DatabaseException
    expect(exception.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(exception.details).toStrictEqual({ connection: 'default', engine: 'mongodb' })
  })

  /** The refusal of another engine names the connection that was asked for. */
  it('names the connection the provider was registered for', async () => {
    // Scenario: with two connections the error points at the one that is wrong.
    const compile = (): Promise<unknown> =>
      Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [
              { adapter: createFakeAdapter({ engine: 'postgres', handle: DEFAULT_POOL }) },
              { name: 'cache', adapter: createFakeAdapter({ engine: 'mysql', handle: {} }) }
            ]
          })
        ],
        providers: [providePostgresPool('cache')]
      }).compile()

    const failure = await bootFailure(compile)

    expect((failure as DatabaseException).details).toStrictEqual({
      connection: 'cache',
      engine: 'mysql'
    })
  })

  /** An unknown name fails the boot with the catalog code. */
  it('fails the boot with connection_not_found for an unknown name', async () => {
    // Scenario: the name is validated by the registry when the provider resolves.
    const compile = (): Promise<unknown> =>
      Test.createTestingModule({
        imports: [
          BymaxDatabaseModule.forRoot({
            connections: [
              { adapter: createFakeAdapter({ engine: 'postgres', handle: DEFAULT_POOL }) }
            ]
          })
        ],
        providers: [providePostgresPool('missing')]
      }).compile()

    const failure = await bootFailure(compile)

    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
  })

  /** Neither refusal carries a host, a URL or a credential. */
  it('carries no host, URL or credential in either refusal', async () => {
    // Scenario: the details are the allowlisted keys and the response is the fixed envelope.
    const sentinel = 'sentinel-host-77c1.internal'
    const compile =
      (name: string, engine: string): (() => Promise<unknown>) =>
      () =>
        Test.createTestingModule({
          imports: [
            BymaxDatabaseModule.forRoot({
              connections: [{ adapter: createFakeAdapter({ engine, handle: { host: sentinel } }) }]
            })
          ],
          providers: [providePostgresPool(name)]
        }).compile()

    const otherEngine = await bootFailure(compile('default', 'mongodb'))
    const unknown = await bootFailure(compile('absent', 'postgres'))

    for (const failure of [otherEngine, unknown]) {
      expect(JSON.stringify((failure as DatabaseException).getResponse())).not.toContain(sentinel)
    }
  })
})

describe('the types of pg', () => {
  /** `Pool` and `PoolClient` are available as types from the providers module. */
  it('re-exports Pool and PoolClient as types only', async () => {
    // Scenario: the re-export is erased; the module exports no runtime member named after them.
    const providers = await import('./providers')

    expect(Object.keys(providers).sort()).toStrictEqual(
      ['InjectPostgresPool', 'getPostgresPoolToken', 'providePostgresPool'].sort()
    )
  })
})
