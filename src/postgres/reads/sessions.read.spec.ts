/**
 * Unit tests for the session read.
 *
 * Layer: unit.
 * Goal: the three statements run in order on one connection inside one envelope; every server
 * state maps to its neutral state as the specification's table says, a row the role may not
 * inspect is counted under `unknown` and in `total`, every neutral state is present, and the
 * by-client statement is skipped at `0` and bounded by `limit + 1` otherwise.
 * Mocks: the `pg` double stands in for the admin pool; the read envelope is the real one.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'
import { SESSION_STATES } from '@bymax-one/nest-database/shared'

import {
  inEnvelope,
  readContext,
  readHarness,
  rejectionOf,
  sentStatements,
  stateError
} from '../../../test/support/pg-read-helpers'
import { SESSION_LIMIT, SESSIONS_BY_CLIENT, SESSIONS_BY_STATE } from '../sql/sessions.sql'
import { readSessions, toSessionState } from './sessions.read'

import type { PoolDouble, StatementOutcome } from '../../../test/doubles/pg.double'
import type { SessionState } from '@bymax-one/nest-database/shared'

/**
 * Builds a row of the by-state statement.
 *
 * @param state - The server's `state`, or `null` for a row the role may not inspect.
 * @param sessions - The row's session count, as text.
 * @param waiting - The row's count of sessions waiting on a lock, as text.
 * @returns The row.
 */
function stateRow(state: string | null, sessions: string, waiting = '0'): Record<string, unknown> {
  return { state, sessions, waiting_on_lock: waiting }
}

/** What each of the three statements answers; a statement left out returns no row. */
interface Answers {
  readonly states?: StatementOutcome
  readonly limit?: StatementOutcome
  readonly clients?: StatementOutcome
}

/**
 * Scripts the three statements.
 *
 * @param double - The pool double.
 * @param answers - What each statement answers; the ceiling is 100 when left out.
 */
function script(double: PoolDouble, answers: Answers): void {
  double.scriptStatement(SESSIONS_BY_STATE, answers.states ?? { rows: [] })
  double.scriptStatement(SESSION_LIMIT, answers.limit ?? { rows: [{ session_limit: '100' }] })
  double.scriptStatement(SESSIONS_BY_CLIENT, answers.clients ?? { rows: [] })
}

/** Every neutral state at zero, for a test to override. */
const ZERO: Record<SessionState, number> = {
  active: 0,
  idle: 0,
  idle_in_transaction: 0,
  other: 0,
  unknown: 0
}

/**
 * Builds the `byState` list a result must hold.
 *
 * @param counts - The counts that differ from zero.
 * @returns One entry per neutral state, in the order of `SESSION_STATES`.
 */
function byState(counts: Partial<Record<SessionState, number>>): unknown[] {
  return SESSION_STATES.map((state) => ({ state, count: counts[state] ?? ZERO[state] }))
}

describe('toSessionState', () => {
  it.each<[string | null, SessionState]>([
    ['active', 'active'],
    ['fastpath function call', 'active'],
    ['idle', 'idle'],
    ['idle in transaction', 'idle_in_transaction'],
    ['idle in transaction (aborted)', 'idle_in_transaction'],
    ['disabled', 'unknown'],
    [null, 'unknown'],
    ['starting', 'other'],
    ['a state of a future version', 'other'],
    ['ACTIVE', 'other'],
    ['', 'other'],
    ['constructor', 'other'],
    ['__proto__', 'other']
  ])('maps %p to %s', (state, expected) => {
    // Scenario: each documented value maps as the table of the specification says; `starting` and
    // any value not listed map to `other`, whatever its spelling, and no value reaches a
    // prototype member.
    expect(toSessionState(state)).toBe(expected)
  })
})

