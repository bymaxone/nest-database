/**
 * Unit tests for `BymaxDatabaseModule`.
 *
 * Layer: unit.
 * Goal: registration with `forRoot` and the three forms of `forRootAsync` for one and for eight
 * connections; validation at the moment the specification names; the global flag read at the call
 * site; adapters opened in declaration order while the providers are built, pinged at
 * `OnModuleInit`, and closed in reverse order at shutdown, after the HTTP server stopped and within
 * the shutdown deadline; boot failures by identity or as `database.unavailable`.
 * Mocks: fake adapters and one local HTTP listener that carries no database traffic.
 */
import 'reflect-metadata'

import { Inject, Injectable, Module } from '@nestjs/common'
import { APP_INTERCEPTOR, DiscoveryModule, DiscoveryService } from '@nestjs/core'
import { Test } from '@nestjs/testing'

import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { ScriptedOutageError, recognisingAdapter } from '../../test/support/outage-helpers'
import {
  BYMAX_DATABASE_EVENTS,
  BYMAX_DATABASE_OPTIONS,
  MAX_DATABASE_CONNECTIONS
} from './bymax-database.constants'
import { BymaxDatabaseModule } from './bymax-database.module'
import { DATABASE_ERROR_CODES } from './errors/database-error-codes'
import { DatabaseException } from './errors/database.exception'
import { DatabaseOutageInterceptor } from './outage/database-outage.interceptor'
import { DatabaseService } from './services/database.service'

import type { DatabaseEventName } from '../shared'
import type { IDatabaseAdapter } from './interfaces/database-adapter.interface'
import type { BymaxDatabaseModuleOptions } from './interfaces/database-module-options.interface'
import type { DatabaseOutageClassifier } from './outage/classify'
import type { DynamicModule, Provider } from '@nestjs/common'
import type { TestingModule } from '@nestjs/testing'

/** What the recording adapters write into, in the order things happen. */
type Log = string[]

/** The names of eight connections. */
const EIGHT_NAMES = Object.freeze(namesOf(MAX_DATABASE_CONNECTIONS))

/**
 * Names `count` connections `c1`, `c2` and so on.
 *
 * @param count - How many names.
 * @returns The names, in order.
 */
function namesOf(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `c${String(index + 1)}`)
}

/** What an injected settings provider resolves to. */
const SETTINGS = Symbol('SETTINGS')

/**
 * Builds a fake adapter that writes what it is asked to do into a log.
 *
 * @param name - The label the entries carry.
 * @param log - Where the entries are written.
 * @param overrides - Members of the adapter to replace.
 * @returns The adapter.
 */
function recording(
  name: string,
  log: Log,
  overrides: Partial<IDatabaseAdapter> = {}
): IDatabaseAdapter {
  const adapter = createFakeAdapter({
    onOpen: () => log.push(`open:${name}`),
    ping: () => {
      log.push(`ping:${name}`)
      return Promise.resolve()
    },
    close: () => {
      log.push(`close:${name}`)
      return Promise.resolve({ isGraceful: true, destroyedConnections: 0 })
    }
  })
  return Object.assign(adapter, overrides)
}

/**
 * Builds the options of a registration of `count` connections.
 *
 * @param count - One registers an unnamed connection; more register `c1`, `c2` and so on.
 * @param log - Where the adapters write.
 * @param extra - Further options.
 * @returns The options.
 */
function optionsOf(
  count: number,
  log: Log,
  extra: Partial<BymaxDatabaseModuleOptions> = {}
): BymaxDatabaseModuleOptions {
  const connections =
    count === 1
      ? [{ adapter: recording('default', log) }]
      : namesOf(count).map((name) => ({ name, adapter: recording(name, log) }))
  return { connections, ...extra }
}

/**
 * Compiles a testing module around a registration.
 *
 * @param registration - The dynamic module.
 * @param extraImports - Further imports.
 * @returns The compiled module.
 */
function compile(
  registration: DynamicModule,
  extraImports: DynamicModule[] = []
): Promise<TestingModule> {
  return Test.createTestingModule({ imports: [registration, ...extraImports] }).compile()
}

/**
 * Returns how a promise ended.
 *
 * @param promise - The promise.
 * @returns The rejection, or `undefined` when it resolved.
 */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error
  )
}

