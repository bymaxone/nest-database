/**
 * Unit tests for the outage rule.
 *
 * Layer: unit.
 * Goal: each step of the rule on each side; the order of the questions; the exact exception; the
 * attribution across connections; the number and the payload of the `unavailable` events.
 * Mocks: plain stubs and the fake adapter; no timer.
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { DATABASE_OUTAGE_REASONS } from '../../shared'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import { MAX_CAUSE_CHAIN_LINKS } from './cause-chain'
import {
  buildUnavailable,
  findDatabaseException,
  findOutageReason,
  isUnavailableError,
  toUnavailableException,
  translateAcrossConnections
} from './classify'

import type { DatabaseOutageReason } from '../../shared'
import type { DatabaseOutageClassifier, EmitEvent, OutageConnection } from './classify'

/** One event the rule emitted. */
type Emitted = readonly [string, Readonly<Record<string, unknown>>]

/** An emitter that records, with the recording. */
interface Recorder {
  readonly emit: EmitEvent
  readonly emitted: Emitted[]
}

/**
 * Builds an emitter that records what it is given.
 *
 * @returns The emitter and its recording.
 */
function record(): Recorder {
  const emitted: Emitted[] = []
  return {
    emitted,
    emit: (event, data): void => {
      emitted.push([event, data])
    }
  }
}

/**
 * Builds the connection the rule asks.
 *
 * @param name - The registered name.
 * @param recognises - What the adapter's `classifyError` answers for an error.
 * @param outageClassifiers - The connection's extra classifiers.
 * @param engine - The engine the adapter reports.
 * @returns The connection.
 */
function connectionOf(
  name: string,
  recognises: (error: unknown) => unknown = () => null,
  outageClassifiers: readonly DatabaseOutageClassifier[] = [],
  engine = 'fake'
): OutageConnection {
  return {
    name,
    engine,
    adapter: { classifyError: recognises as OutageConnection['adapter']['classifyError'] },
    outageClassifiers
  }
}

/**
 * Builds a classifier that always gives the same answer, whatever it is.
 *
 * @param answer - What the classifier answers; a test may give a value outside the closed set.
 * @returns The classifier.
 */
function answering(answer: unknown): DatabaseOutageClassifier {
  return () => answer as DatabaseOutageReason | null
}

/**
 * Builds an adapter stub whose `classifyError` always gives the same answer.
 *
 * @param answer - What `classifyError` answers.
 * @returns The adapter stub.
 */
function adapterAnswering(answer: unknown): OutageConnection['adapter'] {
  return { classifyError: answering(answer) as OutageConnection['adapter']['classifyError'] }
}

/**
 * Builds an adapter stub that recognises one error.
 *
 * @param target - The error that is an outage.
 * @param reason - The reason it answers for it.
 * @returns The adapter stub.
 */
function adapterRecognising(
  target: unknown,
  reason: DatabaseOutageReason
): OutageConnection['adapter'] {
  return { classifyError: (error) => (error === target ? reason : null) }
}

/**
 * Chains errors, each the `cause` of the one before it.
 *
 * @param length - How many errors.
 * @returns The errors, outermost first.
 */
function chainOf(length: number): Error[] {
  const errors = Array.from({ length }, (_, index) => new Error(`link ${String(index)}`))
  errors.forEach((error, index) => {
    const next = errors[index + 1]
    if (next !== undefined) {
      Object.defineProperty(error, 'cause', { value: next })
    }
  })
  return errors
}

