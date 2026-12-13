/**
 * The description an adapter gives of itself.
 *
 * Layer: shared types. Types only; imports nothing outside `src/shared/`.
 */
import type { DatabaseEngine } from '../constants/engines'
import type { ResolvedDatabasePoolOptions } from './pool-options'

/** What an adapter reports about its own configuration; it never carries a host or a secret. */
export interface DatabaseAdapterDescription {
  /** The engine of the adapter. */
  engine: DatabaseEngine
  /** The driver package name and the version that was loaded, `null` before `open`. */
  driver: {
    /** The driver package name. */
    name: string
    /** The version that was loaded, `null` before `open`. */
    version: string | null
  }
  /** The resolved neutral pool budget of the application pool. */
  pool: ResolvedDatabasePoolOptions
  /** The most connections the admin pool opens. */
  adminMaxConnections: number
  /** Whether the admin pool uses credentials of its own. */
  hasDedicatedAdminCredentials: boolean
  /** Whether transport encryption is requested. `null` when the adapter cannot tell from options. */
  isTlsEnabled: boolean | null
}
