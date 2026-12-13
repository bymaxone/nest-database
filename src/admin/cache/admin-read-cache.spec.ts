/**
 * Unit tests for `AdminReadCache`.
 *
 * Layer: unit.
 * Goal: an entry is served for its lifetime and dropped when next looked up past it, nothing is
 * stored when the lifetime is `0`, the bound drops the entry with the oldest read time, a stored
 * value is deeply frozen, and the store never starts a timer.
 * Mocks: Jest modern fake timers drive the clock.
 */
import { AdminReadCache } from './admin-read-cache'

/** The lifetime the stores of these tests use, in milliseconds. */
const TTL_MS = 5000

/** The bound the stores of these tests use. */
const MAX_ENTRIES = 128

/**
 * Builds a store on the fake clock.
 *
 * @param ttlMs - The lifetime.
 * @param maxEntries - The bound.
 * @returns The store.
 */
function build(ttlMs = TTL_MS, maxEntries = MAX_ENTRIES): AdminReadCache<{ n: number }> {
  return new AdminReadCache({ ttlMs, maxEntries, now: () => Date.now() })
}

/**
 * Stores a value read now.
 *
 * @param cache - The store.
 * @param key - The key.
 * @param n - The value.
 */
function put(cache: AdminReadCache<{ n: number }>, key: string, n = 1): void {
  cache.set(key, { value: { n }, readAtMs: Date.now(), durationMs: 7 })
}

beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 })
})

afterEach(() => {
  expect(jest.getTimerCount()).toBe(0)
  jest.useRealTimers()
})

describe('AdminReadCache: lifetime', () => {
  /** An entry answers while `now - readAt` is below the lifetime, with its own figures. */
  it('returns an entry before its lifetime with its read time and duration', () => {
    // Arrange
    const cache = build()
    cache.set('k', { value: { n: 1 }, readAtMs: Date.now(), durationMs: 7 })

    // Act
    jest.advanceTimersByTime(TTL_MS - 1)
    const entry = cache.get('k')

    // Assert
    expect(entry).toStrictEqual({ value: { n: 1 }, readAtMs: 1_000_000, durationMs: 7 })
  })

  /** At exactly the lifetime the entry is gone, and so is its slot. */
  it('drops the entry at exactly the lifetime', () => {
    // Arrange
    const cache = build()
    put(cache, 'k')

    // Act
    jest.advanceTimersByTime(TTL_MS)
    const entry = cache.get('k')

    // Assert
    expect(entry).toBeUndefined()
    expect(cache.size).toBe(0)
  })

  /** Past the lifetime the entry stays gone. */
  it('drops the entry past the lifetime', () => {
    // Arrange
    const cache = build()
    put(cache, 'k')

    // Act
    jest.advanceTimersByTime(TTL_MS + 1)

    // Assert
    expect(cache.get('k')).toBeUndefined()
    expect(cache.size).toBe(0)
  })

  /** The cache sweeps nothing: an expired entry stays in the store until it is looked up. */
  it('keeps an expired entry until it is looked up', () => {
    // Arrange
    const cache = build()
    put(cache, 'k')

    // Act
    jest.advanceTimersByTime(TTL_MS * 3)

    // Assert
    expect(cache.size).toBe(1)
    expect(jest.getTimerCount()).toBe(0)
  })

  /** A key that was never stored has no entry. */
  it('returns undefined for a key that was never stored', () => {
    // Arrange
    const cache = build()

    // Act
    const entry = cache.get('missing')

    // Assert
    expect(entry).toBeUndefined()
  })

  /** A clock that went back past the read time must not keep an entry alive for the whole step. */
  it('drops an entry whose read time is ahead of the clock', () => {
    // Arrange
    const cache = build()
    cache.set('k', { value: { n: 1 }, readAtMs: Date.now() + 1, durationMs: 1 })

    // Act
    const entry = cache.get('k')

    // Assert
    expect(entry).toBeUndefined()
    expect(cache.size).toBe(0)
  })

  /** A read time equal to the clock is an age of zero, which is fresh. */
  it('returns an entry read at this very instant', () => {
    // Arrange
    const cache = build()
    put(cache, 'k')

    // Act
    const entry = cache.get('k')

    // Assert
    expect(entry?.value).toStrictEqual({ n: 1 })
  })

  /** A hit does not renew the entry: the lifetime counts from the read, not from the last use. */
  it('does not extend an entry when it is read', () => {
    // Arrange
    const cache = build()
    put(cache, 'k')
    jest.advanceTimersByTime(TTL_MS - 1)
    cache.get('k')

    // Act
    jest.advanceTimersByTime(1)

    // Assert
    expect(cache.get('k')).toBeUndefined()
  })

  /** The entry is of the lifetime it was built with: another store with another lifetime differs. */
  it('uses the lifetime it was built with', () => {
    // Arrange
    const short = build(100)
    const long = build(10_000)
    put(short, 'k')
    put(long, 'k')

    // Act
    jest.advanceTimersByTime(100)

    // Assert
    expect(short.get('k')).toBeUndefined()
    expect(long.get('k')).toBeDefined()
  })
})

