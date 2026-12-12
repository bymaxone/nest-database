/**
 * HTTP integration tests of the automatic outage translation.
 *
 * Layer: integration.
 * Goal: every case of the automatic-translation table that needs no server, through real requests
 * to a NestJS application on the Express platform whose only database wiring is
 * `BymaxDatabaseModule` on fake adapters: the application registers no interceptor and no
 * exception filter, so what answers is what the library throws and the framework's own filter.
 * Mocks: fake adapters and one local HTTP listener per test, closed afterwards; no database socket.
 */
import 'reflect-metadata'

import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  UseGuards,
  UseInterceptors
} from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { throwError } from 'rxjs'

import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  ScriptedOutageError,
  recognisingAdapter,
  unavailableEvents
} from '../../../test/support/outage-helpers'
import { DATABASE_OUTAGE_REASONS } from '../../shared'
import { BymaxDatabaseModule } from '../bymax-database.module'
import { DATABASE_ERROR_CODES, DATABASE_ERROR_MESSAGES } from '../errors/database-error-codes'
import { DatabaseService } from '../services/database.service'
import { DatabaseOutageInterceptor } from './database-outage.interceptor'

import type { OutageEvent } from '../../../test/support/outage-helpers'
import type { BymaxDatabaseModuleOptions } from '../interfaces/database-module-options.interface'
import type { CanActivate, DynamicModule, INestApplication, Type } from '@nestjs/common'
import type { Observable } from 'rxjs'

/** The address the scripted driver error names; it must never reach a response body. */
const DRIVER_HOST = '10.255.0.7'

/** The port the scripted driver error names. */
const DRIVER_PORT = 5432

/** The message of the scripted driver error, host and port included. */
const DRIVER_MESSAGE = `connect ECONNREFUSED ${DRIVER_HOST}:${String(DRIVER_PORT)}`

/** The name of the single connection of the main application. */
const CONNECTION = 'main'

/** The reason the recognising adapter answers: a member of the closed set. */
const REASON = DATABASE_OUTAGE_REASONS[0]

/** What the framework answers for a `NotFoundException`, read from the exception itself. */
const NOT_FOUND_BODY = new NotFoundException().getResponse()

/**
 * Builds the error a failing query is scripted to reject with.
 *
 * @returns A fresh scripted outage error.
 */
function driverOutage(): ScriptedOutageError {
  return new ScriptedOutageError(DRIVER_MESSAGE)
}

/** A guard whose session lookup fails with an outage and does not ask the library to translate. */
@Injectable()
class RawLookupGuard implements CanActivate {
  /**
   * @returns Never resolves: the lookup rejects with the scripted outage.
   */
  canActivate(): Promise<boolean> {
    return Promise.reject(driverOutage())
  }
}

/** A guard whose session lookup fails with an outage inside `guard`. */
@Injectable()
class GuardedLookupGuard implements CanActivate {
  /**
   * @param database - The core service.
   */
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  /**
   * @returns Never resolves: `guard` translates the rejection.
   */
  canActivate(): Promise<boolean> {
    return this.database.guard(() => Promise.reject(driverOutage()), CONNECTION)
  }
}

/** The routes of the cases of the table, in the order of the table. */
@Controller()
class CasesController {
  /**
   * @param database - The core service.
   */
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  /**
   * @returns Never resolves: the work fails with an outage.
   */
  @Get('outage')
  outage(): Promise<unknown> {
    return Promise.reject(driverOutage())
  }

  /**
   * @returns Never resolves: the same work, inside `guard`.
   */
  @Get('outage-guarded')
  outageGuarded(): Promise<unknown> {
    return this.database.guard(() => Promise.reject(driverOutage()), CONNECTION)
  }

  /**
   * @returns Never resolves: the application's own interceptor class translates.
   */
  @Get('outage-bound')
  @UseInterceptors(DatabaseOutageInterceptor)
  outageBound(): Promise<unknown> {
    return Promise.reject(driverOutage())
  }

  /**
   * @returns Never returns: the handler throws a framework exception.
   */
  @Get('not-found')
  notFound(): never {
    throw new NotFoundException()
  }

  /**
   * @returns Never returns: the handler chose a status and kept an outage on `cause`.
   */
  @Get('chosen')
  chosen(): never {
    throw new HttpException('chosen answer', HttpStatus.CONFLICT, { cause: driverOutage() })
  }

