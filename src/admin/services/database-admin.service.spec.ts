/**
 * Unit tests for `DatabaseAdminService`: the in-memory methods, `getStoreSize` and `listDatasets`.
 *
 * Layer: unit.
 * Goal: the connection list and the two in-memory reads, every parameter rule on the two server
 * reads (including each case of the input table that needs no server), truncation of the dataset
 * list in every combination, and one observation per read that passed validation.
 * Mocks: fake adapters on two connections, through the real core and admin modules.
 */
import 'reflect-metadata'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  compileAdmin,
  dataOf,
  rejectionOf,
  thrownBy,
  twoConnections
} from '../../../test/support/admin-helpers'

import type { AdminRig } from '../../../test/support/admin-helpers'
import type {
  AdminReadOutcome,
  DatasetStats,
  RawDatasets,
  StoreSize
} from '@bymax-one/nest-database/shared'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'

/** The size the scripted reader answers. */
const SIZE: StoreSize = { store: 'fake_store', totalBytes: 10, dataBytes: 6, indexBytes: 4 }

/**
 * Builds `count` datasets.
 *
 * @param count - How many.
 * @returns Datasets named `t0`, `t1` and so on.
 */
function datasets(count: number): DatasetStats[] {
  return Array.from({ length: count }, (_, index) => ({
    namespace: 'public',
    name: `t${String(index)}`,
    kind: 'table' as const,
    totalBytes: 1000 - index,
    dataBytes: 600,
    indexBytes: 400,
    recordEstimate: 10
  }))
}

/**
 * Builds the reader's answer of a dataset read.
 *
 * @param count - How many items it holds.
 * @param isScanTruncated - What the adapter reports.
 * @returns The outcome.
 */
function ranking(count: number, isScanTruncated = false): AdminReadOutcome<RawDatasets> {
  return { status: 'ok', data: { items: datasets(count), isScanTruncated } }
}

/**
 * Compiles the admin service on the two connections.
 *
 * @param primary - How the default adapter is scripted.
 * @param options - The admin options.
 * @param replica - How the replica adapter is scripted.
 * @returns The rig.
 */
async function rig(
  primary: FakeAdapterOptions = {},
  options: Parameters<typeof compileAdmin>[1] = {},
  replica: FakeAdapterOptions = {}
): Promise<AdminRig> {
  return compileAdmin(twoConnections(primary, replica).connections, options)
}

/**
 * Asserts that a call is refused with a code and that no read was recorded.
 *
 * @param call - The call.
 * @param code - The expected code.
 * @param current - The rig the call ran on.
 * @returns The exception.
 */
async function expectRefused(
  call: () => Promise<unknown>,
  code: string,
  current: AdminRig
): Promise<DatabaseException> {
  const error = await rejectionOf(call())
  expect(error).toBeInstanceOf(DatabaseException)
  expect((error as DatabaseException).code).toBe(code)
  expect(current.recorded).not.toHaveBeenCalled()
  return error as DatabaseException
}

describe('DatabaseAdminService: listConnections', () => {
  /**
   * The list.
   *
   * One summary per connection in declaration order, with the four members of the summary and
   * nothing that identifies a server; `isRequiredForReadiness` is read from the core's options.
   */
  it('lists every connection in order with exactly four members', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()

    // Act
    const list = admin.listConnections()

    // Assert
    expect(list).toStrictEqual([
      { name: 'default', engine: 'fake', isDefault: true, isRequiredForReadiness: true },
      {
        name: 'replica',
        engine: 'replica_engine',
        isDefault: false,
        isRequiredForReadiness: false
      }
    ])
    await moduleRef.close()
  })

  /** The list and its summaries are frozen: a caller cannot change what the next call returns. */
  it('returns a frozen list of frozen summaries', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()

    // Act
    const list = admin.listConnections()

    // Assert
    expect(Object.isFrozen(list)).toBe(true)
    expect(list.every((summary) => Object.isFrozen(summary))).toBe(true)
    await moduleRef.close()
  })

  /**
   * A connection with no `isRequiredForReadiness`.
   *
   * It counts for readiness, and a connection registered with no name is `default`.
   */
  it('defaults isRequiredForReadiness to true and the name to default', async () => {
    // Arrange
    const { admin, moduleRef } = await compileAdmin([{ adapter: createFakeAdapter() }])

    // Act
    const list = admin.listConnections()

    // Assert
    expect(list).toStrictEqual([
      { name: 'default', engine: 'fake', isDefault: true, isRequiredForReadiness: true }
    ])
    await moduleRef.close()
  })
})