describe('readSessions', () => {
  it('sends the three statements in order on one connection inside one envelope', async () => {
    // Scenario: by state, the ceiling, then by client with `clientAddressLimit + 1`; one
    // connection, taken once and returned once.
    const { double, pool } = readHarness()
    script(double, {
      states: { rows: [stateRow('active', '1')] },
      clients: { rows: [{ address: '10.0.0.1', sessions: '1' }] }
    })

    await readSessions(pool, { clientAddressLimit: 3 }, readContext())

    expect(sentStatements(double)).toEqual(
      inEnvelope([
        [SESSIONS_BY_STATE, undefined],
        [SESSION_LIMIT, undefined],
        [SESSIONS_BY_CLIENT, [4]]
      ])
    )
    expect(double.connectCalls).toBe(1)
    expect(double.board.releases).toEqual([{ isDestroyed: false }])
  })

  it('skips the by-client statement at clientAddressLimit 0 and reports byClient null', async () => {
    // Scenario: with no address wanted, two statements go out and the field is `null`, not [].
    const { double, pool } = readHarness()
    script(double, { states: { rows: [stateRow('idle', '2')] } })

    const outcome = await readSessions(pool, { clientAddressLimit: 0 }, readContext())

    expect(sentStatements(double)).toEqual(
      inEnvelope([
        [SESSIONS_BY_STATE, undefined],
        [SESSION_LIMIT, undefined]
      ])
    )
    expect(outcome).toMatchObject({ status: 'ok', data: { byClient: null } })
  })

  it('returns the raw addresses of the by-client statement in the server order', async () => {
    // Scenario: `clientAddressLimit: 3` binds 4 and the four rows come back unmasked, in order,
    // with their counts as numbers.
    const { double, pool } = readHarness()
    script(double, {
      states: { rows: [stateRow('active', '10')] },
      clients: {
        rows: [
          { address: '10.0.0.9', sessions: '5' },
          { address: '10.0.0.2', sessions: '3' },
          { address: '::1', sessions: '1' },
          { address: '192.168.1.1', sessions: '1' }
        ]
      }
    })

    const outcome = await readSessions(pool, { clientAddressLimit: 3 }, readContext())

    expect(outcome).toMatchObject({
      data: {
        byClient: [
          { address: '10.0.0.9', count: 5 },
          { address: '10.0.0.2', count: 3 },
          { address: '::1', count: 1 },
          { address: '192.168.1.1', count: 1 }
        ]
      }
    })
    expect(sentStatements(double)).toContainEqual([SESSIONS_BY_CLIENT, [4]])
  })

  it('returns an empty list, not null, when addresses were asked for and none exist', async () => {
    // Scenario: every session is on a Unix socket; the statement returns no row.
    const { double, pool } = readHarness()
    script(double, { states: { rows: [stateRow('active', '1')] } })

    const outcome = await readSessions(pool, { clientAddressLimit: 5 }, readContext())

    expect(outcome).toMatchObject({ data: { byClient: [] } })
  })

  it('holds one entry per neutral state, zero included, and sums the rows', async () => {
    // Scenario: several server states fold into one neutral state, and a state with no row is
    // present at zero; the order is the order of `SESSION_STATES`.
    const { double, pool } = readHarness()
    script(double, {
      states: {
        rows: [
          stateRow('active', '2', '1'),
          stateRow('fastpath function call', '1', '1'),
          stateRow('idle', '7'),
          stateRow('idle in transaction', '3'),
          stateRow('idle in transaction (aborted)', '2')
        ]
      }
    })

    const outcome = await readSessions(pool, { clientAddressLimit: 0 }, readContext())

    expect(outcome).toEqual({
      status: 'ok',
      data: {
        total: 15,
        limit: 100,
        byState: byState({ active: 3, idle: 7, idle_in_transaction: 5 }),
        waitingOnLock: 2,
        byClient: null
      }
    })
  })

  it('counts a row the role may not inspect under unknown and in total, not in waitingOnLock', async () => {
    // Scenario: for such a row the server shows a NULL state; the row stays in the count under
    // `unknown`, and the sessions waiting on a lock are only those whose state was visible.
    const { double, pool } = readHarness()
    script(double, {
      states: {
        rows: [stateRow(null, '4'), stateRow('active', '1', '1'), stateRow('disabled', '2')]
      }
    })

    const outcome = await readSessions(pool, { clientAddressLimit: 0 }, readContext())

    expect(outcome).toMatchObject({
      data: { total: 7, byState: byState({ active: 1, unknown: 6 }), waitingOnLock: 1 }
    })
  })

  it('maps starting and a state of a future version to other', async () => {
    // Scenario: a value this model does not name is counted under `other` and never dropped.
    const { double, pool } = readHarness()
    script(double, {
      states: { rows: [stateRow('starting', '1'), stateRow('a future state', '2')] }
    })

    const outcome = await readSessions(pool, { clientAddressLimit: 0 }, readContext())

    expect(outcome).toMatchObject({ data: { total: 3, byState: byState({ other: 3 }) } })
  })

  it('reports every state at zero when the database has no session', async () => {
    // Scenario: no row at all is zero sessions, not a failure.
    const { double, pool } = readHarness()
    script(double, {})

    const outcome = await readSessions(pool, { clientAddressLimit: 0 }, readContext())

    expect(outcome).toEqual({
      status: 'ok',
      data: { total: 0, limit: 100, byState: byState({}), waitingOnLock: 0, byClient: null }
    })
  })

  it('reports a ceiling the server did not return as null', async () => {
    // Scenario: a NULL setting is unknown, not 0.
    const { double, pool } = readHarness()
    script(double, { limit: { rows: [{ session_limit: null }] } })

    const outcome = await readSessions(pool, { clientAddressLimit: 0 }, readContext())

    expect(outcome).toMatchObject({ data: { limit: null } })
  })

  it.each<[string, Answers]>([
    ['a session count', { states: { rows: [stateRow('idle', '9007199254740992')] } }],
    ['a lock-wait count', { states: { rows: [stateRow('idle', '1', '9007199254740992')] } }],
    ['the ceiling', { limit: { rows: [{ session_limit: '9007199254740992' }] } }],
    [
      'an address count',
      { clients: { rows: [{ address: '10.0.0.1', sessions: '9007199254740992' }] } }
    ]
  ])('rejects with admin_read_failed for %s above the safe range', async (_label, answers) => {
    // Scenario: a figure a `number` cannot hold exactly fails the read instead of rounding.
    const { double, pool } = readHarness()
    script(double, answers)

    const failure = await rejectionOf(readSessions(pool, { clientAddressLimit: 2 }, readContext()))

    expect(failure).toBeInstanceOf(DatabaseException)
    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it('rejects with admin_read_failed when the ceiling statement returns no row', async () => {
    // Scenario: `current_setting` always returns one row; its absence is a failure.
    const { double, pool } = readHarness()
    script(double, { limit: { rows: [] } })

    const failure = await rejectionOf(readSessions(pool, { clientAddressLimit: 0 }, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  })

  it.each<[string, Answers]>([
    ['the by-state statement', { states: { error: stateError('42501') } }],
    ['the ceiling statement', { limit: { error: stateError('42501') } }],
    ['the by-client statement', { clients: { error: stateError('42501') } }]
  ])('resolves not_available for SQLSTATE 42501 on %s', async (_label, answers) => {
    // Scenario: the role may not read the view; the outcome carries no remedy, and the connection
    // goes back to the pool after a clean rollback.
    const { double, pool } = readHarness()
    script(double, answers)

    const outcome = await readSessions(pool, { clientAddressLimit: 2 }, readContext())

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
    script(double, { states: { error: stateError('57014') } })

    const failure = await rejectionOf(readSessions(pool, { clientAddressLimit: 0 }, readContext()))

    expect((failure as DatabaseException).code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
  })

  it('rethrows an outage error by identity', async () => {
    // Scenario: a lost connection reaches the service unchanged so it can classify it.
    const { double, pool } = readHarness()
    const outage = stateError('57P01')
    script(double, { states: { error: outage } })

    const failure = await rejectionOf(readSessions(pool, { clientAddressLimit: 0 }, readContext()))

    expect(failure).toBe(outage)
  })
})
