/**
 * Unit tests for the entry of the PostgreSQL sections.
 *
 * Layer: unit.
 * Goal: the entry exports the typed keys, and nothing internal.
 * Mocks: none.
 */
import * as sections from './index'
import { POSTGRES_SECTIONS } from './section-keys'

describe('the sections entry', () => {
  it('exports the typed keys and nothing else at run time', () => {
    // Scenario: the types vanish at run time; the descriptors and the readers stay internal.
    expect(Object.keys(sections)).toEqual(['POSTGRES_SECTIONS'])
    expect(sections.POSTGRES_SECTIONS).toBe(POSTGRES_SECTIONS)
  })
})
