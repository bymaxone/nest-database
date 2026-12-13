/**
 * The only place the PostgreSQL driver is loaded at run time.
 *
 * Layer: driver integration. `pg` is an optional peer: {@link loadPg} imports it when the adapter
 * opens, never when a module loads, so a process that never opens the adapter does not need the
 * driver. Every other file of this subpath imports `pg` as a type, which is erased.
 */
import { createRequire } from 'node:module'

import { DATABASE_ERROR_CODES, DatabaseException } from '@bymax-one/nest-database'

import type { Pool } from 'pg'

/** What the adapter takes from the driver. */
export interface PgModule {
  /** The driver's pool class. */
  readonly Pool: typeof Pool
}

/** The codes Node gives an import whose specifier cannot be resolved, as ESM and as CommonJS. */
const NOT_FOUND_CODES: ReadonlySet<string> = new Set(['ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND'])

/**
 * The start of the message Node gives when the specifier `pg` itself is unresolved. A failure to
 * resolve a module the driver imports names that module instead, so it does not match.
 */
const MISSING_PG_MESSAGE = /^Cannot find (?:package|module) 'pg'(?:\s|$)/

/**
 * Tells whether an import failed because the `pg` package is not installed.
 *
 * @param error - What the import rejected with.
 * @returns `true` for a not-found failure whose message names the specifier `pg`.
 */
function isDriverMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false
  }
  const code: unknown = Reflect.get(error, 'code')
  const message: unknown = Reflect.get(error, 'message')
  return (
    typeof code === 'string' &&
    NOT_FOUND_CODES.has(code) &&
    typeof message === 'string' &&
    MISSING_PG_MESSAGE.test(message)
  )
}

/**
 * Loads the PostgreSQL driver.
 *
 * @returns The part of the driver the adapter uses.
 * @throws DatabaseException `database.driver_missing` with `details.engine: 'postgres'` when the
 *   `pg` package is not installed, the import failure on `cause`; any other failure unchanged.
 */
export async function loadPg(): Promise<PgModule> {
  try {
    const { Pool: PoolClass } = await import('pg')
    return { Pool: PoolClass }
  } catch (cause) {
    if (isDriverMissing(cause)) {
      throw new DatabaseException(
        DATABASE_ERROR_CODES.DRIVER_MISSING,
        { engine: 'postgres' },
        undefined,
        { cause }
      )
    }
    throw cause
  }
}

/**
 * Reads the version of the installed driver from its manifest.
 *
 * The manifest is resolved through `createRequire` from this module's location, the resolution the
 * driver's own import follows. `pg` 8.23 lists `./package.json` in its `exports`; a driver whose
 * `exports` hide it, or whose manifest carries no version, yields `null` rather than a read of a
 * private path.
 *
 * @returns The version string, or `null` when the manifest cannot be read.
 */
export function readDriverVersion(): string | null {
  try {
    const manifest: unknown = createRequire(__filename)('pg/package.json')
    const version: unknown =
      typeof manifest === 'object' && manifest !== null
        ? Reflect.get(manifest, 'version')
        : undefined
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}
