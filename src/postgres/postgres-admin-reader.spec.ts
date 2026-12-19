/**
 * Unit tests for the assembled admin reader.
 *
 * Layer: unit.
 * Goal: every member delegates to the read of its name with the admin pool the getter returns and
 * the caller's parameters, resolves what the read resolved, and rejects with the getter's error
 * without calling a read; `readSection` dispatches on the four ids and refuses any other without a
 * statement and without naming the id.
 * Mocks: every read module is replaced by an automatic mock; the reads have their own specs.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { asPool } from '../../test/support/casts'
import { createPostgresAdminReader } from './postgres-admin-reader'
import { readAdminAccess } from './reads/admin-access.read'
import { readDatasets } from './reads/datasets.read'
import {
  readBufferCacheSection,
  readDatabaseActivitySection,
  readServerSection,
  readVacuumSection
} from './reads/sections.read'
import { readServerVersion } from './reads/server-version.read'
import { readSessions } from './reads/sessions.read'
import { readSlowOperationSource } from './reads/slow-operation-source.read'
import { readSlowOperations } from './reads/slow-operations.read'
import { readStoreSize } from './reads/store-size.read'

import type { DatabaseCancelNotSentReason, DatabaseReadContext } from '@bymax-one/nest-database'
import type { Pool } from 'pg'

jest.mock('./reads/admin-access.read')
jest.mock('./reads/datasets.read')
jest.mock('./reads/server-version.read')
jest.mock('./reads/sessions.read')
jest.mock('./reads/sections.read')
jest.mock('./reads/slow-operation-source.read')
jest.mock('./reads/slow-operations.read')
jest.mock('./reads/store-size.read')

/** The admin pool the getter returns. */
const ADMIN_POOL = asPool({ name: 'admin pool' })

/** The context every call carries. */
const CONTEXT: DatabaseReadContext = { timeoutMs: 1000, signal: new AbortController().signal }

/** Every mocked read. */
const READS = [
  readAdminAccess,
  readDatasets,
  readServerVersion,
  readSessions,
  readBufferCacheSection,
  readDatabaseActivitySection,
  readServerSection,
  readVacuumSection,
  readSlowOperationSource,
  readSlowOperations,
  readStoreSize
]

/** The context a read receives: the caller's, with the reporter of an unsent cancel added. */
const REPORTING_CONTEXT = { ...CONTEXT, onCancelNotSent: expect.any(Function) as unknown }

/** What a call of each member sends and which read must receive it. */
const MEMBERS = [
  {
    name: 'readStoreSize',
    call: (reader: ReturnType<typeof build>['reader']): Promise<unknown> =>
      reader.readStoreSize(CONTEXT),
    read: readStoreSize,
    args: [ADMIN_POOL, REPORTING_CONTEXT]
  },
  {
    name: 'readDatasets',
    call: (reader: ReturnType<typeof build>['reader']): Promise<unknown> =>
      reader.readDatasets({ limit: 5, sortBy: 'total_bytes' }, CONTEXT),
    read: readDatasets,
    args: [ADMIN_POOL, { limit: 5, sortBy: 'total_bytes' }, REPORTING_CONTEXT]
  },
  {
    name: 'readSessions',
    call: (reader: ReturnType<typeof build>['reader']): Promise<unknown> =>
      reader.readSessions({ clientAddressLimit: 3 }, CONTEXT),
    read: readSessions,
    args: [ADMIN_POOL, { clientAddressLimit: 3 }, REPORTING_CONTEXT]
  },
  {
    name: 'readAdminAccess',
    call: (reader: ReturnType<typeof build>['reader']): Promise<unknown> =>
      reader.readAdminAccess(CONTEXT),
    read: readAdminAccess,
    args: [ADMIN_POOL, REPORTING_CONTEXT]
  },
  {
    name: 'readSlowOperationSource',
    call: (reader: ReturnType<typeof build>['reader']): Promise<unknown> =>
      reader.readSlowOperationSource(CONTEXT),
    read: readSlowOperationSource,
    args: [ADMIN_POOL, REPORTING_CONTEXT]
  },
  {
    name: 'readServerVersion',
    call: (reader: ReturnType<typeof build>['reader']): Promise<unknown> =>
      reader.readServerVersion(CONTEXT),
    read: readServerVersion,
    args: [ADMIN_POOL, REPORTING_CONTEXT]
  },
  {
    name: 'readSlowOperations',
    call: (reader: ReturnType<typeof build>['reader']): Promise<unknown> =>
      reader.readSlowOperations(
        { limit: 4, sortBy: 'calls', minCalls: 2, textMaxLength: 100 },
        CONTEXT
      ),
    read: readSlowOperations,
    args: [
      ADMIN_POOL,
      { limit: 4, sortBy: 'calls', minCalls: 2, textMaxLength: 100 },
      REPORTING_CONTEXT
    ]
  }
]

