/**
 * Tests for `DatabaseHealthIndicator`.
 *
 * Layer: unit.
 * Goal: the indicator pings the application pool of every connection in parallel with the fixed
 * deadline and the aggregator's signal, decides `up` or `down` from the connections required for
 * readiness only, and returns names and closed-set words and nothing else.
 * Mocks: none for the module (it runs on the fake adapter); `DatabaseService.ping` is spied where a
 * test needs the arguments it received or a failure no adapter can produce.
 */
import { BYMAX_HEALTH_INDICATOR_METADATA } from '@bymax-one/nest-core/health'
import { Reflector } from '@nestjs/core'
import { Test } from '@nestjs/testing'

import {
  BymaxDatabaseModule,
  DATABASE_ERROR_CODES,
  DATABASE_OUTAGE_REASONS,
  DatabaseException,
  DatabaseService
} from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  DATABASE_HEALTH_INDICATOR_NAME,
  DatabaseHealthIndicator
} from './database-health-indicator'

import type { DatabaseOutageReason } from '@bymax-one/nest-database'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'
import type { TestingModule } from '@nestjs/testing'

/** A host a driver error might name; it must never reach a result. */
const SENTINEL_HOST = 'db-primary.internal.example:5432'

/** One connection a test registers. */
interface Connection {
  readonly name?: string
  readonly isRequiredForReadiness?: boolean
  readonly adapter?: FakeAdapterOptions
}

/** The indicator, with the module that holds it and the service it pings through. */
interface Rig {
  readonly moduleRef: TestingModule
  readonly indicator: DatabaseHealthIndicator
  readonly database: DatabaseService
}

/** A ping that never answers, so only the deadline or an abort can end it. */
const HANGING: FakeAdapterOptions = {
  ping: () =>
    new Promise<void>(() => {
      // Left pending on purpose.
    })
}

/** A ping that fails with an error that names a host. */
const FAILING_WITH_HOST: FakeAdapterOptions = {
  ping: () => Promise.reject(new Error(`connect ECONNREFUSED ${SENTINEL_HOST}`))
}

/** The modules a test compiled, closed after it. */
const compiled: TestingModule[] = []

/**
 * Compiles the core on the given connections with the indicator provided beside it.
 *
 * @param connections - The connections, in declaration order.
 * @returns The indicator, the service and the module.
 */
async function compile(connections: readonly Connection[]): Promise<Rig> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxDatabaseModule.forRoot({
        connections: connections.map((connection) => ({
          ...(connection.name === undefined ? {} : { name: connection.name }),
          ...(connection.isRequiredForReadiness === undefined
            ? {}
            : { isRequiredForReadiness: connection.isRequiredForReadiness }),
          adapter: createFakeAdapter(connection.adapter)
        }))
      })
    ],
    providers: [DatabaseHealthIndicator]
  }).compile()
  compiled.push(moduleRef)
  return {
    moduleRef,
    indicator: moduleRef.get(DatabaseHealthIndicator),
    database: moduleRef.get(DatabaseService)
  }
}

/**
 * Makes the fake adapter fail its ping and recognise the failure as an outage.
 *
 * @param reason - The reason its classifier answers.
 * @returns The adapter script.
 */
function outageWith(reason: DatabaseOutageReason): FakeAdapterOptions {
  return {
    ping: () => Promise.reject(new Error(`unreachable ${SENTINEL_HOST}`)),
    classifyError: () => reason
  }
}

