/**
 * Unit tests for `createFakeAdapter`: the admin reader.
 *
 * Layer: unit.
 * Goal: every read resolves the documented default data or its script, honours the capability
 * gate, the abort signal and the bounds of the specification.
 * Mocks: `jest.fn` scripts only; no socket, timer or environment variable is used.
 */
import { DATABASE_ERROR_CODES } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  OPEN_CONTEXT,
  READER_CALLS,
  openAdapter,
  readContext
} from '../../test/support/fake-adapter-helpers'

import type { AdminReadOutcome } from '@bymax-one/nest-database'
import type { RawDatasets, RawSessions, RawSlowOperations } from '@bymax-one/nest-database/shared'

describe('createFakeAdapter admin reader', () => {
  /**
   * Stable reader.
   *
   * `admin()` returns the same reader object on every call, in any state.
   */
  it('returns the same reader object every time', async () => {
    // Arrange
    const adapter = createFakeAdapter()
    const before = adapter.admin()

    // Act
    await adapter.open(OPEN_CONTEXT)

    // Assert
    expect(adapter.admin()).toBe(before)
  })

  /**
   * Detached methods.
   *
   * The reader does not depend on `this`, so a method taken off it still works.
   */
  it('works when a method is called detached from the reader', async () => {
    // Arrange
    const adapter = await openAdapter()
    const method: unknown = Reflect.get(adapter.admin(), 'readStoreSize')

    // Act
    const outcome: unknown =
      typeof method === 'function' ? await Reflect.apply(method, undefined, [readContext()]) : null

    // Assert
    expect(outcome).toMatchObject({ status: 'ok' })
  })

  /**
   * Default data.
   *
   * Without scripts every read resolves the same small fixed data, call after call.
   */
  it('resolves fixed default data for every read', async () => {
    // Arrange
    const adapter = await openAdapter()
    const reader = adapter.admin()
    const context = readContext()

    // Act
    const storeSize = await reader.readStoreSize(context)
    const datasets = await reader.readDatasets({ limit: 10, sortBy: 'total_bytes' }, context)
    const sessions = await reader.readSessions({ clientAddressLimit: 10 }, context)
    const access = await reader.readAdminAccess(context)
    const operations = await reader.readSlowOperations(
      { limit: 10, sortBy: 'calls', minCalls: 0, textMaxLength: 100 },
      context
    )
    const section = await reader.readSection('fake.items', { limit: 10 }, context)

    // Assert
    expect(storeSize).toEqual({
      status: 'ok',
      data: { store: 'fake_store', totalBytes: 3072, dataBytes: 2048, indexBytes: 1024 }
    })
    expect(datasets).toEqual({
      status: 'ok',
      data: {
        items: [
          {
            namespace: 'public',
            name: 'alpha',
            kind: 'table',
            totalBytes: 2048,
            dataBytes: 1536,
            indexBytes: 512,
            recordEstimate: 120
          },
          {
            namespace: 'public',
            name: 'beta',
            kind: 'table',
            totalBytes: 1024,
            dataBytes: 512,
            indexBytes: 512,
            recordEstimate: 40
          }
        ],
        isScanTruncated: false
      }
    })
    expect(sessions).toEqual({
      status: 'ok',
      data: {
        total: 5,
        limit: 100,
        byState: [
          { state: 'active', count: 1 },
          { state: 'idle', count: 1 },
          { state: 'idle_in_transaction', count: 1 },
          { state: 'other', count: 1 },
          { state: 'unknown', count: 1 }
        ],
        waitingOnLock: 0,
        byClient: [{ address: '192.0.2.1', count: 5 }]
      }
    })
    expect(access).toEqual({ status: 'ok', data: { isSuperuser: false, canWrite: false } })
    expect(operations).toEqual({
      status: 'ok',
      data: {
        items: [
          {
            id: 'fake-operation-1',
            text: 'select name from alpha where id = $1',
            isTextTruncated: false,
            textWithheldReason: null,
            calls: 10,
            totalTimeMs: 50,
            meanTimeMs: 5,
            records: 10,
            target: 'alpha'
          },
          {
            id: 'fake-operation-2',
            text: 'select count(*) from beta',
            isTextTruncated: false,
            textWithheldReason: null,
            calls: 4,
            totalTimeMs: 8,
            meanTimeMs: 2,
            records: 4,
            target: 'beta'
          }
        ],
        since: null,
        evictions: null,
        hasHiddenOperations: false
      }
    })
    expect(section).toEqual({ status: 'ok', data: {} })
    expect(await reader.readServerVersion(context)).toBe(await reader.readServerVersion(context))
  })

  /**
   * Sessions follow the declared states.
   *
   * The default sessions carry one entry per state the capabilities declare.
   */
  it('reports one default session per declared state', async () => {
    // Arrange
    const adapter = await openAdapter({ capabilities: { sessionStates: ['active', 'idle'] } })

    // Act
    const outcome = await adapter.admin().readSessions({ clientAddressLimit: 10 }, readContext())

    // Assert
    expect(outcome).toMatchObject({
      status: 'ok',
      data: {
        total: 2,
        byState: [
          { state: 'active', count: 1 },
          { state: 'idle', count: 1 }
        ],
        byClient: [{ address: '192.0.2.1', count: 2 }]
      }
    })
  })

  /**
   * Scripts receive their arguments.
   *
   * Each read script is called with the parameters and the context of the call.
   */
  it('passes the parameters and the context to the scripts', async () => {
    // Arrange
    const storeSize = jest.fn(() => Promise.reject(new Error('stop')))
    const section = jest.fn((): Promise<AdminReadOutcome<unknown>> =>
      Promise.resolve({ status: 'ok', data: 1 })
    )
    const adapter = await openAdapter({ reads: { storeSize, section } })
    const context = readContext()

    // Act
    await adapter.admin().readSection('fake.items', { limit: 3 }, context)
    await adapter
      .admin()
      .readStoreSize(context)
      .catch(() => undefined)

    // Assert
    expect(section).toHaveBeenCalledWith('fake.items', { limit: 3 }, context)
    expect(storeSize).toHaveBeenCalledWith(context)
  })

  /**
   * Scripted rejection.
   *
   * A read script that rejects makes the read reject with the same value.
   */
  it.each(READER_CALLS)('rejects %s with the error its script rejects with', async (name, call) => {
    // Arrange
    const failure = new Error(`${name} failed`)
    const failing = (): Promise<never> => Promise.reject(failure)
    const adapter = await openAdapter({
      reads: {
        storeSize: failing,
        datasets: failing,
        sessions: failing,
        adminAccess: failing,
        slowOperationSource: failing,
        serverVersion: failing,
        slowOperations: failing,
        section: failing
      }
    })

    // Act / Assert
    await expect(call(adapter.admin(), readContext())).rejects.toBe(failure)
  })

  /**
   * Scripted server version.
   *
   * `readServerVersion` resolves a string or `null`, as scripted.
   */
  it.each([
    ['a string', '16.4'],
    ['null', null]
  ])('resolves %s from the server version script', async (_label, version) => {
    // Arrange
    const adapter = await openAdapter({ reads: { serverVersion: () => Promise.resolve(version) } })

    // Act / Assert
    await expect(adapter.admin().readServerVersion(readContext())).resolves.toBe(version)
  })

  /**
   * Aborted signal.
   *
   * A read whose signal is already aborted rejects with the abort reason and never calls its
   * script.
   */
  it.each(READER_CALLS)(
    'rejects %s with the abort reason without calling a script',
    async (_name, call) => {
      // Arrange
      const script = jest.fn()
      const adapter = await openAdapter({
        reads: {
          storeSize: script,
          datasets: script,
          sessions: script,
          adminAccess: script,
          slowOperationSource: script,
          serverVersion: script,
          slowOperations: script,
          section: script
        }
      })
      const reason = new Error('caller left')
      const controller = new AbortController()
      controller.abort(reason)

      // Act / Assert
      await expect(call(adapter.admin(), readContext(controller.signal))).rejects.toBe(reason)
      expect(script).not.toHaveBeenCalled()
    }
  )

  /**
   * The default slow operations honour the text cap.
   *
   * A cap shorter than a fixed text cuts it at the cap and marks it truncated; a text within the
   * cap is returned whole and unmarked.
   */
  it('cuts the default operation texts at the requested cap', async () => {
    // Arrange
    const reader = (await openAdapter()).admin()
    const params = { limit: 10, sortBy: 'calls' as const, minCalls: 0 }

    // Act
    const capped = await reader.readSlowOperations({ ...params, textMaxLength: 5 }, readContext())
    const whole = await reader.readSlowOperations({ ...params, textMaxLength: 25 }, readContext())

    // Assert
    expect(
      capped.status === 'ok' && capped.data.items.map((item) => [item.text, item.isTextTruncated])
    ).toEqual([
      ['selec', true],
      ['selec', true]
    ])
    expect(
      whole.status === 'ok' && whole.data.items.map((item) => [item.text, item.isTextTruncated])
    ).toEqual([
      ['select name from alpha wh', true],
      ['select count(*) from beta', false]
    ])
  })
})