describe('DatabaseAdminService: describeCapabilities and getPoolFigures', () => {
  /**
   * The capabilities of each connection.
   *
   * The default connection when no name is given, the named one otherwise, and each answers with
   * its own engine.
   */
  it('describes the capabilities of the named or default connection', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()

    // Act / Assert
    expect(admin.describeCapabilities().engine).toBe('fake')
    expect(admin.describeCapabilities('default').engine).toBe('fake')
    expect(admin.describeCapabilities('replica').engine).toBe('replica_engine')
    await moduleRef.close()
  })

  /**
   * The pool figures of each connection.
   *
   * They are the core's snapshot for the named or default connection.
   */
  it('reports the pool figures of the named or default connection', async () => {
    // Arrange
    const { admin, databaseService, moduleRef } = await rig()

    // Act / Assert
    expect(admin.getPoolFigures()).toStrictEqual(databaseService.poolSnapshot('default'))
    expect(admin.getPoolFigures('replica')).toStrictEqual(databaseService.poolSnapshot('replica'))
    expect(admin.getPoolFigures('replica').connection).toBe('replica')
    await moduleRef.close()
  })

  /**
   * An unknown name.
   *
   * It is `connection_not_found` with no `details` and no read of the server.
   */
  it.each([['describeCapabilities'], ['getPoolFigures']] as const)(
    '%s refuses an unknown connection without a read',
    async (method) => {
      // Arrange
      const current = await rig()
      const storeSize = jest.spyOn(current.databaseService.adapter().admin(), 'readStoreSize')

      // Act
      const error = thrownBy(() => current.admin[method]('missing')) as DatabaseException

      // Assert
      expect(error.code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
      expect(error.details).toBeNull()
      expect(storeSize).not.toHaveBeenCalled()
      expect(current.recorded).not.toHaveBeenCalled()
      await current.moduleRef.close()
    }
  )

  /** A connection that is not a string is `invalid_query`. */
  it.each([['describeCapabilities'], ['getPoolFigures']] as const)(
    '%s refuses a connection that is not a string',
    async (method) => {
      // Arrange
      const { admin, moduleRef } = await rig()

      // Act
      const error = thrownBy(() => admin[method](5 as unknown as string)) as DatabaseException

      // Assert
      expect(error.code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
      await moduleRef.close()
    }
  )
})

describe('DatabaseAdminService: getStoreSize', () => {
  /**
   * An `ok` read.
   *
   * The envelope carries the size the reader answered and one `store_size` observation `ok` is
   * recorded for the default connection.
   */
  it('returns the size and records one store_size observation', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: { storeSize: () => Promise.resolve({ status: 'ok', data: SIZE }) }
    })

    // Act
    const envelope = await admin.getStoreSize()

    // Assert
    expect(envelope).toMatchObject({ connection: 'default', status: 'ok', data: SIZE })
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith({
      connection: 'default',
      read: 'store_size',
      outcome: 'ok',
      isCached: false
    })
    await moduleRef.close()
  })

  /** The named connection is the one asked: the replica's reader answers, not the default's. */
  it('reads the connection it is given', async () => {
    // Arrange
    const other: StoreSize = { ...SIZE, store: 'replica_store' }
    const { admin, moduleRef } = await rig(
      {},
      {},
      { reads: { storeSize: () => Promise.resolve({ status: 'ok', data: other }) } }
    )

    // Act
    const envelope = await admin.getStoreSize({ connection: 'replica' })

    // Assert
    expect(envelope).toMatchObject({ connection: 'replica', engine: 'replica_engine', data: other })
    await moduleRef.close()
  })

  /** `not_available` carries its reason and remedy and is counted as `not_available`. */
  it('returns not_available with reason and remedy', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: {
        storeSize: () =>
          Promise.resolve({
            status: 'not_available',
            reason: 'insufficient_privilege',
            remedy: 'grant_monitoring_role'
          })
      }
    })

    // Act
    const envelope = await admin.getStoreSize()

    // Assert
    expect(envelope).toMatchObject({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: 'grant_monitoring_role'
    })
    expect(recorded).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'not_available' }))
    await moduleRef.close()
  })

  /**
   * A capability that is false.
   *
   * The envelope is `not_supported` and the reader's script is never called.
   */
  it('answers not_supported without calling the reader', async () => {
    // Arrange
    const storeSize = jest.fn()
    const { admin, recorded, moduleRef } = await rig({
      capabilities: {
        commonReads: {
          store_size: false,
          datasets: true,
          sessions: true,
          slow_operations: true,
          admin_access: true
        }
      },
      reads: { storeSize }
    })

    // Act
    const envelope = await admin.getStoreSize()

    // Assert
    expect(envelope.status).toBe('not_supported')
    expect(storeSize).not.toHaveBeenCalled()
    expect(recorded).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'not_supported' }))
    await moduleRef.close()
  })

  /**
   * Parameters the read does not take.
   *
   * `limit`, `sortBy` and `where` are refused with `database.invalid_query`, and nothing is
   * recorded: a refused call sends nothing.
   */
  it.each([[{ limit: 5 }], [{ sortBy: 'total_bytes' }], [{ where: '1=1' }]])(
    'refuses the unknown member of %j',
    async (params) => {
      // Arrange
      const current = await rig()

      // Act / Assert
      await expectRefused(
        () => current.admin.getStoreSize(params as never),
        DATABASE_ERROR_CODES.INVALID_QUERY,
        current
      )
      await current.moduleRef.close()
    }
  )

  /** A parameter object that is not a plain object is refused. */
  it.each([[null], [[]], ['x']])('refuses %j as the parameters', async (params) => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.getStoreSize(params as never),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** `shouldBypassCache: 'true'` is refused: nothing is coerced. */
  it('refuses shouldBypassCache given as a string', async () => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.getStoreSize({ shouldBypassCache: 'true' as never }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** An unknown connection is `connection_not_found` with no details. */
  it('refuses an unknown connection', async () => {
    // Arrange
    const current = await rig()

    // Act
    const error = await expectRefused(
      () => current.admin.getStoreSize({ connection: 'missing' }),
      DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND,
      current
    )

    // Assert
    expect(error.details).toBeNull()
    await current.moduleRef.close()
  })

  /** A signal that is not an `AbortSignal` is refused. */
  it('refuses a signal that is not an AbortSignal', async () => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.getStoreSize({ signal: {} as never }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /**
   * A signal already aborted.
   *
   * The read rejects with the abort reason before the reader is called, and is recorded once as
   * `error`.
   */
  it('rejects a signal that is already aborted before the reader is called', async () => {
    // Arrange
    const storeSize = jest.fn()
    const { admin, recorded, moduleRef } = await rig({ reads: { storeSize } })
    const controller = new AbortController()
    const reason = new Error('closed')
    controller.abort(reason)

    // Act
    const error = await rejectionOf(admin.getStoreSize({ signal: controller.signal }))

    // Assert
    expect(error).toBe(reason)
    expect(storeSize).not.toHaveBeenCalled()
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(
      expect.objectContaining({ read: 'store_size', outcome: 'error' })
    )
    await moduleRef.close()
  })

  /** A signal that aborts mid-read: the read rejects with the abort. */
  it('rejects with the abort when the signal aborts mid-read', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: { storeSize: () => new Promise<never>(() => undefined) }
    })
    const controller = new AbortController()
    const reason = new Error('closed')
    const pending = rejectionOf(admin.getStoreSize({ signal: controller.signal }))

    // Act
    await Promise.resolve()
    controller.abort(reason)

    // Assert
    expect(await pending).toBe(reason)
    expect(recorded).toHaveBeenCalledTimes(1)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService: listDatasets', () => {
  /**
   * The defaults.
   *
   * With no parameters the reader is asked for `defaultLimit` and `'total_bytes'`, and the result
   * carries the limit and the key that were applied.
   */
  it('applies the default limit and sort key', async () => {
    // Arrange
    const readDatasets = jest.fn(() => Promise.resolve(ranking(2)))
    const { admin, recorded, moduleRef } = await rig({ reads: { datasets: readDatasets } })

    // Act
    const envelope = await admin.listDatasets()

    // Assert
    expect(readDatasets).toHaveBeenCalledWith(
      { limit: 20, sortBy: 'total_bytes' },
      expect.objectContaining({ timeoutMs: 2000 })
    )
    expect(envelope).toMatchObject({
      status: 'ok',
      data: { limit: 20, sortBy: 'total_bytes', isTruncated: false }
    })
    expect(recorded).toHaveBeenCalledWith({
      connection: 'default',
      read: 'datasets',
      outcome: 'ok',
      isCached: false
    })
    await moduleRef.close()
  })

  /** The default limit is the option, and an explicit key of the engine passes through. */
  it('applies the configured defaultLimit and an explicit sortBy', async () => {
    // Arrange
    const readDatasets = jest.fn(() => Promise.resolve(ranking(1)))
    const { admin, moduleRef } = await rig(
      { reads: { datasets: readDatasets } },
      { defaultLimit: 5 }
    )

    // Act
    const envelope = await admin.listDatasets({ sortBy: 'record_estimate' })

    // Assert
    expect(readDatasets).toHaveBeenCalledWith(
      { limit: 5, sortBy: 'record_estimate' },
      expect.anything()
    )
    expect(envelope).toMatchObject({ data: { limit: 5, sortBy: 'record_estimate' } })
    await moduleRef.close()
  })

  /** An explicit limit, the maximum included, reaches the reader. */
  it.each([[1], [7], [100]])('accepts limit %i', async (limit) => {
    // Arrange
    const readDatasets = jest.fn(() => Promise.resolve(ranking(0)))
    const { admin, moduleRef } = await rig({ reads: { datasets: readDatasets } })

    // Act
    await admin.listDatasets({ limit })

    // Assert
    expect(readDatasets).toHaveBeenCalledWith({ limit, sortBy: 'total_bytes' }, expect.anything())
    await moduleRef.close()
  })

  /**
   * The four cases of truncation.
   *
   * `isTruncated` is true when the adapter returned `limit + 1` items or reported
   * `isScanTruncated`, whatever the number of items, and only then; at most `limit` items come back.
   */
  it.each([
    ['fewer than limit + 1 items, scan complete', 2, false, 2, false],
    ['exactly limit items, scan complete', 3, false, 3, false],
    ['limit + 1 items, scan complete', 4, false, 3, true],
    ['fewer than limit items, scan truncated', 2, true, 2, true],
    ['limit + 1 items, scan truncated', 4, true, 3, true]
  ])('%s', async (_label, count, isScanTruncated, expectedItems, isTruncated) => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: { datasets: () => Promise.resolve(ranking(count, isScanTruncated)) }
    })

    // Act
    const envelope = await admin.listDatasets({ limit: 3 })

    // Assert
    const data = dataOf(envelope)
    expect(data.items).toStrictEqual(datasets(count).slice(0, expectedItems))
    expect(data.isTruncated).toBe(isTruncated)
    await moduleRef.close()
  })

  /**
   * An adapter that returns more than `limit + 1` items.
   *
   * It cannot exceed the bound: the list is cut to `limit` and reported as truncated.
   */
  it('cuts an oversized answer to the limit', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: { datasets: () => Promise.resolve(ranking(9)) },
      capabilities: {}
    })

    // Act
    const data = dataOf(await admin.listDatasets({ limit: 3 }))

    // Assert
    expect(data.items).toHaveLength(3)
    expect(data.isTruncated).toBe(true)
    await moduleRef.close()
  })

  /**
   * A key the engine does not support.
   *
   * It is refused with `database.invalid_query` and nothing is recorded.
   */
  it.each([['calls'], ['nope'], [5]])('refuses sortBy %j', async (sortBy) => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.listDatasets({ sortBy: sortBy as never }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /**
   * An engine that lists fewer keys.
   *
   * A key the fake supports elsewhere is refused on a connection whose engine does not list it.
   */
  it('checks sortBy against the keys of the connection that is read', async () => {
    // Arrange
    const current = await rig({}, {}, { capabilities: { datasetSortKeys: ['total_bytes'] } })

    // Act / Assert
    await expectRefused(
      () => current.admin.listDatasets({ connection: 'replica', sortBy: 'record_estimate' }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /**
   * An unsupported read with an explicit key.
   *
   * The key list of an unsupported read is empty, so the answer is `not_supported`, not an error.
   */
  it('answers not_supported for an explicit sortBy when datasets are not supported', async () => {
    // Arrange
    const readDatasets = jest.fn()
    const { admin, recorded, moduleRef } = await rig({
      capabilities: {
        datasetSortKeys: [],
        commonReads: {
          store_size: true,
          datasets: false,
          sessions: true,
          slow_operations: true,
          admin_access: true
        }
      },
      reads: { datasets: readDatasets }
    })

    // Act
    const envelope = await admin.listDatasets({ sortBy: 'calls' as never })

    // Assert
    expect(envelope.status).toBe('not_supported')
    expect(readDatasets).not.toHaveBeenCalled()
    expect(recorded).toHaveBeenCalledWith(
      expect.objectContaining({ read: 'datasets', outcome: 'not_supported' })
    )
    await moduleRef.close()
  })

  /** `not_available` is passed on with its reason and remedy. */
  it('returns not_available as the reader answered', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: {
        datasets: () =>
          Promise.resolve({ status: 'not_available', reason: 'source_disabled', remedy: null })
      }
    })

    // Act
    const envelope = await admin.listDatasets()

    // Assert
    expect(envelope).toMatchObject({ status: 'not_available', reason: 'source_disabled' })
    await moduleRef.close()
  })

  /**
   * The input table of the specification, through the method.
   *
   * `'10'`, `10.5`, `0`, `-1`, `NaN` and `Infinity` are `invalid_query`; nothing is recorded.
   */
  it.each([['10'], [10.5], [0], [-1], [NaN], [Infinity]])('refuses limit %j', async (limit) => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.listDatasets({ limit: limit as number }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** A limit above `maxLimit` is `limit_exceeded` with the two numbers, never clamped. */
  it('refuses a limit above maxLimit with limit_exceeded', async () => {
    // Arrange
    const readDatasets = jest.fn()
    const current = await rig({ reads: { datasets: readDatasets } })

    // Act
    const error = await expectRefused(
      () => current.admin.listDatasets({ limit: 101 }),
      DATABASE_ERROR_CODES.LIMIT_EXCEEDED,
      current
    )

    // Assert
    expect(error.details).toStrictEqual({ parameter: 'limit', limit: 101, maxLimit: 100 })
    expect(readDatasets).not.toHaveBeenCalled()
    await current.moduleRef.close()
  })

  /** An extra property next to a valid `limit` is refused. */
  it('refuses { limit: 5, where: "1=1" }', async () => {
    // Arrange
    const current = await rig()

    // Act
    const error = await expectRefused(
      () => current.admin.listDatasets({ limit: 5, where: '1=1' } as never),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )

    // Assert
    expect(error.details).toMatchObject({ parameter: 'where' })
    await current.moduleRef.close()
  })

  /** A member given as `undefined` is absent: the controller of the specification works. */
  it('treats limit given as undefined as absent', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()

    // Act
    const envelope = await admin.listDatasets({ limit: undefined as never })

    // Assert
    expect(envelope).toMatchObject({ status: 'ok', data: { limit: 20 } })
    await moduleRef.close()
  })

  /** `shouldBypassCache: 'true'` is refused. */
  it('refuses shouldBypassCache given as a string', async () => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.listDatasets({ shouldBypassCache: 'true' as never }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** A signal already aborted rejects before the reader is called, and the abort mid-read rejects. */
  it('rejects an aborted signal before and during the read', async () => {
    // Arrange
    const readDatasets = jest.fn(() => new Promise<never>(() => undefined))
    const { admin, recorded, moduleRef } = await rig({ reads: { datasets: readDatasets } })
    const early = new AbortController()
    const reason = new Error('closed')
    early.abort(reason)
    const late = new AbortController()
    const lateReason = new Error('closed later')

    // Act
    const earlyError = await rejectionOf(admin.listDatasets({ signal: early.signal }))
    const pending = rejectionOf(admin.listDatasets({ signal: late.signal }))
    await Promise.resolve()
    late.abort(lateReason)

    // Assert
    expect(earlyError).toBe(reason)
    expect(readDatasets).toHaveBeenCalledTimes(1)
    expect(await pending).toBe(lateReason)
    expect(recorded).toHaveBeenCalledTimes(2)
    await moduleRef.close()
  })

  /** A refused call is never recorded, whichever rule refused it. */
  it('records nothing for an unknown connection', async () => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.listDatasets({ connection: 'missing' }),
      DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND,
      current
    )
    await current.moduleRef.close()
  })
})

describe('DatabaseAdminService: sentinels in the store-size and dataset reads', () => {
  /** A host name that no output may carry. */
  const HOST = 'db-host.internal.example'

  /** A password that no output may carry. */
  const PASSWORD = 'sentinel_password'

  /** Every sentinel. */
  const SENTINELS = [HOST, PASSWORD]

  /**
   * Asserts that no sentinel is in a text.
   *
   * @param text - The serialized output.
   */
  function expectNoSentinel(text: string): void {
    for (const sentinel of SENTINELS) {
      expect(text).not.toContain(sentinel)
    }
  }

  /**
   * A member the adapter added to the size.
   *
   * The envelope carries exactly the four members of `StoreSize`.
   */
  it('returns the size with only its declared members', async () => {
    // Arrange
    const smuggled = { ...SIZE, host: HOST, password: PASSWORD }
    const { admin, moduleRef } = await rig({
      reads: { storeSize: () => Promise.resolve({ status: 'ok', data: smuggled }) }
    })

    // Act
    const envelope = await admin.getStoreSize()

    // Assert
    expect(dataOf(envelope)).toStrictEqual(SIZE)
    expectNoSentinel(JSON.stringify(envelope))
    await moduleRef.close()
  })

  /**
   * A member the adapter added to each dataset.
   *
   * Every item carries exactly the seven members of `DatasetStats`.
   */
  it('returns each dataset with only its declared members', async () => {
    // Arrange
    const smuggled = datasets(2).map((item) => ({ ...item, host: HOST }))
    const { admin, moduleRef } = await rig({
      reads: {
        datasets: () =>
          Promise.resolve({ status: 'ok', data: { items: smuggled, isScanTruncated: false } })
      }
    })

    // Act
    const envelope = await admin.listDatasets()

    // Assert
    expect(dataOf(envelope).items).toStrictEqual(datasets(2))
    expectNoSentinel(JSON.stringify(envelope))
    await moduleRef.close()
  })

  /**
   * A reader that fails with the connection details in its message.
   *
   * The exception's message, details and response body and the recorded observation carry none
   * of them; the original error is kept on `cause` only.
   */
  it.each([['getStoreSize'], ['listDatasets']] as const)(
    '%s rejects without the failed read details',
    async (method) => {
      // Arrange
      const failure = new Error(`connect ECONNREFUSED ${HOST} password=${PASSWORD}`)
      const { admin, recorded, moduleRef } = await rig({
        reads: {
          storeSize: () => Promise.reject(failure),
          datasets: () => Promise.reject(failure)
        }
      })

      // Act
      const error = (await rejectionOf(admin[method]())) as DatabaseException

      // Assert
      expect(error).toBeInstanceOf(DatabaseException)
      expect(error.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
      expect(error.cause).toBe(failure)
      expectNoSentinel(
        JSON.stringify([error.message, error.details, error.getResponse(), recorded.mock.calls])
      )
      await moduleRef.close()
    }
  )
})
