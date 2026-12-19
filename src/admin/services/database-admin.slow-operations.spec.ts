/**
 * Unit tests for `DatabaseAdminService.listSlowOperations`.
 *
 * Layer: unit.
 * Goal: every parameter rule and every input case that needs no server, the exact arguments the
 * reader receives, the text cap and the sensitive-pattern withholding on what the adapter returned,
 * the members of the result, every outcome the reader can answer, and sentinels in every output.
 * Mocks: fake adapters on two connections, through the real core and admin modules.
 */
import 'reflect-metadata'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import {
  compileAdmin,
  dataOf,
  rejectionOf,
  twoConnections
} from '../../../test/support/admin-helpers'
import { asDouble } from '../../../test/support/casts'

import type { AdminRig } from '../../../test/support/admin-helpers'
import type {
  AdminReadOutcome,
  RawSlowOperations,
  SlowOperation
} from '@bymax-one/nest-database/shared'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'

/** A pattern the application adds, which no reader argument or output may carry. */
const SENTINEL_PATTERN = 'zq-sentinel-pattern'

/** A host name that no output may carry. */
const HOST = 'db-host.internal.example'

/**
 * Builds one operation as an adapter returns it.
 *
 * @param index - Distinguishes the operation.
 * @param overrides - The members that differ from a clean row.
 * @returns The operation.
 */
function operation(index: number, overrides: Partial<SlowOperation> = {}): SlowOperation {
  return {
    id: `op-${String(index)}`,
    text: `select ${String(index)} from t where id = $1`,
    isTextTruncated: false,
    textWithheldReason: null,
    calls: 10 + index,
    totalTimeMs: 100 - index,
    meanTimeMs: 5,
    records: index,
    target: 'public',
    ...overrides
  }
}

/**
 * Builds the reader's answer of a slow-operation read.
 *
 * @param items - The operations.
 * @param extra - The members of the raw result that differ from the defaults.
 * @returns The outcome.
 */
function answer(
  items: readonly SlowOperation[],
  extra: Partial<RawSlowOperations> = {}
): AdminReadOutcome<RawSlowOperations> {
  return {
    status: 'ok',
    data: {
      items,
      since: '2026-01-01T00:00:00.000Z',
      evictions: 3,
      hasHiddenOperations: false,
      ...extra
    }
  }
}

/**
 * Compiles the admin service on the two connections.
 *
 * @param primary - How the default adapter is scripted.
 * @param options - The admin options.
 * @param replica - How the replica adapter is scripted.
 * @returns The rig.
 */
async function rig(
  primary: FakeAdapterOptions = {},
  options: Parameters<typeof compileAdmin>[1] = {},
  replica: FakeAdapterOptions = {}
): Promise<AdminRig> {
  return compileAdmin(twoConnections(primary, replica).connections, options)
}

/**
 * Asserts that a call is refused with a code, before the reader is called and with nothing
 * recorded.
 *
 * @param call - The call.
 * @param code - The expected code.
 * @param current - The rig the call ran on.
 * @returns The exception.
 */
async function expectRefused(
  call: () => Promise<unknown>,
  code: string,
  current: AdminRig
): Promise<DatabaseException> {
  const error = await rejectionOf(call())
  expect(error).toBeInstanceOf(DatabaseException)
  expect((error as DatabaseException).code).toBe(code)
  expect(current.recorded).not.toHaveBeenCalled()
  return error as DatabaseException
}

