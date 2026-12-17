/**
 * Unit tests for the dataset read.
 *
 * Layer: unit.
 * Goal: each sort key selects its own constant statement and binds `limit + 1`; every figure
 * converts exactly and a missing one is `null`; the scan is never reported truncated; and the
 * server's refusals map as the specification states.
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
import { DATASETS_BY_RECORD_ESTIMATE, DATASETS_BY_TOTAL_BYTES } from '../sql/datasets.sql'
import { readDatasets } from './datasets.read'

import type { DatasetSortKey } from '@bymax-one/nest-database/shared'

/** A row as the statements return it, with every figure as text. */
const ORDERS_ROW = {
  namespace: 'public',
  name: 'orders',
  total_bytes: '1048576',
  data_bytes: '786432',
  index_bytes: '262144',
  record_estimate: '5000'
}

/** The dataset `ORDERS_ROW` maps to. */
const ORDERS = {
  namespace: 'public',
  name: 'orders',
  kind: 'table',
  totalBytes: 1048576,
  dataBytes: 786432,
  indexBytes: 262144,
  recordEstimate: 5000
}

/** A second row, to tell order from count. */
const AUDIT_ROW = { ...ORDERS_ROW, name: 'audit', total_bytes: '2048', record_estimate: '10' }

/** The statements by sort key, as the specification names them. */
const STATEMENT_OF: Readonly<Record<DatasetSortKey, string>> = {
  total_bytes: DATASETS_BY_TOTAL_BYTES,
  record_estimate: DATASETS_BY_RECORD_ESTIMATE
}

