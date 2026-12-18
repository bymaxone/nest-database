/**
 * Unit tests for the reads of the four PostgreSQL sections.
 *
 * Layer: unit.
 * Goal: each section runs its statement of §11.6 inside one envelope with the bind values the
 * specification gives; every ratio is `null` when both terms are zero and exact otherwise; a figure
 * the server did not report is `null`, never `0`; a 64-bit figure beyond the safe range rejects;
 * the server section reuses the three statements of §11.7 in the same envelope; and no section
 * returns a member beyond its declared set, whatever the server sends.
 * Mocks: the `pg` double stands in for the admin pool; the read envelope is the real one.
 */
import { DATABASE_ERROR_CODES } from '@bymax-one/nest-database'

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
  ADMIN_ACCESS_ROLE,
  ADMIN_ACCESS_SCHEMAS,
  ADMIN_ACCESS_SWITCHABLE,
  ADMIN_ACCESS_TABLES
} from '../sql/admin-access.sql'
import {
  SECTION_BUFFER_CACHE,
  SECTION_DATABASE_ACTIVITY,
  SECTION_SERVER,
  SECTION_VACUUM
} from '../sql/sections.sql'
import {
  readBufferCacheSection,
  readDatabaseActivitySection,
  readServerSection,
  readVacuumSection
} from './sections.read'

import type { PoolDouble, StatementOutcome } from '../../../test/doubles/pg.double'
import type { AdminReadOutcome, DatabaseException } from '@bymax-one/nest-database'

/** A credential-shaped value planted where the server could send what must never be returned. */
const SENTINEL = 'sk_live_5f2d9c7a1b3e4d6f8a0b'

/** The instant the specs use for every timestamp the server reports. */
const MOMENT = new Date('2026-12-01T10:00:00.000Z')

/** Its rendering. */
const MOMENT_ISO = '2026-12-01T10:00:00.000Z'

/**
 * Builds a row of the vacuum statement.
 *
 * @param overrides - The columns that differ from an ordinary row.
 * @returns The row.
 */
function vacuumRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    namespace: 'public',
    name: 'orders',
    live_estimate: '70',
    dead_estimate: '30',
    last_vacuum: MOMENT,
    last_autovacuum: MOMENT,
    last_analyze: MOMENT,
    last_autoanalyze: MOMENT,
    vacuum_count: '2',
    autovacuum_count: '9',
    ...overrides
  }
}

/**
 * Awaits a read and returns the data of its `ok` outcome.
 *
 * @param promise - The read.
 * @returns The data.
 * @throws Error when the outcome is not `ok`.
 */
async function dataOf<T>(promise: Promise<AdminReadOutcome<T>>): Promise<T> {
  const outcome = await promise
  if (outcome.status !== 'ok') {
    throw new Error(`The read resolved ${outcome.status}.`)
  }
  return outcome.data
}

/**
 * Scripts the four statements of the admin-access read with the profile of a read-only role.
 *
 * @param double - The pool double.
 * @param tables - What the tables statement answers.
 */