describe('findOutageReason', () => {
  /** The adapter alone: the reason it answers is the reason found. */
  it('returns the reason the adapter answers', () => {
    // Arrange
    const error = new Error('boom')

    // Act
    const reason = findOutageReason(error, [], { classifyError: () => 'unreachable' })

    // Assert
    expect(reason).toBe('unreachable')
  })

  /** Nothing recognises the error: `null`. */
  it('returns null when nothing recognises the error', () => {
    // Arrange / Act
    const reason = findOutageReason(new Error('boom'), [answering(null)], adapterAnswering(null))

    // Assert
    expect(reason).toBeNull()
  })

  /** The connection's classifiers are asked before the adapter, and the first answer wins. */
  it('asks the classifiers in order before the adapter', () => {
    // Arrange
    const asked: string[] = []
    const classifiers: DatabaseOutageClassifier[] = [
      (): undefined => {
        asked.push('first')
        return undefined
      },
      (): DatabaseOutageReason => {
        asked.push('second')
        return 'timeout'
      },
      (): DatabaseOutageReason => {
        asked.push('third')
        return 'closed'
      }
    ]
    const adapter = {
      classifyError: (): DatabaseOutageReason | null => {
        asked.push('adapter')
        return 'read_only'
      }
    }

    // Act
    const reason = findOutageReason(new Error('x'), classifiers, adapter)

    // Assert
    expect(reason).toBe('timeout')
    expect(asked).toStrictEqual(['first', 'second'])
  })

  /** The adapter answers when no classifier does. */
  it('falls through to the adapter when the classifiers answer no', () => {
    // Arrange
    const asked: string[] = []
    const adapter = {
      classifyError: (): DatabaseOutageReason | null => {
        asked.push('adapter')
        return 'closed'
      }
    }

    // Act
    const reason = findOutageReason(new Error('x'), [answering(null)], adapter)

    // Assert
    expect(reason).toBe('closed')
    expect(asked).toStrictEqual(['adapter'])
  })

  /** A classifier that throws has answered "no": the next one is asked. */
  it('treats a throwing classifier as no', () => {
    // Arrange
    const classifiers: DatabaseOutageClassifier[] = [
      (): never => {
        throw new Error('classifier bug')
      },
      answering('connection_lost')
    ]

    // Act
    const reason = findOutageReason(new Error('x'), classifiers, { classifyError: () => null })

    // Assert
    expect(reason).toBe('connection_lost')
  })

  /** The adapter's `classifyError` is guarded although its contract forbids a throw. */
  it('treats a throwing adapter as no', () => {
    // Arrange
    const adapter = {
      classifyError: (): never => {
        throw new Error('adapter bug')
      }
    }

    // Act
    const reason = findOutageReason(new Error('x'), [], adapter)

    // Assert
    expect(reason).toBeNull()
  })

  /**
   * An answer outside the closed set (reading R4-a).
   *
   * A string that is not a reason, `undefined`, `null`, a number and an object each answer "no",
   * for a classifier and for the adapter alike, so the next question is asked.
   */
  it.each([['nope'], [undefined], [null], [7], [{ reason: 'timeout' }], ['TIMEOUT'], ['']])(
    'treats the answer %p outside the closed set as no',
    (answer: unknown) => {
      // Arrange
      const fromClassifier = findOutageReason(new Error('x'), [answering(answer)], {
        classifyError: () => 'closed'
      })
      const fromAdapter = findOutageReason(new Error('x'), [], {
        classifyError: () => answer as null
      })

      // Act / Assert
      expect(fromClassifier).toBe('closed')
      expect(fromAdapter).toBeNull()
    }
  )

  /** Every member of the closed set is accepted. */
  it.each(DATABASE_OUTAGE_REASONS.map((reason) => [reason]))(
    'accepts the reason %s',
    (reason: string) => {
      // Arrange / Act
      const found = findOutageReason(new Error('x'), [answering(reason)], {
        classifyError: () => null
      })

      // Assert
      expect(found).toBe(reason)
    }
  )

  /** A reason carried only by a deeper link is found, and the questions get each link by identity. */
  it('asks about each link of the cause chain, outermost first', () => {
    // Arrange
    const errors = chainOf(3)
    const links: unknown[] = []
    const classifier: DatabaseOutageClassifier = (link) => {
      links.push(link)
      return link === errors[2] ? 'unreachable' : null
    }

    // Act
    const reason = findOutageReason(errors[0], [classifier], { classifyError: () => null })

    // Assert
    expect(reason).toBe('unreachable')
    expect(links).toHaveLength(3)
    errors.forEach((error, index) => {
      expect(links[index]).toBe(error)
    })
  })

  /** For one link, the classifiers and the adapter are asked before the next link. */
  it('asks the classifiers and the adapter about a link before the next link', () => {
    // Arrange
    const errors = chainOf(2)
    const asked: string[] = []
    const label = (link: unknown): string => (link === errors[0] ? 'outer' : 'inner')
    const classifier: DatabaseOutageClassifier = (link) => {
      asked.push(`classifier:${label(link)}`)
      return null
    }
    const adapter = {
      classifyError: (link: unknown): null => {
        asked.push(`adapter:${label(link)}`)
        return null
      }
    }

    // Act
    findOutageReason(errors[0], [classifier], adapter)

    // Assert
    expect(asked).toStrictEqual([
      'classifier:outer',
      'adapter:outer',
      'classifier:inner',
      'adapter:inner'
    ])
  })

  /** The 8th link is asked; the 9th is not. */
  it('finds a reason on the 8th link and not on the 9th', () => {
    // Arrange
    const errors = chainOf(MAX_CAUSE_CHAIN_LINKS + 1)

    // Act
    const on8th = findOutageReason(errors[0], [], adapterRecognising(errors[7], 'timeout'))
    const on9th = findOutageReason(errors[0], [], adapterRecognising(errors[8], 'timeout'))

    // Assert
    expect(on8th).toBe('timeout')
    expect(on9th).toBeNull()
  })

  /** A cycle terminates and the reason on it is still found. */
  it('terminates on a cycle', () => {
    // Arrange
    const first: { cause?: unknown } = {}
    const second = { cause: first }
    first.cause = second
    const asked: unknown[] = []

    // Act
    const reason = findOutageReason(first, [], {
      classifyError: (link) => {
        asked.push(link)
        return null
      }
    })

    // Assert
    expect(reason).toBeNull()
    expect(asked).toStrictEqual([first, second])
  })

  /** A primitive is asked about like any other value. */
  it('asks about a primitive error', () => {
    // Arrange / Act
    const reason = findOutageReason('ECONNREFUSED', [], {
      classifyError: (error) => (error === 'ECONNREFUSED' ? 'unreachable' : null)
    })

    // Assert
    expect(reason).toBe('unreachable')
  })
})

