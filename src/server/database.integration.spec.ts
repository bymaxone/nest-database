/**
 * Consumer-style integration test of the core.
 *
 * Layer: integration.
 * Goal: an application that imports only the package specifiers registers two connections on the
 * fake adapter, injects `DatabaseService` into its own provider, reads handles, pings, turns an
 * outage into `database.unavailable` with `guard`, reads the tally, and shuts down in reverse order.
 * Mocks: the fake adapter of `./testing`; no socket.
 */
import { Inject, Injectable } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BymaxDatabaseModule,
  DATABASE_ERROR_CODES,
  DatabaseException,
  DatabaseService
} from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import type { DatabaseAdapterContext, IDatabaseAdapterObserver } from '@bymax-one/nest-database'
import type { TestingModule } from '@nestjs/testing'

/** The native handle of the default connection. */
const DEFAULT_HANDLE = Object.freeze({ kind: 'default-pool' })

/** The native handle of the replica connection. */
const REPLICA_HANDLE = Object.freeze({ kind: 'replica-pool' })

/** The driver error the default connection recognises as an outage. */
const DRIVER_OUTAGE = new Error('driver: server closed the connection unexpectedly')

/** What the test records while the application runs. */
interface Rig {
  /** The compiled application module. */
  readonly moduleRef: TestingModule
  /** The application's own repository. */
  readonly repository: OrdersRepository
  /** What each adapter was asked to do, in order. */
  readonly log: string[]
  /** The observer each adapter was handed at `open`, by connection. */
  readonly observers: Map<string, IDatabaseAdapterObserver>
}

/** A provider shaped like the repository of the usage example. */
@Injectable()
class OrdersRepository {
  /**
   * @param database - The core service.
   */
  constructor(@Inject(DatabaseService) readonly database: DatabaseService) {}

  /**
   * Reads the handle of a connection, the way a repository obtains its pool.
   *
   * @param name - The connection, `default` when omitted.
   * @returns The native handle.
   */
  handleOf(name?: string): unknown {
    return this.database.handle(name)
  }

  /**
   * Runs work through `guard`, the way a queue worker does.
   *
   * @param work - The database work.
   * @returns What it resolved.
   */
  countPending<T>(work: () => Promise<T>): Promise<T> {
    return this.database.guard(work)
  }
}

/**
 * Builds the application: two connections registered with `forRootAsync`.
 *
 * @returns The application, its repository and what the adapters recorded.
 */
async function buildApplication(): Promise<Rig> {
  const log: string[] = []
  const observers = new Map<string, IDatabaseAdapterObserver>()
  const adapterFor = (name: string, handle: object): ReturnType<typeof createFakeAdapter<object>> =>
    createFakeAdapter({
      handle,
      onOpen: (context: DatabaseAdapterContext) => {
        observers.set(context.connectionName, context.observer)
        log.push(`open:${name}`)
      },
      ping: () => {
        log.push(`ping:${name}`)
        return Promise.resolve()
      },
      classifyError: (error) =>
        name === 'default' && error === DRIVER_OUTAGE ? 'connection_lost' : null,
      close: () => {
        log.push(`close:${name}`)
        return Promise.resolve({ isGraceful: true, destroyedConnections: 0 })
      }
    })
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxDatabaseModule.forRootAsync({
        useFactory: () => ({
          connections: [
            { name: 'default', adapter: adapterFor('default', DEFAULT_HANDLE) },
            { name: 'replica', adapter: adapterFor('replica', REPLICA_HANDLE) }
          ]
        })
      })
    ],
    providers: [OrdersRepository]
  }).compile()
  await moduleRef.init()
  return { moduleRef, repository: moduleRef.get(OrdersRepository), log, observers }
}

