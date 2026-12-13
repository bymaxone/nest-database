/**
 * Unit tests for the PostgreSQL outage classifier.
 *
 * Layer: unit.
 * Goal: every row of the classification table matches, each with a near miss that does not; the
 * excluded codes and anything unrecognised return `null`; only one value is examined, never its
 * `cause`; and no input, however hostile, makes the function throw.
 * Mocks: none. The strings are written out here, independent of the constants under test.
 */
import { DATABASE_OUTAGE_REASONS } from '@bymax-one/nest-database'

import { classifyPostgresError } from './postgres-outage'
import { PostgresPingTimeoutError } from './postgres-ping'

import type { DatabaseOutageReason } from '@bymax-one/nest-database'

/** A row of a table: the exact text and the reason it stands for. */
type Row = readonly [text: string, reason: DatabaseOutageReason]

/** Node's socket codes. */
const SOCKET_CODES: readonly Row[] = [
  ['ECONNREFUSED', 'unreachable'],
  ['EHOSTUNREACH', 'unreachable'],
  ['ENETUNREACH', 'unreachable'],
  ['ENOTFOUND', 'unreachable'],
  ['EAI_AGAIN', 'unreachable'],
  ['ETIMEDOUT', 'timeout'],
  ['ECONNRESET', 'connection_lost'],
  ['EPIPE', 'connection_lost']
]

/** PostgreSQL's SQLSTATE codes. */
const SQLSTATE_CODES: readonly Row[] = [
  ['08000', 'connection_lost'],
  ['08001', 'connection_lost'],
  ['08003', 'connection_lost'],
  ['08004', 'connection_lost'],
  ['08006', 'connection_lost'],
  ['08007', 'connection_lost'],
  ['08P01', 'connection_lost'],
  ['57P01', 'server_unavailable'],
  ['57P02', 'server_unavailable'],
  ['57P03', 'server_unavailable'],
  ['53300', 'too_many_connections'],
  ['25006', 'read_only']
]

/** The driver's messages. */
const MESSAGES: readonly Row[] = [
  ['Connection terminated due to connection timeout', 'timeout'],
  ['timeout expired', 'timeout'],
  ['timeout exceeded when trying to connect', 'pool_exhausted'],
  ['Connection terminated unexpectedly', 'connection_lost'],
  ['Connection terminated', 'connection_lost'],
  ['Client has encountered a connection error and is not queryable', 'connection_lost'],
  ['Cannot use a pool after calling end on the pool', 'closed'],
  ['Client was closed and is not queryable', 'closed']
]

/** The codes the specification names as deliberately not classified. */
const EXCLUDED_CODES: readonly (readonly [code: string, meaning: string])[] = [
  ['57014', 'query_canceled'],
  ['28000', 'invalid_authorization_specification'],
  ['28P01', 'invalid_password'],
  ['3D000', 'invalid_catalog_name'],
  ['42501', 'insufficient_privilege'],
  ['53100', 'disk_full'],
  ['53200', 'out_of_memory']
]

/**
 * Builds the strings that look like a code but are not it: another case, an extra character on
 * either side, one character changed and a trailing blank.
 *
 * @param code - A code of the table.
 * @returns The near misses, none of which is a code of any table.
 */
function nearMissCodes(code: string): string[] {
  return [
    code.toLowerCase() === code ? `${code}_` : code.toLowerCase(),
    `${code}X`,
    `X${code}`,
    `${code.slice(0, -1)}Z`,
    `${code} `
  ]
}

/**
 * Builds the strings that contain a message without being it: a suffix, a prefix, another case, a
 * missing first character, padding, and the text quoted inside a sentence.
 *
 * @param message - A message of the table.
 * @returns The near misses, none of which is a message of the table.
 */
function nearMissMessages(message: string): string[] {
  return [
    `${message}.`,
    `${message} (retry)`,
    `Error: ${message}`,
    message.toUpperCase(),
    message.slice(1),
    ` ${message} `,
    `the driver said "${message}" and then stopped`
  ]
}

/**
 * Builds an error carrying a code and a message.
 *
 * @param fields - The `code` and `message` the error carries.
 * @returns The error.
 */
function errorWith(fields: { code?: unknown; message?: string }): Error {
  return Object.assign(
    new Error(fields.message ?? ''),
    fields.code === undefined ? {} : { code: fields.code }
  )
}

