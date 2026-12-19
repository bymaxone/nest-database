/**
 * Unit tests for the opt-in refusal of a writable admin role at `open`.
 *
 * Layer: unit.
 * Goal: with `admin.shouldRefuseWritableRole` the adapter reads the admin role once while opening
 * and refuses a superuser or a role that can write, closing its pools first; a role that is
 * read-only, or whose answer is unknown, opens; without the option the admin pool is not touched.
 * Mocks: `pg` is replaced by a module whose pool is the double.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  createMockPgModule,
  createObserverSpy,
  mockPgState,
  resetMockPg
} from '../../test/support/pg-adapter-helpers'
import { postgresAdapter } from './postgres-adapter'
import {
  ADMIN_ACCESS_ROLE,
  ADMIN_ACCESS_SCHEMAS,
  ADMIN_ACCESS_SWITCHABLE,
  ADMIN_ACCESS_TABLES
} from './sql/admin-access.sql'

import type { StatementOutcome } from '../../test/doubles/pg.double'

jest.mock('pg', () => createMockPgModule())

/** The options of an adapter that asks for the refusal. */
const STRICT = {
  host: 'db.example.test',
  admin: { shouldRefuseWritableRole: true }
} as const

/** Statement A's row for a role that can do nothing but read. */
const READ_ONLY_ROW = {
  is_superuser: false,
  can_create_role: false,
  can_create_database: false,
  can_write_all_data: false,
  can_write_server_files: false,
  can_create_in_database: false
}

/**
 * Scripts the four statements of the admin-access read on the admin pool when it is built.
 *
 * @param role - What statement A answers.
 * @param tables - What statement C answers.
 */
function scriptAdminPool(
  role: StatementOutcome,
  tables: StatementOutcome = {
    rows: [{ examined: '4', can_write: false, can_write_sequence: false }]
  }
): void {
  mockPgState.onBuild = (pool): void => {
    if (pool.options.application_name?.endsWith(':admin') === true) {
      pool.scriptStatement(ADMIN_ACCESS_ROLE, role)
      pool.scriptStatement(ADMIN_ACCESS_SCHEMAS, { rows: [{ examined: '2', can_create: false }] })
      pool.scriptStatement(ADMIN_ACCESS_TABLES, tables)
      pool.scriptStatement(ADMIN_ACCESS_SWITCHABLE, {
        rows: [
          {
            roles_examined: '0',
            relations_examined: '4',
            pairs_examined: '0',
            owned_relations_examined: '0',
            owned_schemas_examined: '0',
            owned_functions_examined: '0',
            can_switch_to_privileged: false,
            can_switch_to_write: false,
            has_owned_object: false,
            can_switch_to_owning: false
          }
        ]
      })
    }
  }
}

/**
 * Opens an adapter and returns what the open rejected with, or `undefined`.
 *
 * @param options - The adapter options.
 * @returns The failure, if any.
 */
async function openFailure(options: Parameters<typeof postgresAdapter>[0]): Promise<unknown> {
  const { observer } = createObserverSpy()
  return postgresAdapter(options)
    .open({ connectionName: 'main', observer })
    .then(
      () => undefined,
      (error: unknown) => error
    )
}

