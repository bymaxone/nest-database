/**
 * Unit tests for `translateAdminError` and `toReadOutcome`.
 *
 * Layer: unit.
 * Goal: each branch of the error step of the read pipeline, in order, with identity for the
 * caller's abort and for a `DatabaseException`, the original on `cause` for the two exceptions the
 * service builds, nothing of the original in what is serialised, and the outcome each rejection is
 * counted under.
 * Mocks: a stub of the one `DatabaseService` method the translation calls.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { toReadOutcome, translateAdminError } from './translate-admin-error'

import type { AdminErrorContext } from './translate-admin-error'

/** Text a driver error carries and no response may repeat. */
const DRIVER_TEXT = 'password authentication failed for user "monitor" at db.internal:5432'

/** What a test says about the deadline and the outage rule. */
interface Scenario {
  isCallerAbort?: boolean
  isDeadlineReached?: boolean
  unavailable?: DatabaseException | null
  reason?: unknown
}

/**
 * Builds the context of a failed read.
 *
 * @param scenario - Who stopped the read and what the outage rule answers.
 * @returns The context and the calls the outage rule received.
 */
function contextFor(scenario: Scenario = {}): {
  context: AdminErrorContext
  asked: [unknown, string | undefined][]
} {
  const asked: [unknown, string | undefined][] = []
  const context: AdminErrorContext = {
    connection: 'main',
    deadline: {
      isCallerAbort: () => scenario.isCallerAbort === true,
      isDeadlineReached: () => scenario.isDeadlineReached === true,
      signal: { reason: scenario.reason } as AbortSignal
    },
    databaseService: {
      toUnavailable: (error, name) => {
        asked.push([error, name])
        return scenario.unavailable ?? null
      }
    }
  }
  return { context, asked }
}

describe('translateAdminError', () => {
  /**
   * (a) The caller aborted.
   *
   * The caller's abort reason is returned unchanged, whatever the reader threw, and the outage rule
   * is not asked.
   */
  it('returns the abort reason of the caller by identity', () => {
    // Arrange
    const reason = new Error('request closed')
    const { context, asked } = contextFor({ isCallerAbort: true, reason })

    // Act
    const translated = translateAdminError(new DatabaseException('database.not_ready'), context)

    // Assert
    expect(translated).toBe(reason)
    expect(asked).toStrictEqual([])
  })

  /**
   * (b) A `DatabaseException` of the adapter.
   *
   * `database.not_ready`, `database.admin_busy` and `database.read_timeout` pass through by
   * identity, and so does any other.
   */
  it.each([
    [DATABASE_ERROR_CODES.NOT_READY],
    [DATABASE_ERROR_CODES.ADMIN_BUSY],
    [DATABASE_ERROR_CODES.READ_TIMEOUT],
    [DATABASE_ERROR_CODES.UNKNOWN_SECTION]
  ])('passes code %# through by identity', (code) => {
    // Arrange
    const error = new DatabaseException(code)
    const { context, asked } = contextFor()

    // Act
    const translated = translateAdminError(error, context)

    // Assert
    expect(translated).toBe(error)
    expect(asked).toStrictEqual([])
  })

  /**
   * (b) before (c).
   *
   * A `DatabaseException` wins even when the deadline was reached: it is already the answer.
   */
  it('keeps a DatabaseException when the deadline was also reached', () => {
    // Arrange
    const error = new DatabaseException(DATABASE_ERROR_CODES.ADMIN_BUSY)
    const { context } = contextFor({ isDeadlineReached: true })

    // Act / Assert
    expect(translateAdminError(error, context)).toBe(error)
  })

  /**
   * (c) The client deadline was reached.
   *
   * Any other rejection becomes `database.read_timeout` naming the connection, with the original
   * on `cause`; the outage rule is not asked.
   */
  it('turns another rejection into read_timeout when the deadline was reached', () => {
    // Arrange
    const original = new Error(DRIVER_TEXT)
    const { context, asked } = contextFor({ isDeadlineReached: true })

    // Act
    const translated = translateAdminError(original, context) as DatabaseException

    // Assert
    expect(translated).toBeInstanceOf(DatabaseException)
    expect(translated.code).toBe(DATABASE_ERROR_CODES.READ_TIMEOUT)
    expect(translated.details).toStrictEqual({ connection: 'main' })
    expect(translated.cause).toBe(original)
    expect(asked).toStrictEqual([])
  })

  /**
   * (d) An outage.
   *
   * When the connection recognises the error, what it returns is the answer, and it was asked about
   * this error and this connection.
   */
  it('returns the outage exception the connection builds', () => {
    // Arrange
    const outage = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE)
    const original = new Error('ECONNREFUSED')
    const { context, asked } = contextFor({ unavailable: outage })

    // Act
    const translated = translateAdminError(original, context)

    // Assert
    expect(translated).toBe(outage)
    expect(asked).toStrictEqual([[original, 'main']])
  })

  /**
   * (e) Anything else.
   *
   * It becomes `database.admin_read_failed` naming the connection, with the original on `cause`
   * and nothing of it in the message, the `details` or the response body.
   */
  it('turns anything else into admin_read_failed with the original on cause only', () => {
    // Arrange
    const original = new Error(DRIVER_TEXT)
    const { context } = contextFor()

    // Act
    const translated = translateAdminError(original, context) as DatabaseException

    // Assert
    expect(translated.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(translated.details).toStrictEqual({ connection: 'main' })
    expect(translated.cause).toBe(original)
    expect(
      JSON.stringify([translated.message, translated.details, translated.getResponse()])
    ).not.toContain('monitor')
  })

  /** A thrown value that is not an Error, such as a string, is wrapped the same way. */
  it('wraps a thrown primitive', () => {
    // Arrange
    const { context } = contextFor()

    // Act
    const translated = translateAdminError('boom', context) as DatabaseException

    // Assert
    expect(translated.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(translated.cause).toBe('boom')
  })
})

describe('toReadOutcome', () => {
  /** The three codes that have an outcome of their own. */
  it.each([
    [DATABASE_ERROR_CODES.READ_TIMEOUT, 'timeout'],
    [DATABASE_ERROR_CODES.ADMIN_BUSY, 'busy'],
    [DATABASE_ERROR_CODES.UNAVAILABLE, 'unavailable']
  ])('counts code %# as its outcome', (code, outcome) => {
    // Arrange / Act / Assert
    expect(toReadOutcome(new DatabaseException(code), false)).toBe(outcome)
  })

  /** Every other code, `database.not_ready` and `database.admin_read_failed` included, is `error`. */
  it.each([
    [DATABASE_ERROR_CODES.NOT_READY],
    [DATABASE_ERROR_CODES.ADMIN_READ_FAILED],
    [DATABASE_ERROR_CODES.INVALID_QUERY]
  ])('counts code %# as error', (code) => {
    // Arrange / Act / Assert
    expect(toReadOutcome(new DatabaseException(code), false)).toBe('error')
  })

  /** A value that is not a `DatabaseException` is `error`. */
  it('counts a value that is not a DatabaseException as error', () => {
    // Arrange / Act / Assert
    expect(toReadOutcome(new Error('x'), false)).toBe('error')
  })

  /**
   * A caller's own abort.
   *
   * It is `error` even when its reason happens to be a `DatabaseException` with another outcome.
   */
  it('counts a caller abort as error whatever it carries', () => {
    // Arrange
    const reason = new DatabaseException(DATABASE_ERROR_CODES.READ_TIMEOUT)

    // Act / Assert
    expect(toReadOutcome(reason, true)).toBe('error')
  })
})
