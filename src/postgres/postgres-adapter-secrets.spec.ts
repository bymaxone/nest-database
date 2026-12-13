/**
 * Secret-leak tests for the PostgreSQL adapter.
 *
 * Layer: unit.
 * Goal: credential-shaped sentinels planted in every option that may hold a secret appear in no
 * output of the adapter: not in `describe()`, the pool figures, the capabilities, any error it
 * raises or the details of one, nor in the events it reports. A new output field needs a line here.
 * Mocks: `pg` is replaced by a module whose pool is the double; time is advanced with fake timers.
 */
import { inspect } from 'node:util'

import { DatabaseException } from '@bymax-one/nest-database'

import {
  createMockPgModule,
  openOnDouble,
  readContextOf,
  resetMockPg,
  mockPgState
} from '../../test/support/pg-adapter-helpers'
import { postgresAdapter } from './postgres-adapter'

import type { PostgresAdapterOptions } from './postgres-options'

jest.mock('pg', () => createMockPgModule())

/** Strings no output of the library has any reason to contain. */
const SENTINELS = {
  user: 'sentinel-user-b2e8',
  password: 'sentinel-password-4f9a',
  host: 'sentinel-host-77c1.internal',
  database: 'sentinel_db_91d3',
  adminUser: 'sentinel-admin-user-5c0e',
  adminPassword: 'sentinel-admin-password-a83b',
  adminHost: 'sentinel-admin-host-3e6f.internal',
  tlsKey: 'sentinel-tls-key-0d27',
  tlsCert: 'sentinel-tls-cert-6b94',
  tlsCa: 'sentinel-tls-ca-c1a5',
  tlsPassphrase: 'sentinel-tls-passphrase-e48d'
} as const

/** Every sentinel as a list. */
const ALL_SENTINELS: readonly string[] = Object.values(SENTINELS)

/** A connection string that carries the credentials in the userinfo and in the query. */
const SENTINEL_URL = `postgres://${SENTINELS.user}:${SENTINELS.password}@${SENTINELS.host}:5999/${SENTINELS.database}?sslkey=${SENTINELS.tlsKey}`

/** The URL of the admin role. */
const SENTINEL_ADMIN_URL = `postgres://${SENTINELS.adminUser}:${SENTINELS.adminPassword}@${SENTINELS.adminHost}:5998/${SENTINELS.database}`

/** The TLS options with a sentinel in every secret member. */
const SENTINEL_TLS = {
  ca: SENTINELS.tlsCa,
  key: SENTINELS.tlsKey,
  cert: SENTINELS.tlsCert,
  passphrase: SENTINELS.tlsPassphrase
}

/** The three forms in which secrets reach the adapter. */
const SENTINEL_OPTIONS: readonly (readonly [string, PostgresAdapterOptions])[] = [
  [
    'a host form with a dedicated admin role',
    {
      host: SENTINELS.host,
      port: 5999,
      user: SENTINELS.user,
      password: SENTINELS.password,
      database: SENTINELS.database,
      ssl: SENTINEL_TLS,
      admin: { user: SENTINELS.adminUser, password: SENTINELS.adminPassword }
    }
  ],
  [
    'a connection string with its own admin connection string',
    {
      connectionString: SENTINEL_URL,
      ssl: SENTINEL_TLS,
      admin: { connectionString: SENTINEL_ADMIN_URL }
    }
  ],
  [
    'a password function',
    {
      host: SENTINELS.host,
      user: SENTINELS.user,
      password: (): string => SENTINELS.password,
      ssl: true
    }
  ]
]

/**
 * Renders a value the two ways an output is read: serialised, and printed with its properties.
 *
 * @param value - An output of the adapter.
 * @returns The texts a leak could appear in.
 */
function renderings(value: unknown): string[] {
  const response = value instanceof DatabaseException ? value.getResponse() : undefined
  return [JSON.stringify(value), JSON.stringify(response), inspect(value, { depth: 8 })].filter(
    (text): text is string => typeof text === 'string'
  )
}

/**
 * Asserts that no sentinel appears in an output.
 *
 * @param label - What the output is, for the failure message.
 * @param value - The output.
 */
function expectNoSecret(label: string, value: unknown): void {
  for (const text of renderings(value)) {
    for (const sentinel of ALL_SENTINELS) {
      expect({ label, hasLeak: text.includes(sentinel) }).toStrictEqual({ label, hasLeak: false })
    }
  }
}

/**
 * Reads what a call rejected or threw with.
 *
 * @param call - The call.
 * @returns The error.
 */
async function failureOf(call: () => unknown): Promise<unknown> {
  try {
    await call()
  } catch (error) {
    return error
  }
  throw new Error('The call returned, and a failure was expected.')
}

