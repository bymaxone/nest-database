/**
 * Unit tests for `DatabaseOutageInterceptor`.
 *
 * Layer: unit.
 * Goal: every row of the table of the specification that concerns the class: a `DatabaseException`
 * and any other `HttpException` pass through by identity without `translateOutage` being called; an
 * outage becomes `database.unavailable` with the original on `cause`, naming the connection only
 * when one recognised it; anything else passes through by identity; a stream that errors and a
 * handler that throws are treated alike; a successful stream is unchanged; one `unavailable` event
 * per translation.
 * Mocks: fake adapters through `BymaxDatabaseModule.forRoot`, a stub `CallHandler` and a spy on
 * `translateOutage`; no socket.
 */
import 'reflect-metadata'

import { HttpException, HttpStatus, NotFoundException } from '@nestjs/common'
import { lastValueFrom, of, throwError, toArray } from 'rxjs'

import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  ScriptedOutageError,
  buildOutageRig,
  recognisingAdapter,
  unavailableEvents
} from '../../../test/support/outage-helpers'
import { DATABASE_OUTAGE_REASONS } from '../../shared'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import { DatabaseOutageInterceptor } from './database-outage.interceptor'

import type { OutageRig } from '../../../test/support/outage-helpers'
import type { CallHandler, ExecutionContext } from '@nestjs/common'
import type { Observable } from 'rxjs'

/** The ways the handler can fail, which the interceptor must treat alike. */
type FailureMode = 'stream' | 'synchronous'

/** The failure modes, one `it` each through `it.each`. */
const FAILURE_MODES: readonly FailureMode[] = ['stream', 'synchronous']

/**
 * Builds an execution context that fails the test when it is read.
 *
 * @returns A context whose every property access throws.
 */
function untouchedContext(): ExecutionContext {
  return new Proxy({} as ExecutionContext, {
    get: (_target, property): never => {
      throw new Error(`the context was read: ${String(property)}`)
    }
  })
}

/**
 * Builds a handler that fails with a value.
 *
 * @param mode - `stream` returns an `Observable` that errors; `synchronous` throws inside `handle`.
 * @param error - What the handler fails with.
 * @returns The handler.
 */
function failingHandler(mode: FailureMode, error: unknown): CallHandler {
  return {
    handle: (): Observable<unknown> => {
      if (mode === 'synchronous') {
        throw error
      }
      return throwError(() => error)
    }
  }
}

/**
 * Runs the interceptor and returns what its stream ended with.
 *
 * @param interceptor - The interceptor under test.
 * @param next - The handler.
 * @returns The error the stream failed with; the test fails when the stream completed.
 */
async function failureOf(
  interceptor: DatabaseOutageInterceptor,
  next: CallHandler
): Promise<unknown> {
  try {
    await lastValueFrom(interceptor.intercept(untouchedContext(), next))
  } catch (error) {
    return error
  }
  throw new Error('the stream completed')
}

/**
 * Builds the interceptor on a service with one recognising connection.
 *
 * @param reason - What the connection answers for a scripted outage.
 * @returns The interceptor and its rig.
 */
async function singleConnection(
  reason?: (typeof DATABASE_OUTAGE_REASONS)[number]
): Promise<{ interceptor: DatabaseOutageInterceptor; rig: OutageRig }> {
  const rig = await buildOutageRig([{ name: 'main', adapter: recognisingAdapter(reason) }])
  return { interceptor: new DatabaseOutageInterceptor(rig.service), rig }
}