describe('DatabaseAdminService.listSlowOperations: parameters', () => {
  /**
   * The defaults.
   *
   * With no parameters the reader gets exactly `defaultLimit`, `'total_time'`, `minCallsDefault`
   * and the text cap, and the result names what was applied.
   */
  it('applies the defaults and sends exactly four arguments to the reader', async () => {
    // Arrange
    const slowOperations = jest.fn(() => Promise.resolve(answer([operation(1)])))
    const { admin, recorded, moduleRef } = await rig({ reads: { slowOperations } })

    // Act
    const envelope = await admin.listSlowOperations()

    // Assert
    expect(slowOperations).toHaveBeenCalledWith(
      { limit: 20, sortBy: 'total_time', minCalls: 1, textMaxLength: 1000 },
      expect.objectContaining({ timeoutMs: 2000 })
    )
    expect(dataOf(envelope)).toMatchObject({ limit: 20, sortBy: 'total_time', minCalls: 1 })
    expect(recorded).toHaveBeenCalledWith({
      connection: 'default',
      read: 'slow_operations',
      outcome: 'ok',
      isCached: false
    })
    await moduleRef.close()
  })

  /** The configured defaults and the cap reach the reader, and explicit values win. */
  it('applies the configured options and explicit parameters', async () => {
    // Arrange
    const slowOperations = jest.fn(() => Promise.resolve(answer([])))
    const { admin, moduleRef } = await rig(
      { reads: { slowOperations } },
      { defaultLimit: 5, minCallsDefault: 7, statementTextMaxLength: 300 }
    )

    // Act
    await admin.listSlowOperations()
    await admin.listSlowOperations({ limit: 9, sortBy: 'calls', minCalls: 1_000_000 })

    // Assert
    expect(slowOperations).toHaveBeenNthCalledWith(
      1,
      { limit: 5, sortBy: 'total_time', minCalls: 7, textMaxLength: 300 },
      expect.anything()
    )
    expect(slowOperations).toHaveBeenNthCalledWith(
      2,
      { limit: 9, sortBy: 'calls', minCalls: 1_000_000, textMaxLength: 300 },
      expect.anything()
    )
    await moduleRef.close()
  })

  /** The reader's arguments hold no sensitive pattern, built-in or the application's. */
  it('sends no sensitive pattern to the reader', async () => {
    // Arrange
    const slowOperations = jest.fn(() => Promise.resolve(answer([])))
    const { admin, moduleRef } = await rig(
      { reads: { slowOperations } },
      { additionalSensitivePatterns: [SENTINEL_PATTERN] }
    )

    // Act
    await admin.listSlowOperations({ limit: 3, minCalls: 2 })

    // Assert
    const [params, context] = asDouble<[unknown, unknown][]>(slowOperations.mock.calls)[0] ?? []
    const sent = JSON.stringify([
      params,
      { timeoutMs: (context as { timeoutMs: number }).timeoutMs }
    ])
    for (const pattern of [SENTINEL_PATTERN, 'password', 'secret', 'token']) {
      expect(sent).not.toContain(pattern)
    }
    await moduleRef.close()
  })

  /** The table of `limit` refusals: nothing is coerced and nothing is clamped. */
  it.each([['10'], [10.5], [0], [-1], [NaN], [Infinity], [null], [true]])(
    'refuses limit %j',
    async (limit) => {
      // Arrange
      const current = await rig()

      // Act / Assert
      await expectRefused(
        () => current.admin.listSlowOperations({ limit: limit as never }),
        DATABASE_ERROR_CODES.INVALID_QUERY,
        current
      )
      await current.moduleRef.close()
    }
  )

  /** A limit above `maxLimit` is `limit_exceeded` and carries the two numbers. */
  it('refuses a limit above maxLimit with limit_exceeded', async () => {
    // Arrange
    const current = await rig()

    // Act
    const error = await expectRefused(
      () => current.admin.listSlowOperations({ limit: 101 }),
      DATABASE_ERROR_CODES.LIMIT_EXCEEDED,
      current
    )

    // Assert
    expect(error.details).toStrictEqual({ parameter: 'limit', limit: 101, maxLimit: 100 })
    await current.moduleRef.close()
  })

  /** A `sortBy` the engine does not list is refused, whatever its type. */
  it.each([['nope'], ['total_bytes'], [5], [null], ['']])('refuses sortBy %j', async (sortBy) => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.listSlowOperations({ sortBy: sortBy as never }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** `sortBy` is checked against the keys of the connection that is read. */
  it('checks sortBy against the keys of the connection that is read', async () => {
    // Arrange
    const current = await rig(
      {},
      {},
      {
        capabilities: {
          slowOperations: {
            source: 'replica_source',
            isAggregated: true,
            sortKeys: ['total_time'],
            hasRecordCount: true,
            needsServerSetup: false
          }
        }
      }
    )

    // Act / Assert
    await expectRefused(
      () => current.admin.listSlowOperations({ connection: 'replica', sortBy: 'calls' }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** The bounds of `minCalls`: 1 and 1000000 pass, everything else is refused. */
  it.each([[1], [2], [1_000_000]])('accepts minCalls %i', async (minCalls) => {
    // Arrange
    const slowOperations = jest.fn(() => Promise.resolve(answer([])))
    const { admin, moduleRef } = await rig({ reads: { slowOperations } })

    // Act
    const envelope = await admin.listSlowOperations({ minCalls })

    // Assert
    expect(dataOf(envelope).minCalls).toBe(minCalls)
    await moduleRef.close()
  })

  /** A `minCalls` outside the range or of the wrong type is refused. */
  it.each([[0], [-1], [1_000_001], [1.5], ['2'], [NaN], [Infinity], [null]])(
    'refuses minCalls %j',
    async (minCalls) => {
      // Arrange
      const current = await rig()

      // Act / Assert
      await expectRefused(
        () => current.admin.listSlowOperations({ minCalls: minCalls as never }),
        DATABASE_ERROR_CODES.INVALID_QUERY,
        current
      )
      await current.moduleRef.close()
    }
  )

  /** A parameter the read does not take is refused, as is one that is not an object. */
  it.each([
    [{ where: '1=1' }],
    [{ query: 'select 1' }],
    [{ textMaxLength: 5 }],
    [null],
    [[]],
    ['x']
  ])('refuses the parameters %j', async (params) => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.listSlowOperations(params as never),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** `shouldBypassCache: 'true'` is refused: nothing is coerced. */
  it('refuses shouldBypassCache given as a string', async () => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.listSlowOperations({ shouldBypassCache: 'true' as never }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** An unknown connection is `connection_not_found` with no details. */
  it('refuses an unknown connection', async () => {
    // Arrange
    const current = await rig()

    // Act
    const error = await expectRefused(
      () => current.admin.listSlowOperations({ connection: 'missing' }),
      DATABASE_ERROR_CODES.CONNECTION_NOT_FOUND,
      current
    )

    // Assert
    expect(error.details).toBeNull()
    await current.moduleRef.close()
  })

  /** A signal that is not an `AbortSignal` is refused. */
  it('refuses a signal that is not an AbortSignal', async () => {
    // Arrange
    const current = await rig()

    // Act / Assert
    await expectRefused(
      () => current.admin.listSlowOperations({ signal: {} as never }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** A signal already aborted rejects with the abort reason and the reader is never called. */
  it('rejects a signal that is already aborted before the reader is called', async () => {
    // Arrange
    const slowOperations = jest.fn()
    const { admin, recorded, moduleRef } = await rig({ reads: { slowOperations } })
    const controller = new AbortController()
    const reason = new Error('closed')
    controller.abort(reason)

    // Act
    const error = await rejectionOf(admin.listSlowOperations({ signal: controller.signal }))

    // Assert
    expect(error).toBe(reason)
    expect(slowOperations).not.toHaveBeenCalled()
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(
      expect.objectContaining({ read: 'slow_operations', outcome: 'error' })
    )
    await moduleRef.close()
  })

  /** A signal that aborts mid-read rejects with the abort. */
  it('rejects with the abort when the signal aborts mid-read', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: { slowOperations: () => new Promise<never>(() => undefined) }
    })
    const controller = new AbortController()
    const reason = new Error('closed')
    const pending = rejectionOf(admin.listSlowOperations({ signal: controller.signal }))

    // Act
    await Promise.resolve()
    controller.abort(reason)

    // Assert
    expect(await pending).toBe(reason)
    expect(recorded).toHaveBeenCalledTimes(1)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService.listSlowOperations: the result', () => {
  /** An adapter that returns `limit + 1` operations: the extra one is dropped and flagged. */
  it('truncates at the limit and flags it', async () => {
    // Arrange
    const items = [operation(1), operation(2), operation(3)]
    const { admin, moduleRef } = await rig({
      reads: { slowOperations: () => Promise.resolve(answer(items)) }
    })

    // Act
    const data = dataOf(await admin.listSlowOperations({ limit: 2 }))

    // Assert
    expect(data.items.map((item) => item.id)).toStrictEqual(['op-1', 'op-2'])
    expect(data.isTruncated).toBe(true)
    await moduleRef.close()
  })

  /** Exactly `limit` operations are not truncated. */
  it('does not flag a list of exactly limit operations', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: { slowOperations: () => Promise.resolve(answer([operation(1), operation(2)])) }
    })

    // Act
    const data = dataOf(await admin.listSlowOperations({ limit: 2 }))

    // Assert
    expect(data.items).toHaveLength(2)
    expect(data.isTruncated).toBe(false)
    await moduleRef.close()
  })

  /**
   * The members of the result.
   *
   * The source is the capability's, the rest is the adapter's, and nothing else is present.
   */
  it('carries exactly the nine members of the result', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: {
        slowOperations: () =>
          Promise.resolve(answer([operation(1)], { since: null, evictions: null }))
      }
    })

    // Act
    const data = dataOf(
      await admin.listSlowOperations({ limit: 4, sortBy: 'mean_time', minCalls: 3 })
    )

    // Assert
    expect(Object.keys(data).sort()).toStrictEqual(
      [
        'evictions',
        'hasHiddenOperations',
        'isTruncated',
        'items',
        'limit',
        'minCalls',
        'since',
        'sortBy',
        'source'
      ].sort()
    )
    expect(data).toMatchObject({
      limit: 4,
      sortBy: 'mean_time',
      minCalls: 3,
      source: 'fake_statements',
      since: null,
      evictions: null,
      hasHiddenOperations: false
    })
    await moduleRef.close()
  })

  /** `since` and `evictions` reach the result as the adapter gave them. */
  it('passes since and evictions through', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: {
        slowOperations: () =>
          Promise.resolve(answer([], { since: '2026-02-03T04:05:06.000Z', evictions: 12 }))
      }
    })

    // Act
    const data = dataOf(await admin.listSlowOperations())

    // Assert
    expect(data.since).toBe('2026-02-03T04:05:06.000Z')
    expect(data.evictions).toBe(12)
    await moduleRef.close()
  })

  /** `hasHiddenOperations` reaches the result as the adapter reported it, `null` included. */
  it.each([[true], [false], [null]])('passes hasHiddenOperations %j through', async (isHidden) => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: {
        slowOperations: () =>
          Promise.resolve(answer([operation(1)], { hasHiddenOperations: isHidden }))
      }
    })

    // Act
    const data = dataOf(await admin.listSlowOperations())

    // Assert
    expect(data.hasHiddenOperations).toBe(isHidden)
    await moduleRef.close()
  })

  /** The source name is the capability of the connection that is read. */
  it('names the source of the connection that is read', async () => {
    // Arrange
    const { admin, moduleRef } = await rig(
      {},
      {},
      {
        capabilities: {
          slowOperations: {
            source: 'replica_source',
            isAggregated: false,
            sortKeys: ['total_time'],
            hasRecordCount: false,
            needsServerSetup: false
          }
        }
      }
    )

    // Act
    const data = dataOf(await admin.listSlowOperations({ connection: 'replica' }))

    // Assert
    expect(data.source).toBe('replica_source')
    await moduleRef.close()
  })

  /** An answer with no operations is still `ok`. */
  it('answers ok with no operations', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: { slowOperations: () => Promise.resolve(answer([])) }
    })

    // Act
    const envelope = await admin.listSlowOperations()

    // Assert
    expect(envelope.status).toBe('ok')
    expect(dataOf(envelope).items).toStrictEqual([])
    await moduleRef.close()
  })

  /** The unscripted fake answers with its fixed operations. */
  it('answers the fixed operations of the unscripted fake', async () => {
    // Arrange
    const { admin, moduleRef } = await rig()

    // Act
    const data = dataOf(await admin.listSlowOperations())

    // Assert
    expect(data.items.map((item) => item.id)).toStrictEqual([
      'fake-operation-1',
      'fake-operation-2'
    ])
    await moduleRef.close()
  })
})