describe.each(SENTINEL_OPTIONS)('an adapter built with %s', (_label, options) => {
  beforeEach(() => {
    resetMockPg()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  /** The description, in every state. */
  it('describes itself without any secret in any state', async () => {
    // Scenario: §6.7 rule 2: no host, port, user name, password, connection string or TLS key.
    const adapter = postgresAdapter(options)
    expectNoSecret('describe before open', adapter.describe())
    const { application } = await openOnDouble(adapter)
    expectNoSecret('describe while open', adapter.describe())
    const held = await application.connect()
    const closing = adapter.close({ deadlineMs: 5000 })
    expectNoSecret('describe while closing', adapter.describe())
    held.release()
    await closing
    expectNoSecret('describe after close', adapter.describe())
  })

  /** The figures and the capabilities. */
  it('reports its pool figures and capabilities without any secret', async () => {
    // Scenario: the snapshot and the capabilities are what dashboards and metrics read.
    const adapter = postgresAdapter(options)
    const states: unknown[] = [adapter.poolSnapshot(), adapter.describeCapabilities()]
    await openOnDouble(adapter)
    states.push(adapter.poolSnapshot(), adapter.describeCapabilities())
    await adapter.close({ deadlineMs: 5000 })
    states.push(adapter.poolSnapshot())

    for (const state of states) {
      expectNoSecret('figures or capabilities', state)
    }
  })

  /** The refusals of the lifecycle. */
  it('refuses a use outside the open state without any secret', async () => {
    // Scenario: database.not_ready in every state it can be raised in.
    const adapter = postgresAdapter(options)
    const { context } = readContextOf()
    const errors: unknown[] = [
      await failureOf(() => adapter.handle()),
      await failureOf(() => adapter.ping(context)),
      await failureOf(() => adapter.admin().readStoreSize(context))
    ]
    await openOnDouble(adapter)
    await adapter.close({ deadlineMs: 5000 })
    errors.push(
      await failureOf(() => adapter.handle()),
      await failureOf(() => adapter.ping(context)),
      await failureOf(() =>
        adapter
          .admin()
          .readSlowOperations(
            { limit: 1, sortBy: 'calls', minCalls: 1, textMaxLength: 10 },
            context
          )
      ),
      await failureOf(() =>
        adapter.open({
          connectionName: 'main',
          observer: { acquire: () => undefined, event: () => undefined }
        })
      )
    )

    for (const error of errors) {
      expect(error).toBeInstanceOf(DatabaseException)
      expectNoSecret('not_ready', error)
    }
  })

  /** The failure to find the driver. */
  it('reports a missing driver without any secret', async () => {
    // Scenario: database.driver_missing names the engine and nothing of the options.
    mockPgState.failure = {
      error: Object.assign(new Error("Cannot find package 'pg' imported from /srv/app"), {
        code: 'ERR_MODULE_NOT_FOUND'
      })
    }
    const adapter = postgresAdapter(options)

    const error = await failureOf(() =>
      adapter.open({
        connectionName: 'main',
        observer: { acquire: () => undefined, event: () => undefined }
      })
    )

    expect(error).toBeInstanceOf(DatabaseException)
    expectNoSecret('driver_missing', error)
  })

  /** What the ping and the reader raise on their own. */
  it('raises its own ping and reader errors without any secret', async () => {
    // Scenario: the ping timeout and the refusal of an unknown section carry fixed text.
    jest.useFakeTimers()
    const { adapter, application } = await openOnDouble(postgresAdapter(options))
    application.queueConnect({ kind: 'client', delayMs: 10_000 })
    const pinging = adapter.ping(readContextOf(1000).context).catch((error: unknown) => error)
    await jest.advanceTimersByTimeAsync(1000)
    const timeout = await pinging
    const unknownSection = await failureOf(() =>
      adapter.admin().readSection('postgres.unknown', { limit: 1 }, readContextOf().context)
    )

    expect(unknownSection).toBeInstanceOf(DatabaseException)
    expectNoSecret('ping timeout', timeout)
    expectNoSecret('unknown section', unknownSection)
  })

  /** The events and the acquisitions the adapter reports. */
  it('reports its events and acquisitions without any secret', async () => {
    // Scenario: observer fields other than the raw `error` come from closed sets.
    const opened = await openOnDouble(postgresAdapter(options))
    const client = await opened.adapter.handle().connect()
    client.release()
    opened.application.emitConnect()
    opened.admin.emitRemove()
    opened.application.emitIdleError(new Error('terminating connection'))

    const reported = [
      ...opened.acquires,
      ...opened.events.map((event) => ({ pool: event.pool, event: event.event }))
    ]

    expectNoSecret('observer reports', reported)
  })
})

describe('the options that hold a secret', () => {
  beforeEach(() => {
    resetMockPg()
  })

  /** A secret placed in the wrong option is refused by name, never by value. */
  it.each([
    ['connectionString', { connectionString: SENTINELS.password }],
    [
      'admin.connectionString',
      { host: SENTINELS.host, admin: { connectionString: SENTINELS.password } }
    ],
    ['admin', { host: SENTINELS.host, admin: SENTINELS.password }],
    [
      'admin.maxConnections',
      { host: SENTINELS.host, admin: { maxConnections: SENTINELS.password } }
    ],
    ['statementTimeoutMs', { host: SENTINELS.host, statementTimeoutMs: SENTINELS.password }],
    ['options', SENTINELS.password]
  ])('refuses %s without echoing the value', (_option, options) => {
    // Scenario: the sentinel is the password; the refusal names the option and a fixed rule.
    let failure: unknown
    try {
      postgresAdapter(options as PostgresAdapterOptions)
    } catch (error) {
      failure = error
    }

    expect(failure).toBeInstanceOf(DatabaseException)
    expectNoSecret('invalid_options', failure)
  })
})