describe('DatabaseOutageInterceptor', () => {
  describe.each(FAILURE_MODES)('when the handler fails by %s', (mode) => {
    /** Row 1 of the table: a `DatabaseException` of any code is rethrown as it is. */
    it.each(Object.values(DATABASE_ERROR_CODES))(
      'rethrows a DatabaseException of code %# by identity without asking the service',
      async (code) => {
        // Arrange
        const { interceptor, rig } = await singleConnection()
        const translate = jest.spyOn(rig.service, 'translateOutage')
        const error = new DatabaseException(code, undefined, undefined, {
          cause: new ScriptedOutageError('driver down')
        })

        // Act
        const failure = await failureOf(interceptor, failingHandler(mode, error))

        // Assert
        expect(failure).toBe(error)
        expect(translate).not.toHaveBeenCalled()
        expect(unavailableEvents(rig.events)).toStrictEqual([])
      }
    )

    /** Row 2: a framework exception is a chosen answer. */
    it('rethrows a NotFoundException by identity without asking the service', async () => {
      // Arrange
      const { interceptor, rig } = await singleConnection()
      const translate = jest.spyOn(rig.service, 'translateOutage')
      const error = new NotFoundException()

      // Act
      const failure = await failureOf(interceptor, failingHandler(mode, error))

      // Assert
      expect(failure).toBe(error)
      expect(translate).not.toHaveBeenCalled()
    })

    /** Row 2: the `cause` of an `HttpException` is never inspected, even when it is an outage. */
    it('rethrows an HttpException whose cause is an outage without reading the cause', async () => {
      // Arrange
      const { interceptor, rig } = await singleConnection()
      const translate = jest.spyOn(rig.service, 'translateOutage')
      const error = new HttpException('chosen', HttpStatus.BAD_GATEWAY, {
        cause: new ScriptedOutageError('driver down')
      })

      // Act
      const failure = await failureOf(interceptor, failingHandler(mode, error))

      // Assert
      expect(failure).toBe(error)
      expect(translate).not.toHaveBeenCalled()
      expect(unavailableEvents(rig.events)).toStrictEqual([])
    })

    /** Row 3: one recognising connection, every member of the closed set of reasons. */
    it.each(DATABASE_OUTAGE_REASONS)(
      'throws database.unavailable naming the connection for reason %#',
      async (reason) => {
        // Arrange
        const { interceptor } = await singleConnection(reason)
        const driverError = new ScriptedOutageError('driver down')

        // Act
        const failure = await failureOf(interceptor, failingHandler(mode, driverError))

        // Assert
        expect(failure).toBeInstanceOf(DatabaseException)
        const exception = failure as DatabaseException
        expect(exception.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
        expect(exception.getStatus()).toBe(HttpStatus.SERVICE_UNAVAILABLE)
        expect(exception.details).toStrictEqual({ connection: 'main', reason })
        expect(exception.cause).toBe(driverError)
      }
    )

    /** Row 3: an outage found on the `cause` of an error that is not an `HttpException`. */
    it('translates an error that keeps the outage on its cause', async () => {
      // Arrange
      const { interceptor } = await singleConnection()
      const driverError = new ScriptedOutageError('driver down')
      const wrapper = new Error('orm wrapper', { cause: driverError })

      // Act
      const failure = await failureOf(interceptor, failingHandler(mode, wrapper))

      // Assert
      expect(failure).toBeInstanceOf(DatabaseException)
      expect((failure as DatabaseException).cause).toBe(wrapper)
    })

    /** Row 3 with two recognising connections: the connection is not guessed. */
    it('omits the connection when two connections recognise the error', async () => {
      // Arrange
      const rig = await buildOutageRig([
        { name: 'a', adapter: recognisingAdapter('closed') },
        { name: 'b', adapter: recognisingAdapter('timeout') }
      ])
      const interceptor = new DatabaseOutageInterceptor(rig.service)

      // Act
      const failure = await failureOf(
        interceptor,
        failingHandler(mode, new ScriptedOutageError('driver down'))
      )

      // Assert
      expect((failure as DatabaseException).details).toStrictEqual({ reason: 'closed' })
      expect(unavailableEvents(rig.events)).toHaveLength(1)
    })

    /** Row 4: a defect is not an outage. */
    it('rethrows an ordinary Error by identity', async () => {
      // Arrange
      const { interceptor, rig } = await singleConnection()
      const error = new Error('syntax error at or near "selec"')

      // Act
      const failure = await failureOf(interceptor, failingHandler(mode, error))

      // Assert
      expect(failure).toBe(error)
      expect(unavailableEvents(rig.events)).toStrictEqual([])
    })

    /** Row 4: a thrown value that is not an `Error`. */
    it.each([
      ['a string', 'boom'],
      ['null', null],
      ['undefined', undefined],
      ['a number', 0]
    ])('rethrows %s by identity', async (_label, value) => {
      // Arrange
      const { interceptor } = await singleConnection()

      // Act
      const failure = await failureOf(interceptor, failingHandler(mode, value))

      // Assert
      expect(failure).toBe(value)
    })

    /** Row 4: an object whose type cannot be read is rethrown, not replaced by the reading error. */
    it('rethrows by identity a value whose prototype cannot be read after asking the service', async () => {
      // Arrange
      const { interceptor, rig } = await singleConnection()
      const translate = jest.spyOn(rig.service, 'translateOutage')
      const hostile = new Proxy(
        {},
        {
          getPrototypeOf: (): never => {
            throw new Error('trap')
          }
        }
      )

      // Act
      const failure = await failureOf(interceptor, failingHandler(mode, hostile))

      // Assert
      expect(failure).toBe(hostile)
      expect(translate).toHaveBeenCalledTimes(1)
      expect(translate.mock.calls[0]?.[0]).toBe(hostile)
    })

    /** One event per translated error, with the original on the event. */
    it('emits one unavailable event for a translated error', async () => {
      // Arrange
      const { interceptor, rig } = await singleConnection('connection_lost')
      const driverError = new ScriptedOutageError('driver down')

      // Act
      await failureOf(interceptor, failingHandler(mode, driverError))

      // Assert
      expect(unavailableEvents(rig.events)).toStrictEqual([
        [
          'unavailable',
          { connection: 'main', engine: 'fake', reason: 'connection_lost', error: driverError }
        ]
      ])
    })

    /** `guard` translated first: the interceptor adds neither a second exception nor an event. */
    it('passes through an error already translated by guard, with one event in total', async () => {
      // Arrange
      const { interceptor, rig } = await singleConnection()
      const guarded = await rig.service
        .guard(() => Promise.reject(new ScriptedOutageError('driver down')), 'main')
        .catch((error: unknown) => error)

      // Act
      const failure = await failureOf(interceptor, failingHandler(mode, guarded))

      // Assert
      expect((guarded as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
      expect(failure).toBe(guarded)
      expect(unavailableEvents(rig.events)).toHaveLength(1)
    })
  })

  /** The success path is one operator: the values and the completion are unchanged. */
  it('emits the value of a successful stream unchanged and completes', async () => {
    // Arrange
    const { interceptor, rig } = await singleConnection()
    const translate = jest.spyOn(rig.service, 'translateOutage')
    const values = [{ id: 1 }, { id: 2 }]
    const next: CallHandler = { handle: () => of(...values) }

    // Act
    const emitted = await lastValueFrom(
      interceptor.intercept(untouchedContext(), next).pipe(toArray())
    )

    // Assert
    expect(emitted).toHaveLength(2)
    expect(emitted[0]).toBe(values[0])
    expect(emitted[1]).toBe(values[1])
    expect(translate).not.toHaveBeenCalled()
  })

  /** Nothing runs until the stream is subscribed to. */
  it('does not call the handler before the stream is subscribed to', async () => {
    // Arrange
    const { interceptor } = await singleConnection()
    const handle = jest.fn(() => of(1))

    // Act
    const stream = interceptor.intercept(untouchedContext(), { handle })

    // Assert
    expect(handle).not.toHaveBeenCalled()
    await lastValueFrom(stream)
    expect(handle).toHaveBeenCalledTimes(1)
  })

  /** An adapter that never recognises an error: every error, whatever it is, keeps its identity. */
  it('rethrows a scripted outage by identity when no connection recognises it', async () => {
    // Arrange
    const rig = await buildOutageRig([{ name: 'main', adapter: createFakeAdapter() }])
    const interceptor = new DatabaseOutageInterceptor(rig.service)
    const error = new ScriptedOutageError('driver down')

    // Act
    const failure = await failureOf(interceptor, failingHandler('stream', error))

    // Assert
    expect(failure).toBe(error)
    expect(unavailableEvents(rig.events)).toStrictEqual([])
  })
})
