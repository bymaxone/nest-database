/**
 * Type-level test: the `./testing` entry publishes `createFakeAdapter` and `FakeAdapterOptions`
 * through the package specifier, and the factory returns the adapter contract typed by the handle.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import type { Assignable, Equal, Expect } from './equal'
import type { DatabaseEngine, IDatabaseAdapter } from '@bymax-one/nest-database'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'

/** A stand-in for a driver's pool handle. */
interface FakePool {
  readonly query: () => void
}

/** The factory is callable without options and returns the contract with an unknown handle. */
export const defaultAdapter = createFakeAdapter()

/** A pool handle a test scripts. */
const pool: FakePool = { query: (): undefined => undefined }

/** A scripted handle types the adapter by that handle. */
export const typedAdapter = createFakeAdapter({ handle: pool })

/** The handle type follows the scripted handle; every option is optional. */
export type FactoryChecks = [
  Expect<Equal<typeof defaultAdapter, IDatabaseAdapter>>,
  Expect<Equal<typeof typedAdapter, IDatabaseAdapter<FakePool>>>,
  Expect<Assignable<Record<string, never>, FakeAdapterOptions>>,
  Expect<Equal<FakeAdapterOptions['engine'], DatabaseEngine | undefined>>
]
