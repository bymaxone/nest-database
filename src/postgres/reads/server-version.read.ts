/**
 * The server-version read.
 *
 * Layer: PostgreSQL adapter. {@link readServerVersion} runs the statement of §11.8 inside one read
 * envelope on the admin pool and returns the `server_version` setting exactly as the server
 * reports it.
 */
import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import { runInReadEnvelope } from '../read-envelope'
import { SERVER_VERSION } from '../sql/server-version.sql'
import { onlyRow } from './read-outcome'

import type { DatabaseReadContext } from '@bymax-one/nest-database'
import type { Pool } from 'pg'

/** The oldest major version the admin reads support. */
const MINIMUM_MAJOR_VERSION = 15

/** The leading digits of a version string: its major number. */
const LEADING_MAJOR = /^\s*(\d+)/u

/** The column of the statement. */
interface VersionRow {
  readonly server_version: unknown
}

/**
 * Reads the version of the server the admin pool reaches.
 *
 * The string is returned unchanged: any text a build appends to the number is part of it. Only its
 * leading digits are read, to refuse a server older than the oldest supported major version; a
 * string with no leading digits is returned as it is. The method never resolves `null` on PostgreSQL, and no outcome stands for a refusal:
 * every error, `42501` included, is the caller's to translate.
 *
 * @param pool - The admin pool.
 * @param context - The read's time limit and abort signal.
 * @returns The `server_version` setting, for example `'18.1'`.
 * @throws DatabaseException `database.admin_read_failed` with `details.reason` of
 * `server_version_unsupported` when the major version is below 15, and without a reason when the
 * statement returns no row or a value that is not a string; `database.read_timeout` or `database.admin_busy` as the read
 * envelope states; the original error, by identity, for any other failure.
 */
export function readServerVersion(pool: Pool, context: DatabaseReadContext): Promise<string> {
  return runInReadEnvelope(pool, context, async (client): Promise<string> => {
    const { server_version: version } = onlyRow(
      (await client.query<VersionRow>(SERVER_VERSION)).rows
    )
    if (typeof version !== 'string') {
      throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED)
    }
    // No leading number gives NaN, and NaN is below nothing: a string that is not a version is not judged.
    if (Number(LEADING_MAJOR.exec(version)?.[1]) < MINIMUM_MAJOR_VERSION) {
      throw new DatabaseException(DATABASE_ERROR_CODES.ADMIN_READ_FAILED, {
        reason: 'server_version_unsupported'
      })
    }
    return version
  })
}
