/**
 * Unit tests for the typed keys and descriptors of the PostgreSQL sections.
 *
 * Layer: unit.
 * Goal: each key equals its section id at run time; the descriptors are frozen, unique, prefixed
 * `postgres.`, in the order of the keys, and only the vacuum section is a list.
 * Mocks: none.
 */
import { POSTGRES_SECTION_DESCRIPTORS, POSTGRES_SECTIONS } from './section-keys'

describe('POSTGRES_SECTIONS', () => {
  it('equals the id of each section at run time', () => {
    // Scenario: a key is its id; the type is the only thing that differs.
    expect({ ...POSTGRES_SECTIONS }).toEqual({
      vacuum: 'postgres.vacuum',
      bufferCache: 'postgres.buffer_cache',
      databaseActivity: 'postgres.database_activity',
      server: 'postgres.server'
    })
  })

  it('is frozen', () => {
    // Scenario: nothing adds or replaces a key at run time.
    expect(Object.isFrozen(POSTGRES_SECTIONS)).toBe(true)
  })
})

describe('POSTGRES_SECTION_DESCRIPTORS', () => {
  it('describes the four sections in the order of the keys', () => {
    // Scenario: the capabilities list the four sections as the specification words them.
    expect(POSTGRES_SECTION_DESCRIPTORS).toEqual([
      {
        id: 'postgres.vacuum',
        title: 'Vacuum',
        description: 'Dead rows and maintenance history per table.',
        isList: true
      },
      {
        id: 'postgres.buffer_cache',
        title: 'Buffer cache',
        description: 'The shared-buffer hit ratio of this database.',
        isList: false
      },
      {
        id: 'postgres.database_activity',
        title: 'Database activity',
        description: 'The cumulative counters of this database.',
        isList: false
      },
      {
        id: 'postgres.server',
        title: 'Server',
        description: 'What kind of server answered, and what the admin role may do beyond reading.',
        isList: false
      }
    ])
  })

  it('matches the keys one to one', () => {
    // Scenario: no key lacks a descriptor and no descriptor lacks a key.
    expect(POSTGRES_SECTION_DESCRIPTORS.map(({ id }) => id)).toEqual(
      Object.values(POSTGRES_SECTIONS)
    )
  })

  it('has unique ids, all prefixed postgres.', () => {
    // Scenario: ids are `<engine>.<snake_case>` and unique within the adapter.
    const ids = POSTGRES_SECTION_DESCRIPTORS.map(({ id }) => id)

    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) {
      expect(id.startsWith('postgres.')).toBe(true)
    }
  })

  it('flags only the vacuum section as a list', () => {
    // Scenario: only the vacuum section honours `limit`.
    expect(POSTGRES_SECTION_DESCRIPTORS.filter(({ isList }) => isList).map(({ id }) => id)).toEqual(
      ['postgres.vacuum']
    )
  })

  it('is frozen, and so is every descriptor', () => {
    // Scenario: the capabilities hand out the list without anyone being able to alter it.
    expect(Object.isFrozen(POSTGRES_SECTION_DESCRIPTORS)).toBe(true)
    for (const descriptor of POSTGRES_SECTION_DESCRIPTORS) {
      expect(Object.isFrozen(descriptor)).toBe(true)
    }
  })
})
