/**
 * Unit tests for the server-version read.
 *
 * Layer: unit.
 * Goal: the statement of §11.8 runs alone, with no bind value, inside one envelope on the admin
 * pool; the setting is returned exactly as the server sent it; a missing row or a value that is
 * not text rejects; `57014` becomes `database.read_timeout` and every other error, `42501`
 * included, reaches the caller by identity.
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
import { SERVER_VERSION } from '../sql/server-version.sql'
import { readServerVersion } from './server-version.read'

/** A credential-shaped value planted where the server could send what must never be returned. */
const SENTINEL = 'sk_live_5f2d9c7a1b3e4d6f8a0b'

describe('readServerVersion', () => {
  it('sends the statement alone, with no bind value, inside one envelope on one connection', async () => {
    // Scenario: one statement between BEGIN and COMMIT, the connection taken once and returned.
    const { double, pool } = readHarness()
    double.scriptStatement(SERVER_VERSION, { rows: [{ server_version: '18.1' }] })

    await readServerVersion(pool, readContext())

    expect(sentStatements(double)).toEqual(inEnvelope([[SERVER_VERSION, undefined]]))
    expect(double.connectCalls).toBe(1)
    expect(double.board.releases).toEqual([{ isDestroyed: false }])
  })

  it.each([
    ['a plain version', '18.1'],
    ['a version with text appended after the number', '18.1 (Debian 18.1-1.pgdg120+2)'],
    ['a version with a leading and trailing space', ' 15.4 '],
    ['a development version', '19devel'],
    ['an empty string', ''],
    ['a number that does not lead the string', 'build 14.2']
  ])('returns %s unchanged', async (_label, version) => {
    // Scenario: the string is never parsed or trimmed; whatever a build appends is part of it.
    const { double, pool } = readHarness()
    double.scriptStatement(SERVER_VERSION, { rows: [{ server_version: version }] })

    await expect(readServerVersion(pool, readContext())).resolves.toBe(version)
  })

  it.each([
    ['14.0', '14.0'],
    ['14.17', '14.17'],
    ['9.6.24', '9.6.24'],
    ['a version with a leading space', ' 14.5'],
    ['a version with text appended', '14.17 (Debian 14.17-1)']
  ])('rejects %s with server_version_unsupported', async (_label, version) => {
    // Scenario: below 15 the reads would fail on a missing column; the cause is named instead.
    const { double, pool } = readHarness()
    double.scriptStatement(SERVER_VERSION, { rows: [{ server_version: version }] })

    const failure = await rejectionOf(readServerVersion(pool, readContext()))

    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect((failure as DatabaseException).details).toStrictEqual({
      reason: 'server_version_unsupported'
    })
    expect(JSON.stringify(failure)).not.toContain(version.trim())
  })

  it.each(['15.0', '15beta1', '15', '16.3', '100.1'])(
    'accepts %s, the oldest supported major and above',
    async (version) => {
      // Scenario: the boundary is the major number, so 15.0 passes and 14.x does not.
      const { double, pool } = readHarness()
      double.scriptStatement(SERVER_VERSION, { rows: [{ server_version: version }] })

      await expect(readServerVersion(pool, readContext())).resolves.toBe(version)
    }
  )

  it('rejects with admin_read_failed when the statement returns no row', async () => {
    // Scenario: the setting exists on every server; no row is a failure, never a null version.
    const { double, pool } = readHarness()
    double.scriptStatement(SERVER_VERSION, { rows: [] })

    const failure = await rejectionOf(readServerVersion(pool, readContext()))

    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a number', 18.1],
    ['an object', { toString: (): string => '18.1' }]
  ])('rejects with admin_read_failed when the value is %s', async (_label, value) => {
    // Scenario: a value that is not text is never coerced into a version.
    const { double, pool } = readHarness()
    double.scriptStatement(SERVER_VERSION, { rows: [{ server_version: value }] })

    const failure = await rejectionOf(readServerVersion(pool, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it('turns SQLSTATE 57014 into database.read_timeout through the envelope', async () => {
    // Scenario: the envelope's statement time limit expired.
    const { double, pool } = readHarness()
    double.scriptStatement(SERVER_VERSION, { error: stateError('57014') })

    const failure = await rejectionOf(readServerVersion(pool, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
  })

  it('turns SQLSTATE 55P03 into database.read_timeout through the envelope', async () => {
    // Scenario: the envelope's lock time limit expired.
    const { double, pool } = readHarness()
    double.scriptStatement(SERVER_VERSION, { error: stateError('55P03') })

    const failure = await rejectionOf(readServerVersion(pool, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
  })

  it.each([
    ['insufficient_privilege (42501)', '42501'],
    ['an outage (57P01)', '57P01']
  ])('rethrows %s by identity and rolls back', async (_label, code) => {
    // Scenario: the method resolves its value directly, so no refusal becomes an outcome; the
    // service translates the error as it does for any other read.
    const { double, pool } = readHarness()
    const error = stateError(code)
    double.scriptStatement(SERVER_VERSION, { error })

    const failure = await rejectionOf(readServerVersion(pool, readContext()))

    expect(failure).toBe(error)
    expect(sentStatements(double)).toEqual(inFailedEnvelope([[SERVER_VERSION, undefined]]))
    expect(double.board.releases).toEqual([{ isDestroyed: false }])
  })

  it('returns nothing but the setting, whatever else the server sends', async () => {
    // Scenario (sentinel): credential-shaped values planted in extra columns are never returned,
    // and a value that is not text is rejected without being echoed.
    const { double, pool } = readHarness()
    double.scriptStatement(SERVER_VERSION, {
      rows: [
        { server_version: '18.1', host: SENTINEL, password: SENTINEL, data_directory: SENTINEL }
      ]
    })

    const version = await readServerVersion(pool, readContext())

    expect(version).toBe('18.1')
    expect(JSON.stringify(version)).not.toContain(SENTINEL)

    const rejected = readHarness()
    rejected.double.scriptStatement(SERVER_VERSION, { rows: [{ server_version: { x: SENTINEL } }] })
    const failure = (await rejectionOf(
      readServerVersion(rejected.pool, readContext())
    )) as DatabaseException

    expect(JSON.stringify([failure.message, failure.details, failure.getResponse()])).not.toContain(
      SENTINEL
    )
  })
})
