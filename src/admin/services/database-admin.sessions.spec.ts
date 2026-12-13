/**
 * Unit tests for `DatabaseAdminService.getSessionsByState`.
 *
 * Layer: unit.
 * Goal: the client addresses are masked and grouped before they leave the service, the reader is
 * asked for as many raw addresses as the options allow (none when clients are off), the result is
 * built member by member, and a raw address is in no envelope, observation or error.
 * Mocks: fake adapters through the real core and admin modules.
 */
import 'reflect-metadata'

import { DATABASE_ERROR_CODES } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  compileAdmin,
  dataOf,
  rejectionOf,
  twoConnections
} from '../../../test/support/admin-helpers'

import type { DatabaseException } from '@bymax-one/nest-database'
import type { IDatabaseAdapter } from '@bymax-one/nest-database'
import type { AdminReadOutcome, RawSessions } from '@bymax-one/nest-database/shared'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'

/** A raw address that no output may ever contain. */
const SENTINEL = '198.51.100.77'

/**
 * Builds the reader's answer of a session read.
 *
 * @param byClient - The raw addresses, or `null`.
 * @returns The outcome.
 */
function sessions(byClient: RawSessions['byClient']): () => Promise<AdminReadOutcome<RawSessions>> {
  return () =>
    Promise.resolve({
      status: 'ok',
      data: {
        total: 9,
        limit: 100,
        byState: [
          { state: 'active', count: 4 },
          { state: 'idle', count: 5 }
        ],
        waitingOnLock: 1,
        byClient
      }
    })
}

/**
 * Compiles the admin service on one adapter scripted for sessions.
 *
 * @param byClient - The raw addresses the reader answers.
 * @param options - The admin options.
 * @param extra - More of the adapter's script.
 * @returns The rig.
 */
async function rig(
  byClient: RawSessions['byClient'],
  options: Parameters<typeof compileAdmin>[1] = {},
  extra: FakeAdapterOptions = {}
): ReturnType<typeof compileAdmin> {
  return compileAdmin(
    [{ adapter: createFakeAdapter({ reads: { sessions: sessions(byClient) }, ...extra }) }],
    options
  )
}

