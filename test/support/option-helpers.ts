/**
 * Helpers shared by the specs of `validateOptions`.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package).
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { validateOptions } from '../../src/server/config/validate-options'
import { DATABASE_ERROR_CODES } from '../../src/server/errors/database-error-codes'
import { DatabaseException } from '../../src/server/errors/database.exception'
import { thrownBy } from './fake-adapter-helpers'

import type { IDatabaseAdapter } from '../../src/server/interfaces/database-adapter.interface'
import type { DatabaseOutageClassifier } from '../../src/server/outage/classify'

/** A connection string a caller might paste into the wrong field. */
export const SECRET = 'postgres://user:s3cret@db.internal/app'

/** A number no rule of the library would ever print on its own. */
export const SECRET_NUMBER = 987654321.125

/** The largest `shutdownTimeoutMs`. */
export const MAX_TIMEOUT = 2147483647

/** The members of an adapter that are functions, read from an adapter that implements the contract. */
export const ADAPTER_FUNCTIONS = Object.entries(createFakeAdapter())
  .filter(([, member]) => typeof member === 'function')
  .map(([name]) => name as keyof IDatabaseAdapter)

/** The rules the refusals carry. */
export const RULE = {
  object: 'must be an object',
  connections: 'must be an array of one to 8 connections',
  name: 'must match ^[a-z][a-z0-9_]{0,31}$',
  unique: 'must be unique',
  adapter: 'must be an object that implements every member of IDatabaseAdapter',
  shared: 'must be an adapter instance no other connection uses',
  boolean: 'must be a boolean',
  classifiers: 'must be an array of functions',
  function: 'must be a function',
  timeout: `must be an integer from 100 to ${String(MAX_TIMEOUT)}`
} as const

/**
 * Builds valid options and overrides some members.
 *
 * @param overrides - The members to replace.
 * @returns Options with one connection.
 */
export function build(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { connections: [{ adapter: createFakeAdapter() }], ...overrides }
}

/**
 * Builds valid options whose first connection carries the given members.
 *
 * @param connection - The members of the connection, merged over a valid adapter.
 * @returns Options with that connection.
 */
export function withConnection(connection: Record<string, unknown>): Record<string, unknown> {
  return build({ connections: [{ adapter: createFakeAdapter(), ...connection }] })
}

/**
 * Runs the validation and returns the exception.
 *
 * @param options - The options to validate.
 * @returns The `DatabaseException` thrown.
 */
export function refusal(options: unknown): DatabaseException {
  const error = thrownBy(() => validateOptions(options))
  expect(error).toBeInstanceOf(DatabaseException)
  return error as DatabaseException
}

/**
 * Asserts that a refusal names a path and a rule and carries nothing else in `details`.
 *
 * @param options - The options to validate.
 * @param option - The expected path.
 * @param rule - The expected rule.
 */
export function expectRefused(options: unknown, option: string, rule: string): void {
  const error = refusal(options)
  expect(error.code).toBe(DATABASE_ERROR_CODES.INVALID_OPTIONS)
  expect(error.details).toStrictEqual({ option, rule })
}

/**
 * Asserts that a value appears in no part of an exception.
 *
 * @param error - The exception.
 * @param value - The value a caller planted.
 */
export function expectNoTrace(error: DatabaseException, value: string): void {
  const everything = JSON.stringify([error.message, error.details, error.getResponse()])
  expect(everything).not.toContain(value)
}

/** A classifier that recognises nothing. */
export const NO_OUTAGE: DatabaseOutageClassifier = () => null

/** A hook that does nothing. */
export const NO_HOOK = (): void => undefined

/** A function a caller might plant where an adapter belongs. */
export const SECRET_FUNCTION = (): string => SECRET
