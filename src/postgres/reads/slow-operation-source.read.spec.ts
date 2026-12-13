/**
 * Unit tests for the slow-operation source read.
 *
 * Layer: unit.
 * Goal: the source resolves `available` with the extension's version, `source_not_installed` with
 * no row, `source_not_loaded` on SQLSTATE `55000` and `insufficient_privilege` on `42501`, each with
 * its remedy; any other error reaches the caller unchanged; a schema of an unexpected shape fails
 * the read and travels nowhere.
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
import {
  completeWithSchema,
  SLOW_OPERATION_SOURCE,
  SLOW_OPERATION_SOURCE_PROBE
} from '../sql/slow-operations.sql'
import { readSlowOperationSource, refusalOf } from './slow-operation-source.read'

import type { PoolDouble, StatementOutcome } from '../../../test/doubles/pg.double'

/** A credential-shaped value planted where the server could send what must never be returned. */
const SENTINEL = 'sk_live_5f2d9c7a1b3e4d6f8a0b'

/** The probe of the view, completed as the read completes it. */
const PROBE = completeWithSchema(SLOW_OPERATION_SOURCE_PROBE, 'public')

/**
 * Scripts step 1 with one row and the probe with an outcome.
 *
 * @param double - The pool double.
 * @param probe - What the probe answers.
 */
function scriptInstalled(double: PoolDouble, probe: StatementOutcome): void {
  double.scriptStatement(SLOW_OPERATION_SOURCE, {
    rows: [{ version: '1.11', quoted_schema: 'public' }]
  })
  double.scriptStatement(PROBE, probe)
}

