/**
 * The outage rule: the classifier type, the question asked of each error link and the translation
 * of an error into `database.unavailable`.
 *
 * Layer: outage. Everything here is engine-neutral: a connection's classifiers and its adapter's
 * `classifyError` decide what an outage is, and this module only walks the error, asks, and builds
 * the exception. An error that is not an outage is never copied, wrapped or re-created: the
 * functions answer `null` and the caller rethrows the original value.
 */
import { DATABASE_OUTAGE_REASONS } from '../../shared'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import { isMemberOf } from '../tally/closed-set'
import { walkCauseChain } from './cause-chain'

import type { DatabaseEngine, DatabaseOutageReason } from '../../shared'
import type { DatabaseEventHook } from '../connection/database-event-hook'
import type { DatabaseExceptionDetails } from '../errors/database-exception-details'
import type { IDatabaseAdapter } from '../interfaces/database-adapter.interface'

/**
 * A classifier for errors the adapter cannot know: an ORM's own error classes, which wrap the
 * driver's and may not keep it on `cause`.
 *
 * @param error - One error value, not its `cause` chain: the core walks the chain.
 * @returns The reason, or `null`/`undefined` when the error is not an outage.
 */
export type DatabaseOutageClassifier = (error: unknown) => DatabaseOutageReason | null | undefined

/** What the rule needs to know about one connection. */
export interface OutageConnection {
  /** The registered name; the only identity of the connection that reaches `details`. */
  readonly name: string
  /** The engine of the connection's adapter. */
  readonly engine: DatabaseEngine
  /** The adapter, asked after the connection's classifiers. */
  readonly adapter: Pick<IDatabaseAdapter, 'classifyError'>
  /** The extra classifiers, asked in order. */
  readonly outageClassifiers: readonly DatabaseOutageClassifier[]
}

/** The function the rule reports an `unavailable` event through. */
export type EmitEvent = DatabaseEventHook['emit']

/** A connection that recognised an error, and why. */
interface Recognition {
  readonly connection: OutageConnection
  readonly reason: DatabaseOutageReason
}

/**
 * Reads the library's own exception out of a value.
 *
 * @param error - Any value, including a Proxy whose `getPrototypeOf` trap throws.
 * @returns The exception, or `undefined` when the value is not one or cannot be told apart.
 */
export function findDatabaseException(error: unknown): DatabaseException | undefined {
  try {
    return error instanceof DatabaseException ? error : undefined
  } catch {
    return undefined
  }
}

/**
 * Asks one question and keeps only an answer that is a member of the closed set of reasons.
 *
 * @param question - Asks a classifier about one link.
 * @returns The reason; `null` when the classifier threw or answered anything else, `undefined`,
 *   `null` and a value outside `DATABASE_OUTAGE_REASONS` included.
 */
function ask(question: () => unknown): DatabaseOutageReason | null {
  try {
    const answer = question()
    return isMemberOf(DATABASE_OUTAGE_REASONS, answer) ? answer : null
  } catch {
    return null
  }
}

/**
 * Finds the reason an error is an outage, if it is one.
 *
 * Each link of the error's `cause` chain is put to the classifiers in order and then to the
 * adapter. A classifier that throws, or answers a value outside `DATABASE_OUTAGE_REASONS`, has
 * answered "no": the reason of a `database.unavailable` exception and of an event is always a
 * member of the closed set. The adapter's `classifyError` is guarded the same way although its
 * contract forbids it to throw.
 *
 * @param error - The error as it was caught.
 * @param classifiers - The connection's extra classifiers.
 * @param adapter - The connection's adapter.
 * @returns The first reason found, outermost link first; `null` when nothing recognised the error.
 */
export function findOutageReason(
  error: unknown,
  classifiers: readonly DatabaseOutageClassifier[],
  adapter: Pick<IDatabaseAdapter, 'classifyError'>
): DatabaseOutageReason | null {
  for (const link of walkCauseChain(error)) {
    for (const classifier of classifiers) {
      const reason = ask(() => classifier(link))
      if (reason !== null) {
        return reason
      }
    }
    const reason = ask(() => adapter.classifyError(link))
    if (reason !== null) {
      return reason
    }
  }
  return null
}

/**
 * Builds the outage exception and announces it.
 *
 * @param reason - Why the database could not be used.
 * @param error - The original value; it travels on `cause` and in the event, never in `details`.
 * @param connection - The connection the error is attributed to, or `undefined` when several
 *   connections recognised it.
 * @param emit - The event hook wrapper.
 * @returns The exception.
 */