describe('DatabaseAdminService: getSessionsByState', () => {
  /**
   * The answer.
   *
   * The totals pass through; `byClient` holds masked groups, the counts of addresses that mask the
   * same added, and no raw address appears anywhere in the envelope.
   */
  it('masks, merges and orders the client addresses', async () => {
    // Arrange
    const { admin, moduleRef } = await rig([
      { address: SENTINEL, count: 3 },
      { address: '198.51.100.12', count: 1 },
      { address: '2001:db8:1:2::9', count: 2 }
    ])

    // Act
    const envelope = await admin.getSessionsByState()

    // Assert
    expect(dataOf(envelope)).toStrictEqual({
      total: 9,
      limit: 100,
      byState: [
        { state: 'active', count: 4 },
        { state: 'idle', count: 5 }
      ],
      waitingOnLock: 1,
      byClient: {
        groups: [
          { address: '198.51.100.x', count: 4 },
          { address: '2001:db8:1:x', count: 2 }
        ],
        isTruncated: false,
        hasExactCounts: true
      }
    })
    expect(JSON.stringify(envelope)).not.toContain(SENTINEL)
    await moduleRef.close()
  })

  /**
   * The sentinel is in no observation either.
   *
   * What the service records on the core carries the connection, the read and the outcome only.
   */
  it('records the read without any address', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig([{ address: SENTINEL, count: 1 }])

    // Act
    await admin.getSessionsByState()

    // Assert
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith({
      connection: 'default',
      read: 'sessions',
      outcome: 'ok',
      isCached: false
    })
    expect(JSON.stringify(recorded.mock.calls)).not.toContain(SENTINEL)
    await moduleRef.close()
  })

  /**
   * The raw bound.
   *
   * The reader is asked for `clientAddressLimit` raw addresses, and the extra one it returns is
   * not counted: the counts are then floors.
   */
  it('asks for clientAddressLimit raw addresses and flags a cut address set', async () => {
    // Arrange
    const reads = jest.fn(
      sessions([
        { address: '10.0.0.1', count: 3 },
        { address: '10.0.1.1', count: 2 },
        { address: SENTINEL, count: 1 }
      ])
    )
    const { admin, moduleRef } = await rig(
      null,
      { clientAddressLimit: 2 },
      { reads: { sessions: reads } }
    )

    // Act
    const envelope = await admin.getSessionsByState()

    // Assert
    expect(reads).toHaveBeenCalledWith({ clientAddressLimit: 2 }, expect.anything())
    const data = dataOf(envelope)
    expect(data.byClient?.hasExactCounts).toBe(false)
    expect(data.byClient?.groups).toStrictEqual([
      { address: '10.0.0.x', count: 3 },
      { address: '10.0.1.x', count: 2 }
    ])
    expect(JSON.stringify(envelope)).not.toContain(SENTINEL)
    await moduleRef.close()
  })

  /** The group bound: `clientLimit` groups at most, and the cut is reported. */
  it('cuts the groups to clientLimit and says so', async () => {
    // Arrange
    const { admin, moduleRef } = await rig(
      [
        { address: '10.0.0.1', count: 3 },
        { address: '10.0.1.1', count: 2 },
        { address: '10.0.2.1', count: 1 }
      ],
      { clientLimit: 2 }
    )

    // Act
    const data = dataOf(await admin.getSessionsByState())

    // Assert
    expect(data.byClient?.groups).toHaveLength(2)
    expect(data.byClient?.isTruncated).toBe(true)
    await moduleRef.close()
  })

  /**
   * `clientLimit: 0`.
   *
   * The reader is told not to read any address (`clientAddressLimit: 0`) and `byClient` is `null`,
   * even if a misbehaving reader returned addresses.
   */
  it('reads no address and returns byClient null when clientLimit is 0', async () => {
    // Arrange
    const reads = jest.fn(sessions([{ address: SENTINEL, count: 1 }]))
    const { admin, moduleRef } = await rig(null, { clientLimit: 0 }, { reads: { sessions: reads } })

    // Act
    const envelope = await admin.getSessionsByState()

    // Assert
    expect(reads).toHaveBeenCalledWith({ clientAddressLimit: 0 }, expect.anything())
    expect(dataOf(envelope).byClient).toBeNull()
    expect(JSON.stringify(envelope)).not.toContain(SENTINEL)
    await moduleRef.close()
  })

  /** An engine that cannot group by client answers `null`, passed on as `null`. */
  it('returns byClient null when the engine reports none', async () => {
    // Arrange
    const { admin, moduleRef } = await rig(null)

    // Act
    const data = dataOf(await admin.getSessionsByState())

    // Assert
    expect(data.byClient).toBeNull()
    expect(data.total).toBe(9)
    await moduleRef.close()
  })

  /** The result is a new object: the adapter's rows are not returned by reference. */
  it('builds byState from copies of the adapter rows', async () => {
    // Arrange
    const rows = [{ state: 'active' as const, count: 4 }]
    const { admin, moduleRef } = await rig(
      null,
      {},
      {
        reads: {
          sessions: () =>
            Promise.resolve({
              status: 'ok',
              data: { total: 4, limit: null, byState: rows, waitingOnLock: null, byClient: null }
            })
        }
      }
    )

    // Act
    const data = dataOf(await admin.getSessionsByState())

    // Assert
    expect(data.byState).toStrictEqual(rows)
    expect(data.byState[0]).not.toBe(rows[0])
    expect(data.limit).toBeNull()
    expect(data.waitingOnLock).toBeNull()
    await moduleRef.close()
  })

  /** `not_available` and `not_supported` are passed on as envelopes. */
  it('passes not_available through and answers not_supported without a read', async () => {
    // Arrange
    const unavailable = await rig(
      null,
      {},
      {
        reads: {
          sessions: () =>
            Promise.resolve({
              status: 'not_available',
              reason: 'insufficient_privilege',
              remedy: null
            })
        }
      }
    )
    const reads = jest.fn()
    const unsupported = await rig(
      null,
      {},
      {
        capabilities: {
          commonReads: {
            store_size: true,
            datasets: true,
            sessions: false,
            slow_operations: true,
            admin_access: true
          }
        },
        reads: { sessions: reads }
      }
    )

    // Act
    const first = await unavailable.admin.getSessionsByState()
    const second = await unsupported.admin.getSessionsByState()

    // Assert
    expect(first.status).toBe('not_available')
    expect(second.status).toBe('not_supported')
    expect(reads).not.toHaveBeenCalled()
    await unavailable.moduleRef.close()
    await unsupported.moduleRef.close()
  })

  /** The parameters are the common three: an unknown member is refused and nothing is recorded. */
  it('refuses a member it does not take', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig(null)

    // Act
    const error = (await rejectionOf(
      admin.getSessionsByState({ limit: 5 } as never)
    )) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
    expect(recorded).not.toHaveBeenCalled()
    await moduleRef.close()
  })

  /** Another connection is read when it is named. */
  it('reads the named connection', async () => {
    // Arrange
    const two = twoConnections(
      {},
      { reads: { sessions: sessions([{ address: '192.0.2.5', count: 1 }]) } }
    )
    const { admin, moduleRef } = await compileAdmin(two.connections)

    // Act
    const envelope = await admin.getSessionsByState({ connection: 'replica' })

    // Assert
    expect(envelope.connection).toBe('replica')
    expect(dataOf(envelope).byClient?.groups).toStrictEqual([{ address: '192.0.2.x', count: 1 }])
    await moduleRef.close()
  })

  /**
   * A failed read.
   *
   * The error carries no address: it is `admin_read_failed` with the connection only.
   */
  it('fails without an address in the error', async () => {
    // Arrange
    const { admin, moduleRef } = await rig(
      null,
      {},
      {
        reads: { sessions: () => Promise.reject(new Error(`client ${SENTINEL} refused`)) }
      }
    )

    // Act
    const error = (await rejectionOf(admin.getSessionsByState())) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(JSON.stringify([error.message, error.details, error.getResponse()])).not.toContain(
      SENTINEL
    )
    await moduleRef.close()
  })

  /**
   * An adapter that ignores `clientAddressLimit: 0`.
   *
   * The service does not trust it: with `clientLimit: 0` the answer has `byClient: null` and none of
   * the addresses the adapter returned.
   */
  it('drops the addresses of an adapter that ignores a limit of 0', async () => {
    // Arrange
    const base = createFakeAdapter()
    const adapter: IDatabaseAdapter = {
      ...base,
      admin: () => ({
        ...base.admin(),
        readSessions: sessions([{ address: SENTINEL, count: 2 }])
      })
    }
    const { admin, moduleRef } = await compileAdmin([{ adapter }], { clientLimit: 0 })

    // Act
    const envelope = await admin.getSessionsByState()

    // Assert
    expect(dataOf(envelope).byClient).toBeNull()
    expect(JSON.stringify(envelope)).not.toContain(SENTINEL)
    await moduleRef.close()
  })
})