  /**
   * @returns Never resolves: an error no adapter recognises, standing for a syntax error.
   */
  @Get('defect')
  defect(): Promise<unknown> {
    return Promise.reject(new Error('syntax error at or near "selec"'))
  }

  /**
   * @returns Never reached: the guard fails first.
   */
  @Get('raw-guard')
  @UseGuards(RawLookupGuard)
  rawGuard(): string {
    return 'unreachable'
  }

  /**
   * @returns Never reached: the guard fails first, through `guard`.
   */
  @Get('translated-guard')
  @UseGuards(GuardedLookupGuard)
  translatedGuard(): string {
    return 'unreachable'
  }

  /**
   * @returns A stream that errors with an outage.
   */
  @Get('observable')
  observable(): Observable<never> {
    return throwError(() => driverOutage())
  }

  /**
   * @returns The success body.
   */
  @Get('ok')
  ok(): { ok: boolean } {
    return { ok: true }
  }
}

/** A controller of a module that does not import the database module. */
@Controller('sibling')
class SiblingController {
  /**
   * @returns Never resolves: the work fails with an outage.
   */
  @Get('outage')
  outage(): Promise<unknown> {
    return Promise.reject(driverOutage())
  }
}

/** A module that declares handlers and never imports the database module. */
@Module({ controllers: [SiblingController] })
class SiblingModule {}

/** A running application and what the test needs to talk to it. */
interface Running {
  /** The application, closed by the test's `afterEach`. */
  readonly app: INestApplication
  /** The events the application's hook received. */
  readonly events: OutageEvent[]
  /** Sends a GET request and returns the status and the body text. */
  readonly get: (path: string) => Promise<Answer>
}

/** What a request answered. */
interface Answer {
  /** The HTTP status. */
  readonly status: number
  /** The body, as text. */
  readonly text: string
  /** The body parsed as JSON. */
  readonly json: unknown
}

/** The applications started by the running test, closed after it. */
const started: INestApplication[] = []

/**
 * Starts an application listening on an ephemeral port of the loopback interface.
 *
 * @param registration - The registration of the database module.
 * @param events - Where the hook records.
 * @param siblings - Further modules of the application.
 * @returns The running application.
 */
async function start(
  registration: DynamicModule,
  events: OutageEvent[],
  siblings: Type[] = []
): Promise<Running> {
  const moduleRef = await Test.createTestingModule({
    imports: [registration, ...siblings],
    controllers: [CasesController],
    providers: [RawLookupGuard, GuardedLookupGuard]
  }).compile()
  moduleRef.useLogger(false)
  const app = moduleRef.createNestApplication()
  started.push(app)
  await app.listen(0, '127.0.0.1')
  const url = await app.getUrl()
  return {
    app,
    events,
    get: async (path: string): Promise<Answer> => {
      const response = await fetch(`${url}/${path}`)
      const text = await response.text()
      return { status: response.status, text, json: JSON.parse(text) as unknown }
    }
  }
}

/**
 * Builds the registration of the database module with a recording hook.
 *
 * @param connections - The connections.
 * @param events - Where the hook records.
 * @param extra - Further options, `isGlobal` included.
 * @returns The dynamic module.
 */
function register(
  connections: BymaxDatabaseModuleOptions['connections'],
  events: OutageEvent[],
  extra: Partial<BymaxDatabaseModuleOptions> & { isGlobal?: boolean } = {}
): DynamicModule {
  return BymaxDatabaseModule.forRoot({
    connections,
    events: {
      onEvent: (event, data) => {
        events.push([event, data])
      }
    },
    ...extra
  })
}

/**
 * Starts the main application: one recognising connection, nothing else registered.
 *
 * @param extra - Further options of the database module.
 * @returns The running application.
 */
function startMain(extra: Partial<BymaxDatabaseModuleOptions> = {}): Promise<Running> {
  const events: OutageEvent[] = []
  return start(
    register([{ name: CONNECTION, adapter: recognisingAdapter(REASON) }], events, extra),
    events,
    [SiblingModule]
  )
}

/**
 * Reads the library's envelope out of an answer.
 *
 * @param answer - The answer.
 * @returns The `error` member of the body.
 */
function envelopeOf(answer: Answer): { code: string; message: string; details: unknown } {
  return (answer.json as { error: { code: string; message: string; details: unknown } }).error
}

/**
 * Asserts that an answer is the outage answer and leaks nothing of the driver's error.
 *
 * @param answer - The answer.
 * @param details - The `details` the envelope must carry.
 */