describe('AdminReadCache: when the lifetime is 0', () => {
  /** `cacheTtlMs: 0` stores nothing, so there is nothing to look up. */
  it('stores nothing', () => {
    // Arrange
    const cache = build(0)

    // Act
    put(cache, 'k')

    // Assert
    expect(cache.size).toBe(0)
    expect(cache.get('k')).toBeUndefined()
  })
})

describe('AdminReadCache: the bound', () => {
  /** The 129th distinct entry drops the oldest read time, not the least recently read. */
  it('drops the entry with the oldest read time when the 129th is stored', () => {
    // Arrange
    const cache = build()
    for (let index = 0; index < MAX_ENTRIES; index += 1) {
      put(cache, `k${String(index)}`, index)
      jest.advanceTimersByTime(1)
    }
    cache.get('k0')

    // Act
    put(cache, 'k128', 128)

    // Assert
    expect(cache.size).toBe(MAX_ENTRIES)
    expect(cache.get('k0')).toBeUndefined()
    expect(cache.get('k1')?.value).toStrictEqual({ n: 1 })
    expect(cache.get('k128')?.value).toStrictEqual({ n: 128 })
  })

  /** The oldest is by read time, wherever it sits in the order the entries were stored. */
  it('drops the oldest read time even when it was stored last', () => {
    // Arrange
    const cache = build(TTL_MS, 3)
    cache.set('b', { value: { n: 2 }, readAtMs: Date.now() + 20, durationMs: 1 })
    cache.set('c', { value: { n: 3 }, readAtMs: Date.now() + 30, durationMs: 1 })
    cache.set('a', { value: { n: 1 }, readAtMs: Date.now() + 10, durationMs: 1 })

    // Act
    cache.set('d', { value: { n: 4 }, readAtMs: Date.now() + 40, durationMs: 1 })

    // Assert
    expect(cache.size).toBe(3)
    jest.advanceTimersByTime(40)
    expect(cache.get('a')).toBeUndefined()
    expect(cache.get('b')).toBeDefined()
    expect(cache.get('c')).toBeDefined()
    expect(cache.get('d')).toBeDefined()
  })

  /** Of entries read at the same instant the one stored first goes. */
  it('drops the one stored first among equal read times', () => {
    // Arrange
    const cache = build(TTL_MS, 2)
    put(cache, 'first')
    put(cache, 'second')

    // Act
    put(cache, 'third')

    // Assert
    expect(cache.get('first')).toBeUndefined()
    expect(cache.get('second')).toBeDefined()
    expect(cache.get('third')).toBeDefined()
  })

  /** Replacing an entry under its key drops nobody, whatever its read time. */
  it('does not evict another entry when a key is replaced', () => {
    // Arrange
    const cache = build(TTL_MS, 2)
    put(cache, 'a', 1)
    jest.advanceTimersByTime(1)
    put(cache, 'b', 2)
    jest.advanceTimersByTime(1)

    // Act
    put(cache, 'a', 3)

    // Assert
    expect(cache.size).toBe(2)
    expect(cache.get('a')?.value).toStrictEqual({ n: 3 })
    expect(cache.get('b')?.value).toStrictEqual({ n: 2 })
  })

  /** A replaced entry counts as stored last among equal read times. */
  it('counts a replaced entry as stored last among equal read times', () => {
    // Arrange
    const cache = build(TTL_MS, 2)
    put(cache, 'a', 1)
    put(cache, 'b', 2)
    put(cache, 'a', 3)

    // Act
    put(cache, 'c', 4)

    // Assert
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')).toBeDefined()
    expect(cache.get('c')).toBeDefined()
  })

  /** A new entry that is itself the oldest is the one dropped: the bound is on the store. */
  it('drops a new entry that is older than every other', () => {
    // Arrange
    const cache = build(TTL_MS, 1)
    put(cache, 'current')

    // Act
    cache.set('stale', { value: { n: 9 }, readAtMs: Date.now() - 10, durationMs: 1 })

    // Assert
    expect(cache.size).toBe(1)
    expect(cache.get('current')).toBeDefined()
    expect(cache.get('stale')).toBeUndefined()
  })
})

