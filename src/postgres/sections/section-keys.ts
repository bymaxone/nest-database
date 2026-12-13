/**
 * The typed keys and descriptors of the four PostgreSQL sections.
 *
 * Layer: PostgreSQL adapter. An application passes a key to `readSection` and gets the section's
 * data typed; the adapter declares the descriptors in its capabilities.
 */
import { engineSectionKey } from '@bymax-one/nest-database/admin'

import type {
  PostgresBufferCacheSection,
  PostgresDatabaseActivitySection,
  PostgresServerSection,
  PostgresVacuumSection
} from './section-types'
import type { DatabaseEngineSectionDescriptor } from '@bymax-one/nest-database'

/** The typed key of each PostgreSQL section. */
export const POSTGRES_SECTIONS = Object.freeze({
  /** The tables with the most dead rows and their maintenance history (a list). */
  vacuum: engineSectionKey<PostgresVacuumSection>('postgres.vacuum'),
  /** The shared-buffer hit ratio of this database. */
  bufferCache: engineSectionKey<PostgresBufferCacheSection>('postgres.buffer_cache'),
  /** The cumulative counters of this database. */
  databaseActivity: engineSectionKey<PostgresDatabaseActivitySection>('postgres.database_activity'),
  /** What kind of server answered, and what the admin role may do beyond reading. */
  server: engineSectionKey<PostgresServerSection>('postgres.server')
})

/** The descriptors of the four sections, in the order the capabilities list them. */
export const POSTGRES_SECTION_DESCRIPTORS: readonly DatabaseEngineSectionDescriptor[] =
  Object.freeze([
    Object.freeze({
      id: POSTGRES_SECTIONS.vacuum,
      title: 'Vacuum',
      description: 'Dead rows and maintenance history per table.',
      isList: true
    }),
    Object.freeze({
      id: POSTGRES_SECTIONS.bufferCache,
      title: 'Buffer cache',
      description: 'The shared-buffer hit ratio of this database.',
      isList: false
    }),
    Object.freeze({
      id: POSTGRES_SECTIONS.databaseActivity,
      title: 'Database activity',
      description: 'The cumulative counters of this database.',
      isList: false
    }),
    Object.freeze({
      id: POSTGRES_SECTIONS.server,
      title: 'Server',
      description: 'What kind of server answered, and what the admin role may do beyond reading.',
      isList: false
    })
  ])
