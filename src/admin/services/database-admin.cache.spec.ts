/**
 * Unit tests for the result cache of `DatabaseAdminService`.
 *
 * Layer: unit.
 * Goal: every case of the result-cache table through the public methods: reuse within the lifetime,
 * the key built after defaults, shared reads in flight, rejections never stored, bypass, a lifetime
 * of 0, the bound, frozen results, the live members of `describeConfig` kept as one entry only when
 * every read answered, the counting of hits, the emptying at shutdown, and a store that holds
 * nothing a result would not return.
 * Mocks: fake adapters through the real core and admin modules; Jest modern fake timers drive the
 * clock.
 */
import 'reflect-metadata'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  compileAdmin,
  dataOf,
  rejectionOf,
  twoConnections
} from '../../../test/support/admin-helpers'
import { asDouble } from '../../../test/support/casts'
import { AdminReadCache } from '../cache/admin-read-cache'
import { InFlightReads } from '../cache/in-flight-reads'

import type { AdminRig } from '../../../test/support/admin-helpers'
import type {
  AdminReadOutcome,
  RawSessions,
  RawSlowOperations,
  SlowOperationSourceState,
  StoreSize
} from '@bymax-one/nest-database/shared'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'

/** The lifetime the rigs of these tests use unless a test sets another. */
const TTL_MS = 5000

/** A raw address, a store name and a message that no stored value may carry. */
const RAW_ADDRESS = '198.51.100.77'
const DRIVER_MESSAGE = 'driver says: password=hunter2 for role sentinel_role'

/** An error the fake adapter classifies as an outage. */
class ScriptedOutage extends Error {}

/** The classification every rig uses, so a `ScriptedOutage` is an outage. */
const CLASSIFY: FakeAdapterOptions = {
  classifyError: (error) => (error instanceof ScriptedOutage ? 'unreachable' : null)
}

/** The size the default store-size script answers. */
const SIZE: StoreSize = { store: 'fake_store', totalBytes: 3072, dataBytes: 2048, indexBytes: 1024 }

/**
 * Builds a store-size script that answers `ok` and counts its calls.
 *
 * @returns The script.
 */
function sizeScript(): jest.Mock<Promise<AdminReadOutcome<StoreSize>>, []> {
  return jest.fn(() => Promise.resolve({ status: 'ok', data: { ...SIZE } }))
}

/** A promise settled by hand. */
interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

/**
 * Builds a deferred promise.
 *
 * @returns The promise and the two ways to settle it.
 */
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

/**
 * Lets every promise callback that is ready run.
 *
 * @returns A promise that resolves after the microtask queue drained.
 */
async function flush(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve()
  }
}

/**
 * Compiles the admin service on one fake adapter and starts the fake clock.
 *
 * @param adapter - How the adapter is scripted.
 * @param options - The admin options; the lifetime is `TTL_MS` unless set.
 * @returns The rig.
 */
async function rig(
  adapter: FakeAdapterOptions = {},
  options: Parameters<typeof compileAdmin>[1] = {}
): Promise<AdminRig> {
  const compiled = await compileAdmin(
    [{ adapter: createFakeAdapter({ ...CLASSIFY, ...adapter }) }],
    {
      cacheTtlMs: TTL_MS,
      ...options
    }
  )
  jest.useFakeTimers({ now: 5_000_000 })
  return compiled
}

/** The three scripts of the live members of `describeConfig`, counting their calls. */
interface LiveScripts {
  readonly source: jest.Mock<Promise<SlowOperationSourceState>, []>
  readonly access: jest.Mock<
    Promise<AdminReadOutcome<{ isSuperuser: boolean; canWrite: boolean }>>,
    []
  >
  readonly version: jest.Mock<Promise<string | null>, []>
}

/**
 * Builds the three live scripts, answering as the fake adapter does by default.
 *
 * @returns The scripts.
 */
function liveScripts(): LiveScripts {
  return {
    source: jest.fn(() =>
      Promise.resolve({
        source: 'fake_statements',
        state: 'available',
        version: null,
        remedy: null
      })
    ),
    access: jest.fn(() =>
      Promise.resolve({ status: 'ok', data: { isSuperuser: false, canWrite: false } })
    ),
    version: jest.fn(() => Promise.resolve('fake-1.0.0'))
  }
}

/**
 * Turns the live scripts into the adapter's reads.
 *
 * @param scripts - The scripts.
 * @returns The `reads` member of the adapter options.
 */
function liveReads(scripts: LiveScripts): NonNullable<FakeAdapterOptions['reads']> {
  return {
    slowOperationSource: scripts.source,
    adminAccess: scripts.access,
    serverVersion: scripts.version
  }
}

/**
 * Tells how many times the three live scripts were called.
 *
 * @param scripts - The scripts.
 * @returns The three counts, in the order source, access, version.
 */
function liveCalls(scripts: LiveScripts): number[] {
  return [scripts.source, scripts.access, scripts.version].map((script) => script.mock.calls.length)
}

/**
 * Lists the observations a rig recorded, as `read:outcome:isCached` strings.
 *
 * @param current - The rig.
 * @returns The observations, in order.
 */
function observations(current: AdminRig): string[] {
  const calls = current.recorded.mock.calls as [
    { read: string; outcome: string; isCached: boolean }
  ][]
  return calls.map(([call]) => `${call.read}:${call.outcome}:${String(call.isCached)}`)
}

