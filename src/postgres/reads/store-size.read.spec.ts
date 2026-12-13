/**
 * Unit tests for the store-size read.
 *
 * Layer: unit.
 * Goal: the read runs its constant statement inside the read envelope on the admin pool, converts
 * the size exactly, reports no data/index split, and maps the server's refusals as the
 * specification states.
 * Mocks: the `pg` double stands in for the admin pool; the read envelope is the real one.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  inEnvelope,
  inFailedEnvelope,
  readContext,
  readHarness,
  rejectionOf,
  sentStatements,
  stateError
} from '../../../test/support/pg-read-helpers'
import { STORE_SIZE } from '../sql/store-size.sql'
import { readStoreSize } from './store-size.read'

describe('readStoreSize', () => {
  it('sends the statement inside the envelope and maps the row', async () => {
    // Scenario: one statement with no bind value between BEGIN and COMMIT; the size is exact and
    // the split a whole database does not have is `null`.
    const { double, pool } = readHarness()
    double.scriptStatement(STORE_SIZE, { rows: [{ store: 'shop', total_bytes: '8388608' }] })

    const outcome = await readStoreSize(pool, readContext())

    expect(outcome).toEqual({
      status: 'ok',
      data: { store: 'shop', totalBytes: 8388608, dataBytes: null, indexBytes: null }
    })
    expect(sentStatements(double)).toEqual(inEnvelope([[STORE_SIZE, undefined]]))
    expect(double.board.releases).toEqual([{ isDestroyed: false }])
  })

  it('converts the largest safe figure exactly', async () => {
    // Scenario: 2^53 - 1 bytes is the last size that survives a `number`.
    const { double, pool } = readHarness()
    double.scriptStatement(STORE_SIZE, {
      rows: [{ store: 'shop', total_bytes: '9007199254740991' }]
    })

    const outcome = await readStoreSize(pool, readContext())

    expect(outcome).toMatchObject({ data: { totalBytes: Number.MAX_SAFE_INTEGER } })
  })

  it('rejects with admin_read_failed for a size above the safe range', async () => {
    // Scenario: a rounded size would be a fabricated one, so the read fails and rolls back.
    const { double, pool } = readHarness()
    double.scriptStatement(STORE_SIZE, {
      rows: [{ store: 'shop', total_bytes: '9007199254740992' }]
    })

    const failure = await rejectionOf(readStoreSize(pool, readContext()))

    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(sentStatements(double)).toEqual(inFailedEnvelope([[STORE_SIZE, undefined]]))
  })

  it('rejects with admin_read_failed when the server returns no row', async () => {
    // Scenario: the statement always returns one row; its absence is a failure, not a size of 0.
    const { pool } = readHarness()

    const failure = await rejectionOf(readStoreSize(pool, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it('rejects with admin_read_failed when the size is missing', async () => {
    // Scenario: a row without the size is not a size of nothing.
    const { double, pool } = readHarness()
    double.scriptStatement(STORE_SIZE, { rows: [{ store: 'shop', total_bytes: null }] })

    const failure = await rejectionOf(readStoreSize(pool, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it('resolves not_available for SQLSTATE 42501', async () => {
    // Scenario: the role may not call `pg_database_size`; the outcome carries no remedy.
    const { double, pool } = readHarness()
    double.scriptStatement(STORE_SIZE, { error: stateError('42501') })

    const outcome = await readStoreSize(pool, readContext())

    expect(outcome).toEqual({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: null
    })
    expect(double.board.releases).toEqual([{ isDestroyed: false }])
  })

  it('turns SQLSTATE 57014 into database.read_timeout through the envelope', async () => {
    // Scenario: the envelope's statement time limit expired.
    const { double, pool } = readHarness()
    const cause = stateError('57014')
    double.scriptStatement(STORE_SIZE, { error: cause })

    const failure = await rejectionOf(readStoreSize(pool, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
    expect((failure as DatabaseException).cause).toBe(cause)
  })

  it('rethrows an outage error by identity', async () => {
    // Scenario: a lost connection is not a privilege problem; it reaches the service unchanged so
    // the service can classify it.
    const { double, pool } = readHarness()
    const outage = stateError('57P01')
    double.scriptStatement(STORE_SIZE, { error: outage })

    const failure = await rejectionOf(readStoreSize(pool, readContext()))

    expect(failure).toBe(outage)
  })
})