describe('findDatabaseException', () => {
  /** A library exception is found by identity. */
  it('returns a DatabaseException as it is', () => {
    // Arrange
    const exception = new DatabaseException(DATABASE_ERROR_CODES.NOT_READY)

    // Act / Assert
    expect(findDatabaseException(exception)).toBe(exception)
  })

  /** Anything else is not one. */
  it.each([[new Error('x')], [{ code: 'database.unavailable' }], ['text'], [null], [undefined]])(
    'returns undefined for %p',
    (value: unknown) => {
      // Arrange / Act / Assert
      expect(findDatabaseException(value)).toBeUndefined()
    }
  )

  /** A Proxy whose prototype trap throws cannot be told apart: it is not one. */
  it('returns undefined for a Proxy whose getPrototypeOf trap throws', () => {
    // Arrange
    const hostile = new Proxy(
      {},
      {
        getPrototypeOf: (): never => {
          throw new Error('trap')
        }
      }
    )

    // Act / Assert
    expect(findDatabaseException(hostile)).toBeUndefined()
  })
})

describe('toUnavailableException', () => {
  /** Step 1: an unavailable exception comes back by identity and emits nothing. */
  it('returns an unavailable exception by identity and emits nothing', () => {
    // Arrange
    const { emit, emitted } = record()
    const existing = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, {
      connection: 'other',
      reason: 'closed'
    })

    // Act
    const result = toUnavailableException(
      existing,
      connectionOf('main', () => 'timeout'),
      emit
    )

    // Assert
    expect(result).toBe(existing)
    expect(emitted).toStrictEqual([])
  })

  /** Step 1: any other library exception yields `null`, even when a classifier would say yes. */
  it('returns null for another DatabaseException without asking anyone', () => {
    // Arrange
    const { emit, emitted } = record()
    const asked: unknown[] = []
    const connection = connectionOf(
      'main',
      (error) => {
        asked.push(error)
        return 'timeout'
      },
      [
        (error): DatabaseOutageReason => {
          asked.push(error)
          return 'timeout'
        }
      ]
    )

    // Act
    const result = toUnavailableException(
      new DatabaseException(DATABASE_ERROR_CODES.NOT_READY),
      connection,
      emit
    )

    // Assert
    expect(result).toBeNull()
    expect(asked).toStrictEqual([])
    expect(emitted).toStrictEqual([])
  })

  /** An error nothing recognises: `null`, nothing emitted. */
  it('returns null and emits nothing when nothing recognises the error', () => {
    // Arrange
    const { emit, emitted } = record()

    // Act
    const result = toUnavailableException(new Error('syntax error'), connectionOf('main'), emit)

    // Assert
    expect(result).toBeNull()
    expect(emitted).toStrictEqual([])
  })

  /**
   * The exception built for a recognised error.
   *
   * Code, status 503, `details` of exactly `connection` and `reason`, and the original value on
   * `cause` by identity; the message carries nothing of the original.
   */
  it('builds database.unavailable with the connection, the reason and the cause', () => {
    // Arrange
    const { emit } = record()
    const original = new Error('connect ECONNREFUSED 10.1.2.3:5432')

    // Act
    const result = toUnavailableException(
      original,
      connectionOf('main', () => 'unreachable'),
      emit
    )

    // Assert
    expect(result).toBeInstanceOf(DatabaseException)
    expect(result?.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect(result?.details).toStrictEqual({ connection: 'main', reason: 'unreachable' })
    expect(result?.getStatus()).toBe(503)
    expect(result?.cause).toBe(original)
    expect(JSON.stringify(result?.getResponse())).not.toContain('10.1.2.3')
  })

  /** The reason comes from a deeper link; `cause` is still the value the caller passed. */
  it('keeps the outermost value on cause when a deeper link is recognised', () => {
    // Arrange
    const { emit } = record()
    const errors = chainOf(3)

    // Act
    const result = toUnavailableException(
      errors[0],
      connectionOf('main', (link) => (link === errors[2] ? 'timeout' : null)),
      emit
    )

    // Assert
    expect(result?.details).toStrictEqual({ connection: 'main', reason: 'timeout' })
    expect(result?.cause).toBe(errors[0])
  })

  /** Exactly one event, with the keys of the specification. */
  it('emits one unavailable event with connection, engine, reason and error', () => {
    // Arrange
    const { emit, emitted } = record()
    const original = new Error('boom')

    // Act
    toUnavailableException(
      original,
      connectionOf('main', () => 'pool_exhausted', [], 'postgres'),
      emit
    )

    // Assert
    expect(emitted).toHaveLength(1)
    expect(emitted[0]?.[0]).toBe('unavailable')
    expect(emitted[0]?.[1]).toStrictEqual({
      connection: 'main',
      engine: 'postgres',
      reason: 'pool_exhausted',
      error: original
    })
    expect(emitted[0]?.[1].error).toBe(original)
  })

  /** A classifier of the connection decides before the adapter. */
  it('prefers the connection classifier to the adapter', () => {
    // Arrange
    const { emit } = record()

    // Act
    const result = toUnavailableException(
      new Error('orm'),
      connectionOf('main', () => 'closed', [answering('read_only')]),
      emit
    )

    // Assert
    expect(result?.details).toStrictEqual({ connection: 'main', reason: 'read_only' })
  })

  /** A classifier answering outside the closed set never reaches `details` or the event. */
  it('builds nothing from an answer outside the closed set', () => {
    // Arrange
    const { emit, emitted } = record()

    // Act
    const result = toUnavailableException(
      new Error('x'),
      connectionOf('main', () => 'nope', [answering('also-nope')]),
      emit
    )

    // Assert
    expect(result).toBeNull()
    expect(emitted).toStrictEqual([])
  })

  /** A hostile Proxy as the error: no throw, not an exception, classified like any value. */
  it('does not throw for a Proxy whose every trap throws', () => {
    // Arrange
    const { emit } = record()
    const refuse = (): never => {
      throw new Error('trap')
    }
    const hostile = new Proxy({}, { get: refuse, getPrototypeOf: refuse, has: refuse })

    // Act
    const result = toUnavailableException(
      hostile,
      connectionOf('main', () => 'closed'),
      emit
    )

    // Assert
    expect(result?.cause).toBe(hostile)
    expect(result?.details).toStrictEqual({ connection: 'main', reason: 'closed' })
  })

  /** Works with the fake adapter's own classifier. */
  it('classifies through the fake adapter', () => {
    // Arrange
    const { emit } = record()
    const original = new Error('scripted outage')
    const adapter = createFakeAdapter({
      classifyError: (error) => (error === original ? 'server_unavailable' : null)
    })

    // Act
    const result = toUnavailableException(
      original,
      { name: 'main', engine: adapter.engine, adapter, outageClassifiers: [] },
      emit
    )

    // Assert
    expect(result?.details).toStrictEqual({ connection: 'main', reason: 'server_unavailable' })
  })
})