afterEach(() => {
  expect(jest.getTimerCount()).toBe(0)
  jest.useRealTimers()
})
describe('DatabaseAdminService cache: reuse within the lifetime', () => {
  /** The same read twice within the lifetime sends one statement; the second says where it came from. */
  it('answers a second identical read from the cache with the first read figures', async () => {
    // Arrange
    const storeSize = sizeScript()
    const { admin, moduleRef } = await rig({ reads: { storeSize } })
    const first = await admin.getStoreSize()
    jest.advanceTimersByTime(TTL_MS - 1)

    // Act
    const second = await admin.getStoreSize()

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(1)
    expect(first.isCached).toBe(false)
    expect(second.isCached).toBe(true)
    expect(second.readAt).toBe(first.readAt)
    expect(second.durationMs).toBe(first.durationMs)
    expect(dataOf(second)).toStrictEqual(SIZE)
    await moduleRef.close()
  })

  /** After the lifetime the entry is gone and the server is read again. */
  it('reads the server again after the lifetime', async () => {
    // Arrange
    const storeSize = sizeScript()
    const { admin, moduleRef } = await rig({ reads: { storeSize } })
    const first = await admin.getStoreSize()
    jest.advanceTimersByTime(TTL_MS)

    // Act
    const second = await admin.getStoreSize()

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(2)
    expect(second.isCached).toBe(false)
    expect(second.readAt).not.toBe(first.readAt)
    await moduleRef.close()
  })

  /** Every server read of the service is cached: sessions, slow operations and sections too. */
  it('caches the sessions, the slow operations and the sections', async () => {
    // Arrange
    const sessions = jest.fn((): Promise<AdminReadOutcome<RawSessions>> =>
      Promise.resolve({
        status: 'ok',
        data: {
          total: 1,
          limit: 10,
          byState: [{ state: 'active', count: 1 }],
          waitingOnLock: 0,
          byClient: null
        }
      })
    )
    const slowOperations = jest.fn((): Promise<AdminReadOutcome<RawSlowOperations>> =>
      Promise.resolve({
        status: 'ok',
        data: { items: [], since: null, evictions: null, hasHiddenOperations: false }
      })
    )
    const section = jest.fn((): Promise<AdminReadOutcome<unknown>> =>
      Promise.resolve({ status: 'ok', data: {} })
    )
    const { admin, moduleRef } = await rig({ reads: { sessions, slowOperations, section } })
    const key = admin.resolveEngineSection(undefined, 'fake.summary')

    // Act
    await admin.getSessionsByState()
    const hitSessions = await admin.getSessionsByState()
    await admin.listSlowOperations()
    const hitOperations = await admin.listSlowOperations()
    await admin.getEngineSection(key)
    const hitSection = await admin.getEngineSection(key)

    // Assert
    expect(sessions).toHaveBeenCalledTimes(1)
    expect(slowOperations).toHaveBeenCalledTimes(1)
    expect(section).toHaveBeenCalledTimes(1)
    expect(
      [hitSessions, hitOperations, hitSection].map((envelope) => envelope.isCached)
    ).toStrictEqual([true, true, true])
    await moduleRef.close()
  })

  /** Two reads of different kinds never share an entry. */
  it('does not answer one read from the entry of another', async () => {
    // Arrange
    const storeSize = sizeScript()
    const datasets = jest.fn((): Promise<AdminReadOutcome<never>> =>
      Promise.resolve({ status: 'not_available', reason: 'insufficient_privilege', remedy: null })
    )
    const { admin, moduleRef } = await rig({ reads: { storeSize, datasets } })
    await admin.getStoreSize()

    // Act
    const envelope = await admin.listDatasets()

    // Assert
    expect(datasets).toHaveBeenCalledTimes(1)
    expect(envelope.isCached).toBe(false)
    await moduleRef.close()
  })

  /** The in-memory methods are never cached: they read nothing from a server. */
  it('does not store anything for the in-memory methods', async () => {
    // Arrange
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const { admin, moduleRef } = await rig()

    // Act
    admin.listConnections()
    admin.describeCapabilities()
    admin.getPoolFigures()
    admin.resolveEngineSection(undefined, 'fake.summary')

    // Assert
    expect(set).not.toHaveBeenCalled()
    await moduleRef.close()
  })

  /** A mutation of a returned result cannot reach what the next caller reads. */
  it('returns a result that cannot be mutated', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()
    const envelope = await admin.listDatasets()
    const items = dataOf(envelope).items

    // Act
    const write = (): void => {
      asDouble<unknown[]>(items).length = 0
    }
    const nested = (): void => {
      ;(items[0] as { name: string }).name = 'changed'
    }

    // Assert
    expect(write).toThrow(TypeError)
    expect(nested).toThrow(TypeError)
    expect(dataOf(await admin.listDatasets()).items[0]?.name).toBe('alpha')
    await moduleRef.close()
  })

  /** Each caller has an envelope of its own: its `isCached` is not shared. */
  it('gives each caller an envelope of its own', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()
    const first = await admin.getStoreSize()
    const second = await admin.getStoreSize()

    // Act
    const [third] = [await admin.getStoreSize()]

    // Assert
    expect(second).not.toBe(first)
    expect(third).not.toBe(second)
    expect(dataOf(second)).toBe(dataOf(first))
    expect(first.isCached).toBe(false)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService cache: the key', () => {
  /** The key is built after defaults: omitting `limit` and giving the default are one read. */
  it('gives listDatasets() and listDatasets({ limit: 20 }) one entry when defaultLimit is 20', async () => {
    // Arrange
    const datasets = jest.fn(
      (): Promise<AdminReadOutcome<{ items: never[]; isScanTruncated: boolean }>> =>
        Promise.resolve({ status: 'ok', data: { items: [], isScanTruncated: false } })
    )
    const { admin, moduleRef } = await rig({ reads: { datasets } }, { defaultLimit: 20 })

    // Act
    await admin.listDatasets()
    const second = await admin.listDatasets({ limit: 20 })

    // Assert
    expect(datasets).toHaveBeenCalledTimes(1)
    expect(second.isCached).toBe(true)
    await moduleRef.close()
  })

  /** A different limit is a different read. */
  it('gives limits 20 and 21 two entries', async () => {
    // Arrange
    const datasets = jest.fn(
      (): Promise<AdminReadOutcome<{ items: never[]; isScanTruncated: boolean }>> =>
        Promise.resolve({ status: 'ok', data: { items: [], isScanTruncated: false } })
    )
    const { admin, moduleRef } = await rig({ reads: { datasets } })

    // Act
    await admin.listDatasets({ limit: 20 })
    const second = await admin.listDatasets({ limit: 21 })

    // Assert
    expect(datasets).toHaveBeenCalledTimes(2)
    expect(second.isCached).toBe(false)
    await moduleRef.close()
  })

  /** A different sort key is a different read. */
  it('gives two sort keys two entries', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()
    await admin.listDatasets({ sortBy: 'total_bytes' })

    // Act
    const second = await admin.listDatasets({ sortBy: 'record_estimate' })

    // Assert
    expect(second.isCached).toBe(false)
    await moduleRef.close()
  })

  /** The same read on two connections is two reads. */
  it('gives the same read on two connections two entries', async () => {
    // Arrange
    const primary = sizeScript()
    const replica = sizeScript()
    const { connections } = twoConnections(
      { reads: { storeSize: primary } },
      { reads: { storeSize: replica } }
    )
    const compiled = await compileAdmin(connections, { cacheTtlMs: TTL_MS })
    jest.useFakeTimers({ now: 5_000_000 })

    // Act
    await compiled.admin.getStoreSize()
    const second = await compiled.admin.getStoreSize({ connection: 'replica' })
    const third = await compiled.admin.getStoreSize({ connection: 'replica' })

    // Assert
    expect(primary).toHaveBeenCalledTimes(1)
    expect(replica).toHaveBeenCalledTimes(1)
    expect(second.isCached).toBe(false)
    expect(third.isCached).toBe(true)
    await compiled.moduleRef.close()
  })

  /** A section read is keyed by the section id. */
  it('gives two sections two entries', async () => {
    // Arrange
    const section = jest.fn((): Promise<AdminReadOutcome<unknown>> =>
      Promise.resolve({ status: 'ok', data: {} })
    )
    const { admin, moduleRef } = await rig({ reads: { section } })

    // Act
    await admin.getEngineSection(admin.resolveEngineSection(undefined, 'fake.summary'))
    const second = await admin.getEngineSection(admin.resolveEngineSection(undefined, 'fake.items'))

    // Assert
    expect(section).toHaveBeenCalledTimes(2)
    expect(second.isCached).toBe(false)
    await moduleRef.close()
  })

  /** The signal and `shouldBypassCache` are no part of the key: a signal does not split an entry. */
  it('answers a call with a signal from the entry of a call without one', async () => {
    // Arrange
    const storeSize = sizeScript()
    const { admin, moduleRef } = await rig({ reads: { storeSize } })
    await admin.getStoreSize()

    // Act
    const second = await admin.getStoreSize({ signal: new AbortController().signal })

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(1)
    expect(second.isCached).toBe(true)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService cache: reads in flight', () => {
  /** Two identical reads at the same instant cost one server read; the joiner says so. */
  it('shares one server read between two identical calls', async () => {
    // Arrange
    const pending = deferred<AdminReadOutcome<StoreSize>>()
    const storeSize = jest.fn(() => pending.promise)
    const { admin, moduleRef } = await rig({ reads: { storeSize } })
    const initiator = admin.getStoreSize()
    const joiner = admin.getStoreSize()
    await flush()

    // Act
    pending.resolve({ status: 'ok', data: { ...SIZE } })
    const [first, second] = await Promise.all([initiator, joiner])

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(1)
    expect(first.isCached).toBe(false)
    expect(second.isCached).toBe(true)
    expect(dataOf(second)).toBe(dataOf(first))
    await moduleRef.close()
  })

  /** A joiner that leaves does not cancel the read; the initiator still gets and stores its result. */
  it('lets a joiner abort without cancelling the read others wait on', async () => {
    // Arrange
    const pending = deferred<AdminReadOutcome<StoreSize>>()
    const signals: AbortSignal[] = []
    const { admin, moduleRef } = await rig({
      reads: {
        storeSize: (context) => {
          signals.push(context.signal)
          return pending.promise
        }
      }
    })
    const controller = new AbortController()
    const initiator = admin.getStoreSize()
    const joiner = rejectionOf(admin.getStoreSize({ signal: controller.signal }))
    await flush()
    const reason = new Error('left')

    // Act
    controller.abort(reason)
    const error = await joiner
    pending.resolve({ status: 'ok', data: { ...SIZE } })
    const first = await initiator
    const again = await admin.getStoreSize()

    // Assert
    expect(error).toBe(reason)
    expect(signals[0]?.aborted).toBe(false)
    expect(first.isCached).toBe(false)
    expect(again.isCached).toBe(true)
    await moduleRef.close()
  })

  /** When every caller has left, the server read is cancelled and nothing is stored. */
  it('cancels the server read when its last waiter has left and stores nothing', async () => {
    // Arrange
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const pending = deferred<AdminReadOutcome<StoreSize>>()
    const signals: AbortSignal[] = []
    const { admin, recorded, moduleRef } = await rig({
      reads: {
        storeSize: (context) => {
          signals.push(context.signal)
          return pending.promise
        }
      }
    })
    const first = new AbortController()
    const second = new AbortController()
    const initiator = rejectionOf(admin.getStoreSize({ signal: first.signal }))
    const joiner = rejectionOf(admin.getStoreSize({ signal: second.signal }))
    await flush()

    // Act
    first.abort(new Error('one left'))
    second.abort(new Error('two left'))
    await Promise.all([initiator, joiner])
    pending.resolve({ status: 'ok', data: { ...SIZE } })
    await flush()

    // Assert
    expect(signals[0]?.aborted).toBe(true)
    expect(observations({ recorded } as AdminRig)).toStrictEqual([
      'store_size:error:false',
      'store_size:error:true'
    ])
    expect(set).not.toHaveBeenCalled()
    await moduleRef.close()
  })

  /** A signal already aborted is rejected before any lookup, even with an entry. */
  it('rejects a call whose signal is already aborted, whatever the cache holds', async () => {
    // Arrange
    const storeSize = sizeScript()
    const { admin, recorded, moduleRef } = await rig({ reads: { storeSize } })
    await admin.getStoreSize()
    recorded.mockClear()
    const controller = new AbortController()
    const reason = new Error('closed')
    controller.abort(reason)

    // Act
    const error = await rejectionOf(admin.getStoreSize({ signal: controller.signal }))

    // Assert
    expect(error).toBe(reason)
    expect(storeSize).toHaveBeenCalledTimes(1)
    expect(observations({ recorded } as AdminRig)).toStrictEqual(['store_size:error:false'])
    await moduleRef.close()
  })
})

describe('DatabaseAdminService cache: what is never stored', () => {
  /** A rejection is never stored: the next identical read reaches the reader. */
  it('stores nothing when a read rejects, and asks the server again', async () => {
    // Arrange
    const storeSize = jest
      .fn<Promise<AdminReadOutcome<StoreSize>>, []>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ status: 'ok', data: { ...SIZE } })
    const { admin, moduleRef } = await rig({ reads: { storeSize } })

    // Act
    const error = (await rejectionOf(admin.getStoreSize())) as DatabaseException
    const second = await admin.getStoreSize()

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(storeSize).toHaveBeenCalledTimes(2)
    expect(second.isCached).toBe(false)
    await moduleRef.close()
  })

  /** An outage is a rejection too, and is not replayed once the database is back. */
  it('does not replay an outage after the database came back', async () => {
    // Arrange
    const storeSize = jest
      .fn<Promise<AdminReadOutcome<StoreSize>>, []>()
      .mockRejectedValueOnce(new ScriptedOutage('down'))
      .mockResolvedValue({ status: 'ok', data: { ...SIZE } })
    const { admin, moduleRef } = await rig({ reads: { storeSize } })

    // Act
    const error = (await rejectionOf(admin.getStoreSize())) as DatabaseException
    const second = await admin.getStoreSize()

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect(second.status).toBe('ok')
    await moduleRef.close()
  })

  /** A bypassing read that rejects leaves the entry until its own time is up. */
  it('keeps the entry when a bypassing read rejects', async () => {
    // Arrange
    const storeSize = jest
      .fn<Promise<AdminReadOutcome<StoreSize>>, []>()
      .mockResolvedValueOnce({ status: 'ok', data: { ...SIZE } })
      .mockRejectedValueOnce(new Error('boom'))
    const { admin, moduleRef } = await rig({ reads: { storeSize } })
    await admin.getStoreSize()

    // Act
    const error = (await rejectionOf(
      admin.getStoreSize({ shouldBypassCache: true })
    )) as DatabaseException
    const after = await admin.getStoreSize()

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(after.isCached).toBe(true)
    expect(storeSize).toHaveBeenCalledTimes(2)
    await moduleRef.close()
  })

  /** `not_available` is a fact about the server's setup: stored like `ok`. */
  it('stores a not_available result', async () => {
    // Arrange
    const storeSize = jest.fn((): Promise<AdminReadOutcome<StoreSize>> =>
      Promise.resolve({
        status: 'not_available',
        reason: 'insufficient_privilege',
        remedy: 'grant_monitoring_role'
      })
    )
    const { admin, moduleRef } = await rig({ reads: { storeSize } })
    await admin.getStoreSize()

    // Act
    const second = await admin.getStoreSize()

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(1)
    expect(second).toMatchObject({
      status: 'not_available',
      isCached: true,
      remedy: 'grant_monitoring_role'
    })
    await moduleRef.close()
  })

  /** `not_supported` is answered from the capabilities and never stored. */
  it('stores nothing for a read the engine does not support', async () => {
    // Arrange
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const storeSize = sizeScript()
    const { admin, moduleRef } = await rig({
      reads: { storeSize },
      capabilities: {
        commonReads: {
          store_size: false,
          datasets: true,
          sessions: true,
          slow_operations: true,
          admin_access: true
        }
      }
    })

    // Act
    const first = await admin.getStoreSize()
    const second = await admin.getStoreSize()

    // Assert
    expect(first.status).toBe('not_supported')
    expect(second.isCached).toBe(false)
    expect(storeSize).not.toHaveBeenCalled()
    expect(set).not.toHaveBeenCalled()
    await moduleRef.close()
  })

  /** A reader that answers `not_supported` for itself is not stored either. */
  it('stores nothing when the reader itself answers not_supported', async () => {
    // Arrange
    const storeSize = jest.fn((): Promise<AdminReadOutcome<StoreSize>> =>
      Promise.resolve({ status: 'not_supported' })
    )
    const { admin, moduleRef } = await rig({ reads: { storeSize } })
    await admin.getStoreSize()

    // Act
    const second = await admin.getStoreSize()

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(2)
    expect(second.isCached).toBe(false)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService cache: bypass and the switch', () => {
  /** `shouldBypassCache` reads the server and replaces the entry. */
  it('reads the server and replaces the entry when bypassing', async () => {
    // Arrange
    const storeSize = jest
      .fn<Promise<AdminReadOutcome<StoreSize>>, []>()
      .mockResolvedValueOnce({ status: 'ok', data: { ...SIZE, totalBytes: 1 } })
      .mockResolvedValueOnce({ status: 'ok', data: { ...SIZE, totalBytes: 2 } })
    const { admin, moduleRef } = await rig({ reads: { storeSize } })
    await admin.getStoreSize()

    // Act
    const bypassed = await admin.getStoreSize({ shouldBypassCache: true })
    const after = await admin.getStoreSize()

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(2)
    expect(bypassed.isCached).toBe(false)
    expect(dataOf(bypassed).totalBytes).toBe(2)
    expect(after.isCached).toBe(true)
    expect(dataOf(after).totalBytes).toBe(2)
    await moduleRef.close()
  })

  /** `cacheTtlMs: 0` stores nothing and shares nothing. */
  it('reads the server on every call when cacheTtlMs is 0', async () => {
    // Arrange
    const storeSize = sizeScript()
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const { admin, moduleRef } = await rig({ reads: { storeSize } }, { cacheTtlMs: 0 })

    // Act
    const [first, second] = await Promise.all([admin.getStoreSize(), admin.getStoreSize()])
    const third = await admin.getStoreSize()

    // Assert
    expect(storeSize).toHaveBeenCalledTimes(3)
    expect([first, second, third].map((envelope) => envelope.isCached)).toStrictEqual([
      false,
      false,
      false
    ])
    expect(set).not.toHaveBeenCalled()
    await moduleRef.close()
  })
})

describe('DatabaseAdminService cache: the bound', () => {
  /** The 129th distinct read drops the entry with the oldest read time. */
  it('drops the oldest entry when the 129th distinct read is stored', async () => {
    // Arrange
    const datasets = jest.fn(
      (): Promise<AdminReadOutcome<{ items: never[]; isScanTruncated: boolean }>> =>
        Promise.resolve({ status: 'ok', data: { items: [], isScanTruncated: false } })
    )
    const { admin, moduleRef } = await rig({ reads: { datasets } }, { maxLimit: 500 })
    for (let limit = 1; limit <= 128; limit += 1) {
      await admin.listDatasets({ limit })
      jest.advanceTimersByTime(1)
    }
    expect(datasets).toHaveBeenCalledTimes(128)

    // Act
    await admin.listDatasets({ limit: 129 })
    const second = await admin.listDatasets({ limit: 2 })
    const oldest = await admin.listDatasets({ limit: 1 })

    // Assert
    expect(second.isCached).toBe(true)
    expect(oldest.isCached).toBe(false)
    expect(datasets).toHaveBeenCalledTimes(130)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService cache: describeConfig', () => {
  /** The live members of two calls within the lifetime cost one set of reads. */
  it('answers a second call from the entry with the first live read time', async () => {
    // Arrange
    const scripts = liveScripts()
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const { admin, recorded, moduleRef } = await rig({ reads: liveReads(scripts) })
    const first = await admin.describeConfig()
    recorded.mockClear()
    jest.advanceTimersByTime(TTL_MS - 1)

    // Act
    const second = await admin.describeConfig()

    // Assert
    expect(liveCalls(scripts)).toStrictEqual([1, 1, 1])
    expect(first.isCached).toBe(false)
    expect(second.isCached).toBe(true)
    expect(second.readAt).toBe(first.readAt)
    expect(second.serverVersion).toBe('fake-1.0.0')
    expect(second.adminAccess).toStrictEqual({ isSuperuser: false, canWrite: false })
    expect(second.slowOperationSource?.state).toBe('available')
    expect(second.isReachable).toBe(true)
    expect(observations({ recorded } as AdminRig).sort()).toStrictEqual([
      'admin_access:ok:true',
      'server_version:ok:true',
      'slow_operation_source:ok:true'
    ])
    expect(set).toHaveBeenCalledTimes(1)
    expect(set.mock.calls[0]?.[0]).toBe('["default","describe_config"]')
    await moduleRef.close()
  })

  /** The first call records every live read once as a server read; nothing is added for the call. */
  it('records the three live reads once each on the call that ran them', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig()

    // Act
    await admin.describeConfig()

    // Assert
    expect(observations({ recorded } as AdminRig).sort()).toStrictEqual([
      'admin_access:ok:false',
      'server_version:ok:false',
      'slow_operation_source:ok:false'
    ])
    await moduleRef.close()
  })

  /** A hit records only the live reads the engine answers. */
  it('records only the supported live reads on a hit', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      capabilities: {
        commonReads: {
          store_size: true,
          datasets: true,
          sessions: true,
          slow_operations: false,
          admin_access: false
        }
      }
    })
    await admin.describeConfig()
    recorded.mockClear()

    // Act
    const second = await admin.describeConfig()

    // Assert
    expect(second.isCached).toBe(true)
    expect(observations({ recorded } as AdminRig)).toStrictEqual(['server_version:ok:true'])
    await moduleRef.close()
  })

  /** Only the supported source read is recorded when the admin access is not supported. */
  it('records the source and not the access when only the source is supported', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      capabilities: {
        commonReads: {
          store_size: true,
          datasets: true,
          sessions: true,
          slow_operations: true,
          admin_access: false
        }
      }
    })
    await admin.describeConfig()
    recorded.mockClear()

    // Act
    await admin.describeConfig()

    // Assert
    expect(observations({ recorded } as AdminRig).sort()).toStrictEqual([
      'server_version:ok:true',
      'slow_operation_source:ok:true'
    ])
    await moduleRef.close()
  })

  /** Only the supported access read is recorded when the source is not supported. */
  it('records the access and not the source when only the access is supported', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      capabilities: {
        commonReads: {
          store_size: true,
          datasets: true,
          sessions: true,
          slow_operations: false,
          admin_access: true
        }
      }
    })
    await admin.describeConfig()
    recorded.mockClear()

    // Act
    await admin.describeConfig()

    // Assert
    expect(observations({ recorded } as AdminRig).sort()).toStrictEqual([
      'admin_access:ok:true',
      'server_version:ok:true'
    ])
    await moduleRef.close()
  })

  /** With the server down nothing is stored and the next call asks again. */
  it('stores nothing while the server is down', async () => {
    // Arrange
    const down = (): Promise<never> => Promise.reject(new ScriptedOutage('down'))
    const scripts = liveScripts()
    scripts.source.mockImplementation(down)
    scripts.access.mockImplementation(down)
    scripts.version.mockImplementation(down)
    const { admin, moduleRef } = await rig({ reads: liveReads(scripts) })

    // Act
    const first = await admin.describeConfig()
    const second = await admin.describeConfig()

    // Assert
    expect(first).toMatchObject({ isReachable: false, serverVersion: null, isCached: false })
    expect(second.isCached).toBe(false)
    expect(liveCalls(scripts)).toStrictEqual([2, 2, 2])
    await moduleRef.close()
  })

  /** A server-version read that rejects leaves its member null and stores nothing. */
  it('stores nothing when the server-version read rejects', async () => {
    // Arrange
    const scripts = liveScripts()
    scripts.version.mockRejectedValueOnce(new Error('boom'))
    const { admin, moduleRef } = await rig({ reads: liveReads(scripts) })

    // Act
    const first = await admin.describeConfig()
    const second = await admin.describeConfig()

    // Assert
    expect(first).toMatchObject({ serverVersion: null, isReachable: true })
    expect(first.adminAccess).toStrictEqual({ isSuperuser: false, canWrite: false })
    expect(liveCalls(scripts)).toStrictEqual([2, 2, 2])
    expect(second.serverVersion).toBe('fake-1.0.0')
    await moduleRef.close()
  })

  /** An admin-access read that rejects stores nothing either. */
  it('stores nothing when the admin-access read rejects', async () => {
    // Arrange
    const scripts = liveScripts()
    scripts.access.mockRejectedValueOnce(new Error('boom'))
    const { admin, moduleRef } = await rig({ reads: liveReads(scripts) })

    // Act
    const first = await admin.describeConfig()
    await admin.describeConfig()

    // Assert
    expect(first.adminAccess).toBeNull()
    expect(liveCalls(scripts)).toStrictEqual([2, 2, 2])
    await moduleRef.close()
  })

  /** A slow-operation-source read that rejects is a rejection too: nothing is stored. */
  it('stores nothing when the slow-operation-source read rejects', async () => {
    // Arrange
    const scripts = liveScripts()
    scripts.source.mockRejectedValueOnce(new Error('boom'))
    const { admin, moduleRef } = await rig({ reads: liveReads(scripts) })

    // Act
    const first = await admin.describeConfig()
    await admin.describeConfig()

    // Assert
    expect(first.slowOperationSource).toBeNull()
    expect(liveCalls(scripts)).toStrictEqual([2, 2, 2])
    await moduleRef.close()
  })

  /** An engine that reports no version resolves `null`: a finished result, stored. */
  it('stores a result whose engine reports no server version', async () => {
    // Arrange
    const scripts = liveScripts()
    scripts.version.mockResolvedValue(null)
    const { admin, moduleRef } = await rig({ reads: liveReads(scripts) })

    // Act
    const first = await admin.describeConfig()
    const second = await admin.describeConfig()

    // Assert
    expect(first.serverVersion).toBeNull()
    expect(second).toMatchObject({ serverVersion: null, isCached: true })
    expect(liveCalls(scripts)).toStrictEqual([1, 1, 1])
    await moduleRef.close()
  })

  /** The entry carries the time the live reads finished and how long they took. */
  it('stores the live members with the read time and the duration of the live reads', async () => {
    // Arrange
    const scripts = liveScripts()
    scripts.version.mockImplementation(() => {
      jest.advanceTimersByTime(30)
      return Promise.resolve('fake-1.0.0')
    })
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const { admin, moduleRef } = await rig({ reads: liveReads(scripts) })
    jest.advanceTimersByTime(100)

    // Act
    const config = await admin.describeConfig()

    // Assert
    const entry = set.mock.calls[0]?.[1]
    expect(entry?.durationMs).toBe(30)
    expect(entry?.readAtMs).toBe(Date.parse(config.readAt))
    await moduleRef.close()
  })

  /** The live reads are never stored one by one: only the one entry exists. */
  it('stores the live reads only as the one entry of describeConfig', async () => {
    // Arrange
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const get = jest.spyOn(AdminReadCache.prototype, 'get')
    const { admin, moduleRef } = await rig()

    // Act
    await admin.describeConfig()
    await admin.describeConfig({ shouldBypassCache: true })

    // Assert
    expect(set.mock.calls.map(([key]) => key)).toStrictEqual([
      '["default","describe_config"]',
      '["default","describe_config"]'
    ])
    expect(get.mock.calls.map(([key]) => key)).toStrictEqual(['["default","describe_config"]'])
    await moduleRef.close()
  })

  /** `shouldBypassCache` runs the live reads again and replaces the entry. */
  it('runs the live reads again when bypassing and replaces the entry', async () => {
    // Arrange
    const scripts = liveScripts()
    scripts.version.mockResolvedValueOnce('one').mockResolvedValueOnce('two')
    const { admin, moduleRef } = await rig({ reads: liveReads(scripts) })
    await admin.describeConfig()

    // Act
    const bypassed = await admin.describeConfig({ shouldBypassCache: true })
    const after = await admin.describeConfig()

    // Assert
    expect(bypassed).toMatchObject({ serverVersion: 'two', isCached: false })
    expect(after).toMatchObject({ serverVersion: 'two', isCached: true })
    expect(liveCalls(scripts)).toStrictEqual([2, 2, 2])
    await moduleRef.close()
  })

  /** `cacheTtlMs: 0` reads the live members on every call. */
  it('runs the live reads on every call when cacheTtlMs is 0', async () => {
    // Arrange
    const scripts = liveScripts()
    const { admin, moduleRef } = await rig({ reads: liveReads(scripts) }, { cacheTtlMs: 0 })

    // Act
    const first = await admin.describeConfig()
    const second = await admin.describeConfig()

    // Assert
    expect(first.isCached).toBe(false)
    expect(second.isCached).toBe(false)
    expect(liveCalls(scripts)).toStrictEqual([2, 2, 2])
    await moduleRef.close()
  })

  /** Two identical calls at the same instant share one set of live reads. */
  it('lets a concurrent describeConfig join the live reads in flight', async () => {
    // Arrange
    const pending = deferred<string | null>()
    const scripts = liveScripts()
    scripts.version.mockImplementation(() => pending.promise)
    const { admin, recorded, moduleRef } = await rig({ reads: liveReads(scripts) })
    const initiator = admin.describeConfig()
    const joiner = admin.describeConfig()
    await flush()

    // Act
    pending.resolve('fake-1.0.0')
    const [first, second] = await Promise.all([initiator, joiner])

    // Assert
    expect(liveCalls(scripts)).toStrictEqual([1, 1, 1])
    expect(first.isCached).toBe(false)
    expect(second.isCached).toBe(true)
    expect(second.readAt).toBe(first.readAt)
    expect(
      observations({ recorded } as AdminRig).filter((line) => line.endsWith(':true'))
    ).toHaveLength(3)
    await moduleRef.close()
  })

  /** A joiner that leaves is rejected with its reason, and its three live reads count as errors. */
  it('lets a describeConfig joiner leave without cancelling the live reads', async () => {
    // Arrange
    const pending = deferred<string | null>()
    const scripts = liveScripts()
    scripts.version.mockImplementation(() => pending.promise)
    const { admin, recorded, moduleRef } = await rig({ reads: liveReads(scripts) })
    const controller = new AbortController()
    const reason = new Error('left')
    const initiator = admin.describeConfig()
    const joiner = rejectionOf(admin.describeConfig({ signal: controller.signal }))
    await flush()

    // Act
    controller.abort(reason)
    const error = await joiner
    pending.resolve('fake-1.0.0')
    const first = await initiator
    const after = await admin.describeConfig()

    // Assert
    expect(error).toBe(reason)
    expect(first.isCached).toBe(false)
    expect(after.isCached).toBe(true)
    expect(liveCalls(scripts)).toStrictEqual([1, 1, 1])
    expect(
      observations({ recorded } as AdminRig)
        .filter((line) => line.endsWith('error:true'))
        .sort()
    ).toStrictEqual([
      'admin_access:error:true',
      'server_version:error:true',
      'slow_operation_source:error:true'
    ])
    await moduleRef.close()
  })

  /** The bounds, the adapter and the capabilities are always read live. */
  it('builds the in-memory members on every call', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()
    const first = await admin.describeConfig()

    // Act
    const second = await admin.describeConfig()

    // Assert
    expect(second.isCached).toBe(true)
    expect(second.bounds).not.toBe(first.bounds)
    expect(second.bounds).toStrictEqual(first.bounds)
    expect(Object.isFrozen(second)).toBe(true)
    await moduleRef.close()
  })

  /** The call is rejected before the lookup when its signal is already aborted. */
  it('rejects with the reason of a signal that is already aborted, with an entry in the cache', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()
    await admin.describeConfig()
    const controller = new AbortController()
    const reason = new Error('closed')
    controller.abort(reason)

    // Act
    const error = await rejectionOf(admin.describeConfig({ signal: controller.signal }))

    // Assert
    expect(error).toBe(reason)
    await moduleRef.close()
  })

  /** Every case of a rejected caller leaves the shared read of the other caller alone. */
  it('cancels the live reads when the only caller aborts and stores nothing', async () => {
    // Arrange
    const never = deferred<string | null>()
    const scripts = liveScripts()
    scripts.version.mockImplementation(() => never.promise)
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const { admin, moduleRef } = await rig({ reads: liveReads(scripts) })
    const controller = new AbortController()
    const reason = new Error('left')
    const call = rejectionOf(admin.describeConfig({ signal: controller.signal }))
    await flush()

    // Act
    controller.abort(reason)
    const error = await call
    await flush()

    // Assert
    expect(error).toBe(reason)
    expect(set).not.toHaveBeenCalled()
    await moduleRef.close()
  })
})