describe('createFakeAdapter datasets bound', () => {
  /** Builds a datasets script that returns `count` items and the given truncation flag. */
  const datasetsOf =
    (count: number, isScanTruncated: boolean) => (): Promise<AdminReadOutcome<RawDatasets>> =>
      Promise.resolve({
        status: 'ok',
        data: {
          items: Array.from({ length: count }, (_, index) => ({
            namespace: null,
            name: `dataset_${String(index)}`,
            kind: 'table' as const,
            totalBytes: index,
            dataBytes: null,
            indexBytes: null,
            recordEstimate: null
          })),
          isScanTruncated
        }
      })

  /**
   * One more than the limit.
   *
   * The adapter returns at most `limit + 1` items: the extra one tells the core the list was cut.
   */
  it('returns at most limit + 1 items', async () => {
    // Arrange
    const adapter = await openAdapter({ reads: { datasets: datasetsOf(10, false) } })

    // Act
    const outcome = await adapter
      .admin()
      .readDatasets({ limit: 2, sortBy: 'total_bytes' }, readContext())

    // Assert
    expect(outcome.status === 'ok' && outcome.data.items.map((item) => item.name)).toEqual([
      'dataset_0',
      'dataset_1',
      'dataset_2'
    ])
  })

  /**
   * Fewer than the limit.
   *
   * A script that returns fewer items than the limit is not padded or changed.
   */
  it('keeps all items when the script returns no more than limit + 1', async () => {
    // Arrange
    const adapter = await openAdapter({ reads: { datasets: datasetsOf(3, false) } })

    // Act
    const outcome = await adapter
      .admin()
      .readDatasets({ limit: 2, sortBy: 'total_bytes' }, readContext())

    // Assert
    expect(outcome.status === 'ok' && outcome.data.items).toHaveLength(3)
  })

  /**
   * Truncation flag.
   *
   * `isScanTruncated` is passed through unchanged, true or false.
   */
  it.each([true, false])('passes isScanTruncated %p through unchanged', async (isTruncated) => {
    // Arrange
    const adapter = await openAdapter({ reads: { datasets: datasetsOf(1, isTruncated) } })

    // Act
    const outcome = await adapter
      .admin()
      .readDatasets({ limit: 5, sortBy: 'total_bytes' }, readContext())

    // Assert
    expect(outcome.status === 'ok' && outcome.data.isScanTruncated).toBe(isTruncated)
  })

  /**
   * Other outcomes.
   *
   * A script that resolves `not_available` is passed through untouched.
   */
  it('passes a not_available outcome through untouched', async () => {
    // Arrange
    const unavailable: AdminReadOutcome<RawDatasets> = {
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: 'grant_monitoring_role'
    }
    const adapter = await openAdapter({ reads: { datasets: () => Promise.resolve(unavailable) } })

    // Act
    const outcome = await adapter
      .admin()
      .readDatasets({ limit: 5, sortBy: 'total_bytes' }, readContext())

    // Assert
    expect(outcome).toBe(unavailable)
  })

  /**
   * Other slow-operation outcomes.
   *
   * A slow-operation script that resolves `not_available` is passed through untouched.
   */
  it('passes a not_available slow-operation outcome through untouched', async () => {
    // Arrange
    const unavailable: AdminReadOutcome<RawSlowOperations> = {
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: null
    }
    const adapter = await openAdapter({
      reads: { slowOperations: () => Promise.resolve(unavailable) }
    })

    // Act
    const outcome = await adapter
      .admin()
      .readSlowOperations(
        { limit: 5, sortBy: 'calls', minCalls: 0, textMaxLength: 100 },
        readContext()
      )

    // Assert
    expect(outcome).toBe(unavailable)
  })
})

