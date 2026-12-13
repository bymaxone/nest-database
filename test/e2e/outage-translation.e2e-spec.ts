/**
 * The automatic outage translation through the family's real error envelope: a route with no
 * `guard` answers 503 `database.unavailable` inside `@bymax-one/nest-core`'s envelope, a defect or
 * a chosen answer is left alone, and the NestJS execution order the interceptor relies on holds
 * (a guard runs before it, and a provider under `APP_INTERCEPTOR` reaches every module). Every
 * request goes through a real HTTP server, a real pool and a real PostgreSQL server that is
 * stopped for the cases that need an outage.
 */
import { DatabaseException } from '@bymax-one/nest-database'

import { createNestCoreApp, FIRST_CONNECTION, OWN_CODE } from './support/nest-core-app'
import { codeOf } from './support/outage-support'
import { startPostgres } from './support/postgres-container'

import type { NestCoreApp, NestCoreAppOptions } from './support/nest-core-app'
import type { PostgresServer } from './support/postgres-container'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one test may take, a server restart included. */
const TEST_TIMEOUT_MS = 120_000

/** The code of the answer the library gives for an outage. */
const UNAVAILABLE = 'database.unavailable'

/** The code nest-core's envelope gives an error it does not recognise. */
const INTERNAL_ERROR = 'BYMAX_INTERNAL_ERROR'

/** What a body must never show a client. */
const DRIVER_WORDS = ['ECONNREFUSED', 'connect ', 'getaddrinfo', 'pg_', 'postgres']

