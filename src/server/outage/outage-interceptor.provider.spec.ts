/**
 * Unit tests for `OUTAGE_INTERCEPTOR_PROVIDER`.
 *
 * Layer: unit.
 * Goal: the provider is a singleton factory under `APP_INTERCEPTOR` that injects the service and
 * the options by explicit token; it returns the translating interceptor unless
 * `isOutageTranslationEnabled` is `false`, and then a pass-through that returns the handler's
 * stream by identity; the class itself still translates when the option is `false`.
 * Mocks: fake adapters through `BymaxDatabaseModule.forRoot`; no socket.
 */
import 'reflect-metadata'

import { APP_INTERCEPTOR } from '@nestjs/core'
import { lastValueFrom, of, throwError } from 'rxjs'

import {
  ScriptedOutageError,
  buildOutageRig,
  recognisingAdapter,
  unavailableEvents
} from '../../../test/support/outage-helpers'
import { BYMAX_DATABASE_OPTIONS } from '../bymax-database.constants'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import { DatabaseService } from '../services/database.service'
import { DatabaseOutageInterceptor } from './database-outage.interceptor'
import { OUTAGE_INTERCEPTOR_PROVIDER } from './outage-interceptor.provider'

import type { OutageRig } from '../../../test/support/outage-helpers'
import type { BymaxDatabaseModuleOptions } from '../interfaces/database-module-options.interface'
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common'

/** The context of a call; the interceptors under test never read it. */
const CONTEXT = {} as ExecutionContext

/**
 * Builds a rig with one recognising connection.
 *
 * @returns The rig.
 */
function buildRig(): Promise<OutageRig> {
  return buildOutageRig([{ name: 'main', adapter: recognisingAdapter() }])
}

/**
 * Runs the factory of the provider the way NestJS does, with the injected values in order.
 *
 * @param service - The first injected value.
 * @param options - The second injected value.
 * @returns What the factory produced.
 */
async function produce(
  service: DatabaseService,
  options: BymaxDatabaseModuleOptions
): Promise<NestInterceptor> {
  return await OUTAGE_INTERCEPTOR_PROVIDER.useFactory(service, options)
}

/**
 * Returns what a stream fails with.
 *
 * @param interceptor - The interceptor that wraps the handler.
 * @param error - What the handler's stream fails with.
 * @returns The error the wrapped stream ends with.
 */
async function failureThrough(interceptor: NestInterceptor, error: unknown): Promise<unknown> {
  const next: CallHandler = { handle: () => throwError(() => error) }
  try {
    await lastValueFrom(await interceptor.intercept(CONTEXT, next))
  } catch (failure) {
    return failure
  }
  throw new Error('the stream completed')
}

describe('OUTAGE_INTERCEPTOR_PROVIDER', () => {
  /** The provider is the one NestJS applies to every handler, wired by explicit tokens. */
  it('provides APP_INTERCEPTOR from a factory that injects the service and the options', () => {
    // Arrange / Act / Assert
    expect(OUTAGE_INTERCEPTOR_PROVIDER.provide).toBe(APP_INTERCEPTOR)
    expect(OUTAGE_INTERCEPTOR_PROVIDER.inject).toStrictEqual([
      DatabaseService,
      BYMAX_DATABASE_OPTIONS
    ])
  })

  /** A singleton: no `scope` key at all, so no request builds an instance. */
  it('declares no scope', () => {
    // Arrange / Act
    const keys = Object.keys(OUTAGE_INTERCEPTOR_PROVIDER).sort()

    // Assert
    expect(keys).toStrictEqual(['inject', 'provide', 'useFactory'])
  })

  /** The option absent: the default is to translate. */
  it('returns the translating interceptor when the option is absent', async () => {
    // Arrange
    const { service, events } = await buildRig()

    // Act
    const interceptor = await produce(service, { connections: [] })

    // Assert
    expect(interceptor).toBeInstanceOf(DatabaseOutageInterceptor)
    expect(
      await failureThrough(interceptor, new ScriptedOutageError('driver down'))
    ).toBeInstanceOf(DatabaseException)
    expect(unavailableEvents(events)).toHaveLength(1)
  })

  /** The option `true`. */
  it('returns the translating interceptor when the option is true', async () => {
    // Arrange
    const { service } = await buildRig()

    // Act
    const interceptor = await produce(service, {
      connections: [],
      isOutageTranslationEnabled: true
    })

    // Assert
    expect(interceptor).toBeInstanceOf(DatabaseOutageInterceptor)
  })

  /** The option `false`: the global instance is a pass-through that never translates. */
  it('returns a pass-through when the option is false', async () => {
    // Arrange
    const { service, events } = await buildRig()
    const driverError = new ScriptedOutageError('driver down')

    // Act
    const interceptor = await produce(service, {
      connections: [],
      isOutageTranslationEnabled: false
    })

    // Assert
    expect(interceptor).not.toBeInstanceOf(DatabaseOutageInterceptor)
    expect(await failureThrough(interceptor, driverError)).toBe(driverError)
    expect(unavailableEvents(events)).toStrictEqual([])
  })

  /** The pass-through returns the handler's stream, the same object, and subscribes to nothing. */
  it('returns the handler stream by identity from the pass-through', async () => {
    // Arrange
    const { service } = await buildRig()
    const stream = of('value')
    const handle = jest.fn(() => stream)
    const interceptor = await produce(service, {
      connections: [],
      isOutageTranslationEnabled: false
    })

    // Act
    const result = await interceptor.intercept(CONTEXT, { handle })

    // Assert
    expect(result).toBe(stream)
    expect(handle).toHaveBeenCalledTimes(1)
  })

  /** The option selects what is bound globally; the class an application binds itself translates. */
  it('keeps the class translating, and guard too, when the option is false', async () => {
    // Arrange
    const rig = await buildOutageRig([{ name: 'main', adapter: recognisingAdapter() }], {
      isOutageTranslationEnabled: false
    })
    const bound = new DatabaseOutageInterceptor(rig.service)

    // Act
    const byClass = await failureThrough(bound, new ScriptedOutageError('driver down'))
    const byGuard = await rig.service
      .guard(() => Promise.reject(new ScriptedOutageError('driver down')), 'main')
      .catch((error: unknown) => error)

    // Assert
    expect((byClass as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect((byGuard as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
  })
})