describe('DatabaseAdminService cache: counting', () => {
  /** A miss counts in `adminReads`; a hit counts in `adminCacheHits` and nowhere else. */
  it('counts a hit in adminCacheHits and not in adminReads', async () => {
    // Arrange
    const { admin, databaseService, moduleRef } = await rig()

    // Act
    await admin.getStoreSize()
    await admin.getStoreSize()
    const tally = databaseService.tallySnapshot()

    // Assert
    expect(tally.adminReads.store_size.ok).toBe(1)
    expect(tally.adminCacheHits.store_size).toBe(1)
    await moduleRef.close()
  })

  /** A join counts as a hit: the joiner sent no statement. */
  it('counts a joined read in adminCacheHits', async () => {
    // Arrange
    const pending = deferred<AdminReadOutcome<StoreSize>>()
    const { admin, databaseService, moduleRef } = await rig({
      reads: { storeSize: () => pending.promise }
    })
    const initiator = admin.getStoreSize()
    const joiner = admin.getStoreSize()
    await flush()

    // Act
    pending.resolve({ status: 'ok', data: { ...SIZE } })
    await Promise.all([initiator, joiner])
    const tally = databaseService.tallySnapshot()

    // Assert
    expect(tally.adminReads.store_size.ok).toBe(1)
    expect(tally.adminCacheHits.store_size).toBe(1)
    await moduleRef.close()
  })

  /** A joiner of a read that rejects is a join all the same; only the initiator carries the outcome. */
  it('counts the joiner of a rejected read as a hit and the initiator as the failure', async () => {
    // Arrange
    const pending = deferred<AdminReadOutcome<StoreSize>>()
    const { admin, databaseService, moduleRef } = await rig({
      reads: { storeSize: () => pending.promise }
    })
    const initiator = rejectionOf(admin.getStoreSize())
    const joiner = rejectionOf(admin.getStoreSize())
    await flush()

    // Act
    pending.reject(new Error('boom'))
    await Promise.all([initiator, joiner])
    const tally = databaseService.tallySnapshot()

    // Assert
    expect(tally.adminReads.store_size.error).toBe(1)
    expect(tally.adminCacheHits.store_size).toBe(1)
    await moduleRef.close()
  })

  /** A bypassing read is a server read: it counts in `adminReads`. */
  it('counts a bypassing read as a server read', async () => {
    // Arrange
    const { admin, databaseService, moduleRef } = await rig()
    await admin.getStoreSize()

    // Act
    await admin.getStoreSize({ shouldBypassCache: true })
    const tally = databaseService.tallySnapshot()

    // Assert
    expect(tally.adminReads.store_size.ok).toBe(2)
    expect(tally.adminCacheHits.store_size).toBe(0)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService cache: shutdown', () => {
  /** After the application closes the cache is empty and the next read rejects with `not_ready`. */
  it('empties the cache and rejects the next read with database.not_ready', async () => {
    // Arrange
    const clear = jest.spyOn(AdminReadCache.prototype, 'clear')
    const { admin, moduleRef } = await rig()
    await admin.getStoreSize()
    await admin.describeConfig()

    // Act
    await moduleRef.close()
    const error = (await rejectionOf(admin.getStoreSize())) as DatabaseException

    // Assert
    expect(clear).toHaveBeenCalledTimes(1)
    expect(error).toBeInstanceOf(DatabaseException)
    expect(error.code).toBe(DATABASE_ERROR_CODES.NOT_READY)
  })

  /** A read in flight at shutdown is not stored. */
  it('does not store a read that was in flight at shutdown', async () => {
    // Arrange
    const pending = deferred<AdminReadOutcome<StoreSize>>()
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const { admin, moduleRef } = await rig({ reads: { storeSize: () => pending.promise } })
    const inFlight = admin.getStoreSize()
    await flush()

    // Act
    await moduleRef.close()
    pending.resolve({ status: 'ok', data: { ...SIZE } })
    await inFlight
    await flush()

    // Assert
    expect(set).not.toHaveBeenCalled()
  })

  /** The live members of a `describeConfig` in flight at shutdown are not stored either. */
  it('does not store the live members of a describeConfig that was in flight at shutdown', async () => {
    // Arrange
    const pending = deferred<string | null>()
    const scripts = liveScripts()
    scripts.version.mockImplementation(() => pending.promise)
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const { admin, moduleRef } = await rig({ reads: liveReads(scripts) })
    const inFlight = admin.describeConfig()
    await flush()

    // Act
    await moduleRef.close()
    pending.resolve('fake-1.0.0')
    await inFlight
    await flush()

    // Assert
    expect(set).not.toHaveBeenCalled()
  })

  /** The registry of reads in flight is the runner's own, and a closed service leaves it empty. */
  it('leaves no read in flight behind after the reads settled', async () => {
    // Arrange
    const join = jest.spyOn(InFlightReads.prototype, 'join')
    const { admin, moduleRef } = await rig()
    await admin.getStoreSize()

    // Act
    await admin.getStoreSize({ shouldBypassCache: true })

    // Assert
    expect(join.mock.results.map((result): unknown => result.value)).toStrictEqual([
      undefined,
      undefined
    ])
    await moduleRef.close()
  })
})

describe('DatabaseAdminService cache: what the store holds', () => {
  /** The adapter's rows, a raw address, a withheld text, a capped text and a driver error. */
  it('holds no raw address, no withheld or capped text and no driver error', async () => {
    // Arrange
    const sessions = jest.fn((): Promise<AdminReadOutcome<RawSessions>> =>
      Promise.resolve({
        status: 'ok',
        data: {
          total: 2,
          limit: 100,
          byState: [{ state: 'active', count: 2 }],
          waitingOnLock: 0,
          byClient: [{ address: RAW_ADDRESS, count: 2 }]
        }
      })
    )
    const longText = `select ${'x'.repeat(2000)} from t`
    const operation = (index: number, text: string | null): RawSlowOperations['items'][number] => ({
      id: `op-${String(index)}`,
      text,
      isTextTruncated: false,
      textWithheldReason: text === null ? 'possible_literal' : null,
      calls: 1,
      totalTimeMs: 1,
      meanTimeMs: 1,
      records: 1,
      target: 'public'
    })
    const slowOperations = jest.fn((): Promise<AdminReadOutcome<RawSlowOperations>> =>
      Promise.resolve({
        status: 'ok',
        data: {
          items: [
            operation(1, null),
            operation(2, 'select password from t'),
            operation(3, longText),
            operation(4, 'select 1 from t')
          ],
          since: null,
          evictions: null,
          hasHiddenOperations: false
        }
      })
    )
    const storeSize = jest.fn((): Promise<AdminReadOutcome<StoreSize>> =>
      Promise.reject(new Error(DRIVER_MESSAGE))
    )
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const { admin, moduleRef } = await rig(
      { reads: { sessions, slowOperations, storeSize } },
      { statementTextMaxLength: 200 }
    )

    // Act
    await admin.getSessionsByState()
    const operations = await admin.listSlowOperations({ limit: 10 })
    const hit = await admin.listSlowOperations({ limit: 10 })
    await rejectionOf(admin.getStoreSize())
    const stored = JSON.stringify(set.mock.calls)

    // Assert
    expect(set).toHaveBeenCalledTimes(2)
    for (const forbidden of [
      RAW_ADDRESS,
      '.77',
      DRIVER_MESSAGE,
      'hunter2',
      'sentinel_role',
      'x'.repeat(201)
    ]) {
      expect(stored).not.toContain(forbidden)
      expect(JSON.stringify(hit)).not.toContain(forbidden)
    }
    expect(stored).not.toContain('select password from t')
    expect(stored).toContain('possible_literal')
    expect(stored).toContain('sensitive_pattern')
    expect(hit.isCached).toBe(true)
    expect(dataOf(hit)).toStrictEqual(dataOf(operations))
    await moduleRef.close()
  })

  /** A member an adapter added to a result is not kept by the cache. */
  it('holds only the members of the finished result', async () => {
    // Arrange
    const storeSize = jest.fn((): Promise<AdminReadOutcome<StoreSize>> =>
      Promise.resolve({
        status: 'ok',
        data: { ...SIZE, host: 'db-host.internal.example' } as StoreSize
      })
    )
    const set = jest.spyOn(AdminReadCache.prototype, 'set')
    const { admin, moduleRef } = await rig({ reads: { storeSize } })

    // Act
    await admin.getStoreSize()
    const hit = await admin.getStoreSize()

    // Assert
    expect(JSON.stringify(set.mock.calls)).not.toContain('db-host.internal.example')
    expect(JSON.stringify(hit)).not.toContain('db-host.internal.example')
    await moduleRef.close()
  })

  /** A hit returns what a miss returned, member for member, apart from `isCached`. */
  it('returns on a hit the same members as on the miss', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()
    const miss = await admin.listDatasets()

    // Act
    const hit = await admin.listDatasets()

    // Assert
    expect(Object.keys(hit).sort()).toStrictEqual(Object.keys(miss).sort())
    expect({ ...hit, isCached: false }).toStrictEqual(miss)
    await moduleRef.close()
  })
})
