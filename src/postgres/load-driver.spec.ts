/**
 * Unit tests for the driver loader.
 *
 * Layer: unit.
 * Goal: `pg` is loaded on demand; a missing driver becomes `database.driver_missing` and nothing
 * else does; the installed driver's version is read from its manifest, and is `null` whenever the
 * manifest cannot be read.
 * Mocks: `pg` is replaced by a module whose pool class and failure a test sets; `createRequire` is
 * spied on to simulate a driver whose `exports` hide its manifest.
 */
import { createRequire } from 'node:module'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { asDouble } from '../../test/support/casts'
import { loadPg, readDriverVersion } from './load-driver'

import type * as NodeModule from 'node:module'

/** What the mocked `pg` does when the loader reads its pool class. */
const mockPgBehaviour: { isFailing: boolean; failure: unknown } = {
  isFailing: false,
  failure: undefined
}

/** The pool class the mocked `pg` hands out. */
const mockPool = { kind: 'mock pool' }

jest.mock('pg', () => ({
  get Pool(): unknown {
    if (mockPgBehaviour.isFailing) {
      throw mockPgBehaviour.failure as Error
    }
    return mockPool
  }
}))

jest.mock('node:module', () => {
  const actual = jest.requireActual<typeof NodeModule>('node:module')
  return Object.assign({}, actual, { createRequire: jest.fn(actual.createRequire) })
})

/** The mocked `createRequire`, which calls the real one unless a test queues an answer. */
const createRequireMock = jest.mocked(createRequire)

/**
 * Builds the error Node gives an import whose specifier cannot be resolved.
 *
 * @param code - The error code.
 * @param message - The error message.
 * @returns The error.
 */
function resolutionError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

describe('loadPg', () => {
  beforeEach(() => {
    mockPgBehaviour.isFailing = false
    mockPgBehaviour.failure = undefined
  })

  /** The loader returns the pool class of the installed driver. */
  it('returns the pool class of the driver', async () => {
    // Scenario: the driver is installed; the adapter receives its `Pool`.
    const pg = await loadPg()

    expect(pg.Pool).toBe(mockPool)
  })

  /** A missing package, ESM form, becomes `database.driver_missing` naming the engine only. */
  it.each([
    ['ERR_MODULE_NOT_FOUND', "Cannot find package 'pg' imported from /srv/app/dist/index.mjs"],
    ['MODULE_NOT_FOUND', "Cannot find module 'pg'\nRequire stack:\n- /srv/app/index.js"],
    ['MODULE_NOT_FOUND', "Cannot find module 'pg' from 'src/postgres/load-driver.ts'"],
    ['MODULE_NOT_FOUND', "Cannot find module 'pg'"]
  ])('rejects with driver_missing for %s: %s', async (code, message) => {
    // Scenario: Node could not resolve the specifier `pg`; the engine is named, nothing else is.
    const cause = resolutionError(code, message)
    mockPgBehaviour.isFailing = true
    mockPgBehaviour.failure = cause

    const failure = await loadPg().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(DatabaseException)
    const exception = failure as DatabaseException
    expect(exception.code).toBe(DATABASE_ERROR_CODES.DRIVER_MISSING)
    expect(exception.details).toStrictEqual({ engine: 'postgres' })
    expect(exception.cause).toBe(cause)
    expect(JSON.stringify(exception.getResponse())).not.toContain('/srv/app')
  })

  /** A module the driver itself imports being absent is a different failure and passes through. */
  it.each([
    [
      'ERR_MODULE_NOT_FOUND',
      "Cannot find package 'pg-pool' imported from /srv/app/node_modules/pg"
    ],
    [
      'MODULE_NOT_FOUND',
      "Cannot find module 'pg-protocol'\nRequire stack:\n- /srv/pg/lib/index.js"
    ],
    ['MODULE_NOT_FOUND', "Cannot find module 'pg-extra'"],
    ['MODULE_NOT_FOUND', "Cannot find module 'x'\nRequire stack:\n- Cannot find module 'pg'"]
  ])('lets a missing dependency of the driver through: %s', async (code, message) => {
    // Scenario: only the specifier `pg` itself means "not installed"; `pg-pool` missing is a defect.
    const cause = resolutionError(code, message)
    mockPgBehaviour.isFailing = true
    mockPgBehaviour.failure = cause

    const failure = await loadPg().catch((error: unknown) => error)

    expect(failure).toBe(cause)
  })

  /** A not-found message with another code is not a missing driver. */
  it('lets a failure with another code through', async () => {
    // Scenario: the message alone does not make a missing driver; the code must say so too.
    const cause = resolutionError('ERR_OTHER', "Cannot find package 'pg' imported from /srv/app")
    mockPgBehaviour.isFailing = true
    mockPgBehaviour.failure = cause

    const failure = await loadPg().catch((error: unknown) => error)

    expect(failure).toBe(cause)
  })

  /** A not-found code with another message is not a missing driver. */
  it('lets a not-found failure without the pg message through', async () => {
    // Scenario: the code alone does not make a missing driver; the specifier must be `pg`.
    const cause = resolutionError('MODULE_NOT_FOUND', 'Something else was not found')
    mockPgBehaviour.isFailing = true
    mockPgBehaviour.failure = cause

    const failure = await loadPg().catch((error: unknown) => error)

    expect(failure).toBe(cause)
  })

  /** Any other failure propagates unchanged. */
  it('lets any other failure through by identity', async () => {
    // Scenario: a syntax error inside the driver is not "not installed".
    const cause = new SyntaxError('Unexpected token')
    mockPgBehaviour.isFailing = true
    mockPgBehaviour.failure = cause

    const failure = await loadPg().catch((error: unknown) => error)

    expect(failure).toBe(cause)
  })

  /** A thrown primitive is not an error object and passes through. */
  it.each([['text'], [null], [42]])('lets the thrown value %p through', async (thrown) => {
    // Scenario: a loader that throws a non-object must not be read as a resolution error.
    mockPgBehaviour.isFailing = true
    mockPgBehaviour.failure = thrown
    const failure = await loadPg().catch((error: unknown) => error)

    expect(failure).toBe(thrown)
  })
})

