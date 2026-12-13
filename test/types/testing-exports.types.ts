/**
 * Type-level test: the `./testing` entry publishes `createFakeAdapter`, `FakeAdapterOptions` and the
 * conformance kit through the package specifier; the factory returns the adapter contract typed by
 * the handle, and a case is a function of the harness.
 *
 * Layer: type test (compiled by `pnpm test:types`, never run).
 */
import { ADAPTER_CONFORMANCE_CASES, createFakeAdapter } from '@bymax-one/nest-database/testing'

import type { Assignable, Equal, Expect } from './equal'
import type { DatabaseEngine, IDatabaseAdapter } from '@bymax-one/nest-database'
import type {
  AdapterConformanceCase,
  AdapterConformanceHarness,
  FakeAdapterOptions
} from '@bymax-one/nest-database/testing'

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

/** The registry is a read-only list of cases. */
export const cases = ADAPTER_CONFORMANCE_CASES

/** The registry and the case shape of the conformance kit. */
export type KitChecks = [
  Expect<Equal<typeof cases, readonly AdapterConformanceCase[]>>,
  Expect<Equal<AdapterConformanceCase['id'], string>>,
  Expect<Equal<AdapterConformanceCase['title'], string>>,
  Expect<
    Equal<AdapterConformanceCase['run'], (harness: AdapterConformanceHarness) => Promise<void>>
  >,
  Expect<Equal<AdapterConformanceHarness['secrets'], readonly string[]>>
]
