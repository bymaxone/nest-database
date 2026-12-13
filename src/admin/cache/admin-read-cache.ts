/**
 * The bounded store of finished admin results.
 *
 * Layer: service support. The store holds finished results only, each valid for `ttlMs` counted
 * from the moment it was read, at most `maxEntries` at a time. It starts no timer and sweeps
 * nothing: an entry past its lifetime is dropped when it is next looked up, and the one with the
 * oldest read time is dropped when a new entry would exceed the bound. A stored value is deeply
 * frozen, because every caller that hits it shares it.
 */
import { deepFreeze } from './deep-freeze'

/** What the store is built from. */
export interface AdminReadCacheOptions {
  /** How long an entry is valid, counted from its `readAtMs`, in milliseconds. `0` stores nothing. */
  readonly ttlMs: number
  /** The most entries the store holds. */
  readonly maxEntries: number
  /** The clock, in milliseconds since the epoch, the same one `readAtMs` was taken from. */
  readonly now: () => number
}

/** One stored result. */
export interface AdminReadCacheEntry<TValue> {
  /** The finished result, deeply frozen. */
  readonly value: TValue
  /** When the server read that produced the value finished, in milliseconds since the epoch. */
  readonly readAtMs: number
  /** How long that server read took, in milliseconds. */
  readonly durationMs: number
}

/** The store of finished results. */
export class AdminReadCache<TValue> {
  readonly #entries = new Map<string, AdminReadCacheEntry<TValue>>()
  readonly #ttlMs: number
  readonly #maxEntries: number
  readonly #now: () => number

  /**
   * Builds an empty store.
   *
   * @param options - The lifetime, the bound and the clock.
   */
  constructor(options: AdminReadCacheOptions) {
    this.#ttlMs = options.ttlMs
    this.#maxEntries = options.maxEntries
    this.#now = options.now
  }

  /** How many entries the store holds, expired ones included until they are looked up. */
  get size(): number {
    return this.#entries.size
  }

  /**
   * Looks an entry up.
   *
   * @param key - The key of the read.
   * @returns The entry while `now - readAtMs` is below the lifetime; `undefined` when there is none,
   *   and also when it reached the lifetime, or the clock went back past its `readAtMs`, in which
   *   case the entry is dropped.
   */
  get(key: string): AdminReadCacheEntry<TValue> | undefined {
    const entry = this.#entries.get(key)
    if (entry === undefined) {
      return undefined
    }
    const ageMs = this.#now() - entry.readAtMs
    if (ageMs < 0 || ageMs >= this.#ttlMs) {
      this.#entries.delete(key)
      return undefined
    }
    return entry
  }

  /**
   * Stores a finished result, replacing any entry under the same key.
   *
   * Nothing is stored when the lifetime is `0`. When the store would hold more than `maxEntries`,
   * the entry with the oldest `readAtMs` is dropped; of two entries read at the same time, the one
   * stored first.
   *
   * @param key - The key of the read.
   * @param entry - The result, when it was read and how long the read took. The value is frozen at
   *   every depth.
   */
  set(key: string, entry: AdminReadCacheEntry<TValue>): void {
    if (this.#ttlMs === 0) {
      return
    }
    // Deleted first so that a replaced entry counts as the latest stored among equal read times.
    this.#entries.delete(key)
    this.#entries.set(
      key,
      Object.freeze({
        value: deepFreeze(entry.value),
        readAtMs: entry.readAtMs,
        durationMs: entry.durationMs
      })
    )
    if (this.#entries.size > this.#maxEntries) {
      this.#entries.delete(this.#oldestKey())
    }
  }

  /** Empties the store. */
  clear(): void {
    this.#entries.clear()
  }

  /**
   * Finds the key of the entry with the oldest `readAtMs`.
   *
   * @returns The key; of equal read times, the one stored first. Only called on a store that holds
   *   an entry.
   */
  #oldestKey(): string {
    let oldestKey = ''
    let oldestAtMs = Infinity
    for (const [key, entry] of this.#entries) {
      if (entry.readAtMs < oldestAtMs) {
        oldestKey = key
        oldestAtMs = entry.readAtMs
      }
    }
    return oldestKey
  }
}