describe('readDriverVersion', () => {
  /** The version is the one in the installed driver's manifest. */
  it('reads the version of the installed driver', () => {
    // Scenario: `pg/package.json` is exported by the driver; its version is reported.
    const manifest = jest.requireActual<{ version: string }>('pg/package.json')

    expect(readDriverVersion()).toBe(manifest.version)
    expect(readDriverVersion()).toMatch(/^\d+\.\d+\.\d+/)
  })

  /** A driver whose `exports` hide the manifest yields `null`, not a read of a private path. */
  it('returns null when the driver hides its manifest', () => {
    // Scenario: Node refuses the subpath with ERR_PACKAGE_PATH_NOT_EXPORTED.
    createRequireMock.mockReturnValueOnce(
      asDouble<NodeJS.Require>(() => {
        throw resolutionError('ERR_PACKAGE_PATH_NOT_EXPORTED', 'Package subpath is not defined')
      })
    )

    expect(readDriverVersion()).toBeNull()
  })

  /** A manifest with no string version yields `null`. */
  it.each([
    ['no version', {}],
    ['a numeric version', { version: 8 }],
    ['a null manifest', null],
    ['a text manifest', 'not an object']
  ])('returns null for %s', (_label, manifest) => {
    // Scenario: only a string is a version.
    createRequireMock.mockReturnValueOnce(asDouble<NodeJS.Require>(() => manifest))

    expect(readDriverVersion()).toBeNull()
  })

  /** The manifest is resolved from this module's own location. */
  it('resolves the manifest from the location of the module', () => {
    // Scenario: the resolution path is the module's own, so the driver found is the one it imports.
    const resolver = jest.fn().mockReturnValue({ version: '1.2.3' })
    createRequireMock.mockReturnValueOnce(asDouble<NodeJS.Require>(resolver))

    const version = readDriverVersion()

    expect(version).toBe('1.2.3')
    expect(createRequireMock).toHaveBeenCalledWith(expect.stringMatching(/load-driver\.ts$/))
    expect(resolver).toHaveBeenCalledWith('pg/package.json')
  })
})
