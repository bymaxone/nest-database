/**
 * Unit tests for `DatabaseAdminService.describeConfig`.
 *
 * Layer: unit.
 * Goal: the bounds, the live members and their translation of every outcome, `isReachable`, the
 * rule that only the caller's own abort rejects the call, one observation per live read, and a
 * result that holds nothing the adapter was not meant to share.
 * Mocks: fake adapters through the real core and admin modules.
 */
import 'reflect-metadata'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'
import {
  BUILT_IN_SENSITIVE_PATTERNS,
  MAX_ADMIN_CACHE_ENTRIES
} from '@bymax-one/nest-database/admin'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { compileAdmin, rejectionOf, twoConnections } from '../../../test/support/admin-helpers'
import { AdminReadRunner } from './admin-read-runner'

import type { AdminRig } from '../../../test/support/admin-helpers'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'

/** A store name, a host and a role name that no result may contain. */
const SENTINELS = ['sentinel_store', 'db-host.internal.example', 'sentinel_role']

/** The eleven members of the result. */
const MEMBERS = [
  'adapter',
  'adminAccess',
  'bounds',
  'capabilities',
  'connection',
  'engine',
  'isCached',
  'isReachable',
  'readAt',
  'serverVersion',
  'slowOperationSource'
]

/** An error the fake adapter classifies as an outage. */
class ScriptedOutage extends Error {}

/** A fake adapter option that classifies `ScriptedOutage` as an outage. */
const CLASSIFY: FakeAdapterOptions = {
  classifyError: (error) => (error instanceof ScriptedOutage ? 'unreachable' : null)
}

/**
 * Compiles the admin service on one fake adapter.
 *
 * @param adapter - How the adapter is scripted.
 * @param options - The admin options.
 * @returns The rig.
 */
async function rig(
  adapter: FakeAdapterOptions = {},
  options: Parameters<typeof compileAdmin>[1] = {}
): Promise<AdminRig> {
  return compileAdmin([{ adapter: createFakeAdapter({ ...CLASSIFY, ...adapter }) }], options)
}

/** The outcomes of the three observations, keyed by read name. */
function outcomesOf(current: AdminRig): Record<string, unknown> {
  const calls = current.recorded.mock.calls as [{ read: string; outcome: string }][]
  return Object.fromEntries(calls.map(([observation]) => [observation.read, observation.outcome]))
}

/** The reader scripts that all reject with one error. */
function allReject(error: Error): FakeAdapterOptions {
  const reject = (): Promise<never> => Promise.reject(error)
  return {
    reads: { slowOperationSource: reject, adminAccess: reject, serverVersion: reject }
  }
}

describe('DatabaseAdminService: describeConfig bounds', () => {
  /**
   * The bounds are the resolved options.
   *
   * Every option value, the cache ceiling, the pattern count and the admin pool size.
   */
  it('reports the resolved options, the cache ceiling and the admin pool size', async () => {
    // Arrange
    const { admin, moduleRef } = await rig(
      { adminMaxConnections: 3 },
      {
        defaultLimit: 7,
        maxLimit: 70,
        readTimeoutMs: 3000,
        deadlineGraceMs: 600,
        statementTextMaxLength: 900,
        clientLimit: 4,
        clientAddressLimit: 40,
        cacheTtlMs: 500
      }
    )

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config.bounds).toStrictEqual({
      defaultLimit: 7,
      maxLimit: 70,
      readTimeoutMs: 3000,
      deadlineGraceMs: 600,
      statementTextMaxLength: 900,
      clientLimit: 4,
      clientAddressLimit: 40,
      cacheTtlMs: 500,
      cacheMaxEntries: MAX_ADMIN_CACHE_ENTRIES,
      sensitivePatternCount: BUILT_IN_SENSITIVE_PATTERNS.length,
      maxConcurrentReads: 3
    })
    await moduleRef.close()
  })

  /** Nine built-in patterns, and distinct additional ones counted case-insensitively. */
  it('counts the built-in patterns and the distinct additional ones', async () => {
    // Arrange
    const plain = await rig()
    const extended = await rig({}, { additionalSensitivePatterns: ['ssn', 'SSN', 'password'] })

    // Act
    const first = await plain.admin.describeConfig()
    const second = await extended.admin.describeConfig()

    // Assert
    expect(first.bounds.sensitivePatternCount).toBe(9)
    expect(second.bounds.sensitivePatternCount).toBe(10)
    await plain.moduleRef.close()
    await extended.moduleRef.close()
  })

  /** The adapter's description and capabilities are those of the connection that is read. */
  it('describes the adapter and the capabilities of the named connection', async () => {
    // Arrange
    const two = twoConnections()
    const { admin, moduleRef } = await compileAdmin(two.connections)

    // Act
    const config = await admin.describeConfig({ connection: 'replica' })

    // Assert
    expect(config.connection).toBe('replica')
    expect(config.engine).toBe('replica_engine')
    expect(config.adapter).toStrictEqual(two.replica.describe())
    expect(config.capabilities).toStrictEqual(two.replica.describeCapabilities())
    await moduleRef.close()
  })
})