describe('the core, as an application uses it', () => {
  /** The repository gets the fake's own object, on each connection. */
  it('hands the fake handle of each connection to the repository', async () => {
    // Arrange
    const { repository } = await buildApplication()

    // Act
    const onDefault = repository.handleOf()
    const onReplica = repository.handleOf('replica')

    // Assert
    expect(onDefault).toBe(DEFAULT_HANDLE)
    expect(onReplica).toBe(REPLICA_HANDLE)
  })

  /** Both connections answer a ping, and boot pinged both in order. */
  it('pings both connections', async () => {
    // Arrange
    const { repository, log } = await buildApplication()
    log.length = 0

    // Act
    await repository.database.ping()
    await repository.database.ping({ connection: 'replica' })

    // Assert
    expect(log).toStrictEqual(['ping:default', 'ping:replica'])
    await expect(repository.database.isHealthy({ connection: 'replica' })).resolves.toBe(true)
  })

  /** The boot pinged every connection in declaration order after opening them. */
  it('opens both adapters, then pings both at boot', async () => {
    // Arrange / Act
    const { log } = await buildApplication()

    // Assert
    expect(log).toStrictEqual(['open:default', 'open:replica', 'ping:default', 'ping:replica'])
  })

  /** A snapshot names the connection it describes. */
  it('names the connection in each pool snapshot', async () => {
    // Arrange
    const { repository } = await buildApplication()

    // Act
    const onDefault = repository.database.poolSnapshot()
    const onReplica = repository.database.poolSnapshot('replica')

    // Assert
    expect(onDefault.connection).toBe('default')
    expect(onReplica.connection).toBe('replica')
    expect(onReplica.engine).toBe('fake')
  })

  /** The scripted outage becomes `database.unavailable`, with the driver's error on `cause`. */
  it('turns a scripted outage into database.unavailable with the original on cause', async () => {
    // Arrange
    const { repository } = await buildApplication()

    // Act
    const error = await repository
      .countPending(() => Promise.reject(DRIVER_OUTAGE))
      .catch((caught: unknown) => caught)

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect((error as DatabaseException).details).toStrictEqual({
      connection: 'default',
      reason: 'connection_lost'
    })
    expect((error as DatabaseException).cause).toBe(DRIVER_OUTAGE)
    expect((error as DatabaseException).getStatus()).toBe(503)
  })

  /** Anything else leaves `guard` untouched. */
  it('rethrows a non-outage error by identity', async () => {
    // Arrange
    const { repository } = await buildApplication()
    const failure = new Error('duplicate key value')

    // Act
    const error = await repository
      .countPending(() => Promise.reject(failure))
      .catch((caught: unknown) => caught)

    // Assert
    expect(error).toBe(failure)
  })

  /** What the work resolves comes back as it is. */
  it('returns what the guarded work resolves', async () => {
    // Arrange
    const { repository } = await buildApplication()

    // Act
    const pending = await repository.countPending(() => Promise.resolve(42))

    // Assert
    expect(pending).toBe(42)
  })

  /** Without a connection name, `translateOutage` finds the connection that recognises the error. */
  it('attributes an outage to the connection that recognises it', async () => {
    // Arrange
    const { repository } = await buildApplication()

    // Act
    const exception = repository.database.translateOutage(DRIVER_OUTAGE)

    // Assert
    expect(exception?.details).toStrictEqual({ connection: 'default', reason: 'connection_lost' })
  })

  /** The acquisitions the fake reports are in the tally of their connection. */
  it('reflects the acquisitions the fake reported in the tally', async () => {
    // Arrange
    const { repository, observers } = await buildApplication()
    observers.get('replica')?.acquire({ pool: 'application', durationMs: 12, outcome: 'acquired' })
    observers.get('replica')?.acquire({ pool: 'application', durationMs: 3, outcome: 'timeout' })

    // Act
    const replica = repository.database.tallySnapshot('replica')
    const primary = repository.database.tallySnapshot()

    // Assert
    expect(replica.application.acquisitions.acquired).toStrictEqual({ count: 1, totalMs: 12 })
    expect(replica.application.acquisitions.timeout).toStrictEqual({ count: 1, totalMs: 3 })
    expect(primary.application.acquisitions.acquired).toStrictEqual({ count: 0, totalMs: 0 })
  })

  /** Shutdown closes the replica first, then the default. */
  it('closes replica then default at shutdown', async () => {
    // Arrange
    const { moduleRef, log } = await buildApplication()
    log.length = 0

    // Act
    await moduleRef.close()

    // Assert
    expect(log).toStrictEqual(['close:replica', 'close:default'])
  })
})