describe('readDatasets', () => {
  it.each<DatasetSortKey>(['total_bytes', 'record_estimate'])(
    'runs the statement of %s inside the envelope with limit + 1',
    async (sortBy) => {
      // Scenario: the key selects the constant, `limit + 1` is the only bind value, and nothing
      // else is sent.
      const { double, pool } = readHarness()
      double.scriptStatement(STATEMENT_OF[sortBy], { rows: [ORDERS_ROW] })

      const outcome = await readDatasets(pool, { limit: 10, sortBy }, readContext())

      expect(outcome).toEqual({ status: 'ok', data: { items: [ORDERS], isScanTruncated: false } })
      expect(sentStatements(double)).toEqual(inEnvelope([[STATEMENT_OF[sortBy], [11]]]))
      expect(double.board.releases).toEqual([{ isDestroyed: false }])
    }
  )

  it('keeps the order of the server and every row', async () => {
    // Scenario: ranking is the statement's job; the read neither sorts nor drops.
    const { double, pool } = readHarness()
    double.scriptStatement(DATASETS_BY_TOTAL_BYTES, { rows: [ORDERS_ROW, AUDIT_ROW] })

    const outcome = await readDatasets(pool, { limit: 5, sortBy: 'total_bytes' }, readContext())

    expect(outcome).toMatchObject({
      data: { items: [{ name: 'orders' }, { name: 'audit', totalBytes: 2048 }] }
    })
  })

  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty', 'bytes', '', 42, null])(
    'refuses the sort key %p that is not an own key, sending no statement',
    async (sortBy) => {
      // Scenario: an inherited member is not a statement; the key is never repeated in the error.
      const { double, pool } = readHarness()

      const failure = await rejectionOf(
        readDatasets(pool, { limit: 5, sortBy: sortBy as unknown as DatasetSortKey }, readContext())
      )

      expect(failure).toBeInstanceOf(DatabaseException)
      expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
      expect(JSON.stringify(failure)).not.toContain('hasOwnProperty')
      const texts = sentStatements(double).map(([text]) => text)
      expect(texts).not.toContain(DATASETS_BY_TOTAL_BYTES)
      expect(texts).not.toContain(DATASETS_BY_RECORD_ESTIMATE)
      expect(texts).not.toContain(undefined)
    }
  )

  it('returns no item for an empty database', async () => {
    // Scenario: no user table is an empty list, not a failure.
    const { pool } = readHarness()

    const outcome = await readDatasets(pool, { limit: 5, sortBy: 'total_bytes' }, readContext())

    expect(outcome).toEqual({ status: 'ok', data: { items: [], isScanTruncated: false } })
  })

  it.each([
    ['fewer than limit + 1 rows', 2],
    ['exactly limit + 1 rows', 3]
  ])('reports the scan complete with %s', async (_label, count) => {
    // Scenario: the statement ranks every table, so `isScanTruncated` is false whatever the
    // number of rows; the extra row alone tells the service the list was cut.
    const { double, pool } = readHarness()
    double.scriptStatement(DATASETS_BY_RECORD_ESTIMATE, {
      rows: Array.from({ length: count }, () => ORDERS_ROW)
    })

    const outcome = await readDatasets(pool, { limit: 2, sortBy: 'record_estimate' }, readContext())

    expect(outcome).toEqual({
      status: 'ok',
      data: { items: Array.from({ length: count }, () => ORDERS), isScanTruncated: false }
    })
  })

  it('maps every figure the server did not report to null, never 0', async () => {
    // Scenario: a size split or an estimate the server left out is unknown, not zero.
    const { double, pool } = readHarness()
    double.scriptStatement(DATASETS_BY_TOTAL_BYTES, {
      rows: [{ ...ORDERS_ROW, data_bytes: null, index_bytes: null, record_estimate: null }]
    })

    const outcome = await readDatasets(pool, { limit: 5, sortBy: 'total_bytes' }, readContext())

    expect(outcome).toMatchObject({
      data: {
        items: [{ totalBytes: 1048576, dataBytes: null, indexBytes: null, recordEstimate: null }]
      }
    })
  })

  it.each(['total_bytes', 'data_bytes', 'index_bytes', 'record_estimate'])(
    'rejects with admin_read_failed when %s is above the safe range',
    async (column) => {
      // Scenario: a figure that a `number` cannot hold exactly fails the read instead of rounding,
      // whichever column carries it.
      const { double, pool } = readHarness()
      double.scriptStatement(DATASETS_BY_TOTAL_BYTES, {
        rows: [{ ...ORDERS_ROW, [column]: '9007199254740992' }]
      })

      const failure = await rejectionOf(
        readDatasets(pool, { limit: 5, sortBy: 'total_bytes' }, readContext())
      )

      expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    }
  )

  it('rejects with admin_read_failed when the total size is missing', async () => {
    // Scenario: the total is always reported; a row without it is a failure, not a size of 0.
    const { double, pool } = readHarness()
    double.scriptStatement(DATASETS_BY_TOTAL_BYTES, {
      rows: [{ ...ORDERS_ROW, total_bytes: null }]
    })

    const failure = await rejectionOf(
      readDatasets(pool, { limit: 5, sortBy: 'total_bytes' }, readContext())
    )

    expect(failure).toBeInstanceOf(DatabaseException)
    expect(sentStatements(double).at(-1)?.[0]).toBe('ROLLBACK')
  })

  it('resolves not_available for SQLSTATE 42501', async () => {
    // Scenario: the role may not run the statement; the outcome carries no remedy.
    const { double, pool } = readHarness()
    double.scriptStatement(DATASETS_BY_TOTAL_BYTES, { error: stateError('42501') })

    const outcome = await readDatasets(pool, { limit: 5, sortBy: 'total_bytes' }, readContext())

    expect(outcome).toEqual({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: null
    })
    expect(sentStatements(double)).toEqual(inFailedEnvelope([[DATASETS_BY_TOTAL_BYTES, [6]]]))
  })

  it('turns SQLSTATE 57014 into database.read_timeout and never a partial ranking', async () => {
    // Scenario: the statement timed out; the read rejects and returns no list.
    const { double, pool } = readHarness()
    double.scriptStatement(DATASETS_BY_TOTAL_BYTES, { error: stateError('57014') })

    const failure = await rejectionOf(
      readDatasets(pool, { limit: 5, sortBy: 'total_bytes' }, readContext())
    )

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
  })

  it('rethrows an outage error by identity', async () => {
    // Scenario: a lost connection reaches the service unchanged so it can classify it.
    const { double, pool } = readHarness()
    const outage = stateError('08006')
    double.scriptStatement(DATASETS_BY_TOTAL_BYTES, { error: outage })

    const failure = await rejectionOf(
      readDatasets(pool, { limit: 5, sortBy: 'total_bytes' }, readContext())
    )

    expect(failure).toBe(outage)
  })
})