/**
 * Returns what a call throws.
 *
 * @param run - The call.
 * @returns The thrown value, or `undefined`.
 */
function thrownBy(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

/** Builds the options the factory classes hand out. */
@Injectable()
class OptionsFactory {
  /**
   * @param settings - How many connections to register.
   */
  constructor(@Inject(SETTINGS) private readonly settings: { count: number; log: Log }) {}

  /**
   * Builds the options.
   *
   * @returns The options.
   */
  create(): BymaxDatabaseModuleOptions {
    return optionsOf(this.settings.count, this.settings.log)
  }
}

/** Provides the settings the factories inject, and the factory class `useExisting` points at. */
@Module({})
class SettingsModule {
  /**
   * Registers the settings.
   *
   * @param settings - What the factories read.
   * @returns The dynamic module.
   */
  static with(settings: { count: number; log: Log }): DynamicModule {
    const providers: Provider[] = [{ provide: SETTINGS, useValue: settings }, OptionsFactory]
    return { module: SettingsModule, providers, exports: [SETTINGS, OptionsFactory] }
  }
}

/** A registration of the database module, by the way the options are produced. */
type AsyncForm = 'useFactory' | 'useClass' | 'useExisting'

/**
 * Registers the module asynchronously in one of the three forms.
 *
 * @param form - How the options are produced.
 * @param count - How many connections.
 * @param log - Where the adapters write.
 * @param isGlobal - The flag, when the test gives one.
 * @returns The compiled module.
 */
function compileAsync(
  form: AsyncForm,
  count: number,
  log: Log,
  isGlobal?: boolean
): Promise<TestingModule> {
  const settings = SettingsModule.with({ count, log })
  const flag = isGlobal === undefined ? {} : { isGlobal }
  const registration =
    form === 'useFactory'
      ? BymaxDatabaseModule.forRootAsync({
          imports: [settings],
          inject: [SETTINGS],
          useFactory: (injected: { count: number; log: Log }) =>
            optionsOf(injected.count, injected.log),
          ...flag
        })
      : BymaxDatabaseModule.forRootAsync({
          imports: [settings],
          ...(form === 'useClass' ? { useClass: OptionsFactory } : { useExisting: OptionsFactory }),
          ...flag
        })
  return compile(registration, form === 'useClass' ? [settings] : [])
}

describe('forRoot', () => {
  /** One unnamed connection is `default`. */
  it('registers one unnamed connection as default', async () => {
    // Arrange
    const log: Log = []

    // Act
    const moduleRef = await compile(BymaxDatabaseModule.forRoot(optionsOf(1, log)))

    // Assert
    const service = moduleRef.get(DatabaseService)
    expect(service.connectionNames()).toStrictEqual(['default'])
    expect(service.engineOf()).toBe('fake')
  })

  /** The largest registration the options accept. */
  it('registers eight named connections in declaration order', async () => {
    // Arrange
    const log: Log = []

    // Act
    const moduleRef = await compile(BymaxDatabaseModule.forRoot(optionsOf(8, log)))

    // Assert
    expect(moduleRef.get(DatabaseService).connectionNames()).toStrictEqual([...EIGHT_NAMES])
  })

  /** One more than the limit is refused where it is written, and nothing was opened. */
  it('refuses nine connections synchronously and opens no adapter', () => {
    // Arrange
    const log: Log = []
    const nine = Array.from({ length: 9 }, (_, index) => ({
      name: `c${String(index + 1)}`,
      adapter: recording(`c${String(index + 1)}`, log)
    }))

    // Act
    const error = thrownBy(() => BymaxDatabaseModule.forRoot({ connections: nine }))

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(log).toStrictEqual([])
  })

  /** Options that are not options at all fail the same way. */
  it.each([[undefined], [null], ['connections'], [{}], [{ connections: [] }]])(
    'refuses the options %p when forRoot is called',
    (options: unknown) => {
      // Arrange / Act
      const error = thrownBy(() =>
        BymaxDatabaseModule.forRoot(options as BymaxDatabaseModuleOptions)
      )

      // Assert
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    }
  )

  /** The module exports the service and the two public tokens. */
  it('exports DatabaseService, the options and the events', async () => {
    // Arrange
    const log: Log = []
    const onEvent = jest.fn()
    const options = optionsOf(1, log, { events: { onEvent } })

    // Act
    const consumer = await Test.createTestingModule({
      imports: [BymaxDatabaseModule.forRoot(options)]
    }).compile()
    const exported = Reflect.getMetadata('exports', BymaxDatabaseModule) as unknown

    // Assert
    expect(exported).toStrictEqual([DatabaseService, BYMAX_DATABASE_OPTIONS, BYMAX_DATABASE_EVENTS])
    expect(consumer.get(DatabaseService)).toBeInstanceOf(DatabaseService)
    expect(consumer.get<BymaxDatabaseModuleOptions>(BYMAX_DATABASE_OPTIONS).connections).toBe(
      options.connections
    )
    expect(typeof consumer.get<{ onEvent: unknown }>(BYMAX_DATABASE_EVENTS).onEvent).toBe(
      'function'
    )
  })

  /** The options an application injects are the ones it gave, without the module flag. */
  it('leaves isGlobal out of BYMAX_DATABASE_OPTIONS', async () => {
    // Arrange
    const log: Log = []

    // Act
    const moduleRef = await compile(
      BymaxDatabaseModule.forRoot({ ...optionsOf(1, log), isGlobal: false })
    )

    // Assert
    expect(moduleRef.get(BYMAX_DATABASE_OPTIONS)).not.toHaveProperty('isGlobal')
  })
})

describe.each<AsyncForm>(['useFactory', 'useClass', 'useExisting'])(
  'forRootAsync with %s',
  (form) => {
    /** One connection. */
    it('registers one unnamed connection as default', async () => {
      // Arrange
      const log: Log = []

      // Act
      const moduleRef = await compileAsync(form, 1, log)

      // Assert
      expect(moduleRef.get(DatabaseService).connectionNames()).toStrictEqual(['default'])
    })

    /** The most the options accept. */
    it('registers eight named connections in declaration order', async () => {
      // Arrange
      const log: Log = []

      // Act
      const moduleRef = await compileAsync(form, 8, log)

      // Assert
      expect(moduleRef.get(DatabaseService).connectionNames()).toStrictEqual([...EIGHT_NAMES])
      expect(log).toStrictEqual(EIGHT_NAMES.map((name) => `open:${name}`))
    })

    /** One more than the limit: the factory resolves nine and the module fails to initialise. */
    it('fails the initialisation for nine connections and opens no adapter', async () => {
      // Arrange
      const log: Log = []

      // Act
      const error = await rejectionOf(compileAsync(form, 9, log))

      // Assert
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
      expect(log).toStrictEqual([])
    })
  }
)

describe('forRootAsync validation', () => {
  /** A factory that resolves options that are not options. */
  it.each([[undefined], [null], [{}]])(
    'fails the module with invalid_options when the factory resolves %p',
    async (resolved: unknown) => {
      // Arrange
      const registration = BymaxDatabaseModule.forRootAsync({
        useFactory: () => resolved as BymaxDatabaseModuleOptions
      })

      // Act
      const error = await rejectionOf(compile(registration))

      // Assert
      expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    }
  )

  /** An invalid second connection stops the boot before the first one opens. */
  it('validates every connection before any adapter opens', async () => {
    // Arrange
    const log: Log = []
    const registration = BymaxDatabaseModule.forRootAsync({
      useFactory: () => ({
        connections: [
          { name: 'a', adapter: recording('a', log) },
          { name: 'Not-Valid', adapter: recording('b', log) }
        ]
      })
    })

    // Act
    const error = await rejectionOf(compile(registration))

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
    expect(log).toStrictEqual([])
  })

  /** An async factory is awaited. */
  it('awaits a factory that returns a promise', async () => {
    // Arrange
    const log: Log = []
    const registration = BymaxDatabaseModule.forRootAsync({
      useFactory: () => Promise.resolve(optionsOf(2, log))
    })

    // Act
    const moduleRef = await compile(registration)

    // Assert
    expect(moduleRef.get(DatabaseService).connectionNames()).toStrictEqual(['c1', 'c2'])
  })
})

describe('global flag', () => {
  /** A module that never imports the database module. */
  @Injectable()
  class Consumer {
    /**
     * @param service - The injected service.
     */
    constructor(@Inject(DatabaseService) readonly service: DatabaseService) {}
  }

  /** The sibling that wants `DatabaseService` without importing its module. */
  @Module({ providers: [Consumer] })
  class SiblingModule {}

  /**
   * Compiles the database module beside the sibling.
   *
   * @param registration - The dynamic module.
   * @returns The compiled module.
   */
  function withSibling(registration: DynamicModule): Promise<TestingModule> {
    return Test.createTestingModule({ imports: [registration, SiblingModule] }).compile()
  }

  /** By default the module is global. */
  it('is global by default for forRoot', async () => {
    // Arrange
    const log: Log = []
    const registration = BymaxDatabaseModule.forRoot(optionsOf(1, log))

    // Act
    const moduleRef = await withSibling(registration)

    // Assert
    expect(registration.global).toBe(true)
    expect(moduleRef.get(Consumer).service).toBeInstanceOf(DatabaseService)
  })

  /** `isGlobal: undefined` is not `false`. */
  it('is global when isGlobal is given as undefined', () => {
    // Arrange
    const log: Log = []

    // Act
    const registration = BymaxDatabaseModule.forRoot({
      ...optionsOf(1, log),
      isGlobal: undefined
    } as unknown as BymaxDatabaseModuleOptions)

    // Assert
    expect(registration.global).toBe(true)
  })

  /** `isGlobal: true` and `false` are honoured. */
  it.each([[true], [false]])('maps isGlobal %p onto DynamicModule.global', (isGlobal: boolean) => {
    // Arrange
    const log: Log = []

    // Act
    const registration = BymaxDatabaseModule.forRoot({ ...optionsOf(1, log), isGlobal })

    // Assert
    expect(registration.global).toBe(isGlobal)
  })

  /** With `false` the sibling cannot resolve the service. */
  it('hides DatabaseService from a module that does not import it when isGlobal is false', async () => {
    // Arrange
    const log: Log = []
    const registration = BymaxDatabaseModule.forRoot({ ...optionsOf(1, log), isGlobal: false })

    // Act
    const error = await rejectionOf(withSibling(registration))

    // Assert
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('DatabaseService')
  })

  /** The flag of `forRootAsync` is read at the call site. */
  it('is global by default for forRootAsync and hidden with isGlobal false', async () => {
    // Arrange
    const log: Log = []
    const factory = { useFactory: (): BymaxDatabaseModuleOptions => optionsOf(1, log) }

    // Act
    const global = BymaxDatabaseModule.forRootAsync(factory)
    const local = BymaxDatabaseModule.forRootAsync({ ...factory, isGlobal: false })
    const hidden = await rejectionOf(withSibling(local))

    // Assert
    expect(global.global).toBe(true)
    expect(local.global).toBe(false)
    expect(hidden).toBeInstanceOf(Error)
    await expect(withSibling(global)).resolves.toBeDefined()
  })

  /** A module that imports the local registration does see the service. */
  it('lets an importing module inject the service when isGlobal is false', async () => {
    // Arrange
    const log: Log = []
    const registration = BymaxDatabaseModule.forRoot({ ...optionsOf(1, log), isGlobal: false })

    @Module({ imports: [registration], providers: [Consumer] })
    class ImportingModule {}

    // Act
    const moduleRef = await Test.createTestingModule({ imports: [ImportingModule] }).compile()

    // Assert
    expect(moduleRef.get(Consumer).service).toBeInstanceOf(DatabaseService)
  })
})

describe('providers', () => {
  /** No provider is request- or transient-scoped, and the module has no destroy hook. */
  it('declares no scope on any provider and no onModuleDestroy', () => {
    // Arrange
    const log: Log = []
    const registration = BymaxDatabaseModule.forRoot(optionsOf(1, log))
    const declared: unknown[] = [
      ...(registration.providers ?? []),
      ...(Reflect.getMetadata('providers', BymaxDatabaseModule) as unknown[])
    ]

    // Act
    const scoped = declared.filter(
      (provider) =>
        (typeof provider === 'object' && provider !== null && 'scope' in provider) ||
        (typeof provider === 'function' &&
          Reflect.getMetadata('scope:options', provider) !== undefined)
    )

    // Assert
    expect(scoped).toStrictEqual([])
    expect(BymaxDatabaseModule.prototype).not.toHaveProperty('onModuleDestroy')
    expect(declared.length).toBeGreaterThan(0)
  })
})

describe('lifecycle order', () => {
  /** The adapters open while the providers are built, before `init`, in declaration order. */
  it('opens the adapters in declaration order during compile and pings nothing yet', async () => {
    // Arrange
    const log: Log = []

    // Act
    await compile(BymaxDatabaseModule.forRoot(optionsOf(3, log)))

    // Assert
    expect(log).toStrictEqual(['open:c1', 'open:c2', 'open:c3'])
  })

  /** The handle is available as soon as the providers are built. */
  it('has handles before init', async () => {
    // Arrange
    const log: Log = []
    const handle = { kind: 'ready' }
    const adapter = createFakeAdapter({ handle })

    // Act
    const moduleRef = await compile(BymaxDatabaseModule.forRoot({ connections: [{ adapter }] }))

    // Assert
    expect(moduleRef.get(DatabaseService).handle()).toBe(handle)
    expect(log).toStrictEqual([])
  })

  /** The boot ping follows `init`, in declaration order, and skips a lazy connection. */
  it('pings at init in declaration order, skipping a lazy connection', async () => {
    // Arrange
    const log: Log = []
    const moduleRef = await compile(
      BymaxDatabaseModule.forRoot({
        connections: [
          { name: 'a', adapter: recording('a', log) },
          { name: 'b', adapter: recording('b', log), isLazy: true },
          { name: 'c', adapter: recording('c', log) }
        ]
      })
    )
    log.length = 0

    // Act
    await moduleRef.init()

    // Assert
    expect(log).toStrictEqual(['ping:a', 'ping:c'])
  })

  /** `ready` is emitted for each connection that answered. */
  it('emits ready after each boot ping', async () => {
    // Arrange
    const log: Log = []
    const events: [DatabaseEventName, Record<string, unknown>][] = []
    const moduleRef = await compile(
      BymaxDatabaseModule.forRoot({
        ...optionsOf(2, log),
        events: { onEvent: (event, data) => events.push([event, { ...data }]) }
      })
    )

    // Act
    await moduleRef.init()

    // Assert
    expect(events.map(([event, data]) => `${event}:${String(data.connection)}`)).toStrictEqual([
      'pool_opened:c1',
      'pool_opened:c2',
      'ready:c1',
      'ready:c2'
    ])
  })

  /** Shutdown closes in reverse declaration order. */
  it('closes in reverse declaration order at shutdown', async () => {
    // Arrange
    const log: Log = []
    const moduleRef = await compile(BymaxDatabaseModule.forRoot(optionsOf(3, log)))
    await moduleRef.init()
    log.length = 0

    // Act
    await moduleRef.close()

    // Assert
    expect(log).toStrictEqual(['close:c3', 'close:c2', 'close:c1'])
  })

  /** The service refuses a handle once shutdown ran. */
  it('answers not_ready with reason closed after shutdown', async () => {
    // Arrange
    const log: Log = []
    const moduleRef = await compile(BymaxDatabaseModule.forRoot(optionsOf(1, log)))
    await moduleRef.init()
    await moduleRef.close()

    // Act
    const error = thrownBy(() => moduleRef.get(DatabaseService).handle())

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.NOT_READY)
    expect((error as DatabaseException).details).toStrictEqual({ reason: 'closed' })
  })

  /**
   * After the HTTP server (AC-10).
   *
   * A real application listens on an ephemeral local port; every pool closes after the server
   * emitted `close`, not before.
   */
  it('closes every connection after the HTTP server has stopped', async () => {
    // Arrange
    const log: Log = []
    const moduleRef = await compile(BymaxDatabaseModule.forRoot(optionsOf(2, log)))
    const app = moduleRef.createNestApplication()
    await app.init()
    await app.listen(0)
    const server = app.getHttpServer() as { on: (event: 'close', run: () => void) => void }
    server.on('close', () => log.push('server:close'))
    log.length = 0

    // Act
    await app.close()

    // Assert
    expect(log).toStrictEqual(['server:close', 'close:c2', 'close:c1'])
  })
})

