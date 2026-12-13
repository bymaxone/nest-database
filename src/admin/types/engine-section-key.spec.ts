/**
 * Unit tests for `engineSectionKey`.
 *
 * Layer: unit.
 * Goal: the builder carries the type and nothing else: at run time a key is its id.
 * Mocks: none.
 */
import { engineSectionKey } from './engine-section-key'

describe('engineSectionKey', () => {
  /** The key is the id, so it compares and serialises as the string the adapter declared. */
  it.each([['fake.activity'], [''], ['postgres.vacuum']])('returns %j unchanged', (id) => {
    // Arrange / Act
    const key = engineSectionKey<{ rows: number }>(id)

    // Assert
    expect(key).toBe(id)
    expect(typeof key).toBe('string')
  })
})