describe('DatabaseAdminService: describeConfig live reads', () => {
  /**
   * Every live read answers.
   *
   * Every member is set, the version is copied unchanged, three observations are recorded and each
   * live read goes through the runner with `cacheKey: null`.
   */
  it('returns every live member and runs the three reads with no cache key', async () => {
    // Arrange
    const run = jest.spyOn(AdminReadRunner.prototype, 'run')
    const { admin, recorded, moduleRef } = await rig({
      reads: { serverVersion: () => Promise.resolve('18.1') }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(Object.keys(config).sort()).toStrictEqual(MEMBERS)
    expect(config).toMatchObject({
      isReachable: true,
      serverVersion: '18.1',
      adminAccess: { isSuperuser: false, canWrite: false },
      isCached: false
    })
    expect(config.slowOperationSource).toMatchObject({ state: 'available' })
    expect(Date.parse(config.readAt)).not.toBeNaN()
    expect(Object.isFrozen(config)).toBe(true)
    expect(Object.isFrozen(config.bounds)).toBe(true)
    expect(recorded).toHaveBeenCalledTimes(3)
    expect(outcomesOf({ recorded } as AdminRig)).toStrictEqual({
      slow_operation_source: 'ok',
      admin_access: 'ok',
      server_version: 'ok'
    })
    expect(run).toHaveBeenCalledTimes(3)
    expect(run.mock.calls.map(([request]) => request.cacheKey)).toStrictEqual([null, null, null])
    run.mockRestore()
    await moduleRef.close()
  })

  /** `shouldBypassCache` reaches each live read. */
  it('passes shouldBypassCache to every live read', async () => {
    // Arrange
    const run = jest.spyOn(AdminReadRunner.prototype, 'run')
    const { admin, moduleRef } = await rig()

    // Act
    await admin.describeConfig({ shouldBypassCache: true })

    // Assert
    expect(run.mock.calls.map(([request]) => request.shouldBypassCache)).toStrictEqual([
      true,
      true,
      true
    ])
    run.mockRestore()
    await moduleRef.close()
  })

  /**
   * A server that reports no version.
   *
   * `serverVersion` is `null`, the read is counted `not_supported`, the rest is unchanged.
   */
  it('leaves serverVersion null and counts not_supported when the engine reports none', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: { serverVersion: () => Promise.resolve(null) }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config.serverVersion).toBeNull()
    expect(config.isReachable).toBe(true)
    expect(config.adminAccess).not.toBeNull()
    expect(outcomesOf({ recorded } as AdminRig).server_version).toBe('not_supported')
    await moduleRef.close()
  })

  /**
   * A version read that rejects.
   *
   * Whatever the code, the call resolves with `serverVersion: null`, the other members come back,
   * and the read is counted under the outcome of the rejection.
   */
  it.each<[string, Error, string]>([
    ['database.unavailable', new ScriptedOutage('refused'), 'unavailable'],
    ['database.read_timeout', new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT), 'timeout'],
    ['database.admin_busy', new DatabaseException(DATABASE_ERROR_CODES.ADMIN_BUSY), 'busy'],
    ['database.admin_read_failed', new Error('driver text'), 'error']
  ])('survives %s on the version read', async (_code, error, outcome) => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: { serverVersion: () => Promise.reject(error) }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config.serverVersion).toBeNull()
    expect(config.isReachable).toBe(true)
    expect(config.adminAccess).not.toBeNull()
    expect(config.slowOperationSource).not.toBeNull()
    expect(outcomesOf({ recorded } as AdminRig).server_version).toBe(outcome)
    await moduleRef.close()
  })

  /**
   * A slow-operation source that is not available.
   *
   * The member carries the state, the version and the remedy; the read is counted `not_available`
   * and the server is reachable.
   */
  it('keeps the whole source state when the source is not available', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: {
        slowOperationSource: () =>
          Promise.resolve({
            source: 'pg_stat_statements',
            state: 'source_not_installed',
            version: null,
            remedy: 'install_pg_stat_statements'
          })
      }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config.slowOperationSource).toStrictEqual({
      source: 'pg_stat_statements',
      state: 'source_not_installed',
      version: null,
      remedy: 'install_pg_stat_statements'
    })
    expect(config.isReachable).toBe(true)
    expect(outcomesOf({ recorded } as AdminRig).slow_operation_source).toBe('not_available')
    await moduleRef.close()
  })

  /** An available source is copied member by member. */
  it('copies an available source unchanged', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: {
        slowOperationSource: () =>
          Promise.resolve({
            source: 'pg_stat_statements',
            state: 'available',
            version: '1.11',
            remedy: null
          })
      }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config.slowOperationSource).toStrictEqual({
      source: 'pg_stat_statements',
      state: 'available',
      version: '1.11',
      remedy: null
    })
    await moduleRef.close()
  })

  /** Admin access that is `ok` is copied unchanged, nulls included. */
  it('copies the admin access of an ok read', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: {
        adminAccess: () =>
          Promise.resolve({ status: 'ok', data: { isSuperuser: null, canWrite: true } })
      }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config.adminAccess).toStrictEqual({ isSuperuser: null, canWrite: true })
    await moduleRef.close()
  })

  /** Admin access that is not `ok` is `null`, and the read is counted as it was answered. */
  it('leaves adminAccess null when the read is not available', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: {
        adminAccess: () =>
          Promise.resolve({
            status: 'not_available',
            reason: 'insufficient_privilege',
            remedy: null
          })
      }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config.adminAccess).toBeNull()
    expect(config.isReachable).toBe(true)
    expect(outcomesOf({ recorded } as AdminRig).admin_access).toBe('not_available')
    await moduleRef.close()
  })

  /**
   * Every live read fails with an outage.
   *
   * The call resolves, `isReachable` is false, the three members are `null`, and the three reads are
   * counted `unavailable`.
   */
  it('resolves with isReachable false when every live read is an outage', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig(allReject(new ScriptedOutage('refused')))

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config).toMatchObject({
      isReachable: false,
      slowOperationSource: null,
      serverVersion: null,
      adminAccess: null
    })
    expect(outcomesOf({ recorded } as AdminRig)).toStrictEqual({
      slow_operation_source: 'unavailable',
      admin_access: 'unavailable',
      server_version: 'unavailable'
    })
    await moduleRef.close()
  })

  /** One live read rejects and the others resolve: the server answered, so it is reachable. */
  it('is reachable when only one live read rejects', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: { adminAccess: () => Promise.reject(new ScriptedOutage('refused')) }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config.isReachable).toBe(true)
    expect(config.adminAccess).toBeNull()
    expect(config.serverVersion).toBe('fake-1.0.0')
    await moduleRef.close()
  })

  /** One live read resolves and the others reject: still reachable. */
  it('is reachable when only one live read resolves', async () => {
    // Arrange
    const reject = (): Promise<never> => Promise.reject(new ScriptedOutage('refused'))
    const { admin, moduleRef } = await rig({
      reads: { adminAccess: reject, slowOperationSource: reject }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config.isReachable).toBe(true)
    expect(config.serverVersion).toBe('fake-1.0.0')
    await moduleRef.close()
  })

  /**
   * An engine that answers neither optional read.
   *
   * Only the version read is made and counted, and `isReachable` follows it.
   */
  it('reads only the version when neither optional read is supported', async () => {
    // Arrange
    const source = jest.fn()
    const access = jest.fn()
    const { admin, recorded, moduleRef } = await rig({
      capabilities: {
        commonReads: {
          store_size: true,
          datasets: true,
          sessions: true,
          slow_operations: false,
          admin_access: false
        }
      },
      reads: { slowOperationSource: source, adminAccess: access }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config).toMatchObject({
      isReachable: true,
      slowOperationSource: null,
      adminAccess: null,
      serverVersion: 'fake-1.0.0'
    })
    expect(source).not.toHaveBeenCalled()
    expect(access).not.toHaveBeenCalled()
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(outcomesOf({ recorded } as AdminRig)).toStrictEqual({ server_version: 'ok' })
    await moduleRef.close()
  })

  /** With neither optional read and a failing version read, the server is not reachable. */
  it('is not reachable when the only live read rejects', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      capabilities: {
        commonReads: {
          store_size: true,
          datasets: true,
          sessions: true,
          slow_operations: false,
          admin_access: false
        }
      },
      reads: { serverVersion: () => Promise.reject(new ScriptedOutage('refused')) }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config.isReachable).toBe(false)
    expect(config.serverVersion).toBeNull()
    await moduleRef.close()
  })

  /**
   * A closed adapter.
   *
   * `database.not_ready` on every live read yields `null` members, `isReachable: false`, and three
   * observations counted `error`; the call resolves.
   */
  it('resolves with null members for a closed adapter', async () => {
    // Arrange
    const adapter = createFakeAdapter(CLASSIFY)
    const { admin, recorded, moduleRef } = await compileAdmin([{ adapter }])
    await adapter.close({ deadlineMs: 10 })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(config).toMatchObject({
      isReachable: false,
      slowOperationSource: null,
      serverVersion: null,
      adminAccess: null
    })
    expect(outcomesOf({ recorded } as AdminRig)).toStrictEqual({
      slow_operation_source: 'error',
      admin_access: 'error',
      server_version: 'error'
    })
    expect(recorded).toHaveBeenCalledTimes(3)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService: describeConfig abort and validation', () => {
  /**
   * A caller signal that is already aborted.
   *
   * The call rejects with the caller's reason before any read, and records each live read once as
   * `error`, with or without a cache, as every other read records a signal already aborted.
   */
  it.each([[500], [0]])(
    'rejects with the reason of a signal that is already aborted (cacheTtlMs %i)',
    async (cacheTtlMs) => {
      // Arrange
      const { admin, recorded, moduleRef } = await rig({}, { cacheTtlMs })
      const controller = new AbortController()
      const reason = new Error('closed')
      controller.abort(reason)

      // Act
      const error = await rejectionOf(admin.describeConfig({ signal: controller.signal }))

      // Assert
      expect(error).toBe(reason)
      expect(recorded).toHaveBeenCalledTimes(3)
      for (const read of ['server_version', 'slow_operation_source', 'admin_access']) {
        expect(recorded).toHaveBeenCalledWith({
          connection: 'default',
          read,
          outcome: 'error',
          isCached: false
        })
      }
      await moduleRef.close()
    }
  )

  /** A caller abort while the live reads run rejects with the caller's reason. */
  it('rejects with the abort reason when the caller aborts while the reads run', async () => {
    // Arrange
    const never = (): Promise<never> => new Promise<never>(() => undefined)
    const { admin, moduleRef } = await rig({
      reads: { slowOperationSource: never, adminAccess: never, serverVersion: never }
    })
    const controller = new AbortController()
    const reason = new Error('closed')
    const pending = rejectionOf(admin.describeConfig({ signal: controller.signal }))

    // Act
    await Promise.resolve()
    controller.abort(reason)

    // Assert
    expect(await pending).toBe(reason)
    await moduleRef.close()
  })

  /** A signal that never aborts changes nothing. */
  it('resolves when the caller signal is given and never aborts', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()

    // Act
    const config = await admin.describeConfig({ signal: new AbortController().signal })

    // Assert
    expect(config.isReachable).toBe(true)
    await moduleRef.close()
  })

  /** An unknown connection is `connection_not_found` and nothing is read or recorded. */
  it('refuses an unknown connection without a read', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig()

    // Act
    const error = (await rejectionOf(
      admin.describeConfig({ connection: 'missing' })
    )) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
    expect(recorded).not.toHaveBeenCalled()
    await moduleRef.close()
  })

  /** Only `connection`, `signal` and `shouldBypassCache` are accepted. */
  it.each([[{ limit: 5 }], [{ sortBy: 'x' }], [{ shouldBypassCache: 'yes' }]])(
    'refuses %j',
    async (params) => {
      // Arrange
      const { admin, recorded, moduleRef } = await rig()

      // Act
      const error = (await rejectionOf(admin.describeConfig(params as never))) as DatabaseException

      // Assert
      expect(error.code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
      expect(recorded).not.toHaveBeenCalled()
      await moduleRef.close()
    }
  )
})

