/**
 * Helpers shared by the specs of the PostgreSQL adapter and of its integration with the module.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). A spec
 * replaces `pg` with {@link createMockPgModule} through `jest.mock`; the module hands out
 * {@link RecordingPool}, a double that records every pool the adapter builds, so a test reaches the
 * application pool and the admin pool, in the order they are built.
 */
import { PoolDouble } from '../doubles/pg.double'

import type {
  DatabaseAdapterContext,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdapterObserver
} from '@bymax-one/nest-database'
import type { Pool, PoolConfig } from 'pg'

/** One observation the adapter reported. */
export type AcquireObservation = Parameters<IDatabaseAdapterObserver['acquire']>[0]
export type EventObservation = Parameters<IDatabaseAdapterObserver['event']>[0]

/** What the mocked `pg` module does and what it saw. */
export interface MockPgState {
  /** How many times the factory of the mocked module ran: the module was required. */
  factoryRuns: number
  /** How many times the `Pool` member was read: the adapter asked for the driver's class. */
  poolReads: number
  /** When set, reading `Pool` throws this value. */
  failure: { readonly error: unknown } | undefined
  /** Every pool built since the last reset, in order of construction. */
  pools: RecordingPool[]
  /** Called with each pool right after it is built, so a test can script it before `open` uses it. */
  onBuild: ((pool: RecordingPool) => void) | undefined
}

/** The state of the mocked module, shared by the spec and the module factory. */
export const mockPgState: MockPgState = {
  factoryRuns: 0,
  poolReads: 0,
  failure: undefined,
  pools: [],
  onBuild: undefined
}

/** A pool double that records itself in {@link mockPgState} when it is built. */
export class RecordingPool extends PoolDouble {
  constructor(config: PoolConfig = {}) {
    super(config)
    mockPgState.pools.push(this)
    mockPgState.onBuild?.(this)
  }
}

/**
 * Builds the module `jest.mock('pg', ...)` hands out.
 *
 * @returns A module whose `Pool` is the recording double, or throws what the state says.
 */
export function createMockPgModule(): { readonly Pool: typeof RecordingPool } {
  mockPgState.factoryRuns += 1
  return {
    get Pool(): typeof RecordingPool {
      mockPgState.poolReads += 1
      if (mockPgState.failure !== undefined) {
        throw mockPgState.failure.error as Error
      }
      return RecordingPool
    }
  }
}

/** Puts the mocked module back to the state of a fresh spec. */
export function resetMockPg(): void {
  mockPgState.poolReads = 0
  mockPgState.failure = undefined
  mockPgState.pools = []
  mockPgState.onBuild = undefined
}

/**
 * Replaces the `end` of the pool double, as a pool whose end behaves in a way a test scripts.
 *
 * The driver types `end` with two overloads, and a spy on an overloaded method is typed by the
 * callback form, so the replacement is typed here once.
 *
 * @param implementation - What `end` does instead.
 * @returns The spy, restored with the other spies after each spec.
 */
export function stubPoolEnd(
  implementation: () => Promise<void>
): jest.SpyInstance<Promise<void>, []> {
  const spy: unknown = jest.spyOn(PoolDouble.prototype, 'end')
  const typed = spy as jest.SpyInstance<Promise<void>, []>
  typed.mockImplementation(implementation)
  return typed
}

/** An observer that records what the adapter reports. */
export interface ObserverSpy {
  readonly observer: IDatabaseAdapterObserver
  readonly acquires: AcquireObservation[]
  readonly events: EventObservation[]
}

/**
 * Builds an observer that records every observation.
 *
 * @returns The observer and its two logs.
 */
export function createObserverSpy(): ObserverSpy {
  const acquires: AcquireObservation[] = []
  const events: EventObservation[] = []
  return {
    observer: {
      acquire: (observation): void => {
        acquires.push(observation)
      },
      event: (observation): void => {
        events.push(observation)
      }
    },
    acquires,
    events
  }
}

/** An adapter that was opened on the double, with the pools it built. */
export interface OpenedAdapter extends ObserverSpy {
  readonly adapter: IDatabaseAdapter<Pool>
  /** The application pool, as the double. */
  readonly application: RecordingPool
  /** The admin pool, as the double. */
  readonly admin: RecordingPool
}

/**
 * Opens an adapter on the mocked `pg` and returns it with its two pools.
 *
 * @param adapter - An adapter that was just built and not opened.
 * @returns The opened adapter, its pools and its observer spy.
 */
export async function openOnDouble(adapter: IDatabaseAdapter<Pool>): Promise<OpenedAdapter> {
  const spy = createObserverSpy()
  const context: DatabaseAdapterContext = { connectionName: 'main', observer: spy.observer }
  await adapter.open(context)
  const [application, admin] = mockPgState.pools
  if (application === undefined || admin === undefined) {
    throw new Error('The adapter did not build two pools.')
  }
  return { ...spy, adapter, application, admin }
}

/**
 * Builds a read context whose signal the test controls.
 *
 * @param timeoutMs - The time limit of the read.
 * @returns The context and its controller.
 */
export function readContextOf(timeoutMs = 30_000): {
  context: DatabaseReadContext
  controller: AbortController
} {
  const controller = new AbortController()
  return { context: { timeoutMs, signal: controller.signal }, controller }
}