describe('readSlowOperationSource', () => {
  it('resolves available with the version when the probe answers', async () => {
    // Scenario: the extension is installed and its view answers; both statements run in one
    // envelope on one connection, the probe completed with the schema of step 1.
    const { double, pool } = readHarness()
    scriptInstalled(double, { rows: [{ '?column?': 1 }] })

    const state = await readSlowOperationSource(pool, readContext())

    expect(state).toEqual({
      source: 'pg_stat_statements',
      state: 'available',
      version: '1.11',
      remedy: null
    })
    expect(sentStatements(double)).toEqual(
      inEnvelope([
        [SLOW_OPERATION_SOURCE, undefined],
        [PROBE, undefined]
      ])
    )
    expect(double.connectCalls).toBe(1)
    expect(double.board.releases).toEqual([{ isDestroyed: false }])
  })

  it('completes the probe with a quoted schema exactly as the server named it', async () => {
    // Scenario: a schema that needs quotes is used as `quote_ident` returned it.
    const { double, pool } = readHarness()
    const quoted = completeWithSchema(SLOW_OPERATION_SOURCE_PROBE, '"My Schema"')
    double.scriptStatement(SLOW_OPERATION_SOURCE, {
      rows: [{ version: '1.10', quoted_schema: '"My Schema"' }]
    })
    double.scriptStatement(quoted, { rows: [] })

    const state = await readSlowOperationSource(pool, readContext())

    expect(state).toMatchObject({ state: 'available', version: '1.10' })
    expect(sentStatements(double)[3]).toEqual([quoted, undefined])
  })

  it('resolves source_not_installed with the create remedy when step 1 returns no row', async () => {
    // Scenario: the extension is absent from this database; the probe is never sent.
    const { double, pool } = readHarness()
    double.scriptStatement(SLOW_OPERATION_SOURCE, { rows: [] })

    const state = await readSlowOperationSource(pool, readContext())

    expect(state).toEqual({
      source: 'pg_stat_statements',
      state: 'source_not_installed',
      version: null,
      remedy: 'postgres.create_extension'
    })
    expect(sentStatements(double)).toEqual(inEnvelope([[SLOW_OPERATION_SOURCE, undefined]]))
  })

  it('resolves source_not_loaded with the preload remedy on SQLSTATE 55000', async () => {
    // Scenario: the extension is installed but its library is not preloaded; the version of step
    // 1 is kept, and the failed transaction is rolled back before the error is mapped.
    const { double, pool } = readHarness()
    scriptInstalled(double, { error: stateError('55000') })

    const state = await readSlowOperationSource(pool, readContext())

    expect(state).toEqual({
      source: 'pg_stat_statements',
      state: 'source_not_loaded',
      version: '1.11',
      remedy: 'postgres.preload_library'
    })
    expect(sentStatements(double)).toEqual(
      inFailedEnvelope([
        [SLOW_OPERATION_SOURCE, undefined],
        [PROBE, undefined]
      ])
    )
    expect(double.board.releases).toEqual([{ isDestroyed: false }])
  })

  it('resolves insufficient_privilege with the monitor remedy on SQLSTATE 42501', async () => {
    // Scenario: the role may not read the view; the version of step 1 is kept.
    const { double, pool } = readHarness()
    scriptInstalled(double, { error: stateError('42501') })

    const state = await readSlowOperationSource(pool, readContext())

    expect(state).toEqual({
      source: 'pg_stat_statements',
      state: 'insufficient_privilege',
      version: '1.11',
      remedy: 'postgres.grant_pg_monitor'
    })
  })

  it('keeps a null version when the refusal comes before step 1 answered', async () => {
    // Scenario: an error that reaches the mapping before any version is known reports none.
    const { double, pool } = readHarness()
    double.scriptStatement(SLOW_OPERATION_SOURCE, { error: stateError('55000') })

    const state = await readSlowOperationSource(pool, readContext())

    expect(state).toMatchObject({ state: 'source_not_loaded', version: null })
  })

  it('rethrows any other error of the probe by identity', async () => {
    // Scenario: a lost connection is not an outcome; the service classifies it.
    const { double, pool } = readHarness()
    const outage = stateError('57P01')
    scriptInstalled(double, { error: outage })

    const failure = await rejectionOf(readSlowOperationSource(pool, readContext()))

    expect(failure).toBe(outage)
  })

  it('turns SQLSTATE 57014 into database.read_timeout through the envelope', async () => {
    // Scenario: the envelope's statement time limit expired during the probe.
    const { double, pool } = readHarness()
    scriptInstalled(double, { error: stateError('57014') })

    const failure = await rejectionOf(readSlowOperationSource(pool, readContext()))

    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
  })

  it.each([
    ['a doubled quote', '"a""b"'],
    ['an uppercase name', 'Public'],
    ['a name with a semicolon', 'a;b'],
    ['a column the server did not send', undefined],
    ['a name holding a credential-shaped value', `x ${SENTINEL}`]
  ])('refuses a schema with %s and leaks it nowhere', async (_label, schema) => {
    // Scenario: a schema of an unexpected shape fails the read with admin_read_failed, rolls the
    // transaction back and appears in no message, detail or sent statement.
    const { double, pool } = readHarness()
    double.scriptStatement(SLOW_OPERATION_SOURCE, {
      rows: [{ version: '1.11', quoted_schema: schema }]
    })

    const failure = (await rejectionOf(
      readSlowOperationSource(pool, readContext())
    )) as DatabaseException

    expect(failure).toBeInstanceOf(DatabaseException)
    expect(failure.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(failure.details).toBeNull()
    expect(sentStatements(double)).toEqual(inFailedEnvelope([[SLOW_OPERATION_SOURCE, undefined]]))
    expect(JSON.stringify(failure.getResponse())).not.toContain(SENTINEL)
    expect(failure.message).not.toContain(SENTINEL)
  })

  it('returns only the five members of the state, whatever columns the server sends', async () => {
    // Scenario (sentinel): credential-shaped values planted in every extra column the server could
    // send are absent from the serialised state.
    const { double, pool } = readHarness()
    double.scriptStatement(SLOW_OPERATION_SOURCE, {
      rows: [
        {
          version: '1.11',
          quoted_schema: 'public',
          extowner: SENTINEL,
          password: SENTINEL,
          host: SENTINEL,
          connection_string: SENTINEL
        }
      ]
    })
    double.scriptStatement(PROBE, { rows: [{ '?column?': SENTINEL }] })

    const state = await readSlowOperationSource(pool, readContext())

    expect(Object.keys(state).sort()).toEqual(['remedy', 'source', 'state', 'version'])
    expect(JSON.stringify(state)).not.toContain(SENTINEL)
  })
})

describe('refusalOf', () => {
  it.each([
    ['55000', 'source_not_loaded', 'postgres.preload_library'],
    ['42501', 'insufficient_privilege', 'postgres.grant_pg_monitor']
  ])('maps SQLSTATE %s to %s', (code, reason, remedy) => {
    // Scenario: the two refusals of the view map to a reason and the remedy of §17.4.
    expect(refusalOf(stateError(code))).toEqual({ reason, remedy })
  })

  it.each([
    ['another SQLSTATE', stateError('57P01')],
    ['a near miss of 55000', stateError('55001')],
    ['a near miss of 42501', stateError('42502')],
    ['an error with no code', new Error('boom')],
    ['a string', 'boom'],
    ['null', null]
  ])('maps %s to no refusal', (_label, error) => {
    // Scenario: only the two exact SQLSTATEs are refusals; anything else is rethrown.
    expect(refusalOf(error)).toBeNull()
  })
})