describe('shutdown deadline', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    expect(jest.getTimerCount()).toBe(0)
    jest.useRealTimers()
  })

  /** A close that overruns the deadline: shutdown resolves and reports the destroyed count. */
  it('reports shutdown_timeout with the destroyed count and still resolves', async () => {
    // Arrange
    const events: [DatabaseEventName, Record<string, unknown>][] = []
    const slow = createFakeAdapter({
      close: (options) =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({ isGraceful: false, destroyedConnections: 3 })
          }, options.deadlineMs)
        })
    })
    jest.useRealTimers()
    const moduleRef = await compile(
      BymaxDatabaseModule.forRoot({
        connections: [{ adapter: slow, isLazy: true }],
        shutdownTimeoutMs: 100,
        events: { onEvent: (event, data) => events.push([event, { ...data }]) }
      })
    )
    jest.useFakeTimers()
    await moduleRef.init()

    // Act
    const closing = moduleRef.close()
    await jest.advanceTimersByTimeAsync(100)
    await closing

    // Assert
    const timeouts = events.filter(([event]) => event === 'shutdown_timeout')
    expect(timeouts).toStrictEqual([
      ['shutdown_timeout', { connection: 'default', engine: 'fake', destroyedConnections: 3 }]
    ])
  })

  /** An adapter that never answers: the wait ends and the count is unknown. */
  it('gives up on an adapter that never answers close', async () => {
    // Arrange
    const events: [DatabaseEventName, Record<string, unknown>][] = []
    const hung = createFakeAdapter({
      close: () =>
        new Promise(() => {
          // Never settles.
        })
    })
    jest.useRealTimers()
    const moduleRef = await compile(
      BymaxDatabaseModule.forRoot({
        connections: [{ adapter: hung, isLazy: true }],
        shutdownTimeoutMs: 100,
        events: { onEvent: (event, data) => events.push([event, { ...data }]) }
      })
    )
    jest.useFakeTimers()
    await moduleRef.init()

    // Act
    const closing = moduleRef.close()
    await jest.advanceTimersByTimeAsync(1100)
    await closing

    // Assert
    expect(
      events.find(([event]) => event === 'shutdown_timeout')?.[1].destroyedConnections
    ).toBeNull()
  })

  /** The largest deadline the option accepts closes a prompt adapter without waiting for it. */
  it('closes promptly with the largest accepted shutdownTimeoutMs', async () => {
    // Arrange
    const log: Log = []
    jest.useRealTimers()
    const moduleRef = await compile(
      BymaxDatabaseModule.forRoot({ ...optionsOf(2, log), shutdownTimeoutMs: 2_147_483_647 })
    )
    jest.useFakeTimers()
    await moduleRef.init()
    log.length = 0

    // Act
    await moduleRef.close()

    // Assert
    expect(log).toStrictEqual(['close:c2', 'close:c1'])
  })
})