describe('createFakeAdapter sessions bound', () => {
  /** Builds a sessions script with `count` client addresses, or none when `count` is `null`. */
  const sessionsOf = (count: number | null) => (): Promise<AdminReadOutcome<RawSessions>> =>
    Promise.resolve({
      status: 'ok',
      data: {
        total: 9,
        limit: null,
        byState: [{ state: 'active', count: 9 }],
        waitingOnLock: null,
        byClient:
          count === null
            ? null
            : Array.from({ length: count }, (_, index) => ({
                address: `192.0.2.${String(index + 1)}`,
                count: 1
              }))
      }
    })

  /**
   * No addresses requested.
   *
   * `clientAddressLimit: 0` returns `byClient: null`, whatever the script gave.
   */
  it('returns byClient null for clientAddressLimit 0', async () => {
    // Arrange
    const adapter = await openAdapter({ reads: { sessions: sessionsOf(4) } })

    // Act
    const outcome = await adapter.admin().readSessions({ clientAddressLimit: 0 }, readContext())

    // Assert
    expect(outcome).toMatchObject({ status: 'ok', data: { byClient: null, total: 9 } })
  })

  /**
   * One more than the limit.
   *
   * With a limit `n` at most `n + 1` addresses are returned, most sessions first as the script
   * ordered them.
   */
  it('returns at most clientAddressLimit + 1 addresses', async () => {
    // Arrange
    const adapter = await openAdapter({ reads: { sessions: sessionsOf(6) } })

    // Act
    const outcome = await adapter.admin().readSessions({ clientAddressLimit: 2 }, readContext())

    // Assert
    expect(outcome.status === 'ok' && outcome.data.byClient).toEqual([
      { address: '192.0.2.1', count: 1 },
      { address: '192.0.2.2', count: 1 },
      { address: '192.0.2.3', count: 1 }
    ])
  })

  /**
   * Engine without addresses.
   *
   * A script that reports no addresses stays `null` even when addresses were requested.
   */
  it('keeps byClient null when the script reports no addresses', async () => {
    // Arrange
    const adapter = await openAdapter({ reads: { sessions: sessionsOf(null) } })

    // Act
    const outcome = await adapter.admin().readSessions({ clientAddressLimit: 3 }, readContext())

    // Assert
    expect(outcome).toMatchObject({ status: 'ok', data: { byClient: null } })
  })

  /**
   * Other outcomes.
   *
   * A script that resolves `not_supported` is passed through untouched.
   */
  it('passes a not_supported outcome through untouched', async () => {
    // Arrange
    const unsupported: AdminReadOutcome<RawSessions> = { status: 'not_supported' }
    const adapter = await openAdapter({ reads: { sessions: () => Promise.resolve(unsupported) } })

    // Act
    const outcome = await adapter.admin().readSessions({ clientAddressLimit: 3 }, readContext())

    // Assert
    expect(outcome).toBe(unsupported)
  })
})