describe('DatabaseAdminService.listSlowOperations: the text rules', () => {
  /** A text longer than the cap, an adapter defect, is cut and flagged. */
  it('cuts a text longer than statementTextMaxLength', async () => {
    // Arrange
    const long = operation(1, { text: `select ${'a'.repeat(100)}` })
    const { admin, moduleRef } = await rig(
      { reads: { slowOperations: () => Promise.resolve(answer([long])) } },
      { statementTextMaxLength: 30 }
    )

    // Act
    const [item] = dataOf(await admin.listSlowOperations()).items

    // Assert
    expect(item?.text).toBe(long.text?.slice(0, 30))
    expect(item?.isTextTruncated).toBe(true)
    await moduleRef.close()
  })

  /** A cut that would split a surrogate pair is made one unit earlier. */
  it('never splits a surrogate pair', async () => {
    // Arrange
    const long = operation(1, { text: `${'a'.repeat(9)}\u{1f600}tail` })
    const { admin, moduleRef } = await rig(
      { reads: { slowOperations: () => Promise.resolve(answer([long])) } },
      { statementTextMaxLength: 10 }
    )

    // Act
    const [item] = dataOf(await admin.listSlowOperations()).items

    // Assert
    expect(item?.text).toBe('a'.repeat(9))
    await moduleRef.close()
  })

  /** A cap of `0` leaves an empty text, flagged as cut (roadmap G2). */
  it('returns an empty cut text for a cap of zero', async () => {
    // Arrange
    const { admin, moduleRef } = await rig(
      { reads: { slowOperations: () => Promise.resolve(answer([operation(1)])) } },
      { statementTextMaxLength: 0 }
    )

    // Act
    const [item] = dataOf(await admin.listSlowOperations()).items

    // Assert
    expect(item).toMatchObject({ text: '', isTextTruncated: true, textWithheldReason: null })
    await moduleRef.close()
  })

  /** A built-in pattern in any letter case withholds the text and keeps every figure. */
  it.each([['password_hash'], ['PASSWORD_HASH'], ['PaSsWoRd_hash'], ['api key'], ['API KEY']])(
    'withholds a text that names %s',
    async (word) => {
      // Arrange
      const row = operation(1, { text: `update users set ${word} = $1` })
      const { admin, moduleRef } = await rig({
        reads: { slowOperations: () => Promise.resolve(answer([row])) }
      })

      // Act
      const [item] = dataOf(await admin.listSlowOperations()).items

      // Assert
      expect(item).toStrictEqual({
        ...row,
        text: null,
        isTextTruncated: false,
        textWithheldReason: 'sensitive_pattern'
      })
      await moduleRef.close()
    }
  )

  /** An additional pattern withholds in any case. */
  it('withholds a text that matches an additional pattern', async () => {
    // Arrange
    const row = operation(1, { text: `select ${SENTINEL_PATTERN.toUpperCase()} from t` })
    const { admin, moduleRef } = await rig(
      { reads: { slowOperations: () => Promise.resolve(answer([row])) } },
      { additionalSensitivePatterns: [SENTINEL_PATTERN] }
    )

    // Act
    const envelope = await admin.listSlowOperations()

    // Assert
    expect(dataOf(envelope).items[0]).toMatchObject({
      text: null,
      textWithheldReason: 'sensitive_pattern'
    })
    expect(JSON.stringify(envelope).toLowerCase()).not.toContain(SENTINEL_PATTERN)
    await moduleRef.close()
  })

  /** A text the adapter withheld keeps `null` and its reason; the service restores nothing. */
  it.each([['server_withheld'], ['not_recorded'], ['possible_literal']] as const)(
    'keeps a %s row withheld',
    async (reason) => {
      // Arrange
      const row = operation(1, { text: null, textWithheldReason: reason })
      const { admin, moduleRef } = await rig({
        reads: { slowOperations: () => Promise.resolve(answer([row])) }
      })

      // Act
      const [item] = dataOf(await admin.listSlowOperations()).items

      // Assert
      expect(item).toStrictEqual(row)
      await moduleRef.close()
    }
  )

  /** Every row has a text or a reason from the closed set, never both and never neither. */
  it('gives every row either a text or a reason', async () => {
    // Arrange
    const rows = [
      operation(1),
      operation(2, { text: 'select token from t' }),
      operation(3, { text: null, textWithheldReason: 'possible_literal' }),
      operation(4, { text: null, textWithheldReason: null })
    ]
    const { admin, moduleRef } = await rig({
      reads: { slowOperations: () => Promise.resolve(answer(rows)) }
    })

    // Act
    const { items } = dataOf(await admin.listSlowOperations({ limit: 10 }))

    // Assert
    expect(items.map((item) => item.textWithheldReason)).toStrictEqual([
      null,
      'sensitive_pattern',
      'possible_literal',
      'not_recorded'
    ])
    for (const item of items) {
      expect(item.text === null).toBe(item.textWithheldReason !== null)
    }
    await moduleRef.close()
  })

  /** Every row withheld as `possible_literal` still answers `ok` with its rows and figures. */
  it('answers ok when every operation is withheld as possible_literal', async () => {
    // Arrange
    const rows = [1, 2].map((index) =>
      operation(index, { text: null, textWithheldReason: 'possible_literal' })
    )
    const { admin, moduleRef } = await rig({
      reads: { slowOperations: () => Promise.resolve(answer(rows)) }
    })

    // Act
    const envelope = await admin.listSlowOperations()

    // Assert
    expect(envelope.status).toBe('ok')
    expect(dataOf(envelope).items).toStrictEqual(rows)
    await moduleRef.close()
  })
})

