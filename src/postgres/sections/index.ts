/**
 * Public entry of the PostgreSQL sections: the typed keys and the types of their data.
 */
export { POSTGRES_SECTIONS } from './section-keys'
export type { PostgresAdminRole } from './postgres-admin-role'
export type {
  PostgresBufferCacheSection,
  PostgresDatabaseActivitySection,
  PostgresServerSection,
  PostgresVacuumEntry,
  PostgresVacuumSection
} from './section-types'