describe('createFakeAdapter sections', () => {
  /**
   * Unknown section.
   *
   * An id the adapter did not declare rejects with `database.unknown_section` naming only the id.
   */
  it('rejects an undeclared section with unknown_section and the id', async () => {
    // Arrange
    const section = jest.fn()
    const adapter = await openAdapter({ reads: { section } })

    // Act
    const reading = adapter.admin().readSection('fake.nothing', { limit: 5 }, readContext())

    // Assert
    await expect(reading).rejects.toMatchObject({
      code: DATABASE_ERROR_CODES.UNKNOWN_SECTION,
      details: { section: 'fake.nothing' }
    })
    expect(section).not.toHaveBeenCalled()
  })

  /**
   * Declared sections.
   *
   * Both declared ids reach the script.
   */
  it.each([['fake.summary'], ['fake.items']])('serves the declared section %s', async (id) => {
    // Arrange
    const section = jest.fn((): Promise<AdminReadOutcome<unknown>> =>
      Promise.resolve({ status: 'ok', data: id })
    )
    const adapter = await openAdapter({ reads: { section } })

    // Act
    const outcome = await adapter.admin().readSection(id, { limit: 5 }, readContext())

    // Assert
    expect(outcome).toEqual({ status: 'ok', data: id })
  })
})

