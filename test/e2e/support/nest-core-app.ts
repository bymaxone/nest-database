/**
 * A real NestJS HTTP application wired the way a consumer wires it: `@bymax-one/nest-core`'s error
 * envelope, health and metrics modules, `BymaxDatabaseModule` on real PostgreSQL connections, a
 * spy on the unexpected-error sink, and the routes that exercise the automatic outage translation.
 *
 * Nothing in the request path is mocked: the pool, the driver and the server are real, and the
 * only stand-in is the recording sink, which is the seam nest-core documents for observing the
 * errors its envelope hides from the client.
 */
import {
  BYMAX_METRICS_REGISTRY,
  BYMAX_UNEXPECTED_ERROR_SINK,
  BymaxCoreModule
} from '@bymax-one/nest-core'
import {
  Controller,
  Get,
  HttpException,
  Inject,
  Injectable,
  Module,
  UseGuards
} from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { Pool } from 'pg'
import { defer } from 'rxjs'

import { BymaxDatabaseModule, DatabaseService } from '@bymax-one/nest-database'
import {
  DatabaseHealthIndicator,
  DatabasePoolMetrics
} from '@bymax-one/nest-database/observability'
import {
  InjectPostgresPool,
  postgresAdapter,
  providePostgresPool
} from '@bymax-one/nest-database/postgres'

import { adapterOptions } from './postgres-adapter'

import type { RecordedEvent } from './outage-support'
import type { PostgresServer } from './postgres-container'
import type { UnexpectedErrorReport } from '@bymax-one/nest-core'
import type { MetricsRegistry } from '@bymax-one/nest-core/metrics'
import type {
  CanActivate,
  DynamicModule,
  INestApplication,
  OnApplicationShutdown
} from '@nestjs/common'
import type { Observable } from 'rxjs'

/** The first connection's name, and the one every route but `/second` uses. */
export const FIRST_CONNECTION = 'orders'

/** The second connection's name, present only when the application is built with two. */
export const SECOND_CONNECTION = 'billing'

/** What a response carried. */
export interface HttpResult {
  /** The HTTP status. */
  readonly status: number
  /** The body: parsed JSON when the response was JSON, the text otherwise. */
  readonly body: unknown
  /** The response's `content-type` header, or an empty string. */
  readonly contentType: string
}

/** What `createNestCoreApp` builds from. */
export interface NestCoreAppOptions {
  /** The server every connection reaches. */
  readonly server: PostgresServer
  /** How many connections to register: one named `orders`, or two named `orders` and `billing`. */
  readonly connectionCount?: 1 | 2
  /** `false` registers no global outage interceptor. Default: the library's default. */
  readonly isOutageTranslationEnabled?: boolean
  /** Whether nest-core's health and metrics modules and the two observability providers load. */
  readonly hasObservability?: boolean
  /** Settings of nest-core's health module for the observability application. */
  readonly health?: { readonly indicatorTimeoutMs?: number }
}

/** A running application and what a test reads from it. */
export interface NestCoreApp {
  /** The application. */
  readonly app: INestApplication
  /** The base URL, without a trailing slash. */
  readonly url: string
  /** Every report the unexpected-error sink received, in order. */
  readonly reports: UnexpectedErrorReport[]
  /** Every event the database module reported, in order. */
  readonly events: RecordedEvent[]
  /** The database service. */
  readonly database: DatabaseService
  /** The registry nest-core's metrics module serves; `undefined` without observability. */
  readonly registry: MetricsRegistry | undefined
  /** Sends a GET request. */
  get(path: string): Promise<HttpResult>
  /** Closes the application. Safe to call more than once. */
  close(): Promise<void>
}

/** The text a route answers with when the database worked. */
const OK_TEXT = 'ok'

/** The status of the answer a route chooses for itself. */
const OWN_STATUS = 418

/** The code of the answer a route chooses for itself. */
export const OWN_CODE = 'ROUTE_OWN_ANSWER'

/** Where the unrelated module's own pool is found. */
const UNRELATED_POOL = Symbol('E2E_UNRELATED_POOL')

/** A guard whose database lookup is not wrapped. */
@Injectable()
class UnwrappedLookupGuard implements CanActivate {
  /**
   * @param pool - The first connection's pool.
   */
  constructor(@InjectPostgresPool(FIRST_CONNECTION) private readonly pool: Pool) {}

  /**
   * Looks something up in the database, as an authentication guard does for a session.
   *
   * @returns `true` when the lookup worked.
   */
  async canActivate(): Promise<boolean> {
    await this.pool.query('SELECT 1')
    return true
  }
}

/** A guard whose database lookup goes through `DatabaseService.guard`. */
@Injectable()
class WrappedLookupGuard implements CanActivate {
  /**
   * @param pool - The first connection's pool.
   * @param database - The database service.
   */
  constructor(
    @InjectPostgresPool(FIRST_CONNECTION) private readonly pool: Pool,
    @Inject(DatabaseService) private readonly database: DatabaseService
  ) {}