describe('admin.shouldRefuseWritableRole', () => {
  beforeEach(() => {
    resetMockPg()
  })

  it.each([
    ['a superuser', { ...READ_ONLY_ROW, is_superuser: true }],
    ['a role that writes all data', { ...READ_ONLY_ROW, can_write_all_data: true }],
    ['a role that creates roles', { ...READ_ONLY_ROW, can_create_role: true }]
  ])('refuses %s and closes both pools', async (_label, row) => {
    // Scenario: the monitoring role is not the read-only profile it must be.
    scriptAdminPool({ rows: [row] })

    const failure = await openFailure(STRICT)

    expect(failure).toBeInstanceOf(DatabaseException)
    const exception = failure as DatabaseException
    expect(exception.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(exception.details).toStrictEqual({
      option: 'admin.shouldRefuseWritableRole',
      rule: 'the admin role must be read-only: it is a superuser or can write'
    })
    expect(mockPgState.pools.map((pool) => pool.ended)).toStrictEqual([true, true])
  })

  it('refuses a role that can write a table', async () => {
    // Scenario: only the table scan finds the grant.
    scriptAdminPool(
      { rows: [READ_ONLY_ROW] },
      { rows: [{ examined: '4', can_write: true, can_write_sequence: false }] }
    )

    const failure = await openFailure(STRICT)

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
  })

  it('opens with a read-only role', async () => {
    // Scenario: the profile of the monitoring role.
    scriptAdminPool({ rows: [READ_ONLY_ROW] })

    const failure = await openFailure(STRICT)

    expect(failure).toBeUndefined()
    expect(mockPgState.pools.map((pool) => pool.ended)).toStrictEqual([false, false])
  })

  it('opens when the answer stays unknown', async () => {
    // Scenario: a cut table scan that found nothing leaves canWrite null: only a true refuses.
    scriptAdminPool(
      { rows: [READ_ONLY_ROW] },
      { rows: [{ examined: '10001', can_write: false, can_write_sequence: false }] }
    )

    const failure = await openFailure(STRICT)

    expect(failure).toBeUndefined()
  })

  it('closes the pools and rejects with the read error when the read fails', async () => {
    // Scenario: the role could not be read; the open fails with what the server said.
    const error = new Error('boom')
    scriptAdminPool({ error })

    const failure = await openFailure(STRICT)

    expect(failure).toBe(error)
    expect(mockPgState.pools.map((pool) => pool.ended)).toStrictEqual([true, true])
  })

  it.each([
    ['a refused login', '28P01', 'authentication_failed'],
    ['a missing database', '3D000', 'store_not_found']
  ])(
    'turns %s into database.unavailable, naming no role or database, with the driver error on cause',
    async (_label, code, reason) => {
      // Scenario: the admin connection is refused when the role check connects. The driver's
      // message names the role and the database; the thrown error must carry neither.
      const driverError = Object.assign(
        new Error('password authentication failed for user "monitor_role" (database "appdb")'),
        { code }
      )
      mockPgState.onBuild = (pool): void => {
        if (pool.options.application_name?.endsWith(':admin') === true) {
          pool.queueConnect({ kind: 'error', error: driverError })
        }
      }

      const failure = await openFailure(STRICT)

      expect(failure).toBeInstanceOf(DatabaseException)
      const { code: thrown, details, message, cause } = failure as DatabaseException
      expect(thrown).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
      expect(details).toStrictEqual({ connection: 'main', reason })
      expect(`${message} ${JSON.stringify(details)}`).not.toMatch(/monitor_role|appdb/)
      expect(cause).toBe(driverError)
      expect(mockPgState.pools.map((pool) => pool.ended)).toStrictEqual([true, true])
    }
  )

  it('leaves an error that is no recognised outage as it is', async () => {
    // Scenario: a failure no classifier recognises keeps its identity, as it always has.
    const error = Object.assign(new Error('boom'), { code: 'XX000' })
    mockPgState.onBuild = (pool): void => {
      if (pool.options.application_name?.endsWith(':admin') === true) {
        pool.queueConnect({ kind: 'error', error })
      }
    }

    const failure = await openFailure(STRICT)

    expect(failure).toBe(error)
  })

  it.each([[undefined], [false]])(
    'does not touch the admin pool when it is %p',
    async (isValue) => {
      // Scenario: the check is opt-in; by default open opens no admin connection.
      const failure = await openFailure({
        host: 'db.example.test',
        admin: isValue === undefined ? {} : { shouldRefuseWritableRole: isValue }
      })

      expect(failure).toBeUndefined()
      expect(mockPgState.pools[1]?.connectCalls).toBe(0)
    }
  )

  it('stays closed when close begins while the role check is pending', async () => {
    // Scenario: close() during the check must close the pools, and the check, once it passes,
    // must not bring the adapter back.
    scriptAdminPool({ rows: [READ_ONLY_ROW] })
    const base = mockPgState.onBuild
    mockPgState.onBuild = (pool): void => {
      base?.(pool)
      if (pool.options.application_name?.endsWith(':admin') === true) {
        pool.queueConnect({ kind: 'client', delayMs: 30 })
      }
    }
    const { observer } = createObserverSpy()
    const adapter = postgresAdapter(STRICT)

    const opening = adapter.open({ connectionName: 'main', observer }).then(
      () => undefined,
      (error: unknown) => error
    )
    while (mockPgState.pools.length < 2) {
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    const closed = await adapter.close({ deadlineMs: 1000 })
    const failure = await opening

    expect(closed.isGraceful).toBe(true)
    expect(mockPgState.pools.map((pool) => pool.ended)).toStrictEqual([true, true])
    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.NOT_READY)
    expect(() => adapter.handle()).toThrow(DatabaseException)
  })

  it('is closed after the check refused the role', async () => {
    // Scenario: a refused open leaves nothing usable behind.
    scriptAdminPool({ rows: [{ ...READ_ONLY_ROW, is_superuser: true }] })
    const { observer } = createObserverSpy()
    const adapter = postgresAdapter(STRICT)

    await adapter.open({ connectionName: 'main', observer }).catch(() => undefined)

    expect(() => adapter.handle()).toThrow(DatabaseException)
  })
})
