/**
 * Unit tests for `DatabaseAdminService.resolveEngineSection` and `getEngineSection`.
 *
 * Layer: unit.
 * Goal: a section id is matched against the declared list and never parsed; a section read obeys
 * the parameter rules of the common reads, refuses `limit` on a section that is not a list, passes
 * the adapter's data and reasons through, and is translated and counted like any read.
 * Mocks: fake adapters on two connections, through the real core and admin modules.
 */
import 'reflect-metadata'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  compileAdmin,
  dataOf,
  rejectionOf,
  thrownBy,
  twoConnections
} from '../../../test/support/admin-helpers'
import { engineSectionKey } from '../types/engine-section-key'

import type { AdminRig } from '../../../test/support/admin-helpers'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'

/** The shape of the data of the scripted list section. */
interface ActivityData {
  rows: number
}

/** A list section and a section that is not a list, as an adapter declares them. */
const SECTIONS: NonNullable<NonNullable<FakeAdapterOptions['capabilities']>['sections']> = [
  { id: 'fake.activity', title: 'Activity', description: 'A list.', isList: true },
  { id: 'fake.server', title: 'Server', description: 'Not a list.', isList: false }
]

/** The key of the list section. */
const ACTIVITY = engineSectionKey<ActivityData>('fake.activity')

/** The key of the section that is not a list. */
const SERVER = engineSectionKey<{ name: string }>('fake.server')

/**
 * Compiles the admin service on the two connections, the default one declaring the sections.
 *
 * @param primary - How the default adapter is scripted besides its sections.
 * @param options - The admin options.
 * @returns The rig.
 */
async function rig(
  primary: FakeAdapterOptions = {},
  options: Parameters<typeof compileAdmin>[1] = {}
): Promise<AdminRig> {
  return compileAdmin(
    twoConnections({ capabilities: { sections: SECTIONS }, ...primary }).connections,
    options
  )
}