describe('DatabaseAdminService.listSlowOperations: the other outcomes', () => {
  /** A source that is not installed: reason and remedy pass through unchanged. */
  it('passes source_not_installed and its remedy through', async () => {
    // Arrange
    const { admin, recorded, moduleRef } = await rig({
      reads: {
        slowOperations: () =>
          Promise.resolve({
            status: 'not_available',
            reason: 'source_not_installed',
            remedy: 'postgres.create_extension'
          })
      }
    })

    // Act
    const envelope = await admin.listSlowOperations()

    // Assert
    expect(envelope).toMatchObject({
      status: 'not_available',
      reason: 'source_not_installed',
      remedy: 'postgres.create_extension'
    })
    expect(recorded).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'not_available' }))
    await moduleRef.close()
  })

  /** An account without the privilege: reason and remedy pass through unchanged. */
  it('passes insufficient_privilege and its remedy through', async () => {
    // Arrange
    const { admin, moduleRef } = await rig({
      reads: {
        slowOperations: () =>
          Promise.resolve({
            status: 'not_available',
            reason: 'insufficient_privilege',
            remedy: 'postgres.grant_pg_monitor'
          })
      }
    })

    // Act
    const envelope = await admin.listSlowOperations()

    // Assert
    expect(envelope).toMatchObject({
      status: 'not_available',
      reason: 'insufficient_privilege',
      remedy: 'postgres.grant_pg_monitor'
    })
    await moduleRef.close()
  })

  /** An engine that cannot answer is `not_supported`, and the reader is never called. */
  it('answers not_supported without calling the reader', async () => {
    // Arrange
    const slowOperations = jest.fn()
    const { admin, recorded, moduleRef } = await rig({
      reads: { slowOperations },
      capabilities: {
        commonReads: {
          store_size: true,
          datasets: true,
          sessions: true,
          slow_operations: false,
          admin_access: true
        }
      }
    })

    // Act
    const envelope = await admin.listSlowOperations({ sortBy: 'calls', limit: 3 })

    // Assert
    expect(envelope.status).toBe('not_supported')
    expect(slowOperations).not.toHaveBeenCalled()
    expect(recorded).toHaveBeenCalledWith(
      expect.objectContaining({ read: 'slow_operations', outcome: 'not_supported' })
    )
    await moduleRef.close()
  })

  /** An unsupported read still refuses a parameter of the wrong type. */
  it('refuses a bad minCalls even when the read is not supported', async () => {
    // Arrange
    const current = await rig({
      capabilities: {
        commonReads: {
          store_size: true,
          datasets: true,
          sessions: true,
          slow_operations: false,
          admin_access: true
        }
      }
    })

    // Act / Assert
    await expectRefused(
      () => current.admin.listSlowOperations({ minCalls: 0 }),
      DATABASE_ERROR_CODES.INVALID_QUERY,
      current
    )
    await current.moduleRef.close()
  })

  /** An outage from the reader becomes `database.unavailable` and is recorded once. */
  it('translates a reader failure and records one observation', async () => {
    // Arrange
    const failure = new Error('connection refused')
    const { admin, recorded, moduleRef } = await rig({
      classifyError: () => 'unreachable',
      reads: { slowOperations: () => Promise.reject(failure) }
    })

    // Act
    const error = (await rejectionOf(admin.listSlowOperations())) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect(recorded).toHaveBeenCalledTimes(1)
    expect(recorded).toHaveBeenCalledWith(
      expect.objectContaining({ read: 'slow_operations', outcome: 'unavailable' })
    )
    await moduleRef.close()
  })
})