describe('boot failure', () => {
  /** An outage at boot stops `init` with `database.unavailable` naming the connection. */
  it('fails init with unavailable naming the connection when a ping is an outage', async () => {
    // Arrange
    const log: Log = []
    const outage = new Error('connect ECONNREFUSED 10.0.0.9:5432')
    const classify: DatabaseOutageClassifier = (error) => (error === outage ? 'unreachable' : null)
    const moduleRef = await compile(
      BymaxDatabaseModule.forRoot({
        connections: [
          { name: 'a', adapter: recording('a', log) },
          {
            name: 'b',
            adapter: recording('b', log, { ping: () => Promise.reject(outage) }),
            outageClassifiers: [classify]
          }
        ]
      })
    )

    // Act
    const error = await rejectionOf(moduleRef.init())

    // Assert
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect((error as DatabaseException).details).toStrictEqual({
      connection: 'b',
      reason: 'unreachable'
    })
    expect((error as DatabaseException).cause).toBe(outage)
    expect(JSON.stringify((error as DatabaseException).getResponse())).not.toContain('10.0.0.9')
    await moduleRef.close()
  })

  /** The deadline of the boot ping is the service's own. */
  it('fails init with reason timeout when the boot ping never answers', async () => {
    // Arrange
    jest.useFakeTimers()
    const adapter = createFakeAdapter({
      ping: () =>
        new Promise(() => {
          // Never settles.
        })
    })
    jest.useRealTimers()
    const moduleRef = await compile(BymaxDatabaseModule.forRoot({ connections: [{ adapter }] }))
    jest.useFakeTimers()

    // Act
    const outcome = rejectionOf(moduleRef.init())
    await jest.advanceTimersByTimeAsync(2000)
    const error = await outcome
    jest.useRealTimers()
    await moduleRef.close()

    // Assert
    expect((error as DatabaseException).details).toStrictEqual({
      connection: 'default',
      reason: 'timeout'
    })
  })

  /** A failure that is not an outage reaches the caller exactly as it was. */
  it('fails init with the original error by identity for a non-outage failure', async () => {
    // Arrange
    const log: Log = []
    const failure = new Error('password authentication failed')
    const moduleRef = await compile(
      BymaxDatabaseModule.forRoot({
        connections: [
          { adapter: recording('default', log, { ping: () => Promise.reject(failure) }) }
        ]
      })
    )

    // Act
    const error = await rejectionOf(moduleRef.init())

    // Assert
    expect(error).toBe(failure)
    await moduleRef.close()
  })

  /** A lazy connection that is down does not stop the boot. */
  it('does not ping a lazy connection, so its failure cannot stop init', async () => {
    // Arrange
    const log: Log = []
    const moduleRef = await compile(
      BymaxDatabaseModule.forRoot({
        connections: [
          {
            adapter: recording('default', log, { ping: () => Promise.reject(new Error('down')) }),
            isLazy: true
          }
        ]
      })
    )

    // Act / Assert
    await expect(moduleRef.init()).resolves.toBe(moduleRef)
    await moduleRef.close()
  })

  /** A failed open closes what already opened, and compile rejects with the adapter's error. */
  it('fails compile with the adapter error by identity and closes the pools already open', async () => {
    // Arrange
    const log: Log = []
    const failure = new Error('driver missing')
    const registration = BymaxDatabaseModule.forRoot({
      connections: [
        { name: 'a', adapter: recording('a', log) },
        { name: 'b', adapter: createFakeAdapter({ open: () => Promise.reject(failure) }) }
      ]
    })

    // Act
    const error = await rejectionOf(compile(registration))

    // Assert
    expect(error).toBe(failure)
    expect(log).toStrictEqual(['open:a', 'close:a'])
  })
})