/**
 * Asserts that a call is refused with a code, with nothing recorded.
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

describe('DatabaseAdminService.resolveEngineSection', () => {
  /** A declared id resolves to itself, and nothing is read. */
  it('returns the key of a declared section without reading anything', async () => {
    // Arrange
    const section = jest.fn()
    const { admin, recorded, moduleRef } = await rig({ reads: { section } })

    // Act
    const key = admin.resolveEngineSection(undefined, 'fake.activity')

    // Assert
    expect(key).toBe('fake.activity')
    expect(section).not.toHaveBeenCalled()
    expect(recorded).not.toHaveBeenCalled()
    await moduleRef.close()
  })

  /** The connection name selects the adapter whose list is searched. */
  it('searches the list of the named connection', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()

    // Act
    const found = thrownBy(() => admin.resolveEngineSection('replica', 'fake.activity'))
    const key = admin.resolveEngineSection('replica', 'replica_engine.items')

    // Assert
    expect(found).toBeInstanceOf(DatabaseException)
    expect(key).toBe('replica_engine.items')
    await moduleRef.close()
  })

  /**
   * An id that is not exactly a declared one.
   *
   * A path, a quote, a semicolon, another case, a leading space and an id of another engine are all
   * unknown. The exception names the id sent and the connection, and nothing else.
   */
  it.each([
    ['fake.activity/../x'],
    ["fake.activity'"],
    ['fake.activity;'],
    ['FAKE.ACTIVITY'],
    [' fake.activity'],
    ['fake.activity '],
    ['fake'],
    [''],
    ['postgres.vacuum']
  ])('refuses the id %j as unknown', async (id) => {
    // Arrange
    const { admin, moduleRef } = await rig()

    // Act
    const error = thrownBy(() => admin.resolveEngineSection(undefined, id)) as DatabaseException

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect(error.code).toBe(DATABASE_ERROR_CODES.UNKNOWN_SECTION)
    expect(error.details).toStrictEqual({ connection: 'default', section: id })
    expect(error.message).not.toContain(id === '' ? '\u0000' : id)
    await moduleRef.close()
  })

  /** An id that is not a string is refused as an invalid parameter. */
  it.each([[undefined], [null], [5], [{}], [['fake.activity']]])(
    'refuses the id %j as invalid',
    async (id) => {
      // Arrange
      const { admin, moduleRef } = await rig()

      // Act
      const error = thrownBy(() =>
        admin.resolveEngineSection(undefined, id as never)
      ) as DatabaseException

      // Assert
      expect(error.code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
      expect(error.details).toStrictEqual({ parameter: 'id', rule: 'must be a string' })
      await moduleRef.close()
    }
  )

  /** An unknown connection is `connection_not_found` with no details. */
  it('refuses an unknown connection', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()

    // Act
    const error = thrownBy(() =>
      admin.resolveEngineSection('missing', 'fake.activity')
    ) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND)
    expect(error.details).toBeNull()
    await moduleRef.close()
  })

  /** A connection name that is not a string is refused as an invalid parameter. */
  it('refuses a connection that is not a string', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()

    // Act
    const error = thrownBy(() =>
      admin.resolveEngineSection(5 as never, 'fake.activity')
    ) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.INVALID_QUERY)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService.getEngineSection: parameters', () => {
  /**
   * A list section without a `limit`.
   *
   * The adapter gets the section id and `defaultLimit`; the data comes back by value.
   */
  it('reads a list section with the default limit', async () => {
    // Arrange
    const section = jest.fn(() => Promise.resolve({ status: 'ok' as const, data: { rows: 3 } }))
    const { admin, recorded, moduleRef } = await rig({ reads: { section } })

    // Act
    const envelope = await admin.getEngineSection(ACTIVITY)

    // Assert
    expect(section).toHaveBeenCalledWith(
      'fake.activity',
      { limit: 20 },
      expect.objectContaining({ timeoutMs: 2000 })
    )
    expect(dataOf(envelope)).toStrictEqual({ rows: 3 })
    expect(recorded).toHaveBeenCalledWith({
      connection: 'default',
      read: 'section',
      outcome: 'ok',
      isCached: false
    })
    await moduleRef.close()
  })

  /** An explicit limit, the maximum included, reaches the adapter. */
  it.each([[1], [7], [100]])('passes limit %i to a list section', async (limit) => {
    // Arrange
    const section = jest.fn(() => Promise.resolve({ status: 'ok' as const, data: {} }))
    const { admin, moduleRef } = await rig({ reads: { section } })

    // Act
    await admin.getEngineSection(ACTIVITY, { limit })

    // Assert
    expect(section).toHaveBeenCalledWith('fake.activity', { limit }, expect.anything())
    await moduleRef.close()
  })

  /** A section that is not a list is read with the default limit, which the adapter ignores. */
  it('reads a section that is not a list with the default limit', async () => {
    // Arrange
    const section = jest.fn(() => Promise.resolve({ status: 'ok' as const, data: { name: 'x' } }))
    const { admin, moduleRef } = await rig({ reads: { section } }, { defaultLimit: 7 })

    // Act
    const envelope = await admin.getEngineSection(SERVER)

    // Assert
    expect(section).toHaveBeenCalledWith('fake.server', { limit: 7 }, expect.anything())
    expect(dataOf(envelope)).toStrictEqual({ name: 'x' })
    await moduleRef.close()
  })

  /** `limit` on a section that is not a list is refused, whatever its value. */
  it.each([[1], [20], [100], ['x']])(
    'refuses limit %j on a section that is not a list',
    async (limit) => {
      // Arrange
      const section = jest.fn()
      const current = await rig({ reads: { section } })

      // Act
      const error = await expectRefused(
        () => current.admin.getEngineSection(SERVER, { limit: limit as never }),
        DATABASE_ERROR_CODES.INVALID_QUERY,
        current
      )

      // Assert
      expect(error.details).toStrictEqual({
        parameter: 'limit',
        rule: 'is not a parameter of a section that is not a list'
      })
      expect(section).not.toHaveBeenCalled()
      await current.moduleRef.close()
    }
  )

  /** The table of `limit` refusals on a list section: nothing is coerced. */
  it.each([['10'], [10.5], [0], [-1], [NaN], [Infinity]])(
    'refuses limit %j on a list section',
    async (limit) => {
      // Arrange
      const current = await rig()

      // Act / Assert
      await expectRefused(
        () => current.admin.getEngineSection(ACTIVITY, { limit: limit as never }),
        DATABASE_ERROR_CODES.INVALID_QUERY,
        current
      )
      await current.moduleRef.close()
    }
  )

  /** A limit above `maxLimit` is `limit_exceeded`, never clamped. */
  it('refuses a limit above maxLimit with limit_exceeded', async () => {
    // Arrange
    const section = jest.fn()
    const current = await rig({ reads: { section } })

    // Act
    const error = await expectRefused(
      () => current.admin.getEngineSection(ACTIVITY, { limit: 101 }),
      DATABASE_ERROR_CODES.LIMIT_EXCEEDED,
      current
    )

    // Assert
    expect(error.details).toStrictEqual({ parameter: 'limit', limit: 101, maxLimit: 100 })
    expect(section).not.toHaveBeenCalled()
    await current.moduleRef.close()
  })

  /** A key the adapter does not declare is refused before any read, a key of another engine too. */
  it.each([['fake.missing'], ['postgres.vacuum'], ['fake.activity/../x'], ["fake.activity'"]])(
    'refuses the undeclared key %j before any read',
    async (id) => {
      // Arrange
      const section = jest.fn()
      const current = await rig({ reads: { section } })

      // Act
      const error = await expectRefused(
        () => current.admin.getEngineSection(engineSectionKey<unknown>(id)),
        DATABASE_ERROR_CODES.UNKNOWN_SECTION,
        current
      )

      // Assert
      expect(error.details).toStrictEqual({ connection: 'default', section: id })
      expect(section).not.toHaveBeenCalled()
      await current.moduleRef.close()
    }
  )

  /** A key that is not a string is refused as an invalid parameter. */
  it('refuses a key that is not a string', async () => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.getEngineSection(5 as never),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** A key is looked up on the connection that is read: the replica does not declare the list. */
  it('looks the key up on the connection that is read', async () => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.getEngineSection(ACTIVITY, { connection: 'replica' }),
      DATABASE_ERROR_CODES.UNKNOWN_SECTION,
      current
    )
    await current.moduleRef.close()
  })

  /** A parameter the read does not take is refused, as is one that is not an object. */
  it.each([[{ sortBy: 'x' }], [{ where: '1=1' }], [{ minCalls: 2 }], [null], [[]], ['x']])(
    'refuses the parameters %j',
    async (params) => {
      // Arrange
      const current = await rig()

      // Act / Assert
      await expectRefused(
        () => current.admin.getEngineSection(ACTIVITY, params as never),
        DATABASE_ERROR_CODES.INVALID_QUERY,
        current
      )
      await current.moduleRef.close()
    }
  )

  /** `shouldBypassCache: 'true'` is refused: nothing is coerced. */
  it('refuses shouldBypassCache given as a string', async () => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.getEngineSection(ACTIVITY, { shouldBypassCache: 'true' as never }),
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
      () => current.admin.getEngineSection(ACTIVITY, { connection: 'missing' }),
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
      () => current.admin.getEngineSection(ACTIVITY, { signal: {} as never }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** A signal already aborted rejects with the abort reason and the reader is never called. */
  it('rejects a signal that is already aborted before the reader is called', async () => {
    // Arrange
    const section = jest.fn()
    const { admin, recorded, moduleRef } = await rig({ reads: { section } })
    const controller = new AbortController()
    const reason = new Error('closed')
    controller.abort(reason)

    // Act
    const error = await rejectionOf(admin.getEngineSection(ACTIVITY, { signal: controller.signal }))

    // Assert
    expect(error).toBe(reason)
    expect(section).not.toHaveBeenCalled()
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(
      expect.objectContaining({ read: 'section', outcome: 'error' })
    )
    await moduleRef.close()
  })

  /** A signal that aborts mid-read rejects with the abort. */
  it('rejects with the abort when the signal aborts mid-read', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: { section: () => new Promise<never>(() => undefined) }
    })
    const controller = new AbortController()
    const reason = new Error('closed')
    const pending = rejectionOf(admin.getEngineSection(ACTIVITY, { signal: controller.signal }))

    // Act
    await Promise.resolve()
    controller.abort(reason)

    // Assert
    expect(await pending).toBe(reason)
    expect(recorded).toHaveBeenCalledTimes(1)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService.getEngineSection: outcomes', () => {
  /** The adapter's data is returned by value, whatever its shape, with no member added. */
  it('passes the data through unchanged', async () => {
    // Arrange
    const data = { rows: 2, items: [{ pid: 1 }, { pid: 2 }] }
    const { admin, moduleRef } = await rig({
      reads: { section: () => Promise.resolve({ status: 'ok', data }) }
    })

    // Act
    const envelope = await admin.getEngineSection(ACTIVITY)

    // Assert
    expect(dataOf(envelope)).toBe(data)
    expect(envelope).toMatchObject({ connection: 'default', engine: 'fake', isCached: false })
    await moduleRef.close()
  })

  /** A section that is not available passes its reason and remedy through. */
  it('passes not_available, its reason and its remedy through', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: {
        section: () =>
          Promise.resolve({
            status: 'not_available',
            reason: 'insufficient_privilege',
            remedy: 'fake.grant_monitor'
          })
      }
    })

    // Act
    const envelope = await admin.getEngineSection(ACTIVITY)

    // Assert
    expect(envelope).toMatchObject({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: 'fake.grant_monitor'
    })
    expect(recorded).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'not_available' }))
    await moduleRef.close()
  })

  /** An outage from the reader becomes `database.unavailable`, counted once. */
  it('translates an outage and records one observation', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      classifyError: () => 'unreachable',
      reads: { section: () => Promise.reject(new Error('connection refused')) }
    })

    // Act
    const error = (await rejectionOf(admin.getEngineSection(ACTIVITY))) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(
      expect.objectContaining({ read: 'section', outcome: 'unavailable' })
    )
    await moduleRef.close()
  })

  /** Anything else the reader raises is `admin_read_failed`, with the original on `cause` only. */
  it('translates any other failure and keeps the original on cause', async () => {
    // Arrange
    const failure = new Error('boom at db-host.internal.example')
    const { admin, moduleRef } = await rig({
      reads: { section: () => Promise.reject(failure) }
    })

    // Act
    const error = (await rejectionOf(admin.getEngineSection(ACTIVITY))) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(error.cause).toBe(failure)
    expect(JSON.stringify([error.message, error.details, error.getResponse()])).not.toContain(
      'db-host'
    )
    await moduleRef.close()
  })

  /** One observation per read, under the read name `section`, whichever section it was. */
  it('records the read name section for every section', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig()

    // Act
    await admin.getEngineSection(ACTIVITY)
    await admin.getEngineSection(SERVER)

    // Assert
    expect(recorded.mock.calls).toStrictEqual([
      [{ connection: 'default', read: 'section', outcome: 'ok', isCached: false }],
      [{ connection: 'default', read: 'section', outcome: 'ok', isCached: false }]
    ])
    await moduleRef.close()
  })

  /** No section id is part of what is recorded. */
  it('records no section id', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig()

    // Act
    await admin.getEngineSection(ACTIVITY)

    // Assert
    expect(JSON.stringify(recorded.mock.calls)).not.toContain('fake.activity')
    await moduleRef.close()
  })
})
