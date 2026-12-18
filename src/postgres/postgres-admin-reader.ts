/**
 * The reader the admin service calls, assembled from the PostgreSQL reads.
 *
 * Layer: PostgreSQL adapter. Every member takes the admin pool and nothing else: the application
 * pool never reaches a read (§6.7, rule 5). A member rejects with `database.not_ready` outside the
 * `open` state because the pool getter does, before any statement is prepared; a read that fails
 * once the adapter began to close is reported through the adapter's own translation, because its
 * connection was destroyed under it.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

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
import { POSTGRES_SECTIONS } from './sections/section-keys'

import type {
  AdminReadOutcome,
  DatabaseCancelNotSentReason,
  DatabaseReadContext,
  IDatabaseAdminReader
} from '@bymax-one/nest-database'
import type { Pool } from 'pg'

/**
 * Reads one engine section.
 *
 * @param pool - The admin pool.
 * @param sectionId - One of the four section ids; the service has already refused any other.
 * @param limit - The row limit of a list section; the other sections ignore it.
 * @param context - The read's time limit and abort signal.
 * @returns The section's outcome.
 * @throws DatabaseException `database.admin_read_failed` for an id outside the four, before any
 *   statement is sent and without naming the id.
 */
function readSection(
  pool: Pool,
  sectionId: string,
  limit: number,
  context: DatabaseReadContext
): Promise<AdminReadOutcome<unknown>> {
  switch (sectionId) {
    case POSTGRES_SECTIONS.vacuum:
      return readVacuumSection(pool, { limit }, context)
    case POSTGRES_SECTIONS.bufferCache:
      return readBufferCacheSection(pool, context)
    case POSTGRES_SECTIONS.databaseActivity:
      return readDatabaseActivitySection(pool, context)
    case POSTGRES_SECTIONS.server:
      return readServerSection(pool, context)
    default:
      throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
  }
}

/**
 * Builds the reader of one adapter.
 *
 * @param getAdminPool - Returns the admin pool, or throws `database.not_ready` when the adapter is
 *   not open. It is called first by every member.
 * @param translateFailure - Maps the error a read rejected with to the one the caller gets. The
 *   adapter uses it to turn a read that settles after the close began into `database.not_ready`.
 * @param reportCancelNotSent - Called when a read was cut short and the server was not told to stop
 *   it. Every read's context carries it; the read envelope absorbs a throw.
 * @returns The reader; every member delegates to the read of its name with the admin pool.
 */
export function createPostgresAdminReader(
  getAdminPool: () => Pool,
  translateFailure: (error: unknown) => unknown,
  reportCancelNotSent: (reason: DatabaseCancelNotSentReason) => void
): IDatabaseAdminReader {
  const reporting = (context: DatabaseReadContext): DatabaseReadContext => ({
    ...context,
    onCancelNotSent: reportCancelNotSent
  })
  const guarded = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read()
    } catch (error) {
      throw translateFailure(error)
    }
  }
  return {
    readStoreSize: (context) => guarded(() => readStoreSize(getAdminPool(), reporting(context))),
    readDatasets: (params, context) =>
      guarded(() => readDatasets(getAdminPool(), params, reporting(context))),
    readSessions: (params, context) =>
      guarded(() => readSessions(getAdminPool(), params, reporting(context))),
    readAdminAccess: (context) =>
      guarded(() => readAdminAccess(getAdminPool(), reporting(context))),
    readSlowOperationSource: (context) =>
      guarded(() => readSlowOperationSource(getAdminPool(), reporting(context))),
    readServerVersion: (context) =>
      guarded(() => readServerVersion(getAdminPool(), reporting(context))),
    readSlowOperations: (params, context) =>
      guarded(() => readSlowOperations(getAdminPool(), params, reporting(context))),
    readSection: (sectionId, params, context) =>
      guarded(() => readSection(getAdminPool(), sectionId, params.limit, reporting(context)))
  }
}