describe('outage interceptor binding', () => {
  /**
   * Reads the interceptors NestJS applies to every handler of the compiled application: the
   * instances of the providers whose factory injects the service and the options.
   *
   * @param moduleRef - The compiled module, which imports `DiscoveryModule`.
   * @returns The bound instances, in registration order.
   */
  function globalInterceptors(moduleRef: TestingModule): unknown[] {
    return moduleRef
      .get(DiscoveryService)
      .getProviders()
      .filter(
        (wrapper) =>
          wrapper.inject?.length === 2 &&
          wrapper.inject[0] === DatabaseService &&
          wrapper.inject[1] === BYMAX_DATABASE_OPTIONS
      )
      .map((wrapper) => wrapper.instance as unknown)
  }

  /**
   * Compiles a registration beside `DiscoveryModule`, which lists the providers.
   *
   * @param registration - The dynamic module.
   * @returns The compiled module.
   */
  function compileWithDiscovery(registration: DynamicModule): Promise<TestingModule> {
    return Test.createTestingModule({ imports: [registration, DiscoveryModule] }).compile()
  }

  /**
   * Builds the options of one recognising connection.
   *
   * @param extra - Further options.
   * @returns The options.
   */
  function recognisingOptions(
    extra: Partial<BymaxDatabaseModuleOptions> = {}
  ): BymaxDatabaseModuleOptions {
    return { connections: [{ adapter: recognisingAdapter() }], ...extra }
  }

  /** The module lists the binding among its providers and does not export it. */
  it('lists exactly one APP_INTERCEPTOR factory among the providers, not the exports', () => {
    // Arrange
    const providers = Reflect.getMetadata('providers', BymaxDatabaseModule) as readonly unknown[]
    const exported = Reflect.getMetadata('exports', BymaxDatabaseModule) as readonly unknown[]

    // Act
    const bound = providers.filter(
      (provider) =>
        typeof provider === 'object' &&
        provider !== null &&
        'provide' in provider &&
        provider.provide === APP_INTERCEPTOR
    )

    // Assert
    expect(bound).toHaveLength(1)
    expect(bound[0]).toMatchObject({
      inject: [DatabaseService, BYMAX_DATABASE_OPTIONS]
    })
    expect(bound[0]).not.toHaveProperty('scope')
    expect(exported).not.toContain(APP_INTERCEPTOR)
  })

  /** Option absent: one global interceptor, the translating class. */
  it('binds the translating interceptor when forRoot gives no option', async () => {
    // Arrange / Act
    const moduleRef = await compileWithDiscovery(BymaxDatabaseModule.forRoot(recognisingOptions()))

    // Assert
    const [bound, ...others] = globalInterceptors(moduleRef)
    expect(bound).toBeInstanceOf(DatabaseOutageInterceptor)
    expect(others).toStrictEqual([])
  })

  /** Option `true`. */
  it('binds the translating interceptor when the option is true', async () => {
    // Arrange / Act
    const moduleRef = await compileWithDiscovery(
      BymaxDatabaseModule.forRoot(recognisingOptions({ isOutageTranslationEnabled: true }))
    )

    // Assert
    expect(globalInterceptors(moduleRef)).toHaveLength(1)
    expect(globalInterceptors(moduleRef)[0]).toBeInstanceOf(DatabaseOutageInterceptor)
  })

  /** Option `false`: still one global interceptor, but not the translating class. */
  it('binds a pass-through when the option is false', async () => {
    // Arrange / Act
    const moduleRef = await compileWithDiscovery(
      BymaxDatabaseModule.forRoot(recognisingOptions({ isOutageTranslationEnabled: false }))
    )

    // Assert
    expect(globalInterceptors(moduleRef)).toHaveLength(1)
    expect(globalInterceptors(moduleRef)[0]).not.toBeInstanceOf(DatabaseOutageInterceptor)
  })

  /** The option a factory resolves is the one that decides. */
  it.each([
    [true, true],
    [false, false],
    [undefined, true]
  ])(
    'binds by the option %s that forRootAsync resolves (translating: %s)',
    async (isEnabledOption, isTranslating) => {
      // Arrange
      const registration = BymaxDatabaseModule.forRootAsync({
        useFactory: () =>
          recognisingOptions(
            isEnabledOption === undefined ? {} : { isOutageTranslationEnabled: isEnabledOption }
          )
      })

      // Act
      const moduleRef = await compileWithDiscovery(registration)

      // Assert
      expect(globalInterceptors(moduleRef)).toHaveLength(1)
      expect(globalInterceptors(moduleRef)[0] instanceof DatabaseOutageInterceptor).toBe(
        isTranslating
      )
    }
  )

  /** The binding is NestJS's global one: it does not depend on `isGlobal`. */
  it.each([true, false])('binds one interceptor with isGlobal %s', async (isGlobal) => {
    // Arrange / Act
    const moduleRef = await compileWithDiscovery(
      BymaxDatabaseModule.forRoot({ ...recognisingOptions(), isGlobal })
    )

    // Assert
    expect(globalInterceptors(moduleRef)).toHaveLength(1)
    expect(globalInterceptors(moduleRef)[0]).toBeInstanceOf(DatabaseOutageInterceptor)
  })

  /** The same for the asynchronous form, where the flag is read at the call site. */
  it('binds one interceptor with forRootAsync and isGlobal false', async () => {
    // Arrange
    const registration = BymaxDatabaseModule.forRootAsync({
      isGlobal: false,
      useFactory: () => recognisingOptions()
    })

    // Act
    const moduleRef = await compileWithDiscovery(registration)

    // Assert
    expect(globalInterceptors(moduleRef)).toHaveLength(1)
    expect(globalInterceptors(moduleRef)[0]).toBeInstanceOf(DatabaseOutageInterceptor)
  })

  /** Turning the global translation off leaves `guard` as it was. */
  it('still translates through guard when the option is false', async () => {
    // Arrange
    const moduleRef = await compileWithDiscovery(
      BymaxDatabaseModule.forRoot(recognisingOptions({ isOutageTranslationEnabled: false }))
    )
    const driverError = new ScriptedOutageError('driver down')

    // Act
    const error = await rejectionOf(
      moduleRef.get(DatabaseService).guard(() => Promise.reject(driverError))
    )

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect((error as DatabaseException).cause).toBe(driverError)
  })
})