describe('DatabaseAdminService: describeConfig leaks nothing', () => {
  /**
   * AC-48.
   *
   * A store name, a host and a role name planted in the data the fake adapter answers appear
   * nowhere in the result, which has exactly the eleven members of the specification.
   */
  it('returns exactly eleven members and none of the planted values', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: {
        storeSize: () =>
          Promise.resolve({
            status: 'ok',
            data: { store: SENTINELS[0] ?? '', totalBytes: 1, dataBytes: 1, indexBytes: 0 }
          }),
        adminAccess: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              isSuperuser: false,
              canWrite: false,
              role: SENTINELS[2],
              host: SENTINELS[1]
            } as never
          }),
        slowOperationSource: () =>
          Promise.resolve({
            source: 'pg_stat_statements',
            state: 'available',
            version: '1',
            remedy: null,
            host: SENTINELS[1]
          } as never),
        serverVersion: () => Promise.resolve('18.1')
      }
    })

    // Act
    const config = await admin.describeConfig()

    // Assert
    expect(Object.keys(config).sort()).toStrictEqual(MEMBERS)
    const text = JSON.stringify(config)
    for (const sentinel of SENTINELS) {
      expect(text).not.toContain(sentinel)
    }
    await moduleRef.close()
  })
})

describe('DatabaseAdminService: reads that take only the common members', () => {
  /**
   * A member with an unusual name.
   *
   * The three reads that take no member of their own refuse any other name, spaces included, and
   * never repeat a name that is not a short identifier.
   */
  it.each([['getStoreSize'], ['getSessionsByState'], ['describeConfig']] as const)(
    '%s refuses a member whose name is not an identifier',
    async (method) => {
      // Arrange
      const { admin, recorded, moduleRef } = await rig()

      // Act
      const error = (await rejectionOf(
        admin[method]({ 'Stryker was here': true } as never)
      )) as DatabaseException

      // Assert
      expect(error.code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
      expect(error.details).toStrictEqual({
        parameter: 'params',
        rule: 'is not a parameter of this read'
      })
      expect(recorded).not.toHaveBeenCalled()
      await moduleRef.close()
    }
  )
})