function scriptAdminAccess(double: PoolDouble, tables?: StatementOutcome): void {
  double.scriptStatement(ADMIN_ACCESS_ROLE, {
    rows: [
      {
        is_superuser: false,
        can_create_role: false,
        can_create_database: false,
        can_write_all_data: false,
        can_write_server_files: false,
        can_create_in_database: false
      }
    ]
  })
  double.scriptStatement(ADMIN_ACCESS_SCHEMAS, { rows: [{ examined: '3', can_create: false }] })
  double.scriptStatement(
    ADMIN_ACCESS_TABLES,
    tables ?? { rows: [{ examined: '40', can_write: false, can_write_sequence: false }] }
  )
  double.scriptStatement(ADMIN_ACCESS_SWITCHABLE, {
    rows: [
      {
        roles_examined: '0',
        relations_examined: '40',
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

/** The role the profile of {@link scriptAdminAccess} folds into. */
const READ_ONLY_ROLE = {
  isSuperuser: false,
  canCreateRole: false,
  canCreateDatabase: false,
  canWriteAllData: false,
  canWriteServerFiles: false,
  canCreateInDatabase: false,
  canCreateInSchema: false,
  canWriteTable: false,
  canWriteSequence: false,
  canSwitchToPrivilegedRole: false,
  canSwitchToWritingRole: false,
  hasOwnedObject: false,
  canSwitchToOwningRole: false
}

describe('readVacuumSection', () => {
  it('sends the statement with limit + 1 inside one envelope on one connection', async () => {
    // Scenario: `$1` is `limit + 1`; one statement between BEGIN and COMMIT.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_VACUUM, { rows: [] })

    await readVacuumSection(pool, { limit: 25 }, readContext())

    expect(sentStatements(double)).toEqual(inEnvelope([[SECTION_VACUUM, [26]]]))
    expect(double.connectCalls).toBe(1)
    expect(double.board.releases).toEqual([{ isDestroyed: false }])
  })

  it('maps every column of a row', async () => {
    // Scenario: counts are exact, the ratio is dead over live plus dead, timestamps are ISO 8601.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_VACUUM, { rows: [vacuumRow()] })

    const data = await dataOf(readVacuumSection(pool, { limit: 5 }, readContext()))

    expect(data).toEqual({
      items: [
        {
          namespace: 'public',
          name: 'orders',
          liveEstimate: 70,
          deadEstimate: 30,
          deadRatio: 0.3,
          lastVacuumAt: MOMENT_ISO,
          lastAutovacuumAt: MOMENT_ISO,
          lastAnalyzeAt: MOMENT_ISO,
          lastAutoanalyzeAt: MOMENT_ISO,
          vacuumCount: 2,
          autovacuumCount: 9
        }
      ],
      limit: 5,
      isTruncated: false
    })
  })

  it.each([
    ['both terms zero', '0', '0', null],
    ['no dead row', '5', '0', 0],
    ['no live row', '0', '5', 1],
    ['both terms set', '75', '25', 0.25],
    ['both terms equal', '5', '5', 0.5]
  ])('computes the dead ratio with %s', async (_label, live, dead, expected) => {
    // Scenario: a ratio of nothing is null, never 0 or 1; any other pair divides exactly.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_VACUUM, {
      rows: [vacuumRow({ live_estimate: live, dead_estimate: dead })]
    })

    const data = await dataOf(readVacuumSection(pool, { limit: 5 }, readContext()))

    expect(data.items[0]?.deadRatio).toBe(expected)
  })

  it('reports a table never vacuumed or analysed with null moments and zero counts', async () => {
    // Scenario: a moment that never happened is null, not an epoch.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_VACUUM, {
      rows: [
        vacuumRow({
          last_vacuum: null,
          last_autovacuum: null,
          last_analyze: null,
          last_autoanalyze: null,
          vacuum_count: '0',
          autovacuum_count: '0'
        })
      ]
    })

    const data = await dataOf(readVacuumSection(pool, { limit: 5 }, readContext()))

    expect(data.items[0]).toMatchObject({
      lastVacuumAt: null,
      lastAutovacuumAt: null,
      lastAnalyzeAt: null,
      lastAutoanalyzeAt: null,
      vacuumCount: 0,
      autovacuumCount: 0
    })
  })

  it('keeps each moment in its own member', async () => {
    // Scenario: four different moments land in four different members.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_VACUUM, {
      rows: [
        vacuumRow({
          last_vacuum: new Date('2026-01-01T00:00:00.000Z'),
          last_autovacuum: new Date('2026-02-01T00:00:00.000Z'),
          last_analyze: new Date('2026-03-01T00:00:00.000Z'),
          last_autoanalyze: new Date('2026-04-01T00:00:00.000Z')
        })
      ]
    })

    const data = await dataOf(readVacuumSection(pool, { limit: 5 }, readContext()))

    expect(data.items[0]).toMatchObject({
      lastVacuumAt: '2026-01-01T00:00:00.000Z',
      lastAutovacuumAt: '2026-02-01T00:00:00.000Z',
      lastAnalyzeAt: '2026-03-01T00:00:00.000Z',
      lastAutoanalyzeAt: '2026-04-01T00:00:00.000Z'
    })
  })

  it.each([
    ['no row', 0, 3, false, 0],
    ['fewer rows than the limit', 2, 3, false, 2],
    ['exactly the limit', 3, 3, false, 3],
    ['one more than the limit', 4, 3, true, 3]
  ])('handles %s', async (_label, rows, limit, isTruncated, kept) => {
    // Scenario: the extra row proves the list was cut, and is dropped; at the limit it is not cut.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_VACUUM, {
      rows: Array.from({ length: rows }, (_unused, index) =>
        vacuumRow({ name: `t${String(index)}` })
      )
    })

    const data = await dataOf(readVacuumSection(pool, { limit }, readContext()))

    expect(data.isTruncated).toBe(isTruncated)
    expect(data.limit).toBe(limit)
    expect(data.items.map(({ name }) => name)).toEqual(
      Array.from({ length: kept }, (_unused, index) => `t${String(index)}`)
    )
  })

  it.each([
    ['live_estimate', { live_estimate: '9007199254740992' }],
    ['dead_estimate', { dead_estimate: '9007199254740992' }],
    ['vacuum_count', { vacuum_count: '9007199254740992' }],
    ['autovacuum_count', { autovacuum_count: '9007199254740992' }],
    ['a negative estimate', { live_estimate: '-1' }],
    ['a moment that is not a date', { last_vacuum: '2026-12-01' }]
  ])('rejects with admin_read_failed for %s', async (_label, overrides) => {
    // Scenario: a 64-bit figure beyond the safe range, or a moment that is not a date, fails.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_VACUUM, { rows: [vacuumRow(overrides)] })

    const failure = await rejectionOf(readVacuumSection(pool, { limit: 5 }, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it('returns exactly the declared members of the section and of each entry', async () => {
    // Scenario (sentinel): extra columns planted with credential-shaped values never reach the
    // output; only the declared members do.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_VACUUM, {
      rows: [vacuumRow({ relid: SENTINEL, host: SENTINEL, password: SENTINEL, query: SENTINEL })]
    })

    const data = await dataOf(readVacuumSection(pool, { limit: 5 }, readContext()))

    expect(Object.keys(data).sort()).toEqual(['isTruncated', 'items', 'limit'])
    expect(Object.keys(data.items[0] ?? {}).sort()).toEqual([
      'autovacuumCount',
      'deadEstimate',
      'deadRatio',
      'lastAnalyzeAt',
      'lastAutoanalyzeAt',
      'lastAutovacuumAt',
      'lastVacuumAt',
      'liveEstimate',
      'name',
      'namespace',
      'vacuumCount'
    ])
    expect(JSON.stringify(data)).not.toContain(SENTINEL)
  })

  it('resolves not_available for SQLSTATE 42501 and rolls back', async () => {
    // Scenario: the role may not read the statistics; the outcome carries no remedy.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_VACUUM, { error: stateError('42501') })

    const outcome = await readVacuumSection(pool, { limit: 5 }, readContext())

    expect(outcome).toEqual({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: null
    })
    expect(sentStatements(double)).toEqual(inFailedEnvelope([[SECTION_VACUUM, [6]]]))
  })

  it('turns SQLSTATE 57014 into database.read_timeout and rethrows an outage by identity', async () => {
    // Scenario: the two failure paths of every read.
    const timed = readHarness()
    timed.double.scriptStatement(SECTION_VACUUM, { error: stateError('57014') })
    const outage = stateError('57P01')
    const lost = readHarness()
    lost.double.scriptStatement(SECTION_VACUUM, { error: outage })

    const timeout = await rejectionOf(readVacuumSection(timed.pool, { limit: 5 }, readContext()))
    const failure = await rejectionOf(readVacuumSection(lost.pool, { limit: 5 }, readContext()))

    expect((timeout as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
    expect(failure).toBe(outage)
  })
})

describe('readBufferCacheSection', () => {
  it('sends the statement alone inside one envelope', async () => {
    // Scenario: one statement, no bind value.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_BUFFER_CACHE, {
      rows: [{ blocks_hit: '0', blocks_read: '0', stats_reset: null }]
    })

    await readBufferCacheSection(pool, readContext())

    expect(sentStatements(double)).toEqual(inEnvelope([[SECTION_BUFFER_CACHE, undefined]]))
  })

  it.each([
    ['both terms zero', '0', '0', null],
    ['no hit', '0', '5', 0],
    ['no read', '5', '0', 1],
    ['both terms set', '90', '10', 0.9],
    ['both terms equal', '5', '5', 0.5]
  ])('computes the hit ratio with %s', async (_label, hit, read, expected) => {
    // Scenario: a ratio of nothing is null, never 0 or 1.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_BUFFER_CACHE, {
      rows: [{ blocks_hit: hit, blocks_read: read, stats_reset: MOMENT }]
    })

    const data = await dataOf(readBufferCacheSection(pool, readContext()))

    expect(data).toEqual({
      blocksHit: Number(hit),
      blocksRead: Number(read),
      hitRatio: expected,
      since: MOMENT_ISO
    })
  })

  it('reports since as null when the counters were never reset', async () => {
    // Scenario: a moment the server did not report is null.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_BUFFER_CACHE, {
      rows: [{ blocks_hit: '1', blocks_read: '1', stats_reset: null }]
    })

    const data = await dataOf(readBufferCacheSection(pool, readContext()))

    expect(data.since).toBeNull()
  })

  it.each([
    ['blocks_hit', { blocks_hit: '9007199254740992', blocks_read: '1' }],
    ['blocks_read', { blocks_hit: '1', blocks_read: '9007199254740992' }]
  ])('rejects with admin_read_failed for %s beyond the safe range', async (_label, columns) => {
    // Scenario: a 64-bit counter that a number cannot hold fails instead of rounding.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_BUFFER_CACHE, { rows: [{ ...columns, stats_reset: null }] })

    const failure = await rejectionOf(readBufferCacheSection(pool, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it('rejects with admin_read_failed when the statement returns no row', async () => {
    // Scenario: the database's own row must exist; its absence is a failure.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_BUFFER_CACHE, { rows: [] })

    const failure = await rejectionOf(readBufferCacheSection(pool, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it('returns exactly the declared members, whatever the server sends', async () => {
    // Scenario (sentinel): extra columns never reach the output.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_BUFFER_CACHE, {
      rows: [
        {
          blocks_hit: '1',
          blocks_read: '1',
          stats_reset: null,
          datname: SENTINEL,
          datid: SENTINEL,
          host: SENTINEL
        }
      ]
    })

    const data = await dataOf(readBufferCacheSection(pool, readContext()))

    expect(Object.keys(data).sort()).toEqual(['blocksHit', 'blocksRead', 'hitRatio', 'since'])
    expect(JSON.stringify(data)).not.toContain(SENTINEL)
  })

  it('resolves not_available for SQLSTATE 42501', async () => {
    // Scenario: the role may not read the statistics.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_BUFFER_CACHE, { error: stateError('42501') })

    const outcome = await readBufferCacheSection(pool, readContext())

    expect(outcome).toEqual({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: null
    })
  })
})

describe('readDatabaseActivitySection', () => {
  /** An ordinary row of the statement, under the names a cast of a column keeps. */
  const ACTIVITY_ROW = {
    numbackends: 4,
    xact_commit: '100',
    xact_rollback: '7',
    deadlocks: '2',
    conflicts: '3',
    temp_files: '5',
    temp_bytes: '4096',
    stats_reset: MOMENT
  }

  it('sends the statement alone inside one envelope and maps every column', async () => {
    // Scenario: each column lands in its own member; counters are exact, `since` is ISO 8601.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_DATABASE_ACTIVITY, { rows: [ACTIVITY_ROW] })

    const data = await dataOf(readDatabaseActivitySection(pool, readContext()))

    expect(sentStatements(double)).toEqual(inEnvelope([[SECTION_DATABASE_ACTIVITY, undefined]]))
    expect(data).toEqual({
      sessions: 4,
      commits: 100,
      rollbacks: 7,
      deadlocks: 2,
      recoveryConflicts: 3,
      temporaryFiles: 5,
      temporaryBytes: 4096,
      since: MOMENT_ISO
    })
  })

  it('reports since as null and accepts zero for a counter that is zero', async () => {
    // Scenario: a counter the server reports as 0 is 0; a moment it does not report is null.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_DATABASE_ACTIVITY, {
      rows: [{ ...ACTIVITY_ROW, numbackends: 0, deadlocks: '0', stats_reset: null }]
    })

    const data = await dataOf(readDatabaseActivitySection(pool, readContext()))

    expect(data).toMatchObject({ sessions: 0, deadlocks: 0, since: null })
  })

  it.each([
    ['numbackends as text', { numbackends: '4' }, 4],
    ['numbackends as a number', { numbackends: 4 }, 4]
  ])('accepts %s', async (_label, overrides, sessions) => {
    // Scenario: the driver delivers an `integer` as a number; the text form is accepted too.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_DATABASE_ACTIVITY, { rows: [{ ...ACTIVITY_ROW, ...overrides }] })

    const data = await dataOf(readDatabaseActivitySection(pool, readContext()))

    expect(data.sessions).toBe(sessions)
  })

  it.each([
    ['numbackends negative', { numbackends: -1 }],
    ['numbackends fractional', { numbackends: 1.5 }],
    ['numbackends null', { numbackends: null }],
    ['numbackends a credential-shaped string', { numbackends: SENTINEL }],
    ['xact_commit beyond the safe range', { xact_commit: '9007199254740992' }],
    ['xact_rollback beyond the safe range', { xact_rollback: '9007199254740992' }],
    ['deadlocks beyond the safe range', { deadlocks: '9007199254740992' }],
    ['conflicts beyond the safe range', { conflicts: '9007199254740992' }],
    ['temp_files beyond the safe range', { temp_files: '9007199254740992' }],
    ['temp_bytes beyond the safe range', { temp_bytes: '9007199254740992' }],
    ['a missing counter', { deadlocks: undefined }]
  ])('rejects with admin_read_failed for %s', async (_label, overrides) => {
    // Scenario: any figure that is not an exact non-negative integer fails the read, and the
    // value is never echoed.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_DATABASE_ACTIVITY, {
      rows: [{ ...ACTIVITY_ROW, ...overrides }]
    })

    const failure = (await rejectionOf(
      readDatabaseActivitySection(pool, readContext())
    )) as DatabaseException

    expect(failure.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(JSON.stringify([failure.message, failure.details, failure.getResponse()])).not.toContain(
      SENTINEL
    )
  })

  it('rejects with admin_read_failed when the statement returns no row', async () => {
    // Scenario: the database's own row must exist.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_DATABASE_ACTIVITY, { rows: [] })

    const failure = await rejectionOf(readDatabaseActivitySection(pool, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it('returns exactly the declared members, whatever the server sends', async () => {
    // Scenario (sentinel): extra columns never reach the output.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_DATABASE_ACTIVITY, {
      rows: [{ ...ACTIVITY_ROW, datname: SENTINEL, host: SENTINEL, password: SENTINEL }]
    })

    const data = await dataOf(readDatabaseActivitySection(pool, readContext()))

    expect(Object.keys(data).sort()).toEqual([
      'commits',
      'deadlocks',
      'recoveryConflicts',
      'rollbacks',
      'sessions',
      'since',
      'temporaryBytes',
      'temporaryFiles'
    ])
    expect(JSON.stringify(data)).not.toContain(SENTINEL)
  })

  it('resolves not_available for SQLSTATE 42501', async () => {
    // Scenario: the role may not read the statistics.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_DATABASE_ACTIVITY, { error: stateError('42501') })

    const outcome = await readDatabaseActivitySection(pool, readContext())

    expect(outcome).toEqual({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: null
    })
  })
})

describe('readServerSection', () => {
  /** An ordinary row of the server statement. */
  const SERVER_ROW = {
    version: '18.1',
    version_number: '180001',
    is_in_recovery: false,
    started_at: MOMENT
  }

  it('runs the server statement and the three of §11.7 in one envelope', async () => {
    // Scenario: the admin-access constants are reused, not copied; statements B, C and D bind
    // the scan limit plus one.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_SERVER, { rows: [SERVER_ROW] })
    scriptAdminAccess(double)

    const outcome = await readServerSection(pool, readContext())

    expect(sentStatements(double)).toEqual(
      inEnvelope([
        [SECTION_SERVER, undefined],
        [ADMIN_ACCESS_ROLE, undefined],
        [ADMIN_ACCESS_SCHEMAS, [10001]],
        [ADMIN_ACCESS_TABLES, [10001]],
        [ADMIN_ACCESS_SWITCHABLE, [10001]]
      ])
    )
    expect(double.connectCalls).toBe(1)
    expect(outcome).toEqual({
      status: 'ok',
      data: {
        version: '18.1',
        versionNumber: 180001,
        isInRecovery: false,
        startedAt: MOMENT_ISO,
        adminRole: READ_ONLY_ROLE
      }
    })
  })

  it('reports a standby and a version with text after the number unchanged', async () => {
    // Scenario: `isInRecovery` is the server's boolean; the version string is never parsed.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_SERVER, {
      rows: [{ ...SERVER_ROW, version: '18.1 (Debian)', is_in_recovery: true }]
    })
    scriptAdminAccess(double)

    const data = await dataOf(readServerSection(pool, readContext()))

    expect(data).toMatchObject({ version: '18.1 (Debian)', isInRecovery: true })
  })

  it('reports an unanswered check as null and a granted one as true', async () => {
    // Scenario: the scan table of §11.7 is applied by the shared function; here a cut scan with no
    // grant is null and a granted table is true.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_SERVER, { rows: [SERVER_ROW] })
    scriptAdminAccess(double, {
      rows: [{ examined: '10001', can_write: false, can_write_sequence: false }]
    })

    const cut = await dataOf(readServerSection(pool, readContext()))

    expect(cut.adminRole).toEqual({
      ...READ_ONLY_ROLE,
      canWriteTable: null,
      canWriteSequence: null
    })

    const granted = readHarness()
    granted.double.scriptStatement(SECTION_SERVER, { rows: [SERVER_ROW] })
    scriptAdminAccess(granted.double, {
      rows: [{ examined: '3', can_write: true, can_write_sequence: false }]
    })

    const writes = await dataOf(readServerSection(granted.pool, readContext()))

    expect(writes.adminRole).toEqual({ ...READ_ONLY_ROLE, canWriteTable: true })
  })

  it.each([
    ['version not text', { version: 18 }],
    ['version null', { version: null }],
    ['is_in_recovery as text', { is_in_recovery: 'f' }],
    ['is_in_recovery null', { is_in_recovery: null }],
    ['version_number beyond the safe range', { version_number: '9007199254740992' }],
    ['version_number not digits', { version_number: SENTINEL }],
    ['started_at null', { started_at: null }],
    ['started_at not a date', { started_at: SENTINEL }]
  ])('rejects with admin_read_failed for %s', async (_label, overrides) => {
    // Scenario: a column of the wrong type fails the read, and the value is never echoed.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_SERVER, { rows: [{ ...SERVER_ROW, ...overrides }] })
    scriptAdminAccess(double)

    const failure = (await rejectionOf(readServerSection(pool, readContext()))) as DatabaseException

    expect(failure.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(JSON.stringify([failure.message, failure.details, failure.getResponse()])).not.toContain(
      SENTINEL
    )
  })

  it('rejects with admin_read_failed when the server statement returns no row', async () => {
    // Scenario: the statement always returns one row.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_SERVER, { rows: [] })

    const failure = await rejectionOf(readServerSection(pool, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it('rejects the whole read when an admin-access statement fails, and rolls back', async () => {
    // Scenario: no partial answer; the outage error is rethrown by identity.
    const { double, pool } = readHarness()
    const outage = stateError('57P01')
    double.scriptStatement(SECTION_SERVER, { rows: [SERVER_ROW] })
    scriptAdminAccess(double, { error: outage })

    const failure = await rejectionOf(readServerSection(pool, readContext()))

    expect(failure).toBe(outage)
    expect(sentStatements(double).at(-1)).toEqual(['ROLLBACK', undefined])
  })

  it('resolves not_available for SQLSTATE 42501 on the server statement', async () => {
    // Scenario: the role may not read the settings.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_SERVER, { error: stateError('42501') })

    const outcome = await readServerSection(pool, readContext())

    expect(outcome).toEqual({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: null
    })
  })

  it('returns exactly the declared members, with no host, path or role name', async () => {
    // Scenario (sentinel): extra columns planted with credential-shaped values never reach the
    // output; the section and its role carry only their declared members.
    const { double, pool } = readHarness()
    double.scriptStatement(SECTION_SERVER, {
      rows: [
        {
          ...SERVER_ROW,
          data_directory: SENTINEL,
          config_file: SENTINEL,
          host: SENTINEL,
          current_user: SENTINEL
        }
      ]
    })
    scriptAdminAccess(double)

    const data = await dataOf(readServerSection(pool, readContext()))

    expect(Object.keys(data).sort()).toEqual([
      'adminRole',
      'isInRecovery',
      'startedAt',
      'version',
      'versionNumber'
    ])
    expect(Object.keys(data.adminRole).sort()).toEqual([
      'canCreateDatabase',
      'canCreateInDatabase',
      'canCreateInSchema',
      'canCreateRole',
      'canSwitchToOwningRole',
      'canSwitchToPrivilegedRole',
      'canSwitchToWritingRole',
      'canWriteAllData',
      'canWriteSequence',
      'canWriteServerFiles',
      'canWriteTable',
      'hasOwnedObject',
      'isSuperuser'
    ])
    expect(JSON.stringify(data)).not.toContain(SENTINEL)
  })
})