function expectOutage(answer: Answer, details: Record<string, unknown>): void {
  expect(answer.status).toBe(HttpStatus.SERVICE_UNAVAILABLE)
  expect(answer.json).toStrictEqual({
    error: {
      code: DATABASE_ERROR_CODES.UNAVAILABLE,
      message: DATABASE_ERROR_MESSAGES.get(DATABASE_ERROR_CODES.UNAVAILABLE),
      details
    }
  })
  expect(answer.text).not.toContain(DRIVER_HOST)
  expect(answer.text).not.toContain(String(DRIVER_PORT))
  expect(answer.text).not.toContain(DRIVER_MESSAGE)
}

afterEach(async () => {
  await Promise.all(started.splice(0).map((app) => app.close()))
})

describe('a route handler whose work fails', () => {
  /** Row 1: the handler awaits work that rejects with an outage and nothing wraps it. */
  it('answers 503 database.unavailable, naming the connection and the reason, with no host', async () => {
    // Arrange
    const { get, events } = await startMain()

    // Act
    const answer = await get('outage')

    // Assert
    expectOutage(answer, { connection: CONNECTION, reason: REASON })
    expect(envelopeOf(answer).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect(unavailableEvents(events)).toHaveLength(1)
  })

  /** Row 2: the same work inside `guard` answers alike, with one event and not two. */
  it('answers the same through guard, with one unavailable event', async () => {
    // Arrange
    const { get, events } = await startMain()

    // Act
    const answer = await get('outage-guarded')

    // Assert
    expectOutage(answer, { connection: CONNECTION, reason: REASON })
    expect(unavailableEvents(events)).toHaveLength(1)
  })

  /** An interceptor class the application binds next to the global one translates once. */
  it('answers the same when the application also binds the class, with one event', async () => {
    // Arrange
    const { get, events } = await startMain()

    // Act
    const answer = await get('outage-bound')

    // Assert
    expectOutage(answer, { connection: CONNECTION, reason: REASON })
    expect(unavailableEvents(events)).toHaveLength(1)
  })

  /** Row 3: a framework exception is untouched. */
  it('answers 404 with the framework body for NotFoundException', async () => {
    // Arrange
    const { get, events } = await startMain()

    // Act
    const answer = await get('not-found')

    // Assert
    expect(answer.status).toBe(HttpStatus.NOT_FOUND)
    expect(answer.json).toStrictEqual(NOT_FOUND_BODY)
    expect(unavailableEvents(events)).toStrictEqual([])
  })

  /** Row 4: the application chose the answer, whatever sits on `cause`. */
  it('answers the status the application chose when an HttpException keeps an outage on cause', async () => {
    // Arrange
    const { get, events } = await startMain()

    // Act
    const answer = await get('chosen')

    // Assert
    expect(answer.status).toBe(HttpStatus.CONFLICT)
    expect(answer.json).toStrictEqual({ statusCode: HttpStatus.CONFLICT, message: 'chosen answer' })
    expect(unavailableEvents(events)).toStrictEqual([])
  })

  /** Row 5: a defect stays a 500. */
  it('answers 500 for an error no adapter recognises', async () => {
    // Arrange
    const { get, events } = await startMain()

    // Act
    const answer = await get('defect')

    // Assert
    expect(answer.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR)
    expect(answer.text).not.toContain('selec')
    expect(unavailableEvents(events)).toStrictEqual([])
  })

  /** Row 9: a handler that returns an `Observable` that errors is translated alike. */
  it('answers 503 for a handler that returns an Observable that errors with an outage', async () => {
    // Arrange
    const { get } = await startMain()

    // Act
    const answer = await get('observable')

    // Assert
    expectOutage(answer, { connection: CONNECTION, reason: REASON })
  })

  /** Row 10: a handler that succeeds is passed through, unchanged. */
  it('answers 200 with the unchanged body when the handler succeeds', async () => {
    // Arrange
    const { get, events } = await startMain()

    // Act
    const answer = await get('ok')

    // Assert
    expect(answer.status).toBe(HttpStatus.OK)
    expect(answer.json).toStrictEqual({ ok: true })
    expect(unavailableEvents(events)).toStrictEqual([])
  })
})

describe('a guard whose lookup fails', () => {
  /** Row 6: a guard runs before interceptors, so the interceptor never sees the error. */
  it('answers 500 when the guard does not use guard()', async () => {
    // Arrange
    const { get, events } = await startMain()

    // Act
    const answer = await get('raw-guard')

    // Assert
    expect(answer.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR)
    expect(unavailableEvents(events)).toStrictEqual([])
  })

  /** Row 6: the same lookup inside `guard()` is translated. */
  it('answers 503 when the guard uses guard()', async () => {
    // Arrange
    const { get, events } = await startMain()

    // Act
    const answer = await get('translated-guard')

    // Assert
    expectOutage(answer, { connection: CONNECTION, reason: REASON })
    expect(unavailableEvents(events)).toHaveLength(1)
  })
})

describe('the number of connections that recognise the error', () => {
  /** Row 7: two connections recognise it, so none is named. */
  it('answers 503 without details.connection when two connections recognise the error', async () => {
    // Arrange
    const events: OutageEvent[] = []
    const { get } = await start(
      register(
        [
          { name: 'first', adapter: recognisingAdapter(DATABASE_OUTAGE_REASONS[1]) },
          { name: 'second', adapter: recognisingAdapter(DATABASE_OUTAGE_REASONS[2]) }
        ],
        events
      ),
      events
    )

    // Act
    const answer = await get('outage')

    // Assert
    expectOutage(answer, { reason: DATABASE_OUTAGE_REASONS[1] })
    expect(envelopeOf(answer).details).not.toHaveProperty('connection')
    expect(unavailableEvents(events)).toHaveLength(1)
  })

  /** Row 8: one connection recognises it, so it is named. */
  it('answers 503 naming the connection when only one of two connections recognises the error', async () => {
    // Arrange
    const events: OutageEvent[] = []
    const { get } = await start(
      register(
        [
          { name: 'first', adapter: createFakeAdapter() },
          { name: 'second', adapter: recognisingAdapter(REASON) }
        ],
        events
      ),
      events
    )

    // Act
    const answer = await get('outage')

    // Assert
    expectOutage(answer, { connection: 'second', reason: REASON })
  })
})

describe('isOutageTranslationEnabled: false', () => {
  /** Row 9 of the table: the global interceptor passes every error through. */
  it('answers 500 for a handler that fails with an outage', async () => {
    // Arrange
    const { get, events } = await startMain({ isOutageTranslationEnabled: false })

    // Act
    const answer = await get('outage')

    // Assert
    expect(answer.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR)
    expect(answer.text).not.toContain(DRIVER_HOST)
    expect(unavailableEvents(events)).toStrictEqual([])
  })

  /** `guard` still translates. */
  it('answers 503 for the handler that uses guard()', async () => {
    // Arrange
    const { get, events } = await startMain({ isOutageTranslationEnabled: false })

    // Act
    const answer = await get('outage-guarded')

    // Assert
    expectOutage(answer, { connection: CONNECTION, reason: REASON })
    expect(unavailableEvents(events)).toHaveLength(1)
  })

  /** A class the application binds itself translates whatever the option says. */
  it('answers 503 for the handler that binds the class itself', async () => {
    // Arrange
    const { get, events } = await startMain({ isOutageTranslationEnabled: false })

    // Act
    const answer = await get('outage-bound')

    // Assert
    expectOutage(answer, { connection: CONNECTION, reason: REASON })
    expect(unavailableEvents(events)).toHaveLength(1)
  })

  /** The pass-through changes nothing on success. */
  it('answers 200 with the unchanged body when the handler succeeds', async () => {
    // Arrange
    const { get } = await startMain({ isOutageTranslationEnabled: false })

    // Act
    const answer = await get('ok')

    // Assert
    expect(answer.status).toBe(HttpStatus.OK)
    expect(answer.json).toStrictEqual({ ok: true })
  })
})

describe('a handler of a module that does not import the database module', () => {
  /** The binding is NestJS's global one, so the database module's visibility does not matter. */
  it.each([true, false])('answers 503 with isGlobal %s', async (isGlobal) => {
    // Arrange
    const events: OutageEvent[] = []
    const { get } = await start(
      register([{ name: CONNECTION, adapter: recognisingAdapter(REASON) }], events, { isGlobal }),
      events,
      [SiblingModule]
    )

    // Act
    const answer = await get('sibling/outage')

    // Assert
    expectOutage(answer, { connection: CONNECTION, reason: REASON })
    expect(unavailableEvents(events)).toHaveLength(1)
  })
})