  /**
   * Looks something up in the database inside `guard`.
   *
   * @returns `true` when the lookup worked.
   */
  async canActivate(): Promise<boolean> {
    await this.database.guard(() => this.pool.query('SELECT 1'), FIRST_CONNECTION)
    return true
  }
}

/** The routes that reach the first connection. */
@Controller()
class RoutesController {
  /**
   * @param pool - The first connection's pool.
   * @param database - The database service.
   */
  constructor(
    @InjectPostgresPool(FIRST_CONNECTION) private readonly pool: Pool,
    @Inject(DatabaseService) private readonly database: DatabaseService
  ) {}

  /**
   * A query through the injected pool, with no `guard`.
   *
   * @returns The value the query selected.
   */
  @Get('query')
  async query(): Promise<{ readonly one: number }> {
    const result = await this.pool.query<{ one: number }>('SELECT 1 AS one')
    return { one: result.rows[0]?.one ?? 0 }
  }

  /**
   * The same query inside `DatabaseService.guard`.
   *
   * @returns The value the query selected.
   */
  @Get('guarded')
  async guarded(): Promise<{ readonly one: number }> {
    const result = await this.database.guard(
      () => this.pool.query<{ one: number }>('SELECT 1 AS one'),
      FIRST_CONNECTION
    )
    return { one: result.rows[0]?.one ?? 0 }
  }

  /**
   * A route that answers with its own `HttpException` whose `cause` is the driver's outage error.
   *
   * @returns Never; the route always throws.
   */
  @Get('own-http-exception')
  async ownHttpException(): Promise<never> {
    const cause = await this.pool.query('SELECT 1').then(
      () => new Error('The database answered; this route needs it to be down'),
      (error: unknown) => error
    )
    throw new HttpException({ code: OWN_CODE, message: 'A chosen answer' }, OWN_STATUS, { cause })
  }

  /**
   * A statement with a syntax error, which is a defect and not an outage.
   *
   * @returns Never; the statement fails.
   */
  @Get('syntax')
  async syntax(): Promise<never> {
    return this.pool.query('SELEC 1').then(() => {
      throw new Error('The server accepted a syntax error')
    })
  }

  /**
   * A handler that returns an `Observable` that errors with the driver's error.
   *
   * @returns The stream.
   */
  @Get('observable')
  observable(): Observable<unknown> {
    return defer(() => this.pool.query('SELECT 1 AS one'))
  }

  /**
   * A route behind a guard whose lookup is not wrapped.
   *
   * @returns A constant.
   */
  @Get('guard-unwrapped')
  @UseGuards(UnwrappedLookupGuard)
  guardUnwrapped(): string {
    return OK_TEXT
  }

  /**
   * A route behind a guard whose lookup goes through `guard`.
   *
   * @returns A constant.
   */
  @Get('guard-wrapped')
  @UseGuards(WrappedLookupGuard)
  guardWrapped(): string {
    return OK_TEXT
  }
}

/** The route that reaches the second connection. */
@Controller()
class SecondController {
  /**
   * @param pool - The second connection's pool.
   */
  constructor(@InjectPostgresPool(SECOND_CONNECTION) private readonly pool: Pool) {}

  /**
   * A query on the second connection.
   *
   * @returns The value the query selected.
   */
  @Get('second')
  async second(): Promise<{ readonly one: number }> {
    const result = await this.pool.query<{ one: number }>('SELECT 1 AS one')
    return { one: result.rows[0]?.one ?? 0 }
  }
}

/** The pool of a module that does not use this library, closed with the application. */
@Injectable()
class UnrelatedPool implements OnApplicationShutdown {
  /**
   * @param pool - A plain `pg` pool the module built itself.
   */
  constructor(@Inject(UNRELATED_POOL) readonly pool: Pool) {}

  /**
   * Closes the pool.
   *
   * @returns Resolves once the pool ended.
   */
  async onApplicationShutdown(): Promise<void> {
    await this.pool.end()
  }
}

/** A controller of a module that neither imports `BymaxDatabaseModule` nor uses its tokens. */
@Controller()
class UnrelatedController {
  /**
   * @param holder - The module's own pool.
   */
  constructor(@Inject(UnrelatedPool) private readonly holder: UnrelatedPool) {}

  /**
   * A query on a pool this library knows nothing about.
   *
   * @returns The value the query selected.
   */
  @Get('unrelated')
  async unrelated(): Promise<{ readonly one: number }> {
    const result = await this.holder.pool.query<{ one: number }>('SELECT 1 AS one')
    return { one: result.rows[0]?.one ?? 0 }
  }
}

