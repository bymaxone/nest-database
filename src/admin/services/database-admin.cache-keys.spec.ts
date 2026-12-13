/**
 * Unit tests for the identity each server read gives the runner.
 *
 * Layer: unit.
 * Goal: every read names its connection and its read, and a ranking names the limit and the key
 * that were applied after every default, so that a result cache keyed on it never confuses two
 * reads.
 * Mocks: `AdminReadRunner.run` is observed; the fake adapter answers.
 */
import 'reflect-metadata'

import { compileAdmin, twoConnections } from '../../../test/support/admin-helpers'
import { engineSectionKey } from '../types/engine-section-key'
import { AdminReadRunner } from './admin-read-runner'

/**
 * Compiles the service on two connections.
 *
 * @returns The rig.
 */
async function rig(): ReturnType<typeof compileAdmin> {
  return compileAdmin(twoConnections().connections)
}

/**
 * Reads the keys the runner was given, in call order.
 *
 * @param run - The spy on `run`.
 * @returns The cache key of every call.
 */
function keysOf(run: jest.SpyInstance): unknown[] {
  return (run.mock.calls as [{ cacheKey: unknown }][]).map(([request]) => request.cacheKey)
}

describe('DatabaseAdminService: cache keys', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  /** The store size is keyed by its connection and its read. */
  it('keys getStoreSize by connection and read', async () => {
    // Arrange
    const run = jest.spyOn(AdminReadRunner.prototype, 'run')
    const { admin, moduleRef } = await rig()

    // Act
    await admin.getStoreSize()
    await admin.getStoreSize({ connection: 'replica' })

    // Assert
    expect(keysOf(run)).toStrictEqual([
      ['default', 'store_size'],
      ['replica', 'store_size']
    ])
    await moduleRef.close()
  })

  /** A ranking is keyed by the limit and the key applied, defaults included. */
  it('keys listDatasets by connection, read, limit and sort key', async () => {
    // Arrange
    const run = jest.spyOn(AdminReadRunner.prototype, 'run')
    const { admin, moduleRef } = await rig()

    // Act
    await admin.listDatasets()
    await admin.listDatasets({ connection: 'replica', limit: 3, sortBy: 'record_estimate' })

    // Assert
    expect(keysOf(run)).toStrictEqual([
      ['default', 'datasets', 20, 'total_bytes'],
      ['replica', 'datasets', 3, 'record_estimate']
    ])
    await moduleRef.close()
  })

  /** The slow-operation read is keyed by the limit, the key and `minCalls` applied. */
  it('keys listSlowOperations by connection, read, limit, sort key and minCalls', async () => {
    // Arrange
    const run = jest.spyOn(AdminReadRunner.prototype, 'run')
    const { admin, moduleRef } = await rig()

    // Act
    await admin.listSlowOperations()
    await admin.listSlowOperations({
      connection: 'replica',
      limit: 3,
      sortBy: 'calls',
      minCalls: 9
    })

    // Assert
    expect(keysOf(run)).toStrictEqual([
      ['default', 'slow_operations', 20, 'total_time', 1],
      ['replica', 'slow_operations', 3, 'calls', 9]
    ])
    await moduleRef.close()
  })

  /** A section read is keyed by the connection, the section id and the limit applied. */
  it('keys getEngineSection by connection, read, section id and limit', async () => {
    // Arrange
    const run = jest.spyOn(AdminReadRunner.prototype, 'run')
    const { admin, moduleRef } = await rig()

    // Act
    await admin.getEngineSection(engineSectionKey<unknown>('fake.items'), { limit: 4 })
    await admin.getEngineSection(engineSectionKey<unknown>('fake.summary'))

    // Assert
    expect(keysOf(run)).toStrictEqual([
      ['default', 'section', 'fake.items', 4],
      ['default', 'section', 'fake.summary', 20]
    ])
    await moduleRef.close()
  })

  /** The session read is keyed by its connection and its read. */
  it('keys getSessionsByState by connection and read', async () => {
    // Arrange
    const run = jest.spyOn(AdminReadRunner.prototype, 'run')
    const { admin, moduleRef } = await rig()

    // Act
    await admin.getSessionsByState({ connection: 'replica' })

    // Assert
    expect(keysOf(run)).toStrictEqual([['replica', 'sessions']])
    await moduleRef.close()
  })
})
