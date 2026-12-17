/**
 * Unit tests for the PostgreSQL adapter options.
 *
 * Layer: unit.
 * Goal: every rule of the validation holds on each side of its bound, no refusal ever repeats a
 * value, the options resolve into the two `pg` pool configurations as the mapping table states,
 * and `parsePoolParametersFromUrl` accepts only what the neutral budget allows and never throws.
 * Mocks: none. The module loads without `pg`.
 */
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  parsePoolParametersFromUrl,
  resolvePostgresOptions,
  validatePostgresOptions
} from './postgres-options'

import type { PostgresAdapterOptions } from './postgres-options'

/** The driver's connection-string parser, resolved beside the `pg` the package installs. */
const { parse: parseConnectionString } = createRequire(
  createRequire(resolve('package.json')).resolve('pg')
)('pg-connection-string') as { parse: (text: string) => { user?: string; password?: string } }

/** The largest value of a timeout option. */
const MAX_TIMEOUT = 2_147_483_647

/** Strings no rule of the library would ever print on its own. */
const SENTINEL_PASSWORD = 'sentinel-password-4f9a'
const SENTINEL_HOST = 'sentinel-host-77c1.internal'
const SENTINEL_USER = 'sentinel-user-b2e8'
/** Logins of the URL rows below, composed at run time so no literal credentialed URL sits in the source. */
const APP_LOGIN = ['u', 'x'].join(':')
const ADMIN_LOGIN = ['m', 'x'].join(':')

const SENTINEL_URL = `postgres://${SENTINEL_USER}:${SENTINEL_PASSWORD}@${SENTINEL_HOST}:5999/sentinel_db`

/** A password the driver resolves for each new connection. */
const PASSWORD_FUNCTION = (): string => 'secret'

/** A password function that would reveal a sentinel if it were ever called or printed. */
const SENTINEL_PASSWORD_FUNCTION = (): string => SENTINEL_PASSWORD

/** The rule sentences the refusals carry. */
const RULE = {
  object: 'must be an object',
  required: 'is required when host is not given',
  url: 'must be a postgres:// or postgresql:// URL',
  timeout: `must be an integer from 0 to ${String(MAX_TIMEOUT)}`,
  maxUses: 'must be an integer from 1',
  maxConnections: 'must be an integer from 1 to 5',
  needsPassword: 'requires admin.password when admin.connectionString is not given',
  needsUser: 'requires admin.user when admin.connectionString is not given',
  carrier:
    'cannot be applied to a connection string without a host or with a password function; put the credentials in admin.connectionString'
}

/** The five timeout options of the application pool. */
const TIMEOUT_OPTIONS = [
  'keepAliveInitialDelayMs',
  'statementTimeoutMs',
  'lockTimeoutMs',
  'idleInTransactionSessionTimeoutMs',
  'queryTimeoutMs'
] as const

/**
 * Passes a value of any shape where the adapter options are expected, so a test can send a wrong
 * type the way a JavaScript caller would.
 *
 * @param value - The value to pass.
 * @returns The same value typed as the options.
 */
function asOptions(value: unknown): PostgresAdapterOptions {
  return value as PostgresAdapterOptions
}

/**
 * Runs the validation and returns what it threw.
 *
 * @param options - The options to validate.
 * @returns The exception, or `undefined` when validation succeeded.
 */
function catchRefusal(options: unknown): DatabaseException | undefined {
  try {
    validatePostgresOptions(asOptions(options))
  } catch (error) {
    if (error instanceof DatabaseException) {
      return error
    }
    throw error
  }
  return undefined
}

/**
 * Asserts that the options are refused with `database.invalid_options` naming one option and rule.
 *
 * @param options - The options to validate.
 * @param option - The expected option path.
 * @param rule - The expected rule sentence.
 */
