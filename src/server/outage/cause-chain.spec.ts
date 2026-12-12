/**
 * Unit tests for `walkCauseChain`.
 *
 * Layer: unit.
 * Goal: the walk lists the error and its `cause` links outermost first, returns at most the
 * limit, stops before a value it already returned, and never throws for any input.
 * Mocks: none; plain objects and Proxies.
 */
import { MAX_CAUSE_CHAIN_LINKS, walkCauseChain } from './cause-chain'

/**
 * Builds a chain of errors, each the `cause` of the one before it.
 *
 * @param length - How many errors the chain holds.
 * @returns The errors, outermost first.
 */
function chainOf(length: number): Error[] {
  const errors = Array.from({ length }, (_, index) => new Error(`link ${String(index)}`))
  errors.forEach((error, index) => {
    const next = errors[index + 1]
    if (next !== undefined) {
      Object.defineProperty(error, 'cause', { value: next })
    }
  })
  return errors
}

describe('walkCauseChain', () => {
  /** The limit is the one of the specification. */
  it('limits the walk to 8 links', () => {
    // Arrange / Act / Assert
    expect(MAX_CAUSE_CHAIN_LINKS).toBe(8)
  })

  /** A value without a `cause`: the walk is the value alone. */
  it('returns a single error alone', () => {
    // Arrange
    const error = new Error('alone')

    // Act
    const links = walkCauseChain(error)

    // Assert
    expect(links).toStrictEqual([error])
    expect(links[0]).toBe(error)
  })

  /** Three errors: outermost first, each by identity. */
  it('returns a chain of 3 outermost first', () => {
    // Arrange
    const errors = chainOf(3)

    // Act
    const links = walkCauseChain(errors[0])

    // Assert
    expect(links).toHaveLength(3)
    errors.forEach((error, index) => {
      expect(links[index]).toBe(error)
    })
  })

  /** Exactly the limit: all links are returned. */
  it('returns a chain of exactly 8', () => {
    // Arrange
    const errors = chainOf(MAX_CAUSE_CHAIN_LINKS)

    // Act
    const links = walkCauseChain(errors[0])

    // Assert
    expect(links).toHaveLength(8)
    expect(links[7]).toBe(errors[7])
  })

  /** One more than the limit: the walk is cut at 8, the 9th link is never returned. */
  it('cuts a chain of 9 at 8 links', () => {
    // Arrange
    const errors = chainOf(MAX_CAUSE_CHAIN_LINKS + 1)

    // Act
    const links = walkCauseChain(errors[0])

    // Assert
    expect(links).toHaveLength(8)
    expect(links).not.toContain(errors[8])
  })

  /** A chain of 10: cut at 8. */
  it('cuts a chain of 10 at 8 links', () => {
    // Arrange
    const errors = chainOf(10)

    // Act
    const links = walkCauseChain(errors[0])

    // Assert
    expect(links).toStrictEqual(errors.slice(0, 8))
  })

  /** Two objects that are each other's cause: each is returned once and the walk ends. */
  it('terminates on a cycle of two objects', () => {
    // Arrange
    const first: { cause?: unknown } = {}
    const second = { cause: first }
    first.cause = second

    // Act
    const links = walkCauseChain(first)

    // Assert
    expect(links).toStrictEqual([first, second])
  })

  /** An object that is its own cause: returned once. */
  it('terminates on a self-cycle', () => {
    // Arrange
    const error: { cause?: unknown } = {}
    error.cause = error

    // Act
    const links = walkCauseChain(error)

    // Assert
    expect(links).toStrictEqual([error])
  })

  /** A getter that throws ends the walk at the value that carries it; the value is kept. */
  it('ends at the last value read when a cause getter throws', () => {
    // Arrange
    const error = {
      get cause(): unknown {
        throw new Error('getter bug')
      }
    }

    // Act
    const links = walkCauseChain(error)

    // Assert
    expect(links).toStrictEqual([error])
  })

  /**
   * A Proxy whose every trap throws.
   *
   * Reading `cause` traps; the walk ends at the Proxy, and nothing escapes.
   */
  it('survives a Proxy whose every trap throws', () => {
    // Arrange
    const refuse = (): never => {
      throw new Error('trap')
    }
    const hostile = new Proxy(
      {},
      {
        get: refuse,
        has: refuse,
        getPrototypeOf: refuse,
        ownKeys: refuse,
        getOwnPropertyDescriptor: refuse
      }
    )

    // Act
    const links = walkCauseChain(hostile)

    // Assert
    expect(links).toHaveLength(1)
    expect(links[0]).toBe(hostile)
  })

  /** A hostile cause is the last link; the links before it are kept. */
  it('keeps the links read before a Proxy cause', () => {
    // Arrange
    const hostile = new Proxy(
      {},
      {
        get: (): never => {
          throw new Error('trap')
        }
      }
    )
    const outer = { cause: hostile }

    // Act
    const links = walkCauseChain(outer)

    // Assert
    expect(links).toHaveLength(2)
    expect(links[0]).toBe(outer)
    expect(links[1]).toBe(hostile)
  })

  /** A function can carry a `cause` like an object. */
  it('follows the cause of a function', () => {
    // Arrange
    const inner = new Error('inner')
    const outer = Object.assign(() => undefined, { cause: inner })

    // Act
    const links = walkCauseChain(outer)

    // Assert
    expect(links).toStrictEqual([outer, inner])
  })

  /** A primitive error is the only link; a primitive cause is the last one. */
  it.each([['text'], [42], [true], [Symbol.for('x')], [10n]])(
    'ends after the primitive %p',
    (value: unknown) => {
      // Arrange / Act
      const links = walkCauseChain(value)

      // Assert
      expect(links).toStrictEqual([value])
    }
  )

  /** `null` and `undefined` are errors someone threw: each is one link. */
  it.each([[null], [undefined]])('returns %p as a single link', (value: unknown) => {
    // Arrange / Act
    const links = walkCauseChain(value)

    // Assert
    expect(links).toStrictEqual([value])
  })

  /** A `cause` of `null` or `undefined` means there is none: it is not a link. */
  it.each([[null], [undefined]])('does not return a cause of %p', (cause: unknown) => {
    // Arrange
    const error = { cause }

    // Act
    const links = walkCauseChain(error)

    // Assert
    expect(links).toStrictEqual([error])
  })

  /** A primitive cause is a link, and the last one. */
  it('returns a primitive cause as the last link', () => {
    // Arrange
    const error = { cause: 'driver text' }

    // Act
    const links = walkCauseChain(error)

    // Assert
    expect(links).toStrictEqual([error, 'driver text'])
  })
})