/** The module of the unrelated controller; it imports nothing. */
@Module({ controllers: [UnrelatedController] })
class UnrelatedModule {
  /**
   * Builds the module around a pool to the server.
   *
   * @param server - The server the pool reaches.
   * @returns The dynamic module.
   */
  static withPool(server: PostgresServer): DynamicModule {
    const pool = new Pool({
      host: server.host,
      port: server.port,
      user: server.superuser.user,
      password: server.superuser.password,
      database: server.database,
      max: 2
    })
    pool.on('error', () => undefined)
    return {
      module: UnrelatedModule,
      providers: [{ provide: UNRELATED_POOL, useValue: pool }, UnrelatedPool]
    }
  }
}

/** The routes and guards of the application, and the pools they inject. */
@Module({})
class RoutesModule {
  /**
   * Builds the module for one or two connections.
   *
   * @param connectionCount - How many connections the application registers.
   * @returns The dynamic module.
   */
  static forConnections(connectionCount: 1 | 2): DynamicModule {
    return {
      module: RoutesModule,
      controllers:
        connectionCount === 2 ? [RoutesController, SecondController] : [RoutesController],
      providers: [
        providePostgresPool(FIRST_CONNECTION),
        ...(connectionCount === 2 ? [providePostgresPool(SECOND_CONNECTION)] : []),
        UnwrappedLookupGuard,
        WrappedLookupGuard
      ]
    }
  }
}

/** The observability contributions of this library, discovered by nest-core's modules. */
@Module({ providers: [DatabaseHealthIndicator, DatabasePoolMetrics] })
class ObservabilityModule {}

/** A global module that binds the recording sink. */
@Module({})
class SinkModule {
  /**
   * Builds the module around the list the sink appends to.
   *
   * @param reports - Where each report is recorded.
   * @returns The dynamic module.
   */
  static recording(reports: UnexpectedErrorReport[]): DynamicModule {
    return {
      module: SinkModule,
      global: true,
      providers: [
        {
          provide: BYMAX_UNEXPECTED_ERROR_SINK,
          useValue: {
            record: (report: UnexpectedErrorReport): void => {
              reports.push(report)
            }
          }
        }
      ],
      exports: [BYMAX_UNEXPECTED_ERROR_SINK]
    }
  }
}

/**
 * Reads a response the way a client would.
 *
 * @param response - The response.
 * @returns Its status and its body.
 */
async function readResponse(response: Response): Promise<HttpResult> {
  const contentType = response.headers.get('content-type') ?? ''
  const text = await response.text()
  const isJson = contentType.includes('application/json')
  return {
    status: response.status,
    body: isJson ? (JSON.parse(text) as unknown) : text,
    contentType
  }
}

/**
 * Builds and starts the application.
 *
 * @param options - What to build.
 * @returns The running application.
 */
export async function createNestCoreApp(options: NestCoreAppOptions): Promise<NestCoreApp> {
  const { server, connectionCount = 1, hasObservability = false } = options
  const reports: UnexpectedErrorReport[] = []
  const events: RecordedEvent[] = []
  const names = connectionCount === 2 ? [FIRST_CONNECTION, SECOND_CONNECTION] : [FIRST_CONNECTION]
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxCoreModule.forRoot({
        metrics: { enabled: hasObservability, collectDefaultMetrics: false },
        health: {
          enabled: hasObservability,
          autoDiscover: true,
          exposeIndicatorErrors: true,
          readinessCacheMs: 0,
          ...(options.health?.indicatorTimeoutMs === undefined
            ? {}
            : { indicatorTimeoutMs: options.health.indicatorTimeoutMs })
        }
      }),
      SinkModule.recording(reports),
      BymaxDatabaseModule.forRoot({
        connections: names.map((name) => ({
          name,
          adapter: postgresAdapter(
            adapterOptions(server, { pool: { max: 3, acquireTimeoutMs: 3000 } })
          )
        })),
        events: { onEvent: (event, data) => events.push({ event, data }) },
        ...(options.isOutageTranslationEnabled === undefined
          ? {}
          : { isOutageTranslationEnabled: options.isOutageTranslationEnabled })
      }),
      RoutesModule.forConnections(connectionCount),
      UnrelatedModule.withPool(server),
      ...(hasObservability ? [ObservabilityModule] : [])
    ]
  }).compile()
  const app = moduleRef.createNestApplication()
  await app.init()
  await app.listen(0, '127.0.0.1')
  const url = (await app.getUrl()).replace(/\/$/, '')
  let isClosed = false
  return {
    app,
    url,
    reports,
    events,
    database: app.get(DatabaseService),
    registry: hasObservability ? app.get<MetricsRegistry>(BYMAX_METRICS_REGISTRY) : undefined,
    get: async (path: string): Promise<HttpResult> => readResponse(await fetch(`${url}${path}`)),
    close: async (): Promise<void> => {
      if (isClosed) {
        return
      }
      isClosed = true
      await app.close()
    }
  }
}