describe('AdminReadCache: what is stored', () => {
  /** A stored value is frozen at every depth, so a caller cannot change what others will read. */
  it('freezes the stored value deeply', () => {
    // Arrange
    const cache = new AdminReadCache<{ rows: { name: string }[] }>({
      ttlMs: TTL_MS,
      maxEntries: MAX_ENTRIES,
      now: (): number => Date.now()
    })
    cache.set('k', { value: { rows: [{ name: 'a' }] }, readAtMs: Date.now(), durationMs: 1 })

    // Act
    const value = cache.get('k')?.value as { rows: { name: string }[] }

    // Assert
    expect(() => {
      ;(value.rows[0] as { name: string }).name = 'b'
    }).toThrow(TypeError)
    expect(() => {
      value.rows[1] = { name: 'c' }
    }).toThrow(TypeError)
  })

  /** The entry the store hands back is frozen too, so its figures cannot be rewritten. */
  it('freezes the entry it returns', () => {
    // Arrange
    const cache = build()
    put(cache, 'k')

    // Act
    const entry = cache.get('k')

    // Assert
    expect(Object.isFrozen(entry)).toBe(true)
  })

  /** The store keeps the members it is told about and no other the caller's object carried. */
  it('keeps only the value, the read time and the duration', () => {
    // Arrange
    const cache = build()
    const given = { value: { n: 1 }, readAtMs: Date.now(), durationMs: 3, extra: 'x' }

    // Act
    cache.set('k', given)

    // Assert
    expect(Object.keys(cache.get('k') ?? {}).sort()).toStrictEqual([
      'durationMs',
      'readAtMs',
      'value'
    ])
  })

  /** `clear()` empties the store, so nothing a later lookup could return remains. */
  it('empties the store on clear', () => {
    // Arrange
    const cache = build()
    put(cache, 'a')
    put(cache, 'b')

    // Act
    cache.clear()

    // Assert
    expect(cache.size).toBe(0)
    expect(cache.get('a')).toBeUndefined()
  })

  /** No operation of the store starts a timer. */
  it('starts no timer on any operation', () => {
    // Arrange
    const cache = build(TTL_MS, 1)

    // Act
    put(cache, 'a')
    put(cache, 'b')
    cache.get('a')
    cache.clear()

    // Assert
    expect(jest.getTimerCount()).toBe(0)
  })
})