/**
 * Builds a reader over a getter that hands out the admin pool.
 *
 * @returns The reader and the getter spy.
 */
function build(): {
  reader: ReturnType<typeof createPostgresAdminReader>
  getAdminPool: jest.Mock<Pool, []>
  translateFailure: jest.Mock<unknown, [unknown]>
  reportCancelNotSent: jest.Mock<undefined, [DatabaseCancelNotSentReason]>
} {
  const getAdminPool = jest.fn<Pool, []>(() => ADMIN_POOL)
  const translateFailure = jest.fn((error: unknown): unknown => error)
  const reportCancelNotSent = jest.fn<undefined, [DatabaseCancelNotSentReason]>()
  return {
    reader: createPostgresAdminReader(getAdminPool, translateFailure, reportCancelNotSent),
    getAdminPool,
    translateFailure,
    reportCancelNotSent
  }
}

describe('createPostgresAdminReader', () => {
  beforeEach(() => {
    for (const read of READS) {
      jest.mocked(read).mockReset()
    }
  })

  describe.each(MEMBERS)('member %#', ({ call, read, args }) => {
    /** The member passes the admin pool and the caller's arguments and returns the read's result. */
    it('delegates to its read with the admin pool and returns what it resolved', async () => {
      // Scenario: the member adds nothing and changes nothing.
      const outcome = { status: 'ok', data: { marker: read.name } }
      jest.mocked(read as (...parameters: unknown[]) => Promise<unknown>).mockResolvedValue(outcome)
      const { reader } = build()

      const result = await call(reader)

      expect(result).toBe(outcome)
      expect(read).toHaveBeenCalledTimes(1)
      expect(read).toHaveBeenCalledWith(...args)
    })

    /** The context a read receives carries the reporter of an unsent cancel. */
    it('hands the read a context whose callback reaches the reporter', async () => {
      // Scenario: the envelope calls the callback when no cancel could be sent.
      jest.mocked(read as (...parameters: unknown[]) => Promise<unknown>).mockResolvedValue({})
      const { reader, reportCancelNotSent } = build()
      await call(reader)
      const context = jest
        .mocked(read as (...parameters: unknown[]) => unknown)
        .mock.calls[0]?.at(-1) as DatabaseReadContext

      context.onCancelNotSent?.('failed')

      expect(reportCancelNotSent).toHaveBeenCalledWith('failed')
      expect(context.timeoutMs).toBe(CONTEXT.timeoutMs)
      expect(context.signal).toBe(CONTEXT.signal)
    })

    /** The read's rejection reaches the caller by identity. */
    it('rejects with what the read rejected with', async () => {
      // Scenario: the core translates the driver's error; the reader must not wrap it.
      const failure = new Error('read failed')
      jest.mocked(read as (...parameters: unknown[]) => Promise<unknown>).mockRejectedValue(failure)
      const { reader } = build()

      const outcome = await call(reader).catch((error: unknown) => error)

      expect(outcome).toBe(failure)
    })

    /** The translation decides what a failed read rejects with, whatever the read failed with. */
    it('rejects with what the failure translation returns', async () => {
      // Scenario: a read that settles after the close began is reported as not_ready.
      const failure = new Error('read failed')
      const translated = new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, { reason: 'closed' })
      jest.mocked(read as (...parameters: unknown[]) => Promise<unknown>).mockRejectedValue(failure)
      const { reader, translateFailure } = build()
      translateFailure.mockReturnValue(translated)

      const outcome = await call(reader).catch((error: unknown) => error)

      expect(outcome).toBe(translated)
      expect(translateFailure).toHaveBeenCalledWith(failure)
    })

    /** The getter's refusal rejects the member before any read is called. */
    it('rejects with the getter error and calls no read when the adapter is not open', async () => {
      // Scenario: outside the `open` state the getter throws `database.not_ready`.
      const refusal = new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, { reason: 'closed' })
      const { reader, getAdminPool } = build()
      getAdminPool.mockImplementation(() => {
        throw refusal
      })

      const outcome = await call(reader).catch((error: unknown) => error)

      expect(outcome).toBe(refusal)
      for (const mocked of READS) {
        expect(mocked).not.toHaveBeenCalled()
      }
    })
  })

  describe('readSection', () => {
    /** Each of the four ids reaches its own reader with the admin pool. */
    it.each([
      ['postgres.vacuum', readVacuumSection, [ADMIN_POOL, { limit: 20 }, REPORTING_CONTEXT]],
      ['postgres.buffer_cache', readBufferCacheSection, [ADMIN_POOL, REPORTING_CONTEXT]],
      ['postgres.database_activity', readDatabaseActivitySection, [ADMIN_POOL, REPORTING_CONTEXT]],
      ['postgres.server', readServerSection, [ADMIN_POOL, REPORTING_CONTEXT]]
    ] as const)('routes %s to its section reader', async (sectionId, read, args) => {
      // Scenario: one id, one reader; the others are not called.
      const outcome = { status: 'ok', data: { marker: sectionId } }
      jest.mocked(read as (...parameters: unknown[]) => Promise<unknown>).mockResolvedValue(outcome)
      const { reader } = build()

      const result = await reader.readSection(sectionId, { limit: 20 }, CONTEXT)

      expect(result).toBe(outcome)
      expect(read).toHaveBeenCalledWith(...args)
      const others = [
        readVacuumSection,
        readBufferCacheSection,
        readDatabaseActivitySection,
        readServerSection
      ].filter((other) => other !== read)
      for (const other of others) {
        expect(other).not.toHaveBeenCalled()
      }
    })

    /** A non-list section ignores the limit it is given. */
    it.each([
      ['postgres.buffer_cache', readBufferCacheSection],
      ['postgres.database_activity', readDatabaseActivitySection],
      ['postgres.server', readServerSection]
    ] as const)('does not pass the limit to %s', async (sectionId, read) => {
      // Scenario: only a list section honours `limit`; the service refuses it on the others.
      jest
        .mocked(read as (...parameters: unknown[]) => Promise<unknown>)
        .mockResolvedValue({ status: 'ok' })
      const { reader } = build()

      await reader.readSection(sectionId, { limit: 99 }, CONTEXT)

      expect(read).toHaveBeenCalledWith(ADMIN_POOL, REPORTING_CONTEXT)
    })

    /** An id outside the four is refused without a statement and without echoing the id. */
    it.each([
      ['postgres.unknown'],
      ['postgres.vacuum '],
      ['POSTGRES.VACUUM'],
      ["postgres.vacuum'; DROP TABLE t; --"],
      ['constructor'],
      ['__proto__'],
      ['']
    ])('refuses the id %j with admin_read_failed', async (sectionId) => {
      // Scenario: the service already refused it; if one arrives, no read runs and nothing is echoed.
      const { reader } = build()

      const outcome = await reader
        .readSection(sectionId, { limit: 1 }, CONTEXT)
        .catch((error: unknown) => error)

      expect(outcome).toBeInstanceOf(DatabaseException)
      const exception = outcome as DatabaseException
      expect(exception.code).toBe(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
      expect(exception.details).toBeNull()
      expect(JSON.stringify(exception.getResponse())).not.toContain('DROP')
      for (const mocked of READS) {
        expect(mocked).not.toHaveBeenCalled()
      }
    })

    /** The getter is asked before the id is looked at. */
    it('rejects with the getter error for a known id when the adapter is not open', async () => {
      // Scenario: not_ready comes first, whatever the id is.
      const refusal = new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, { reason: 'not_open' })
      const { reader, getAdminPool } = build()
      getAdminPool.mockImplementation(() => {
        throw refusal
      })

      const outcome = await reader
        .readSection('postgres.server', { limit: 1 }, CONTEXT)
        .catch((error: unknown) => error)

      expect(outcome).toBe(refusal)
      expect(readServerSection).not.toHaveBeenCalled()
    })

    /** An unknown id in a closed adapter reports not_ready, not admin_read_failed. */
    it('reports not_ready for an unknown id when the adapter is not open', async () => {
      // Scenario: the state check precedes the dispatch.
      const refusal = new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, { reason: 'closed' })
      const { reader, getAdminPool } = build()
      getAdminPool.mockImplementation(() => {
        throw refusal
      })

      const outcome = await reader
        .readSection('nonsense', { limit: 1 }, CONTEXT)
        .catch((error: unknown) => error)

      expect(outcome).toBe(refusal)
    })
  })
})
