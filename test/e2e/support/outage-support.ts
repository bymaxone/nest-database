/**
 * Shared pieces of the outage suites: a booted module around one `postgresAdapter`, the assertions
 * that an error is (or is not) translated, and a helper that reads how a promise ended.
 */
import { Test } from '@nestjs/testing'

import { BymaxDatabaseModule, DatabaseException, DatabaseService } from '@bymax-one/nest-database'
import { postgresAdapter } from '@bymax-one/nest-database/postgres'

import type {
  DatabaseEventName,
  DatabaseOutageReason,
  IDatabaseAdapter
} from '@bymax-one/nest-database'
import type { Pool, PostgresAdapterOptions } from '@bymax-one/nest-database/postgres'
import type { TestingModule } from '@nestjs/testing'

/** One event the module reported. */
export interface RecordedEvent {
  /** The event name. */
  readonly event: DatabaseEventName
  /** The event data. */
  readonly data: Readonly<Record<string, unknown>>
}

/** A module around one adapter, and what a test needs to reach it. */
export interface BootedService {
  /** The testing module; close it in `afterEach`. */
  readonly moduleRef: TestingModule
  /** The service under test. */
  readonly database: DatabaseService
  /** The adapter the module was built around. */
  readonly adapter: IDatabaseAdapter<Pool>
  /** The adapter's application pool. */
  readonly pool: Pool
  /** Every event the module reported, in order. */
  readonly events: RecordedEvent[]
}

/** What a booted module may be told beyond the adapter. */
export interface BootOptions {
  /** The shutdown deadline. */
  readonly shutdownTimeoutMs?: number
  /** Whether the outage interceptor is bound. Default: the library's default. */
  readonly isOutageTranslationEnabled?: boolean
}

/**
 * Boots a module around a lazy connection, so a server that is down does not stop the boot.
 *
 * @param options - The adapter options.
 * @param boot - Module options beyond the adapter.
 * @returns The booted service.
 */
export async function bootService(
  options: PostgresAdapterOptions,
  boot: BootOptions = {}
): Promise<BootedService> {
  const adapter = postgresAdapter(options)
  const events: RecordedEvent[] = []
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxDatabaseModule.forRoot({
        connections: [{ adapter, isLazy: true }],
        events: { onEvent: (event, data) => events.push({ event, data }) },
        ...(boot.shutdownTimeoutMs === undefined
          ? {}
          : { shutdownTimeoutMs: boot.shutdownTimeoutMs }),
        ...(boot.isOutageTranslationEnabled === undefined
          ? {}
          : { isOutageTranslationEnabled: boot.isOutageTranslationEnabled })
      })
    ]
  }).compile()
  await moduleRef.init()
  const database = moduleRef.get(DatabaseService)
  return { moduleRef, database, adapter, pool: database.handle<Pool>(), events }
}

/**
 * Returns how a promise ended.
 *
 * @param promise - The promise.
 * @returns The rejection, or `undefined` when it resolved.
 */
export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error
  )
}

/**
 * Reads the message of an error.
 *
 * @param error - A value a promise rejected with.
 * @returns Its message.
 */
export function messageOf(error: unknown): string {
  const message: unknown = isErrorLike(error) ? Reflect.get(error, 'message') : undefined
  if (typeof message === 'string') {
    return message
  }
  throw new Error('A rejection that is not an error')
}

/**
 * Tells whether a value is an error, whichever realm created it.
 *
 * The suites run in a Jest sandbox whose `Error` is not the one Node's own modules use, so an error
 * raised by `net` or `dns` fails `instanceof Error` here while being a perfectly good error.
 *
 * @param value - Any value.
 * @returns `true` for an error object of any realm.
 */
export function isErrorLike(value: unknown): value is object {
  return Object.prototype.toString.call(value) === '[object Error]'
}

/**
 * Asserts that an error is classified as a reason and translated to `database.unavailable` with
 * that reason and the connection name, and that nothing a caller sees names a secret.
 *
 * @param booted - The booted service.
 * @param error - The real error.
 * @param reason - The reason it must classify as.
 * @param secrets - Strings that must appear nowhere in the exception: the host, the port.
 */
export function expectOutage(
  booted: BootedService,
  error: unknown,
  reason: DatabaseOutageReason,
  secrets: readonly string[]
): void {
  expect(booted.adapter.classifyError(error)).toBe(reason)
  const exception = booted.database.toUnavailable(error)
  expect(exception).toBeInstanceOf(DatabaseException)
  expect(exception?.details).toStrictEqual({ connection: 'default', reason })
  const visible = JSON.stringify([exception?.message, exception?.details, exception?.getResponse()])
  for (const secret of secrets) {
    expect(visible).not.toContain(secret)
  }
}

/**
 * Asserts that an error is not an outage: it classifies as `null` and is not translated.
 *
 * @param booted - The booted service.
 * @param error - The real error.
 */
export function expectNotAnOutage(booted: BootedService, error: unknown): void {
  expect(isErrorLike(error)).toBe(true)
  expect(booted.adapter.classifyError(error)).toBeNull()
  expect(booted.database.toUnavailable(error)).toBeNull()
}

/**
 * Reads the SQLSTATE or socket code of a driver error.
 *
 * @param error - A value a promise rejected with.
 * @returns The `code` member, or `undefined`.
 */
export function codeOf(error: unknown): unknown {
  return isErrorLike(error) ? Reflect.get(error, 'code') : undefined
}