function expectRefusal(options: unknown, option: string, rule: string): void {
  const refusal = catchRefusal(options)
  expect(refusal?.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
  expect(refusal?.details).toStrictEqual({ option, rule })
}

describe('validatePostgresOptions', () => {
  describe('the connection', () => {
    /**
     * A connection must be named.
     *
     * Neither a connection string nor a host is a refusal; either one alone is accepted.
     */
    it.each([
      ['nothing', {}],
      ['an empty host', { host: '' }]
    ])('refuses %s as the connection', (_label, options) => {
      // Arrange / Act / Assert
      expectRefusal(options, 'connectionString', RULE.required)
    })

    /** Either way of naming the connection is enough. */
    it.each([
      ['a host', { host: 'db.example' }],
      ['a postgres URL', { connectionString: 'postgres://db.example/app' }],
      ['a postgresql URL', { connectionString: 'postgresql://db.example/app' }]
    ])('accepts %s', (_label, options) => {
      // Arrange / Act / Assert
      expect(catchRefusal(options)).toBeUndefined()
    })

    /**
     * A connection string must be a PostgreSQL URL.
     *
     * A string that does not parse, another scheme, an empty string and a non-string value are
     * refused, even when a host is also given.
     */
    it.each([
      ['text that is not a URL', 'not a url'],
      ['an empty string', ''],
      ['the mysql scheme', 'mysql://db.example/app'],
      ['the http scheme', 'http://db.example/app'],
      ['a socket path', '/var/run/postgresql'],
      ['a number', 5432]
    ])('refuses %s as the connection string', (_label, connectionString) => {
      // Arrange
      const options = { connectionString, host: 'db.example' }

      // Act / Assert
      expectRefusal(options, 'connectionString', RULE.url)
    })

    /** The options themselves must be an object. */
    it.each([
      ['null', null],
      ['an array', []],
      ['a string', 'postgres://db.example/app'],
      ['undefined', undefined]
    ])('refuses %s as the options', (_label, options) => {
      // Arrange / Act / Assert
      expectRefusal(options, 'options', RULE.object)
    })
  })

  describe('the pool budget', () => {
    /**
     * The neutral budget is validated by the core.
     *
     * A field outside its bound is refused with the path the core names, `pool.<field>`.
     */
    it.each([
      ['max', 0, 'must be an integer from 1 to 1000'],
      ['max', 1001, 'must be an integer from 1 to 1000'],
      ['max', 5.5, 'must be an integer from 1 to 1000'],
      ['min', -1, 'must be an integer from 0 to pool.max'],
      ['idleTimeoutMs', -1, `must be an integer from 0 to ${String(MAX_TIMEOUT)}`],
      ['maxLifetimeMs', MAX_TIMEOUT + 1, `must be an integer from 0 to ${String(MAX_TIMEOUT)}`]
    ])('refuses pool.%s of %s', (field, value, rule) => {
      // Arrange
      const options = { host: 'db.example', pool: { [field]: value } }

      // Act / Assert
      expectRefusal(options, `pool.${field}`, rule)
    })

    /** `min` may not exceed `max`. */
    it('refuses a min above max', () => {
      // Arrange
      const options = { host: 'db.example', pool: { max: 5, min: 6 } }

      // Act / Assert
      expectRefusal(options, 'pool.min', 'must be an integer from 0 to pool.max')
    })

    /**
     * A caller that waits for ever is refused (AC-18).
     *
     * `acquireTimeoutMs: 0` is the driver's "no timeout"; 99 is below the bound and 100 is the
     * smallest accepted value.
     */
    it.each([0, 99])('refuses pool.acquireTimeoutMs of %s', (value) => {
      // Arrange
      const options = { host: 'db.example', pool: { acquireTimeoutMs: value } }

      // Act / Assert
      expectRefusal(
        options,
        'pool.acquireTimeoutMs',
        `must be an integer from 100 to ${String(MAX_TIMEOUT)}`
      )
    })

    /** Both bounds of the neutral budget are accepted. */
    it.each([
      [{ max: 1, min: 0, acquireTimeoutMs: 100, idleTimeoutMs: 0, maxLifetimeMs: 0 }],
      [
        {
          max: 1000,
          min: 1000,
          acquireTimeoutMs: MAX_TIMEOUT,
          idleTimeoutMs: MAX_TIMEOUT,
          maxLifetimeMs: MAX_TIMEOUT
        }
      ]
    ])('accepts the pool %j', (pool) => {
      // Arrange
      const options = { host: 'db.example', pool }

      // Act / Assert
      expect(catchRefusal(options)).toBeUndefined()
    })

    /** A pool that is not an object is refused by the core under the path `pool`. */
    it('refuses a pool that is not an object', () => {
      // Arrange
      const options = { host: 'db.example', pool: 'ten' }

      // Act / Assert
      expectRefusal(options, 'pool', RULE.object)
    })
  })

  describe('the timeouts', () => {
    /**
     * Each timeout is an integer from 0 to 2147483647.
     *
     * A negative number, a fraction, a value above the bound, `NaN`, `null` and a numeric string
     * are refused and name the option.
     */
    it.each(
      TIMEOUT_OPTIONS.flatMap((name) =>
        [-1, 1.5, MAX_TIMEOUT + 1, Number.NaN, null, '5'].map((value) => [name, value] as const)
      )
    )('refuses %s of %p', (name, value) => {
      // Arrange
      const options = { host: 'db.example', [name]: value }

      // Act / Assert
      expectRefusal(options, name, RULE.timeout)
    })

    /** Both ends of the range are accepted, and `0` means no limit. */
    it.each(
      TIMEOUT_OPTIONS.flatMap((name) => [0, 1, MAX_TIMEOUT].map((value) => [name, value] as const))
    )('accepts %s of %p', (name, value) => {
      // Arrange
      const options = { host: 'db.example', [name]: value }

      // Act / Assert
      expect(catchRefusal(options)).toBeUndefined()
    })
  })

  describe('maxUses', () => {
    /** An integer from 1: zero, a negative, a fraction, infinity and a string are refused. */
    it.each([0, -1, 1.5, Number.POSITIVE_INFINITY, 2 ** 53, '1', null])(
      'refuses maxUses of %p',
      (value) => {
        // Arrange
        const options = { host: 'db.example', maxUses: value }

        // Act / Assert
        expectRefusal(options, 'maxUses', RULE.maxUses)
      }
    )

    /** One checkout is the smallest value and the largest safe integer is accepted. */
    it.each([1, 7500, Number.MAX_SAFE_INTEGER])('accepts maxUses of %p', (value) => {
      // Arrange
      const options = { host: 'db.example', maxUses: value }

      // Act / Assert
      expect(catchRefusal(options)).toBeUndefined()
    })
  })

  describe('the admin pool', () => {
    /** The admin section must be an object. */
    it.each([
      ['text', 'admin'],
      ['null', null],
      ['an array', []]
    ])('refuses %s as the admin section', (_label, admin) => {
      // Arrange
      const options = { host: 'db.example', admin }

      // Act / Assert
      expectRefusal(options, 'admin', RULE.object)
    })

    /** An admin connection string is held to the same rule as the connection's. */
    it.each([
      ['text that is not a URL', 'nope'],
      ['another scheme', 'mysql://db.example/app'],
      ['a number', 1]
    ])('refuses %s as admin.connectionString', (_label, connectionString) => {
      // Arrange
      const options = { host: 'db.example', admin: { connectionString } }

      // Act / Assert
      expectRefusal(options, 'admin.connectionString', RULE.url)
    })

    /** `admin.maxConnections` is an integer from 1 to 5. */
    it.each([0, 6, -1, 2.5, '2', null])('refuses admin.maxConnections of %p', (value) => {
      // Arrange
      const options = { host: 'db.example', admin: { maxConnections: value } }

      // Act / Assert
      expectRefusal(options, 'admin.maxConnections', RULE.maxConnections)
    })

    /** `admin.shouldRefuseWritableRole` is a boolean when given. */
    it.each(['yes', 1, null, {}])('refuses admin.shouldRefuseWritableRole of %p', (value) => {
      // Arrange
      const options = { host: 'db.example', admin: { shouldRefuseWritableRole: value } }

      // Act / Assert
      expectRefusal(options, 'admin.shouldRefuseWritableRole', 'must be true or false')
    })

    /** Both booleans are accepted, and the resolved flag follows only `true`. */
    it.each([
      [true, true],
      [false, false],
      [undefined, false]
    ])('resolves admin.shouldRefuseWritableRole %p to %p', (isValue, isExpected) => {
      // Arrange
      const options = {
        host: 'db.example',
        admin: isValue === undefined ? {} : { shouldRefuseWritableRole: isValue }
      }

      // Act
      const resolved = resolvePostgresOptions(options)

      // Assert
      expect(resolved.shouldRefuseWritableAdminRole).toBe(isExpected)
    })

    /** Both ends of the admin pool size are accepted. */
    it.each([1, 5])('accepts admin.maxConnections of %p', (value) => {
      // Arrange
      const options = { host: 'db.example', admin: { maxConnections: value } }

      // Act / Assert
      expect(catchRefusal(options)).toBeUndefined()
    })

    /** A user without a password is refused when the admin pool has no connection string. */
    it('refuses admin.user without admin.password', () => {
      // Arrange
      const options = { host: 'db.example', admin: { user: 'monitor' } }

      // Act / Assert
      expectRefusal(options, 'admin.user', RULE.needsPassword)
    })

    /** A password without a user is refused when the admin pool has no connection string. */
    it('refuses admin.password without admin.user', () => {
      // Arrange
      const options = { host: 'db.example', admin: { password: 'secret' } }

      // Act / Assert
      expectRefusal(options, 'admin.password', RULE.needsUser)
    })

    /** A user and a password together, as a pair, are accepted. */
    it('accepts admin.user with admin.password', () => {
      // Arrange
      const options = { host: 'db.example', admin: { user: 'monitor', password: 'secret' } }

      // Act / Assert
      expect(catchRefusal(options)).toBeUndefined()
    })

    /** A password function is a valid password in the host form. */
    it('accepts a password function in the host form', () => {
      // Arrange
      const options = {
        host: 'db.example',
        admin: { user: 'monitor', password: PASSWORD_FUNCTION }
      }

      // Act / Assert
      expect(catchRefusal(options)).toBeUndefined()
    })

    /** With an admin connection string the user and the password may each stand alone. */
    it.each([[{ user: 'monitor' }], [{ password: 'secret' }]])(
      'accepts %j beside an admin connection string',
      (credentials) => {
        // Arrange
        const options = {
          host: 'db.example',
          admin: { connectionString: 'postgres://db.example/app', ...credentials }
        }

        // Act / Assert
        expect(catchRefusal(options)).toBeUndefined()
      }
    )
  })

  describe('credentials that must travel inside a URL', () => {
    /** An admin pair beside a connection URL with a host is written into the URL: accepted. */
    it('accepts an admin pair beside a connection URL', () => {
      // Arrange
      const options = {
        connectionString: 'postgres://app:pw@db.example/app',
        admin: { user: 'monitor', password: 'secret' }
      }

      // Act / Assert
      expect(catchRefusal(options)).toBeUndefined()
    })

    /** An admin connection URL without credentials of its own and no override is accepted. */
    it('accepts a connection URL with no admin override', () => {
      // Arrange
      const options = {
        connectionString: 'postgres://db.example/app',
        admin: { maxConnections: 3 }
      }

      // Act / Assert
      expect(catchRefusal(options)).toBeUndefined()
    })

    /**
     * An override cannot be written into a URL that has no host.
     *
     * The driver would ignore the user, so the admin pool would run as the application's role.
     */
    it.each([
      [
        { connectionString: 'postgres:///app', admin: { user: 'monitor', password: 'secret' } },
        'admin.user'
      ],
      [
        { host: 'db.example', admin: { connectionString: 'postgres:///app', password: 'secret' } },
        'admin.password'
      ]
    ])('refuses an override beside a URL without a host %#', (options, option) => {
      // Arrange / Act / Assert
      expectRefusal(options, option, RULE.carrier)
    })

    /** A URL without a host is accepted while nothing overrides its credentials. */
    it('accepts a URL without a host when no admin credentials are given', () => {
      // Arrange
      const options = { connectionString: 'postgres:///app', admin: { maxConnections: 3 } }

      // Act / Assert
      expect(catchRefusal(options)).toBeUndefined()
    })

    /** A user alone cannot be written into a URL that has no host. */
    it('refuses a lone admin user beside a URL without a host', () => {
      // Arrange
      const options = {
        host: 'db.example',
        admin: { connectionString: 'postgres:///app', user: 'monitor' }
      }

      // Act / Assert
      expectRefusal(options, 'admin.user', RULE.carrier)
    })

    /**
     * An override cannot be a password function beside a URL.
     *
     * The driver lets the URL overwrite the function, so the refusal names the option instead.
     */
    it.each([
      [
        {
          connectionString: 'postgres://db.example/app',
          admin: { user: 'monitor', password: PASSWORD_FUNCTION }
        },
        'admin.user'
      ],
      [
        {
          host: 'db.example',
          admin: { connectionString: 'postgres://db.example/app', password: PASSWORD_FUNCTION }
        },
        'admin.password'
      ]
    ])('refuses a password function beside a URL %#', (options, option) => {
      // Arrange / Act / Assert
      expectRefusal(options, option, RULE.carrier)
    })
  })

  describe('what a refusal prints', () => {
    /**
     * No refusal repeats a connection string, a host, a user or a password.
     *
     * Every case below plants sentinels in the options and breaks one rule; the exception's
     * message, details, response body and text form must carry none of them.
     */
    it.each([
      [
        'a bad scheme',
        {
          connectionString: SENTINEL_URL.replace('postgres:', 'mysql:'),
          password: SENTINEL_PASSWORD
        }
      ],
      [
        'a string with no scheme',
        { connectionString: `${SENTINEL_USER}:${SENTINEL_PASSWORD}@${SENTINEL_HOST}` }
      ],
      [
        'a bad timeout',
        {
          host: SENTINEL_HOST,
          user: SENTINEL_USER,
          password: SENTINEL_PASSWORD,
          statementTimeoutMs: -1
        }
      ],
      ['a bad pool', { connectionString: SENTINEL_URL, pool: { max: 0 } }],
      [
        'a bad admin URL',
        {
          host: SENTINEL_HOST,
          admin: { connectionString: SENTINEL_URL.replace('postgres:', 'redis:') }
        }
      ],
      ['a lone admin user', { host: SENTINEL_HOST, admin: { user: SENTINEL_USER } }],
      ['a lone admin password', { host: SENTINEL_HOST, admin: { password: SENTINEL_PASSWORD } }],
      [
        'a password function beside a URL',
        {
          connectionString: SENTINEL_URL,
          admin: { user: SENTINEL_USER, password: SENTINEL_PASSWORD_FUNCTION }
        }
      ],
      [
        'a bad pool size',
        { host: SENTINEL_HOST, password: SENTINEL_PASSWORD, admin: { maxConnections: 99 } }
      ]
    ])('prints no planted value for %s', (_label, options) => {
      // Arrange / Act
      const refusal = catchRefusal(options)
      const printed = [
        refusal?.message,
        JSON.stringify(refusal?.details),
        JSON.stringify(refusal?.getResponse()),
        String(refusal),
        refusal?.stack
      ].join('\n')

      // Assert
      expect(refusal).toBeInstanceOf(DatabaseException)
      expect(printed).not.toContain(SENTINEL_PASSWORD)
      expect(printed).not.toContain(SENTINEL_HOST)
      expect(printed).not.toContain(SENTINEL_USER)
      expect(printed).not.toContain('sentinel_db')
    })
  })
})

describe('resolvePostgresOptions', () => {
  describe('the application pool', () => {
    /**
     * The defaults of the mapping table.
     *
     * With only a host the pool takes the library defaults and the keep-alive defaults; no
     * optional member is present.
     */
    it('maps the defaults of the library onto pg', () => {
      // Arrange
      const options = { host: 'db.example' }

      // Act
      const { application, pool } = resolvePostgresOptions(options)

      // Assert
      expect(application).toStrictEqual({
        host: 'db.example',
        max: 10,
        min: 0,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 10_000,
        maxLifetimeSeconds: 0,
        keepAlive: true,
        keepAliveInitialDelayMillis: 10_000
      })
      expect(pool).toStrictEqual({
        max: 10,
        min: 0,
        acquireTimeoutMs: 10_000,
        idleTimeoutMs: 10_000,
        maxLifetimeMs: 0
      })
    })

    /**
     * Every option of the table.
     *
     * The neutral names map to the driver's names; the server-side and client-side timeouts and the
     * keep-alive settings are present with the given values.
     */
    it('maps every option onto pg', () => {
      // Arrange
      const password = (): string => 'secret'
      const ssl = { rejectUnauthorized: true }
      const options: PostgresAdapterOptions = {
        host: 'db.example',
        port: 6432,
        user: 'app',
        password,
        database: 'shop',
        ssl,
        applicationName: 'shop-api',
        pool: {
          max: 20,
          min: 5,
          acquireTimeoutMs: 2500,
          idleTimeoutMs: 4000,
          maxLifetimeMs: 90_000
        },
        maxUses: 7500,
        keepAlive: false,
        keepAliveInitialDelayMs: 0,
        statementTimeoutMs: 5000,
        lockTimeoutMs: 0,
        idleInTransactionSessionTimeoutMs: 6000,
        queryTimeoutMs: 7000
      }

      // Act
      const { application } = resolvePostgresOptions(options)

      // Assert
      expect(application).toStrictEqual({
        host: 'db.example',
        port: 6432,
        user: 'app',
        password,
        database: 'shop',
        ssl,
        application_name: 'shop-api',
        max: 20,
        min: 5,
        connectionTimeoutMillis: 2500,
        idleTimeoutMillis: 4000,
        maxLifetimeSeconds: 90,
        maxUses: 7500,
        keepAlive: false,
        keepAliveInitialDelayMillis: 0,
        statement_timeout: 5000,
        lock_timeout: 0,
        idle_in_transaction_session_timeout: 6000,
        query_timeout: 7000
      })
    })

    /** A connection string is passed to the driver as the caller wrote it. */
    it('passes the connection string unchanged', () => {
      // Arrange
      const connectionString = 'postgres://app:pw@db.example:5432/shop?sslmode=require&x=a b'

      // Act
      const { application } = resolvePostgresOptions({ connectionString })

      // Assert
      expect(application.connectionString).toBe(connectionString)
      expect(application).not.toHaveProperty('host')
    })

    /**
     * The lifetime is rounded up to whole seconds.
     *
     * `0` stays `0` (no limit), one millisecond becomes one second, an exact multiple stays and
     * the next millisecond rounds up, and the largest value is held to the seconds a timer takes
     * because the pool schedules the timer as seconds times 1000.
     */
    it.each([
      [0, 0],
      [1, 1],
      [999, 1],
      [1000, 1],
      [1001, 2],
      [5000, 5],
      [2_147_483_000, 2_147_483],
      [2_147_483_001, 2_147_483],
      [MAX_TIMEOUT, 2_147_483]
    ])('maps maxLifetimeMs of %d to %d seconds', (maxLifetimeMs, seconds) => {
      // Arrange
      const options = { host: 'db.example', pool: { maxLifetimeMs } }

      // Act
      const { application } = resolvePostgresOptions(options)

      // Assert
      expect(application.maxLifetimeSeconds).toBe(seconds)
    })

    /** An option that was not given leaves no member behind, not even an empty one. */
    it('leaves out the options that were not given', () => {
      // Arrange / Act
      const { application } = resolvePostgresOptions({ host: 'db.example' })

      // Assert
      for (const key of [
        'ssl',
        'application_name',
        'maxUses',
        'statement_timeout',
        'lock_timeout',
        'idle_in_transaction_session_timeout',
        'query_timeout',
        'port',
        'user',
        'password',
        'database',
        'connectionString'
      ]) {
        expect(Object.keys(application)).not.toContain(key)
      }
    })

    /** The resolved options and both configurations are frozen. */
    it('freezes the result and the two configurations', () => {
      // Arrange / Act
      const resolved = resolvePostgresOptions({ host: 'db.example' })

      // Assert
      expect(Object.isFrozen(resolved)).toBe(true)
      expect(Object.isFrozen(resolved.application)).toBe(true)
      expect(Object.isFrozen(resolved.admin)).toBe(true)
    })

    /** The caller's options are not modified. */
    it('does not modify the options it is given', () => {
      // Arrange
      const options: PostgresAdapterOptions = {
        host: 'db.example',
        pool: { max: 3 },
        admin: { maxConnections: 2 }
      }
      const before = JSON.stringify(options)

      // Act
      resolvePostgresOptions(options)

      // Assert
      expect(JSON.stringify(options)).toBe(before)
    })

    /** Resolution validates first: a malformed option is refused, not resolved. */
    it('refuses a malformed option', () => {
      // Arrange / Act
      const refuse = (): unknown => resolvePostgresOptions({ host: 'db.example', maxUses: 0 })

      // Assert
      expect(refuse).toThrow(DatabaseException)
    })
  })

  describe('the admin pool', () => {
    /**
     * The defaults of the admin pool.
     *
     * Two connections, no floor, a ten-second idle timeout, a thirty-second connect backstop, the
     * default application name with the admin suffix, and the application pool's keep-alive.
     */
    it('builds the admin pool with its fixed settings', () => {
      // Arrange / Act
      const { admin, adminMaxConnections } = resolvePostgresOptions({ host: 'db.example' })

      // Assert
      expect(admin).toStrictEqual({
        host: 'db.example',
        application_name: 'nest-database:admin',
        max: 2,
        min: 0,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 30_000,
        keepAlive: true,
        keepAliveInitialDelayMillis: 10_000,
        options: '-c default_transaction_read_only=on'
      })
      expect(adminMaxConnections).toBe(2)
    })

    /** The admin pool's name follows the connection's `applicationName` and its size is the option. */
    it('names the admin pool after the application and sizes it from the option', () => {
      // Arrange
      const options = {
        host: 'db.example',
        applicationName: 'shop-api',
        admin: { maxConnections: 5 }
      }

      // Act
      const { admin, adminMaxConnections } = resolvePostgresOptions(options)

      // Assert
      expect(admin.application_name).toBe('shop-api:admin')
      expect(admin.max).toBe(5)
      expect(adminMaxConnections).toBe(5)
    })

    /**
     * The admin pool shares the transport settings and none of the statement timeouts.
     *
     * `ssl` and the keep-alive settings follow the application pool; the statement, lock,
     * idle-in-transaction and query timeouts, the pool budget and the lifetime do not.
     */
    it('shares ssl and keep-alive and leaves out the application timeouts', () => {
      // Arrange
      const ssl = { rejectUnauthorized: true }
      const options: PostgresAdapterOptions = {
        host: 'db.example',
        ssl,
        keepAlive: false,
        keepAliveInitialDelayMs: 3000,
        statementTimeoutMs: 5000,
        lockTimeoutMs: 6000,
        idleInTransactionSessionTimeoutMs: 7000,
        queryTimeoutMs: 8000,
        maxUses: 100,
        pool: { max: 40, maxLifetimeMs: 60_000, acquireTimeoutMs: 500, idleTimeoutMs: 100 }
      }

      // Act
      const { admin } = resolvePostgresOptions(options)

      // Assert
      expect(admin.ssl).toBe(ssl)
      expect(admin.keepAlive).toBe(false)
      expect(admin.keepAliveInitialDelayMillis).toBe(3000)
      for (const key of [
        'statement_timeout',
        'lock_timeout',
        'idle_in_transaction_session_timeout',
        'query_timeout',
        'maxUses',
        'maxLifetimeSeconds'
      ]) {
        expect(Object.keys(admin)).not.toContain(key)
      }
      expect(admin.max).toBe(2)
      expect(admin.idleTimeoutMillis).toBe(10_000)
      expect(admin.connectionTimeoutMillis).toBe(30_000)
    })

    /** Without credentials of its own the admin pool connects as the connection does. */
    it('keeps the connection identity when no admin credentials are given', () => {
      // Arrange
      const password = (): string => 'secret'
      const options = { host: 'db.example', port: 6432, user: 'app', password, database: 'shop' }

      // Act
      const { admin, hasDedicatedAdminCredentials } = resolvePostgresOptions(options)

      // Assert
      expect(admin).toMatchObject({
        host: 'db.example',
        port: 6432,
        user: 'app',
        password,
        database: 'shop'
      })
      expect(hasDedicatedAdminCredentials).toBe(false)
    })

    /** An admin user and password override the connection's own in the host form. */
    it('overrides the user and the password in the host form', () => {
      // Arrange
      const password = (): string => 'monitor-secret'
      const options = {
        host: 'db.example',
        user: 'app',
        password: 'app-secret',
        database: 'shop',
        admin: { user: 'monitor', password }
      }

      // Act
      const { admin, application, hasDedicatedAdminCredentials } = resolvePostgresOptions(options)

      // Assert
      expect(admin).toMatchObject({
        host: 'db.example',
        user: 'monitor',
        password,
        database: 'shop'
      })
      expect(application).toMatchObject({ user: 'app', password: 'app-secret' })
      expect(hasDedicatedAdminCredentials).toBe(true)
    })

    /** An admin connection string replaces the connection's identity altogether. */
    it('replaces the identity with the admin connection string', () => {
      // Arrange
      const options = {
        host: 'db.example',
        port: 6432,
        user: 'app',
        password: 'app-secret',
        database: 'shop',
        admin: { connectionString: 'postgres://monitor:mon-secret@mon.example/stats' }
      }

      // Act
      const { admin, hasDedicatedAdminCredentials } = resolvePostgresOptions(options)

      // Assert
      expect(admin.connectionString).toBe('postgres://monitor:mon-secret@mon.example/stats')
      for (const key of ['host', 'port', 'user', 'password', 'database']) {
        expect(Object.keys(admin)).not.toContain(key)
      }
      expect(hasDedicatedAdminCredentials).toBe(true)
    })

    /**
     * The admin credentials are written into a connection URL.
     *
     * The driver lets the parsed URL overwrite the other identity members, so an override beside a
     * URL travels inside it, percent-encoded as the driver decodes it; the rest of the URL is kept.
     */
    it('writes the admin credentials into the connection URL', () => {
      // Arrange
      const options = {
        connectionString: 'postgres://app:app-secret@db.example:6432/shop?sslmode=require',
        admin: { user: 'mon itor', password: 'p@ss/w:rd%41' }
      }

      // Act
      const { admin, application } = resolvePostgresOptions(options)
      const url = new URL(admin.connectionString ?? '')

      // Assert
      expect(decodeURIComponent(url.username)).toBe('mon itor')
      expect(decodeURIComponent(url.password)).toBe('p@ss/w:rd%41')
      expect(url.host).toBe('db.example:6432')
      expect(url.pathname).toBe('/shop')
      expect(url.search).toBe('?sslmode=require')
      expect(application.connectionString).toBe(options.connectionString)
    })

    /**
     * A credential given in the query string is replaced too, read through the driver's parser.
     *
     * `pg-connection-string` takes a `user` or `password` query parameter over the user
     * information (`index.js:40-45`), so the override removes the parameter it replaces and keeps
     * the one it does not.
     */
    it.each([
      [{ user: 'monitor', password: 'mon-secret' }, 'monitor', 'mon-secret', '?sslmode=require'],
      [{ user: 'monitor' }, 'monitor', 'app-secret', '?password=app-secret&sslmode=require'],
      [{ password: 'mon-secret' }, 'app', 'mon-secret', '?user=app&sslmode=require']
    ])('replaces query-string credentials with %j', (credentials, user, password, search) => {
      // Arrange
      const options = {
        host: 'db.example',
        admin: {
          connectionString:
            'postgres://db.example/shop?user=app&password=app-secret&sslmode=require',
          ...credentials
        }
      }

      // Act
      const { admin } = resolvePostgresOptions(options)
      const parsed = parseConnectionString(admin.connectionString ?? '')

      // Assert
      expect(parsed.user).toBe(user)
      expect(parsed.password).toBe(password)
      expect(new URL(admin.connectionString ?? '').search).toBe(search)
    })

    /** Only the part that is given is replaced in the URL. */
    it.each([
      [{ user: 'reader' }, 'reader', 'mon-secret'],
      [{ password: 'new-secret' }, 'monitor', 'new-secret']
    ])('replaces only %j in the admin connection string', (credentials, user, password) => {
      // Arrange
      const options = {
        host: 'db.example',
        admin: {
          connectionString: 'postgres://monitor:mon-secret@mon.example/stats',
          ...credentials
        }
      }

      // Act
      const url = new URL(resolvePostgresOptions(options).admin.connectionString ?? '')

      // Assert
      expect(url.username).toBe(user)
      expect(url.password).toBe(password)
    })

    /** A URL with no admin override reaches the driver exactly as written. */
    it('keeps the connection URL byte for byte without an override', () => {
      // Arrange
      const connectionString = 'postgres://app:pw@db.example/shop?options=-c search_path=a'

      // Act
      const { admin } = resolvePostgresOptions({ connectionString })

      // Assert
      expect(admin.connectionString).toBe(connectionString)
    })

    /** `hasDedicatedAdminCredentials` is true exactly when the admin pool has credentials of its own. */
    it.each([
      [{}, false],
      [{ maxConnections: 4 }, false],
      [{ connectionString: 'postgres://mon.example/stats' }, true],
      [{ user: 'monitor', password: 'secret' }, true]
    ])('reports hasDedicatedAdminCredentials for %j', (admin, isExpected) => {
      // Arrange / Act
      const resolved = resolvePostgresOptions({ host: 'db.example', admin })

      // Assert
      expect(resolved.hasDedicatedAdminCredentials).toBe(isExpected)
    })
  })

  describe('applicationName', () => {
    /** 57 bytes plus the ':admin' suffix is the 63 the server keeps. */
    it.each([
      ['shop-api', true],
      ['a'.repeat(57), true],
      ['a'.repeat(58), false],
      ['é'.repeat(28), true],
      ['é'.repeat(29), false],
      ['line\nbreak', false],
      ['nul\u0000', false],
      ['del\u007f', false],
      ['c1\u0085', false],
      ['unit separator\u001f', false],
      ['last c1\u009f', false],
      ['first printable\u0020', true],
      ['first after c1\u00a0', true],
      ['tab\t', false],
      [42, false],
      [null, false]
    ])('judges %j', (name, isAccepted) => {
      // Arrange
      const options = { host: 'db.example', applicationName: name }

      // Act
      const refusal = catchRefusal(options)

      // Assert
      if (isAccepted) {
        expect(refusal).toBeUndefined()
      } else {
        expect(refusal).toBeInstanceOf(DatabaseException)
        expect(refusal).toMatchObject({
          code: DATABASE_ERROR_CODES.INVALID_OPTIONS,
          details: {
            option: 'applicationName',
            rule: 'must be a string of at most 57 bytes without control characters'
          }
        })
      }
    })

    /** The refusal never repeats the value. */
    it('does not repeat the value in the refusal', () => {
      // Arrange
      const options = asOptions({ host: 'db.example', applicationName: 'secret\n' })

      // Act
      let thrown: unknown
      try {
        validatePostgresOptions(options)
      } catch (error) {
        thrown = error
      }

      // Assert
      expect(JSON.stringify(thrown)).not.toContain('secret')
    })
  })

  describe('what the description reports', () => {
    /** TLS is reported from `ssl` alone: true, an object, false, and null when it is absent. */
    it.each([
      [true, true],
      [{ rejectUnauthorized: true }, true],
      [false, false],
      [undefined, null]
    ])('reports isTlsEnabled for ssl of %j', (ssl, isExpected) => {
      // Arrange
      const options: PostgresAdapterOptions =
        ssl === undefined ? { host: 'db.example' } : { host: 'db.example', ssl }

      // Act
      const resolved = resolvePostgresOptions(options)

      // Assert
      expect(resolved.isTlsEnabled).toBe(isExpected)
      expect('ssl' in resolved.application).toBe(ssl !== undefined)
    })

    /** A URL that carries any TLS parameter replaces `ssl` in the driver, so the options cannot say. */
    it.each([
      'ssl=true',
      'sslmode=disable',
      'sslmode=require',
      'sslcert=%2Fc.pem',
      'sslkey=%2Fk.pem',
      'sslrootcert=%2Fca.pem',
      'sslnegotiation=direct'
    ])('reports isTlsEnabled as null when the URL carries %s', (parameter) => {
      // Arrange
      const connectionString = `postgres://${APP_LOGIN}@db.example/app?${parameter}`

      // Act
      const withSsl = resolvePostgresOptions({ connectionString, ssl: true })
      const withoutSsl = resolvePostgresOptions({ connectionString })

      // Assert
      expect(withSsl.isTlsEnabled).toBeNull()
      expect(withoutSsl.isTlsEnabled).toBeNull()
    })

    /** The admin connection string is read by the driver the same way. */
    it('reports isTlsEnabled as null when only the admin URL carries a TLS parameter', () => {
      // Arrange
      const options: PostgresAdapterOptions = {
        connectionString: `postgres://${APP_LOGIN}@db.example/app`,
        ssl: true,
        admin: { connectionString: `postgres://${ADMIN_LOGIN}@db.example/app?sslmode=disable` }
      }

      // Act
      const resolved = resolvePostgresOptions(options)

      // Assert
      expect(resolved.isTlsEnabled).toBeNull()
    })

    /** A URL without a TLS parameter leaves the decision to `ssl`, as before. */
    it('keeps reporting ssl when the URL carries only other parameters', () => {
      // Arrange
      const connectionString = `postgres://${APP_LOGIN}@db.example/app?application_name=x&connection_limit=3`

      // Act
      const resolved = resolvePostgresOptions({ connectionString, ssl: true })

      // Assert
      expect(resolved.isTlsEnabled).toBe(true)
    })

    /** The application name is reported when given and `null` otherwise. */
    it.each([
      ['shop-api', 'shop-api'],
      [undefined, null]
    ])('reports applicationName of %p', (name, expected) => {
      // Arrange
      const options: PostgresAdapterOptions =
        name === undefined ? { host: 'db.example' } : { host: 'db.example', applicationName: name }

      // Act
      const { applicationName } = resolvePostgresOptions(options)

      // Assert
      expect(applicationName).toBe(expected)
    })
  })
})

describe('parsePoolParametersFromUrl', () => {
  /**
   * Each parameter fills its option.
   *
   * The two timeouts are whole seconds and are converted to milliseconds.
   */
  it.each([
    ['connection_limit=5', { max: 5 }],
    ['pool_min=3', { min: 3 }],
    ['pool_timeout=20', { acquireTimeoutMs: 20_000 }],
    ['pool_idle_timeout=30', { idleTimeoutMs: 30_000 }],
    [
      'connection_limit=8&pool_min=2&pool_timeout=7&pool_idle_timeout=9',
      { max: 8, min: 2, acquireTimeoutMs: 7000, idleTimeoutMs: 9000 }
    ]
  ])('reads %s', (query, expected) => {
    // Arrange
    const url = `postgres://user:pw@db.example:5432/app?${query}`

    // Act
    const options = parsePoolParametersFromUrl(url)

    // Assert
    expect(options).toStrictEqual(expected)
  })

  /** Both ends of every bound are accepted. */
  it.each([
    ['connection_limit=1', { max: 1 }],
    ['connection_limit=1000', { max: 1000 }],
    ['pool_min=0', { min: 0 }],
    ['pool_min=1000', { min: 1000 }],
    ['pool_timeout=1', { acquireTimeoutMs: 1000 }],
    ['pool_timeout=2147483', { acquireTimeoutMs: 2_147_483_000 }],
    ['pool_idle_timeout=0', { idleTimeoutMs: 0 }],
    ['pool_idle_timeout=2147483', { idleTimeoutMs: 2_147_483_000 }],
    ['connection_limit=0005', { max: 5 }]
  ])('accepts the bound %s', (query, expected) => {
    // Arrange / Act
    const options = parsePoolParametersFromUrl(`postgres://db.example/app?${query}`)

    // Assert
    expect(options).toStrictEqual(expected)
  })

  /** A value just outside a bound, after the conversion from seconds, is ignored. */
  it.each([
    'connection_limit=0',
    'connection_limit=1001',
    'pool_min=1001',
    'pool_timeout=0',
    'pool_timeout=2147484',
    'pool_idle_timeout=2147484',
    `connection_limit=${'9'.repeat(400)}`
  ])('ignores the out-of-bounds %s', (query) => {
    // Arrange / Act
    const options = parsePoolParametersFromUrl(`postgres://db.example/app?${query}`)

    // Assert
    expect(options).toStrictEqual({})
  })

  /** Anything that is not a run of decimal digits is ignored: signs, points, blanks, exponents, text. */
  it.each([
    ['a plus sign', 'connection_limit=%2B5'],
    ['a minus sign', 'connection_limit=-5'],
    ['a decimal point', 'connection_limit=5.5'],
    ['an empty value', 'connection_limit='],
    ['no value', 'connection_limit'],
    ['a leading blank', 'connection_limit=%205'],
    ['a trailing blank', 'connection_limit=5%20'],
    ['an exponent', 'pool_timeout=1e3'],
    ['a hexadecimal number', 'pool_min=0x10'],
    ['letters', 'pool_idle_timeout=ten'],
    ['non-ASCII digits', 'connection_limit=%D9%A5'],
    ['a different case', 'Connection_Limit=5']
  ])('ignores %s', (_label, query) => {
    // Arrange / Act
    const options = parsePoolParametersFromUrl(`postgres://db.example/app?${query}`)

    // Assert
    expect(options).toStrictEqual({})
  })

  /** A valid parameter beside an invalid one is still read. */
  it('keeps the valid parameters beside an invalid one', () => {
    // Arrange
    const url = 'postgres://db.example/app?connection_limit=abc&pool_min=4&schema=public'

    // Act
    const options = parsePoolParametersFromUrl(url)

    // Assert
    expect(options).toStrictEqual({ min: 4 })
  })

  /** An unknown parameter and a URL with no query yield nothing. */
  it.each([
    'postgres://db.example/app?sslmode=require',
    'postgres://db.example/app',
    'postgres://db.example/app?'
  ])('yields nothing for %s', (url) => {
    // Arrange / Act
    const options = parsePoolParametersFromUrl(url)

    // Assert
    expect(options).toStrictEqual({})
  })

  /** When a parameter repeats, the first occurrence is read. */
  it('reads the first of a repeated parameter', () => {
    // Arrange / Act
    const options = parsePoolParametersFromUrl(
      'postgres://db.example/app?connection_limit=3&connection_limit=9'
    )

    // Assert
    expect(options).toStrictEqual({ max: 3 })
  })

  /** A string that is not a URL, an empty string and a non-string yield `{}` and never throw. */
  it.each([
    ['text', 'not a url'],
    ['an empty string', ''],
    ['a number', 5],
    ['undefined', undefined],
    ['null', null]
  ])('yields an empty result for %s', (_label, value) => {
    // Arrange / Act
    const parse = (): unknown => parsePoolParametersFromUrl(value as string)

    // Assert
    expect(parse).not.toThrow()
    expect(parse()).toStrictEqual({})
  })

  /** The result carries numbers only: no part of the URL is echoed. */
  it('echoes nothing of the URL', () => {
    // Arrange / Act
    const options = parsePoolParametersFromUrl(
      `${SENTINEL_URL}?connection_limit=5&application_name=${SENTINEL_USER}`
    )

    // Assert
    expect(JSON.stringify(options)).toBe('{"max":5}')
  })
})
