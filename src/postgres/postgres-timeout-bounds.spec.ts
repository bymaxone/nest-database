/**
 * Unit tests for the upper bound of every timeout the PostgreSQL adapter takes.
 *
 * Layer: unit.
 * Goal: each of the eight timeout options refuses 2147483648 and `NaN`. The driver would not: it
 * drops a `NaN` without a word, so no limit exists, and it sends 2147483648 to the server, which
 * refuses it, or arms a client timer that overflows to 1 ms and fails every call at once.
 * Mocks: none. The module loads without `pg`.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { validatePostgresOptions } from './postgres-options'

/** The largest value of a timeout option. */
const MAX_TIMEOUT = 2_147_483_647

/** The five timeouts set at the top level of the options, with the rule each refusal carries. */
const TOP_LEVEL = [
  'keepAliveInitialDelayMs',
  'statementTimeoutMs',
  'lockTimeoutMs',
  'idleInTransactionSessionTimeoutMs',
  'queryTimeoutMs'
].map((name) => [name, name, `must be an integer from 0 to ${String(MAX_TIMEOUT)}`] as const)

/** The three timeouts of the pool budget, with the rule each refusal carries. */
const POOL = [
  ['acquireTimeoutMs', 100],
  ['idleTimeoutMs', 0],
  ['maxLifetimeMs', 0]
].map(
  ([name, minimum]) =>
    [
      `pool.${String(name)}`,
      name,
      `must be an integer from ${String(minimum)} to ${String(MAX_TIMEOUT)}`
    ] as const
)

/**
 * Validates options and returns what the refusal says.
 *
 * @param options - The options to validate.
 * @returns The code and details of the refusal, or `undefined` when the options are accepted.
 */
function refusalOf(
  options: Record<string, unknown>
): { code: unknown; details: unknown } | undefined {
  try {
    validatePostgresOptions(options)
  } catch (error) {
    if (error instanceof DatabaseException) {
      return { code: error.code, details: error.details }
    }
    throw error
  }
  return undefined
}

describe('the upper bound of a timeout', () => {
  /** A value one above the bound, and `NaN`, are refused for every timeout, and name it. */
  it.each(
    [...TOP_LEVEL, ...POOL].flatMap((row) =>
      [MAX_TIMEOUT + 1, Number.NaN].map((value) => [...row, value] as const)
    )
  )('refuses %s of %p', (option, name, rule, value) => {
    // Arrange
    const isPool = option.startsWith('pool.')
    const key = String(name)
    const options = isPool
      ? { host: 'db.example', pool: { [key]: value } }
      : { host: 'db.example', [key]: value }

    // Act
    const refusal = refusalOf(options)

    // Assert
    expect(refusal).toStrictEqual({
      code: DATABASE_ERROR_CODES.INVALID_OPTIONS,
      details: { option, rule }
    })
  })
})
