/**
 * Unit tests for `deepFreeze`.
 *
 * Layer: unit.
 * Goal: arrays and plain objects are frozen at every depth, anything else is left alone, the same
 * reference comes back, and a value that refers to itself or nests deeply does not break the walk.
 * Mocks: none.
 */
import { deepFreeze } from './deep-freeze'

describe('deepFreeze', () => {
  /** Every nested object and array is frozen, not only the top. */
  it('freezes nested objects and arrays at every depth', () => {
    // Arrange
    const value = { a: { b: [{ c: 1 }, [2, { d: 3 }]] }, e: [] as number[] }

    // Act
    deepFreeze(value)

    // Assert
    expect(Object.isFrozen(value)).toBe(true)
    expect(Object.isFrozen(value.a)).toBe(true)
    expect(Object.isFrozen(value.a.b)).toBe(true)
    expect(Object.isFrozen(value.a.b[0])).toBe(true)
    expect(Object.isFrozen(value.a.b[1])).toBe(true)
    expect(Object.isFrozen((value.a.b[1] as unknown[])[1])).toBe(true)
    expect(Object.isFrozen(value.e)).toBe(true)
  })

  /** A write to a nested member throws in strict mode. */
  it('makes a write to a nested member throw', () => {
    // Arrange
    const value = deepFreeze({ items: [{ name: 'a' }] })

    // Act
    const write = (): void => {
      ;(value.items[0] as { name: string }).name = 'b'
    }

    // Assert
    expect(write).toThrow(TypeError)
  })

  /** Primitives have nothing to freeze and come back as they are. */
  it.each([[1], ['text'], [true], [null], [undefined], [10n]])(
    'returns the primitive %p unchanged',
    (primitive) => {
      // Arrange / Act
      const result = deepFreeze(primitive)

      // Assert
      expect(result).toBe(primitive)
    }
  )

  /** The reference is the one that went in, so a stored value is the value that was built. */
  it('returns the same reference', () => {
    // Arrange
    const value = { a: 1 }

    // Act
    const result = deepFreeze(value)

    // Assert
    expect(result).toBe(value)
  })

  /** An object made without a prototype is a plain object. */
  it('freezes an object that has no prototype', () => {
    // Arrange
    const value = Object.assign(Object.create(null) as { inner?: unknown }, {
      inner: { a: 1 }
    })

    // Act
    deepFreeze(value)

    // Assert
    expect(Object.isFrozen(value)).toBe(true)
    expect(Object.isFrozen(value.inner)).toBe(true)
  })

  /** A date, a typed array and a class instance are not containers of a result: left untouched. */
  it('leaves a date, a typed array and a class instance as they are', () => {
    // Arrange
    class Holder {
      readonly member = { a: 1 }
    }
    const date = new Date(0)
    const bytes = new Uint8Array(2)
    const holder = new Holder()

    // Act
    deepFreeze({ date, bytes, holder })

    // Assert
    expect(Object.isFrozen(date)).toBe(false)
    expect(Object.isFrozen(bytes)).toBe(false)
    expect(Object.isFrozen(holder)).toBe(false)
    expect(Object.isFrozen(holder.member)).toBe(false)
  })

  /** An object that refers to itself ends the walk instead of looping. */
  it('terminates on a value that refers to itself', () => {
    // Arrange
    const value: { self?: unknown; list: unknown[] } = { list: [] }
    value.self = value
    value.list[0] = value

    // Act
    deepFreeze(value)

    // Assert
    expect(Object.isFrozen(value)).toBe(true)
    expect(Object.isFrozen(value.list)).toBe(true)
  })

  /** The walk keeps its own stack: a value nested far deeper than the call stack still freezes. */
  it('freezes a value nested a hundred thousand levels deep', () => {
    // Arrange
    const root: { next?: unknown } = {}
    let tail = root
    for (let depth = 0; depth < 100_000; depth += 1) {
      const next: { next?: unknown } = {}
      tail.next = next
      tail = next
    }

    // Act
    deepFreeze(root)

    // Assert
    expect(Object.isFrozen(tail)).toBe(true)
  })

  /** An object reached through two paths is frozen once and both paths see it frozen. */
  it('freezes an object shared by two members', () => {
    // Arrange
    const shared = { a: 1 }
    const value = { first: shared, second: shared }

    // Act
    deepFreeze(value)

    // Assert
    expect(Object.isFrozen(shared)).toBe(true)
  })
})
