/**
 * Unit tests for the error-code catalog.
 *
 * Layer: unit.
 * Goal: the catalog holds exactly the thirteen codes of the specification, in order, and cannot
 * be changed at run time.
 * Mocks: none.
 */
import { asDouble } from '../../../test/support/casts'
import { DATABASE_ERROR_CODES } from './error-codes'

/** The catalog as the specification states it, in order. */
const EXPECTED_ENTRIES: readonly (readonly [string, string])[] = [
  ['INVALID_OPTIONS', 'database.invalid_options'],
  ['ADAPTER_INCOMPATIBLE', 'database.adapter_incompatible'],
  ['DRIVER_MISSING', 'database.driver_missing'],
  ['CONNECTION_NOT_FOUND', 'database.connection_not_found'],
  ['NOT_READY', 'database.not_ready'],
  ['UNAVAILABLE', 'database.unavailable'],
  ['INVALID_QUERY', 'database.invalid_query'],
  ['LIMIT_EXCEEDED', 'database.limit_exceeded'],
  ['UNKNOWN_SECTION', 'database.unknown_section'],
  ['READ_TIMEOUT', 'database.read_timeout'],
  ['ADMIN_BUSY', 'database.admin_busy'],
  ['ADMIN_READ_FAILED', 'database.admin_read_failed'],
  ['SHUTDOWN_TIMEOUT', 'database.shutdown_timeout']
]

describe('DATABASE_ERROR_CODES', () => {
  /**
   * Catalog content.
   *
   * The thirteen keys and values are those of the specification, in its order.
   */
  it('holds the thirteen keys and values of the specification in order', () => {
    // Arrange
    const expected = [...EXPECTED_ENTRIES]

    // Act
    const actual = Object.entries(DATABASE_ERROR_CODES)

    // Assert
    expect(actual).toEqual(expected)
  })

  /**
   * Namespace.
   *
   * Every value is namespaced `database.` so a code never collides with another library's.
   */
  it('namespaces every value under database.', () => {
    // Arrange
    const values = Object.values(DATABASE_ERROR_CODES)

    // Act
    const unnamespaced = values.filter((value) => !value.startsWith('database.'))

    // Assert
    expect(unnamespaced).toEqual([])
  })

  /**
   * Uniqueness.
   *
   * Two keys never share a value, so a code identifies one failure.
   */
  it('has unique values', () => {
    // Arrange
    const values = Object.values(DATABASE_ERROR_CODES)

    // Act
    const distinct = new Set(values)

    // Assert
    expect(distinct.size).toBe(values.length)
  })

  /**
   * Key form.
   *
   * Each key is the upper-snake form of its value's suffix.
   */
  it('names each key as the upper-snake form of its value suffix', () => {
    // Arrange
    const entries = Object.entries(DATABASE_ERROR_CODES)

    // Act
    const mismatched = entries.filter(
      ([key, value]) => key !== value.slice('database.'.length).toUpperCase()
    )

    // Assert
    expect(mismatched).toEqual([])
  })

  /**
   * Immutability.
   *
   * The catalog is frozen: assigning to a key or adding one throws in strict mode, so a code
   * cannot change at run time.
   */
  it('is frozen and refuses assignment and addition', () => {
    // Arrange
    const catalog = asDouble<Record<string, string>>(DATABASE_ERROR_CODES)

    // Act
    const isFrozen = Object.isFrozen(DATABASE_ERROR_CODES)

    // Assert
    expect(isFrozen).toBe(true)
    expect(() => {
      catalog.NOT_READY = 'database.changed'
    }).toThrow(TypeError)
    expect(() => {
      catalog.EXTRA = 'database.extra'
    }).toThrow(TypeError)
  })
})