describe('buildUnavailable', () => {
  /** The caller knows the reason: no classifier is asked and one event is emitted. */
  it('builds the exception for a known reason, asks no one and emits once', () => {
    // Arrange
    const { emit, emitted } = record()
    const deadline = new DOMException('The operation timed out', 'TimeoutError')

    // Act
    const result = buildUnavailable('timeout', deadline, { name: 'main', engine: 'fake' }, emit)

    // Assert
    expect(result.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect(result.details).toStrictEqual({ connection: 'main', reason: 'timeout' })
    expect(result.cause).toBe(deadline)
    expect(emitted).toStrictEqual([
      ['unavailable', { connection: 'main', engine: 'fake', reason: 'timeout', error: deadline }]
    ])
  })
})

describe('isUnavailableError', () => {
  /** An unavailable exception is one. */
  it('is true for a database.unavailable exception', () => {
    // Arrange
    const exception = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE)

    // Act / Assert
    expect(isUnavailableError(exception, connectionOf('main'))).toBe(true)
  })

  /** Another library exception is not, whatever the classifiers say. */
  it('is false for another DatabaseException', () => {
    // Arrange
    const exception = new DatabaseException(DATABASE_ERROR_CODES.NOT_READY)

    // Act / Assert
    expect(
      isUnavailableError(
        exception,
        connectionOf('main', () => 'closed')
      )
    ).toBe(false)
  })

  /** A recognised error is one; an unrecognised one is not. */
  it('is true for a recognised error and false for any other', () => {
    // Arrange
    const known = new Error('known')
    const connection = connectionOf('main', (error) => (error === known ? 'timeout' : null))

    // Act / Assert
    expect(isUnavailableError(known, connection)).toBe(true)
    expect(isUnavailableError(new Error('other'), connection)).toBe(false)
  })

  /** It decides without building: a classifier is asked, no event can exist. */
  it('uses the connection classifiers', () => {
    // Arrange
    const connection = connectionOf('main', () => null, [answering('closed')])

    // Act / Assert
    expect(isUnavailableError(new Error('x'), connection)).toBe(true)
  })
})