describe('automatic outage translation through the nest-core envelope', () => {
  let started: PostgresServer | undefined
  let application: NestCoreApp | undefined

  /**
   * Narrows the server `beforeAll` started.
   *
   * @returns The running server.
   */
  function server(): PostgresServer {
    if (started === undefined) {
      throw new Error('The PostgreSQL server did not start')
    }
    return started
  }

  /**
   * Builds the application for the test, closing the previous one.
   *
   * @param options - What to build, beyond the server.
   * @returns The running application.
   */
  async function start(options: Omit<NestCoreAppOptions, 'server'> = {}): Promise<NestCoreApp> {
    application = await createNestCoreApp({ server: server(), ...options })
    return application
  }

  /**
   * Runs a block with the server stopped and starts it again afterwards, whatever the block did.
   *
   * @param block - What to do while the server is down.
   * @returns What the block returned.
   */
  async function whileDown<T>(block: () => Promise<T>): Promise<T> {
    await server().stopServer()
    try {
      return await block()
    } finally {
      await server().startServer()
    }
  }

  /**
   * Reads the exception a sink report carried.
   *
   * @param app - The application.
   * @param index - Which report.
   * @returns The thrown value of that report.
   */
  function reported(app: NestCoreApp, index = 0): unknown {
    return app.reports[index]?.error
  }

  /**
   * Counts the `unavailable` events of the application.
   *
   * @param app - The application.
   * @returns How many were reported.
   */
  function unavailableEvents(app: NestCoreApp): number {
    return app.events.filter((entry) => entry.event === 'unavailable').length
  }

  /**
   * Asserts an answer is the library's 503 inside the envelope, with nothing a client must not see.
   *
   * @param result - The response.
   * @param path - The path that was requested.
   */
  function expectUnavailable(result: { status: number; body: unknown }, path: string): void {
    expect(result.status).toBe(503)
    expect(result.body).toMatchObject({ statusCode: 503, code: UNAVAILABLE, path })
    expect(result.body).not.toHaveProperty('details')
    const text = JSON.stringify(result.body)
    expect(text.split(UNAVAILABLE)).toHaveLength(2)
    for (const word of [...DRIVER_WORDS, server().host, String(server().port)]) {
      expect(text).not.toContain(word)
    }
  }

  beforeAll(async () => {
    started = await startPostgres(19)
  }, SUITE_SETUP_TIMEOUT_MS)

  afterEach(async () => {
    await application?.close()
    application = undefined
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    await started?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  it(
    'answers a successful route unchanged',
    async () => {
      const app = await start()

      const result = await app.get('/query')

      expect(result.status).toBe(200)
      expect(result.body).toStrictEqual({ one: 1 })
      expect(app.reports).toHaveLength(0)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'answers 503 database.unavailable for a route with no guard, and hands the driver error to the sink',
    async () => {
      const app = await start()

      const result = await whileDown(() => app.get('/query'))

      expectUnavailable(result, '/query')
      expect(app.reports).toHaveLength(1)
      const exception = reported(app)
      expect(exception).toBeInstanceOf(DatabaseException)
      expect(exception).toMatchObject({ code: UNAVAILABLE })
      expect(codeOf((exception as DatabaseException).cause)).toBe('ECONNREFUSED')
      expect(unavailableEvents(app)).toBe(1)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'answers the same for a route that wrapped the call in guard, with one unavailable event',
    async () => {
      const app = await start()

      const result = await whileDown(() => app.get('/guarded'))

      expectUnavailable(result, '/guarded')
      expect(app.reports).toHaveLength(1)
      expect(codeOf((reported(app) as DatabaseException).cause)).toBe('ECONNREFUSED')
      expect(unavailableEvents(app)).toBe(1)
    },
    TEST_TIMEOUT_MS
  )

  it(
    "leaves a route's own HttpException untouched even when its cause is an outage",
    async () => {
      const app = await start()

      const result = await whileDown(() => app.get('/own-http-exception'))

      expect(result.status).toBe(418)
      expect(result.body).toMatchObject({ statusCode: 418, code: OWN_CODE })
      expect(app.reports).toHaveLength(0)
      expect(unavailableEvents(app)).toBe(0)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'leaves a syntax error a 500 and does not translate it',
    async () => {
      const app = await start()

      const result = await app.get('/syntax')

      expect(result.status).toBe(500)
      expect(result.body).toMatchObject({ statusCode: 500, code: INTERNAL_ERROR })
      expect(app.reports).toHaveLength(1)
      expect(reported(app)).not.toBeInstanceOf(DatabaseException)
      expect(codeOf(reported(app))).toBe('42601')
      expect(unavailableEvents(app)).toBe(0)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'translates an Observable that errors with an outage',
    async () => {
      const app = await start()

      const result = await whileDown(() => app.get('/observable'))

      expectUnavailable(result, '/observable')
      expect(codeOf((reported(app) as DatabaseException).cause)).toBe('ECONNREFUSED')
    },
    TEST_TIMEOUT_MS
  )

  it(
    'names the connection when there is one, and leaves it out when there are two',
    async () => {
      const single = await start()

      const first = await whileDown(() => single.get('/query'))

      expectUnavailable(first, '/query')
      expect((reported(single) as DatabaseException).details).toStrictEqual({
        connection: FIRST_CONNECTION,
        reason: 'unreachable'
      })
      await single.close()

      const double = await start({ connectionCount: 2 })

      const second = await whileDown(() => double.get('/second'))

      expectUnavailable(second, '/second')
      expect((reported(double) as DatabaseException).details).toStrictEqual({
        reason: 'unreachable'
      })
    },
    TEST_TIMEOUT_MS
  )

  it(
    'does not translate a guard whose lookup is not wrapped, and translates one that is (U17)',
    async () => {
      // Scenario: NestJS runs guards before interceptors, so an unwrapped lookup fails outside the
      // interceptor and reaches the filter as the driver's own error.
      const app = await start()

      const unwrapped = await whileDown(() => app.get('/guard-unwrapped'))

      expect(unwrapped.status).toBe(500)
      expect(unwrapped.body).toMatchObject({ code: INTERNAL_ERROR })
      expect(reported(app)).not.toBeInstanceOf(DatabaseException)
      expect(codeOf(reported(app))).toBe('ECONNREFUSED')
      expect(unavailableEvents(app)).toBe(0)

      const wrapped = await whileDown(() => app.get('/guard-wrapped'))

      expectUnavailable(wrapped, '/guard-wrapped')
      expect(unavailableEvents(app)).toBe(1)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'translates a controller of a module that does not import BymaxDatabaseModule (U17)',
    async () => {
      // Scenario: a provider under APP_INTERCEPTOR applies to every handler of the application,
      // whichever module declares the handler; the controller here uses a pool of its own.
      const app = await start()

      const ok = await app.get('/unrelated')
      const result = await whileDown(() => app.get('/unrelated'))

      expect(ok.status).toBe(200)
      expectUnavailable(result, '/unrelated')
      expect(codeOf((reported(app) as DatabaseException).cause)).toBe('ECONNREFUSED')
    },
    TEST_TIMEOUT_MS
  )

  it(
    'with isOutageTranslationEnabled false leaves a route untranslated and guard still translates',
    async () => {
      const app = await start({ isOutageTranslationEnabled: false })

      const plain = await whileDown(() => app.get('/query'))

      expect(plain.status).toBe(500)
      expect(plain.body).toMatchObject({ code: INTERNAL_ERROR })
      expect(reported(app)).not.toBeInstanceOf(DatabaseException)
      expect(unavailableEvents(app)).toBe(0)

      const wrapped = await whileDown(() => app.get('/guarded'))

      expectUnavailable(wrapped, '/guarded')
      expect(unavailableEvents(app)).toBe(1)
    },
    TEST_TIMEOUT_MS
  )
})