function raise(
  reason: DatabaseOutageReason,
  error: unknown,
  connection: Pick<OutageConnection, 'name' | 'engine'> | undefined,
  emit: EmitEvent
): DatabaseException {
  const details =
    connection === undefined
      ? ({ reason } satisfies DatabaseExceptionDetails)
      : ({ connection: connection.name, reason } satisfies DatabaseExceptionDetails)
  const exception = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, details, undefined, {
    cause: error
  })
  emit(
    'unavailable',
    connection === undefined
      ? { reason, error }
      : { connection: connection.name, engine: connection.engine, reason, error }
  )
  return exception
}

/**
 * Builds `database.unavailable` for a reason the caller already knows, and announces it once.
 *
 * It asks no classifier: it is for a caller whose error no adapter recognises, such as the
 * service's own ping deadline.
 *
 * @param reason - A member of `DATABASE_OUTAGE_REASONS`.
 * @param error - The original value, kept on `cause`.
 * @param connection - The connection the outage is attributed to.
 * @param emit - The event hook wrapper.
 * @returns The exception, with `details` `{ connection, reason }`.
 */
export function buildUnavailable(
  reason: DatabaseOutageReason,
  error: unknown,
  connection: Pick<OutageConnection, 'name' | 'engine'>,
  emit: EmitEvent
): DatabaseException {
  return raise(reason, error, connection, emit)
}

/**
 * Applies the rule to one connection without building anything.
 *
 * @param error - The error as it was caught.
 * @param connection - The connection.
 * @returns `true` for a `database.unavailable` exception, or for any other value that a
 *   classifier of the connection or its adapter recognises; `false` for every other
 *   `DatabaseException`. Nothing is emitted.
 */
export function isUnavailableError(error: unknown, connection: OutageConnection): boolean {
  const known = findDatabaseException(error)
  if (known !== undefined) {
    return known.code === DATABASE_ERROR_CODES.UNAVAILABLE
  }
  return findOutageReason(error, connection.outageClassifiers, connection.adapter) !== null
}

/**
 * Turns an error into `database.unavailable` for one connection.
 *
 * @param error - The error as it was caught.
 * @param connection - The connection the error is attributed to.
 * @param emit - The event hook wrapper.
 * @returns The exception itself, by identity, when `error` already is a `database.unavailable`
 *   (nothing is emitted); a new exception, with one `unavailable` event, when a classifier or the
 *   adapter recognises the error; `null` for any other `DatabaseException` and for any error that
 *   nothing recognises.
 */
export function toUnavailableException(
  error: unknown,
  connection: OutageConnection,
  emit: EmitEvent
): DatabaseException | null {
  const known = findDatabaseException(error)
  if (known !== undefined) {
    return known.code === DATABASE_ERROR_CODES.UNAVAILABLE ? known : null
  }
  const reason = findOutageReason(error, connection.outageClassifiers, connection.adapter)
  return reason === null ? null : buildUnavailable(reason, error, connection, emit)
}

/**
 * Turns an error into `database.unavailable` without being told which connection it came from.
 *
 * The rule runs for each connection in declaration order. One recognising connection is named in
 * `details.connection`; with several, the reason is the first one found and the exception, like
 * its event, carries no `connection` and no `engine`: the library does not guess. The function
 * never throws.
 *
 * @param error - The error as it was caught.
 * @param connections - Every registered connection, in declaration order.
 * @param emit - The event hook wrapper.
 * @returns The exception itself, by identity, when `error` already is a `database.unavailable`
 *   (nothing is emitted); a new exception, with one `unavailable` event, when at least one
 *   connection recognises the error; `null` otherwise.
 */
export function translateAcrossConnections(
  error: unknown,
  connections: readonly OutageConnection[],
  emit: EmitEvent
): DatabaseException | null {
  const known = findDatabaseException(error)
  if (known !== undefined) {
    return known.code === DATABASE_ERROR_CODES.UNAVAILABLE ? known : null
  }
  const found: Recognition[] = []
  for (const connection of connections) {
    const reason = findOutageReason(error, connection.outageClassifiers, connection.adapter)
    if (reason !== null) {
      found.push({ connection, reason })
    }
  }
  const [first] = found
  if (first === undefined) {
    return null
  }
  return raise(first.reason, error, found.length === 1 ? first.connection : undefined, emit)
}