describe('DatabaseAdminService.listSlowOperations: sentinels', () => {
  /** A password that no output may carry. */
  const PASSWORD = 'sentinel_password'

  /**
   * Asserts that no sentinel is in a text.
   *
   * @param text - The serialized output.
   */
  function expectNoSentinel(text: string): void {
    for (const sentinel of [HOST, PASSWORD, SENTINEL_PATTERN]) {
      expect(text).not.toContain(sentinel)
    }
  }

  /**
   * A member an adapter added to the raw result and to each operation.
   *
   * The result carries the nine declared members and each operation the nine of `SlowOperation`.
   */
  it('returns the result and each operation with only their declared members', async () => {
    // Arrange
    const rows = [
      { ...operation(1), host: HOST },
      { ...operation(2, { text: 'select password from t' }), password: PASSWORD },
      { ...operation(3, { text: null, textWithheldReason: 'possible_literal' }), host: HOST }
    ]
    const raw = {
      status: 'ok' as const,
      data: { items: rows, since: null, evictions: null, hasHiddenOperations: false, host: HOST }
    }
    const { admin, moduleRef } = await rig({
      reads: { slowOperations: () => Promise.resolve(raw) }
    })

    // Act
    const envelope = await admin.listSlowOperations({ limit: 10 })

    // Assert
    const data = dataOf(envelope)
    expect(Object.keys(data)).not.toContain('host')
    for (const item of data.items) {
      expect(Object.keys(item)).not.toContain('host')
      expect(Object.keys(item)).not.toContain('password')
    }
    expectNoSentinel(JSON.stringify(envelope))
    await moduleRef.close()
  })

  /** A text that carries the application's pattern never leaves, in any output. */
  it('keeps the application pattern out of every output', async () => {
    // Arrange
    const row = operation(1, { text: `select ${SENTINEL_PATTERN} from t` })
    const { admin, recorded, moduleRef } = await rig(
      { reads: { slowOperations: () => Promise.resolve(answer([row])) } },
      { additionalSensitivePatterns: [SENTINEL_PATTERN] }
    )

    // Act
    const envelope = await admin.listSlowOperations()

    // Assert
    expectNoSentinel(JSON.stringify([envelope, recorded.mock.calls]))
    await moduleRef.close()
  })

  /** A reader that fails with the connection details in its message exposes none of them. */
  it('rejects without the failed read details', async () => {
    // Arrange
    const failure = new Error(`connect ECONNREFUSED ${HOST} password=${PASSWORD}`)
    const { admin, recorded, moduleRef } = await rig({
      reads: { slowOperations: () => Promise.reject(failure) }
    })

    // Act
    const error = (await rejectionOf(admin.listSlowOperations())) as DatabaseException

    // Assert
    expect(error.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    expect(error.cause).toBe(failure)
    expectNoSentinel(
      JSON.stringify([error.message, error.details, error.getResponse(), recorded.mock.calls])
    )
    await moduleRef.close()
  })
})