describe('translateAcrossConnections', () => {
  /** Step 1: an unavailable exception comes back by identity, silently. */
  it('returns an unavailable exception by identity and emits nothing', () => {
    // Arrange
    const { emit, emitted } = record()
    const existing = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE)

    // Act
    const result = translateAcrossConnections(existing, [connectionOf('a', () => 'timeout')], emit)

    // Assert
    expect(result).toBe(existing)
    expect(emitted).toStrictEqual([])
  })

  /** Step 1: another library exception yields `null`. */
  it('returns null for another DatabaseException', () => {
    // Arrange
    const { emit, emitted } = record()

    // Act
    const result = translateAcrossConnections(
      new DatabaseException(DATABASE_ERROR_CODES.INVALID_QUERY),
      [connectionOf('a', () => 'timeout')],
      emit
    )

    // Assert
    expect(result).toBeNull()
    expect(emitted).toStrictEqual([])
  })

  /** Zero recognising connections: `null` and silence. */
  it('returns null and emits nothing when no connection recognises the error', () => {
    // Arrange
    const { emit, emitted } = record()

    // Act
    const result = translateAcrossConnections(
      new Error('x'),
      [connectionOf('a'), connectionOf('b')],
      emit
    )

    // Assert
    expect(result).toBeNull()
    expect(emitted).toStrictEqual([])
  })

  /** No connection at all: `null`. */
  it('returns null for an empty list of connections', () => {
    // Arrange
    const { emit } = record()

    // Act / Assert
    expect(translateAcrossConnections(new Error('x'), [], emit)).toBeNull()
  })

  /** One recognising connection: the exception and the event name it. */
  it('names the connection when exactly one recognises the error', () => {
    // Arrange
    const { emit, emitted } = record()
    const original = new Error('x')

    // Act
    const result = translateAcrossConnections(
      original,
      [
        connectionOf('a'),
        connectionOf('b', () => 'connection_lost', [], 'mysql'),
        connectionOf('c')
      ],
      emit
    )

    // Assert
    expect(result?.details).toStrictEqual({ connection: 'b', reason: 'connection_lost' })
    expect(result?.cause).toBe(original)
    expect(emitted).toStrictEqual([
      [
        'unavailable',
        { connection: 'b', engine: 'mysql', reason: 'connection_lost', error: original }
      ]
    ])
  })

  /**
   * Two recognising connections.
   *
   * The reason is the first found in declaration order; `details` holds the reason only; the event
   * carries `reason` and `error` and neither `connection` nor `engine`.
   */
  it('omits the connection and the engine when several recognise the error', () => {
    // Arrange
    const { emit, emitted } = record()
    const original = new Error('x')

    // Act
    const result = translateAcrossConnections(
      original,
      [
        connectionOf('a', () => 'timeout'),
        connectionOf('b'),
        connectionOf('c', () => 'unreachable')
      ],
      emit
    )

    // Assert
    expect(result?.details).toStrictEqual({ reason: 'timeout' })
    expect(result?.cause).toBe(original)
    expect(emitted).toHaveLength(1)
    expect(emitted[0]?.[1]).toStrictEqual({ reason: 'timeout', error: original })
    expect(Object.keys(emitted[0]?.[1] ?? {})).not.toContain('connection')
    expect(Object.keys(emitted[0]?.[1] ?? {})).not.toContain('engine')
  })

  /** A connection's own classifier counts like its adapter. */
  it('counts a connection recognised by its classifier', () => {
    // Arrange
    const { emit } = record()

    // Act
    const result = translateAcrossConnections(
      new Error('x'),
      [connectionOf('a'), connectionOf('b', () => null, [answering('read_only')])],
      emit
    )

    // Assert
    expect(result?.details).toStrictEqual({ connection: 'b', reason: 'read_only' })
  })

  /** A throwing classifier on one connection never stops the others. */
  it('never throws when a classifier throws', () => {
    // Arrange
    const { emit } = record()
    const throwing: DatabaseOutageClassifier = () => {
      throw new Error('bug')
    }

    // Act
    const result = translateAcrossConnections(
      new Error('x'),
      [connectionOf('a', () => null, [throwing]), connectionOf('b', () => 'closed')],
      emit
    )

    // Assert
    expect(result?.details).toStrictEqual({ connection: 'b', reason: 'closed' })
  })
})
