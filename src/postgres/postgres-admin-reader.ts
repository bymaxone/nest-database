/**
 * The reader the admin service calls, assembled from the PostgreSQL reads.
 *
 * Layer: PostgreSQL adapter. Every member takes the admin pool and nothing else: the application
 * pool never reaches a read (§6.7, rule 5). A member rejects with `database.not_ready` outside the
 * `open` state because the pool getter does, before any statement is prepared.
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
 * @returns The reader; every member delegates to the read of its name with the admin pool.
 */
export function createPostgresAdminReader(getAdminPool: () => Pool): IDatabaseAdminReader {
  return {
    readStoreSize: async (context) => readStoreSize(getAdminPool(), context),
    readDatasets: async (params, context) => readDatasets(getAdminPool(), params, context),
    readSessions: async (params, context) => readSessions(getAdminPool(), params, context),
    readAdminAccess: async (context) => readAdminAccess(getAdminPool(), context),
    readSlowOperationSource: async (context) => readSlowOperationSource(getAdminPool(), context),
    readServerVersion: async (context) => readServerVersion(getAdminPool(), context),
    readSlowOperations: async (params, context) =>
      readSlowOperations(getAdminPool(), params, context),
    readSection: async (sectionId, params, context) =>
      readSection(getAdminPool(), sectionId, params.limit, context)
  }
}