describe('classifyPostgresError', () => {
  describe('socket codes', () => {
    /** Each socket code maps to its reason. */
    it.each(SOCKET_CODES)('classifies the code %s as %s', (code, reason) => {
      // Arrange
      const error = errorWith({ code, message: 'connect failed' })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBe(reason)
    })

    /** A code that differs in any way is not a socket code. */
    it.each(
      SOCKET_CODES.flatMap(([code]) => nearMissCodes(code).map((miss) => [code, miss] as const))
    )('does not classify the near miss of %s: %j', (_code, miss) => {
      // Arrange
      const error = errorWith({ code: miss, message: 'connect failed' })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBeNull()
    })
  })

  describe('SQLSTATE codes', () => {
    /** Each SQLSTATE code of the table maps to its reason. */
    it.each(SQLSTATE_CODES)('classifies the code %s as %s', (code, reason) => {
      // Arrange
      const error = errorWith({ code, message: 'server said no' })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBe(reason)
    })

    /** A code that differs in any way is not a SQLSTATE code of the table. */
    it.each(
      SQLSTATE_CODES.flatMap(([code]) => nearMissCodes(code).map((miss) => [code, miss] as const))
    )('does not classify the near miss of %s: %j', (_code, miss) => {
      // Arrange
      const error = errorWith({ code: miss, message: 'server said no' })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBeNull()
    })

    /** A class `08` code that is not listed is not classified. */
    it.each(['08002', '08005', '08P02', '08'])(
      'does not classify the unlisted class 08 code %s',
      (code) => {
        // Arrange
        const error = errorWith({ code, message: 'server said no' })

        // Act
        const result = classifyPostgresError(error)

        // Assert
        expect(result).toBeNull()
      }
    )

    /** A code given as a number is not a code: the tables hold strings. */
    it.each([8006, 53300, 25006, 57_014])('does not classify the numeric code %d', (code) => {
      // Arrange
      const error = errorWith({ code, message: 'server said no' })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBeNull()
    })

    /** The codes the specification leaves out return `null`, with the messages they usually carry. */
    it.each(EXCLUDED_CODES)('returns null for the excluded code %s (%s)', (code) => {
      // Arrange
      const error = errorWith({ code, message: 'canceling statement due to statement timeout' })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBeNull()
    })

    /** An unknown code, of either family, is not classified. */
    it.each(['XX000', 'ECONNABORTED', 'EACCES', '23505', '42P01', '40001'])(
      'returns null for the unrecognised code %s',
      (code) => {
        // Arrange
        const error = errorWith({ code, message: 'something else' })

        // Act
        const result = classifyPostgresError(error)

        // Assert
        expect(result).toBeNull()
      }
    )
  })

  describe('messages', () => {
    /** Each driver message maps to its reason, with no code on the error. */
    it.each(MESSAGES)('classifies the message "%s" as %s', (message, reason) => {
      // Arrange
      const error = errorWith({ message })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBe(reason)
    })

    /**
     * A message is matched by equality, never by substring.
     *
     * A suffix, a prefix, another case, a missing first character, padding and a sentence that
     * quotes the message are all other errors.
     */
    it.each(
      MESSAGES.flatMap(([message]) =>
        nearMissMessages(message).map((miss) => [message, miss] as const)
      )
    )('does not classify the near miss of "%s": %j', (_message, miss) => {
      // Arrange
      const error = errorWith({ message: miss })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBeNull()
    })

    /** A bare object that carries only a message is classified, so no error class is required. */
    it('classifies a plain object that carries a message', () => {
      // Arrange
      const error = { message: 'Connection terminated unexpectedly' }

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBe('connection_lost')
    })

    /** A message that is not a string is not looked up. */
    it.each([
      42,
      null,
      undefined,
      ['Connection terminated'],
      { toString: (): string => 'Connection terminated' }
    ])('does not classify a message of %p', (message) => {
      // Arrange
      const error = { message }

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBeNull()
    })
  })

  describe('the ping timeout', () => {
    /** The adapter's own ping timeout is a timeout, by class and not by text. */
    it('classifies the adapter ping timeout as timeout', () => {
      // Scenario: the ping rejects with its own error; §5.3 promises `database.unavailable`.
      expect(classifyPostgresError(new PostgresPingTimeoutError())).toBe('timeout')
    })

    /** An error that merely carries the same message is not the ping timeout. */
    it('does not classify an error that only quotes the message', () => {
      // Scenario: the match is by class; text copied into another error is an application error.
      const lookalike = new Error(new PostgresPingTimeoutError().message)

      expect(classifyPostgresError(lookalike)).toBeNull()
    })

    /** A Proxy whose prototype lookup throws cannot make the class check throw. */
    it('returns null for a Proxy whose prototype trap throws', () => {
      // Scenario: `instanceof` asks the prototype; a hostile trap must not escape the classifier.
      const proxy = new Proxy(
        {},
        {
          getPrototypeOf: (): never => {
            throw new Error('trap')
          }
        }
      )

      expect(classifyPostgresError(proxy)).toBeNull()
    })
  })

  describe('precedence', () => {
    /** The code is consulted before the message. */
    it('prefers the code over the message', () => {
      // Arrange
      const error = errorWith({ code: 'ETIMEDOUT', message: 'Connection terminated unexpectedly' })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBe('timeout')
    })

    /** An excluded code does not stop the message from being read: the message decides. */
    it('classifies by the message when the code is not recognised', () => {
      // Arrange
      const error = errorWith({ code: '57014', message: 'Connection terminated' })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBe('connection_lost')
    })

    /** Every reason a result can take is a member of the closed set, and every member is produced. */
    it('produces only members of the closed set and every one of them', () => {
      // Arrange
      const reasons = [...SOCKET_CODES, ...SQLSTATE_CODES, ...MESSAGES].map(([, reason]) => reason)

      // Act
      const produced = new Set(reasons)

      // Assert
      expect([...produced].sort()).toStrictEqual([...DATABASE_OUTAGE_REASONS].sort())
    })
  })

  describe('one value only', () => {
    /** A classifiable `cause` is not followed: walking it is the core's job. */
    it('does not look at the cause', () => {
      // Arrange
      const cause = errorWith({ code: 'ECONNRESET', message: 'read ECONNRESET' })
      const error = new Error('query failed', { cause })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBeNull()
    })

    /** The same error classifies the same way each time. */
    it('is a pure function of the value', () => {
      // Arrange
      const error = errorWith({ code: '53300', message: 'sorry, too many clients already' })

      // Act
      const first = classifyPostgresError(error)
      const second = classifyPostgresError(error)

      // Assert
      expect(first).toBe('too_many_connections')
      expect(second).toBe(first)
    })
  })

  describe('hostile input', () => {
    /** Values that are not objects are never an outage. */
    it.each([
      ['null', null],
      ['undefined', undefined],
      ['a number', 42],
      ['a bare code string', 'ECONNRESET'],
      ['a bare message string', 'Connection terminated unexpectedly'],
      ['a boolean', true],
      ['a symbol', Symbol('ECONNRESET')],
      ['a bigint', 8006n],
      ['a function', Object.assign(() => undefined, { code: 'ECONNRESET' })]
    ])('returns null for %s', (_label, value) => {
      // Arrange / Act
      const result = classifyPostgresError(value)

      // Assert
      expect(result).toBeNull()
    })

    /** A frozen object is read, not modified. */
    it('classifies a frozen object', () => {
      // Arrange
      const error = Object.freeze({ code: 'EPIPE', message: 'write EPIPE' })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBe('connection_lost')
    })

    /** An object with no prototype is read like any other. */
    it('classifies an object with no prototype', () => {
      // Arrange
      const error = Object.assign(Object.create(null) as object, { code: 'ENOTFOUND' })

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBe('unreachable')
    })

    /** A code or a message inherited from the prototype is read. */
    it('reads an inherited code', () => {
      // Arrange
      const error = Object.create({ code: 'ECONNREFUSED' }) as object

      // Act
      const result = classifyPostgresError(error)

      // Assert
      expect(result).toBe('unreachable')
    })

    /** A `Proxy` whose `get` trap throws is not an outage and does not throw. */
    it('returns null for a Proxy whose get trap throws', () => {
      // Arrange
      const error = new Proxy(
        { code: 'ECONNRESET' },
        {
          get: (): never => {
            throw new Error('trap')
          }
        }
      )

      // Act
      const classify = (): unknown => classifyPostgresError(error)

      // Assert
      expect(classify).not.toThrow()
      expect(classify()).toBeNull()
    })

    /** A revoked `Proxy` throws on every access and is not an outage. */
    it('returns null for a revoked Proxy', () => {
      // Arrange
      const { proxy, revoke } = Proxy.revocable({ code: 'ECONNRESET' }, {})
      revoke()

      // Act
      const result = classifyPostgresError(proxy)

      // Assert
      expect(result).toBeNull()
    })

    /** A getter that throws, on `code` or on `message`, yields `null`. */
    it.each(['code', 'message'])('returns null for an object whose %s getter throws', (member) => {
      // Arrange
      const error = Object.defineProperty(
        { code: 'ECONNRESET', message: 'Connection terminated' },
        member,
        {
          get: (): never => {
            throw new Error('getter')
          },
          enumerable: true
        }
      )

      // Act
      const classify = (): unknown => classifyPostgresError(error)

      // Assert
      expect(classify).not.toThrow()
      expect(classify()).toBeNull()
    })
  })
})