describe('DatabaseHealthIndicator', () => {
  afterEach(async () => {
    jest.useRealTimers()
    await Promise.all(compiled.splice(0).map((moduleRef) => moduleRef.close()))
  })

  /**
   * Identity.
   *
   * The indicator is named `database` and carries the discovery marker of the health module.
   */
  it('is named database and marked as a health indicator', async () => {
    // Arrange
    const { indicator } = await compile([{}])

    // Act
    const marker: unknown = new Reflector().get(
      BYMAX_HEALTH_INDICATOR_METADATA,
      DatabaseHealthIndicator
    )

    // Assert
    expect(DATABASE_HEALTH_INDICATOR_NAME).toBe('database')
    expect(indicator.name).toBe('database')
    expect(marker).toBe(true)
  })

  /**
   * All answered.
   *
   * Every connection answers: the status is `up`, every connection is listed `up` and no `reasons`
   * member exists.
   */
  it('reports up when every connection answers', async () => {
    // Arrange
    const { indicator } = await compile([{ name: 'default' }, { name: 'replica' }])

    // Act
    const result = await indicator.check()

    // Assert
    expect(result).toEqual({
      status: 'up',
      details: { connections: { default: 'up', replica: 'up' } }
    })
    expect(result.details).not.toHaveProperty('reasons')
  })

  /**
   * Default name.
   *
   * A connection registered without a name is listed under `default`.
   */
  it('lists an unnamed connection as default', async () => {
    // Arrange
    const { indicator } = await compile([{}])

    // Act
    const result = await indicator.check()

    // Assert
    expect(result).toEqual({ status: 'up', details: { connections: { default: 'up' } } })
  })

  /**
   * Required connection down by an outage.
   *
   * A required connection that fails with an outage turns the status `down` and its reason is the
   * member the adapter classified.
   */
  it('reports down with the outage reason when a required connection is unreachable', async () => {
    // Arrange
    const { indicator } = await compile([
      { name: 'default' },
      { name: 'orders', adapter: outageWith('server_unavailable') }
    ])

    // Act
    const result = await indicator.check()

    // Assert
    expect(result).toEqual({
      status: 'down',
      details: {
        connections: { default: 'up', orders: 'down' },
        reasons: { orders: 'server_unavailable' }
      }
    })
  })

  /**
   * Every member of the closed set.
   *
   * Each reason an adapter can classify comes through unchanged.
   */
  it.each(DATABASE_OUTAGE_REASONS)('copies the outage reason %s', async (reason) => {
    // Arrange
    const { indicator } = await compile([{ adapter: outageWith(reason) }])

    // Act
    const result = await indicator.check()

    // Assert
    expect(result.details).toEqual({
      connections: { default: 'down' },
      reasons: { default: reason }
    })
  })

  /**
   * Required connection down by a failure that is not an outage.
   *
   * A rejection nothing classified is reported as `unknown`, and nothing of it is kept.
   */
  it('reports unknown when a required connection fails with a non-outage error', async () => {
    // Arrange
    const { indicator } = await compile([{ adapter: FAILING_WITH_HOST }])

    // Act
    const result = await indicator.check()

    // Assert
    expect(result).toEqual({
      status: 'down',
      details: { connections: { default: 'down' }, reasons: { default: 'unknown' } }
    })
  })

  /**
   * Optional connection down.
   *
   * A connection with `isRequiredForReadiness: false` is pinged and listed, with its reason, and
   * never decides the status.
   */
  it('lists a failing optional connection without letting it decide the status', async () => {
    // Arrange
    const { indicator } = await compile([
      { name: 'default' },
      { name: 'replica', isRequiredForReadiness: false, adapter: outageWith('connection_lost') }
    ])

    // Act
    const result = await indicator.check()

    // Assert
    expect(result).toEqual({
      status: 'up',
      details: {
        connections: { default: 'up', replica: 'down' },
        reasons: { replica: 'connection_lost' }
      }
    })
  })

  /**
   * Only optional connections.
   *
   * With no connection required, the status is `up` however the optional ones answer.
   */
  it('reports up when no connection is required and every one is down', async () => {
    // Arrange
    const { indicator } = await compile([
      { isRequiredForReadiness: false, adapter: FAILING_WITH_HOST }
    ])

    // Act
    const result = await indicator.check()

    // Assert
    expect(result.status).toBe('up')
    expect(result.details).toEqual({
      connections: { default: 'down' },
      reasons: { default: 'unknown' }
    })
  })

  /**
   * Explicitly required connection.
   *
   * `isRequiredForReadiness: true` decides the status as the default does.
   */
  it('lets an explicitly required connection decide the status', async () => {
    // Arrange
    const { indicator } = await compile([
      { isRequiredForReadiness: true, adapter: FAILING_WITH_HOST }
    ])

    // Act
    const result = await indicator.check()

    // Assert
    expect(result.status).toBe('down')
  })

  /**
   * Deadline.
   *
   * A ping that does not answer within 2000 ms ends at that deadline with the reason `timeout`,
   * and 1999 ms is not enough.
   */
  it('reports down with the timeout reason when a ping exceeds 2000 ms', async () => {
    // Arrange
    const { indicator } = await compile([{ adapter: HANGING }])
    jest.useFakeTimers()

    // Act
    const pending = indicator.check()
    await jest.advanceTimersByTimeAsync(1999)
    const isSettledEarly = await Promise.race([pending.then(() => true), Promise.resolve(false)])
    await jest.advanceTimersByTimeAsync(1)
    const result = await pending

    // Assert
    expect(isSettledEarly).toBe(false)
    expect(result).toEqual({
      status: 'down',
      details: { connections: { default: 'down' }, reasons: { default: 'timeout' } }
    })
  })

  /**
   * Parallel probes.
   *
   * Two hanging connections end together at one deadline, not one after the other.
   */
  it('pings the connections in parallel', async () => {
    // Arrange
    const { indicator } = await compile([
      { name: 'first', adapter: HANGING },
      { name: 'second', adapter: HANGING }
    ])
    jest.useFakeTimers()

    // Act
    const pending = indicator.check()
    await jest.advanceTimersByTimeAsync(2000)
    const result = await pending

    // Assert
    expect(result.details).toEqual({
      connections: { first: 'down', second: 'down' },
      reasons: { first: 'timeout', second: 'timeout' }
    })
  })

  /**
   * Aborted signal.
   *
   * Aborting the aggregator's signal ends every pending ping at once: the result is `down`, the
   * reason `unknown` because an abort is not an outage.
   */
  it('ends every pending ping when the aggregator aborts', async () => {
    // Arrange
    const { indicator } = await compile([
      { name: 'first', adapter: HANGING },
      { name: 'second', adapter: HANGING }
    ])
    const controller = new AbortController()

    // Act
    const pending = indicator.check(controller.signal)
    controller.abort(new Error(`stopped waiting for ${SENTINEL_HOST}`))
    const result = await pending

    // Assert
    expect(result).toEqual({
      status: 'down',
      details: {
        connections: { first: 'down', second: 'down' },
        reasons: { first: 'unknown', second: 'unknown' }
      }
    })
  })

  /**
   * Arguments of the ping.
   *
   * Each ping addresses its connection with the fixed 2000 ms limit and the aggregator's signal
   * itself.
   */
  it('passes the connection, the 2000 ms limit and the signal to every ping', async () => {
    // Arrange
    const { indicator, database } = await compile([{ name: 'first' }, { name: 'second' }])
    const ping = jest.spyOn(database, 'ping')
    const { signal } = new AbortController()

    // Act
    await indicator.check(signal)

    // Assert
    expect(ping).toHaveBeenCalledTimes(2)
    expect(ping).toHaveBeenCalledWith({ connection: 'first', timeoutMs: 2000, signal })
    expect(ping).toHaveBeenCalledWith({ connection: 'second', timeoutMs: 2000, signal })
    expect(ping.mock.calls.map(([options]) => options?.signal)).toEqual([signal, signal])
  })

  /**
   * No signal.
   *
   * Without a signal the ping options carry no `signal` member at all.
   */
  it('leaves the signal out of the ping when the aggregator gave none', async () => {
    // Arrange
    const { indicator, database } = await compile([{ name: 'first' }])
    const ping = jest.spyOn(database, 'ping')

    // Act
    await indicator.check()

    // Assert
    expect(ping).toHaveBeenCalledTimes(1)
    expect(Object.keys(ping.mock.calls[0]?.[0] ?? {})).toEqual(['connection', 'timeoutMs'])
  })

  /**
   * A throw that is not a rejection.
   *
   * A ping that throws before returning a promise is still a down connection with the reason
   * `unknown`, never a rejection of the check.
   */
  it('turns a synchronous throw of the ping into down with unknown', async () => {
    // Arrange
    const { indicator, database } = await compile([{ name: 'first' }])
    jest.spyOn(database, 'ping').mockImplementation(() => {
      throw new Error(`broken ${SENTINEL_HOST}`)
    })

    // Act
    const result = await indicator.check()

    // Assert
    expect(result).toEqual({
      status: 'down',
      details: { connections: { first: 'down' }, reasons: { first: 'unknown' } }
    })
  })

  /**
   * Only an outage carries a reason.
   *
   * A `database.unavailable` whose reason is outside the closed set, one without details, and a
   * different code that happens to carry a valid reason, all read as `unknown`.
   */
  it.each([
    [
      'a reason outside the closed set',
      DATABASE_ERROR_CODES.UNAVAILABLE,
      { reason: 'not_a_reason' }
    ],
    ['no details', DATABASE_ERROR_CODES.UNAVAILABLE, undefined],
    ['another code with a valid reason', DATABASE_ERROR_CODES.NOT_READY, { reason: 'timeout' }]
  ] as const)('reads unknown from a rejection with %s', async (_scenario, code, details) => {
    // Arrange
    const { indicator, database } = await compile([{ name: 'first' }])
    jest.spyOn(database, 'ping').mockRejectedValue(new DatabaseException(code, details))

    // Act
    const result = await indicator.check()

    // Assert
    expect(result.details).toEqual({
      connections: { first: 'down' },
      reasons: { first: 'unknown' }
    })
  })

  /**
   * Fresh results.
   *
   * Two checks return distinct objects, so a consumer that mutates one cannot change the next.
   */
  it('returns a fresh result object on every check', async () => {
    // Arrange
    const { indicator } = await compile([{}])

    // Act
    const first = await indicator.check()
    const second = await indicator.check()

    // Assert
    expect(first).toEqual(second)
    expect(first).not.toBe(second)
    expect(first.details).not.toBe(second.details)
  })

  /**
   * Nothing leaks.
   *
   * The serialised result holds neither the error message, nor the host an error named, nor a
   * stack, nor a cause.
   */
  it('serialises to names and closed-set words only', async () => {
    // Arrange
    const { indicator } = await compile([
      { name: 'orders', adapter: outageWith('unreachable') },
      { name: 'audit', adapter: FAILING_WITH_HOST },
      { name: 'cold', isRequiredForReadiness: false, adapter: HANGING }
    ])
    jest.useFakeTimers()

    // Act
    const pending = indicator.check()
    await jest.advanceTimersByTimeAsync(2000)
    const serialised = JSON.stringify(await pending)

    // Assert
    expect(serialised).not.toContain(SENTINEL_HOST)
    expect(serialised).not.toContain('ECONNREFUSED')
    expect(serialised).not.toContain('message')
    expect(serialised).not.toContain('stack')
    expect(serialised).not.toContain('cause')
    expect(serialised).not.toContain('Error')
  })
})