describe('createFakeAdapter default reads follow the capabilities and the parameters', () => {
  const operationsParams = { limit: 10, sortBy: 'calls' as const, minCalls: 0, textMaxLength: 100 }

  /**
   * Dataset figures and labels.
   *
   * A figure the capabilities do not report is `null`, the namespace is `null` for an engine with
   * none, and the kind is the engine's first dataset kind, `table` when it lists none.
   */
  it.each([
    [{ datasetKinds: ['collection' as const] }, 'collection'],
    [{ datasetKinds: [] }, 'table']
  ])('builds the default datasets from the capabilities (%j)', async (kinds, kind) => {
    // Arrange
    const adapter = await openAdapter({
      capabilities: {
        ...kinds,
        datasetNamespaceKind: null,
        datasetFigures: { dataBytes: false, indexBytes: false, recordEstimate: false }
      }
    })

    // Act
    const outcome = await adapter
      .admin()
      .readDatasets({ limit: 10, sortBy: 'total_bytes' }, readContext())

    // Assert
    expect(outcome.status === 'ok' && outcome.data.items[0]).toEqual({
      namespace: null,
      name: 'alpha',
      kind,
      totalBytes: 2048,
      dataBytes: null,
      indexBytes: null,
      recordEstimate: null
    })
  })

  /**
   * Dataset order.
   *
   * The fixed datasets rank the same under every sort key, largest first.
   */
  it.each(['total_bytes' as const, 'record_estimate' as const])(
    'ranks the default datasets largest first by %s',
    async (sortBy) => {
      // Arrange
      const reader = (await openAdapter()).admin()

      // Act
      const outcome = await reader.readDatasets({ limit: 10, sortBy }, readContext())

      // Assert
      expect(outcome.status === 'ok' && outcome.data.items.map((item) => item.name)).toEqual([
        'alpha',
        'beta'
      ])
    }
  )

  /**
   * Sessions without client grouping.
   *
   * An engine that cannot group sessions by client reports `byClient: null`.
   */
  it('reports no client groups when the engine cannot group by client', async () => {
    // Arrange
    const reader = (await openAdapter({ capabilities: { hasSessionClients: false } })).admin()

    // Act
    const outcome = await reader.readSessions({ clientAddressLimit: 10 }, readContext())

    // Assert
    expect(outcome.status === 'ok' && outcome.data.byClient).toBeNull()
  })

  /**
   * Minimum calls.
   *
   * Only operations with at least `minCalls` calls are reported, the bound included.
   */
  it.each([
    [11, []],
    [10, ['fake-operation-1']],
    [4, ['fake-operation-1', 'fake-operation-2']]
  ])('keeps the default operations with at least %i calls', async (minCalls, ids) => {
    // Arrange
    const reader = (await openAdapter()).admin()

    // Act
    const outcome = await reader.readSlowOperations(
      { ...operationsParams, minCalls },
      readContext()
    )

    // Assert
    expect(outcome.status === 'ok' && outcome.data.items.map((item) => item.id)).toEqual(ids)
  })

  /**
   * Operation order.
   *
   * The fixed operations rank the same under every sort key, largest first.
   */
  it.each(['total_time' as const, 'mean_time' as const, 'calls' as const])(
    'ranks the default operations largest first by %s',
    async (sortBy) => {
      // Arrange
      const reader = (await openAdapter()).admin()

      // Act
      const outcome = await reader.readSlowOperations(
        { ...operationsParams, sortBy },
        readContext()
      )

      // Assert
      expect(outcome.status === 'ok' && outcome.data.items.map((item) => item.id)).toEqual([
        'fake-operation-1',
        'fake-operation-2'
      ])
    }
  )

  /**
   * Operation rows.
   *
   * A source that does not aggregate reports one call per row and a mean equal to the total; a
   * source without a record count reports `records: null`.
   */
  it('reports the default operations as the source describes itself', async () => {
    // Arrange
    const reader = (
      await openAdapter({
        capabilities: {
          slowOperations: {
            source: 'fake_statements',
            isAggregated: false,
            sortKeys: ['calls'],
            hasRecordCount: false,
            needsServerSetup: false
          }
        }
      })
    ).admin()

    // Act
    const outcome = await reader.readSlowOperations(operationsParams, readContext())

    // Assert
    expect(
      outcome.status === 'ok' &&
        outcome.data.items.map((item) => [item.calls, item.meanTimeMs, item.records])
    ).toEqual([
      [1, 50, null],
      [1, 8, null]
    ])
  })

  /**
   * Operation bound.
   *
   * At most `limit + 1` operations are returned, the extra one telling the core the list was cut.
   */
  it.each([
    [0, 1],
    [1, 2]
  ])('returns at most limit + 1 operations for limit %i', async (limit, count) => {
    // Arrange
    const reader = (await openAdapter()).admin()

    // Act
    const outcome = await reader.readSlowOperations({ ...operationsParams, limit }, readContext())

    // Assert
    expect(outcome.status === 'ok' && outcome.data.items).toHaveLength(count)
  })
})
