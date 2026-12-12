/**
 * Type-level test: the module option types accept the registration shapes of the specification
 * and refuse a connection without an adapter.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import type { Assignable, Equal, Expect, NotAssignable } from './equal'
import type {
  BymaxDatabaseModuleAsyncOptions,
  BymaxDatabaseModuleOptions,
  DatabaseConnectionOptions,
  DatabaseOutageClassifier,
  IDatabaseAdapter,
  ResolvedDatabasePoolOptions
} from '@bymax-one/nest-database'
import type { ResolvedDatabasePoolOptions as SharedResolvedDatabasePoolOptions } from '@bymax-one/nest-database/shared'

/** Stands for the configuration service an application injects into its factory. */
declare class ConfigService {
  getOrThrow<T>(key: string): T
}

/** A factory typed with the injected service, the shape of the registration example. */
type ExampleFactory = (config: ConfigService) => { connections: [{ adapter: IDatabaseAdapter }] }

/** The factory of the registration example is assignable, whatever its parameter type. */
export type AsyncOptionsChecks = [
  Expect<
    Assignable<
      { useFactory: ExampleFactory; inject: [typeof ConfigService] },
      BymaxDatabaseModuleAsyncOptions
    >
  >,
  Expect<
    Assignable<
      { useFactory: () => Promise<BymaxDatabaseModuleOptions>; isGlobal: false },
      BymaxDatabaseModuleAsyncOptions
    >
  >,
  Expect<NotAssignable<{ inject: [] }, BymaxDatabaseModuleAsyncOptions>>
]

/** The resolved pool budget is one type, reachable from the core and from the shared entry. */
export type PoolOptionChecks = [
  Expect<Equal<ResolvedDatabasePoolOptions, SharedResolvedDatabasePoolOptions>>
]

/** A classifier may answer `undefined`, and a connection needs an adapter. */
export type ConnectionChecks = [
  Expect<
    Assignable<
      { adapter: IDatabaseAdapter; outageClassifiers: [() => undefined] },
      DatabaseConnectionOptions
    >
  >,
  Expect<Assignable<() => undefined, DatabaseOutageClassifier>>,
  Expect<NotAssignable<{ name: 'default' }, DatabaseConnectionOptions>>,
  Expect<NotAssignable<{ connections: [{ name: 'a' }] }, BymaxDatabaseModuleOptions>>
]
