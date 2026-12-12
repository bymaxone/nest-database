/**
 * Unit tests for `ConnectionTally`.
 *
 * Layer: unit.
 * Goal: a new tally holds every member of every closed set at zero, a record adds to exactly the
 * cell it names, a value outside a closed set changes nothing, and a snapshot is a new, deeply
 * frozen object that later records never touch.
 * Mocks: none.
 */
import {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_POOL_EVENT_NAMES
} from '../../shared'
import { ConnectionTally } from './connection-tally'

import type { DatabasePoolName } from '../../shared'

/** The two pools. */
const POOLS: readonly DatabasePoolName[] = ['application', 'admin']

/** A snapshot written out by hand, as nested plain objects. */
type Tree = Record<string, unknown>

/**
 * Builds the snapshot of a tally that has recorded nothing, by iterating the shared sets, then
 * sets the cell at each path given.
 *
 * @param edits - The cells that differ from zero, each as a path and a value.
 * @returns A plain object to compare a snapshot with.
 */
function expectedSnapshot(...edits: readonly (readonly [readonly string[], unknown])[]): Tree {
  const pool = (): Tree => ({
    acquisitions: Object.fromEntries(
      DATABASE_ACQUIRE_OUTCOMES.map((outcome) => [outcome, { count: 0, totalMs: 0 }])
    ),
    events: Object.fromEntries(DATABASE_POOL_EVENT_NAMES.map((event) => [event, 0]))
  })
  const tree: Tree = {
    connection: 'main',
    engine: 'fake',
    application: pool(),
    admin: pool(),
    adminReads: Object.fromEntries(
      DATABASE_ADMIN_READ_NAMES.map((read) => [
        read,
        Object.fromEntries(DATABASE_ADMIN_READ_OUTCOMES.map((outcome) => [outcome, 0]))
      ])
    ),
    adminCacheHits: Object.fromEntries(DATABASE_ADMIN_READ_NAMES.map((read) => [read, 0]))
  }
  for (const [path, value] of edits) {
    const parent = path.slice(0, -1).reduce<Tree>((node, key) => node[key] as Tree, tree)
    parent[path[path.length - 1] ?? ''] = value
  }
  return tree
}

/**
 * Builds an empty tally.
 *
 * @returns A tally for the connection `main` on the engine `fake`.
 */
function newTally(): ConnectionTally {
  return new ConnectionTally('main', 'fake')
}

/**
 * Collects every object of a value, at every depth.
 *
 * @param value - A snapshot or a part of one.
 * @returns The value and every object it holds.
 */
function objectsOf(value: unknown): object[] {
  if (typeof value !== 'object' || value === null) {
    return []
  }
  return [value, ...Object.values(value).flatMap(objectsOf)]
}

describe('ConnectionTally snapshot', () => {
  /**
   * A new tally.
   *
   * Every member of every closed set is present and zero: both pools by outcome (count and total)
   * and by event, every admin read by outcome, and the cache hits of every read.
   */
  it('holds every member of every closed set at zero', () => {
    // Act
    const snapshot = newTally().snapshot()

    // Assert
    expect(snapshot).toStrictEqual(expectedSnapshot())
  })

  /**
   * The size of the closed sets.
   *
   * The snapshot holds exactly as many members as each set has, so an extra key cannot hide.
   */
  it('holds exactly the members of the closed sets', () => {
    // Act
    const snapshot = newTally().snapshot()

    // Assert
    expect(Object.keys(snapshot.application.acquisitions)).toHaveLength(
      DATABASE_ACQUIRE_OUTCOMES.length
    )
    expect(Object.keys(snapshot.admin.events)).toHaveLength(DATABASE_POOL_EVENT_NAMES.length)
    expect(Object.keys(snapshot.adminReads)).toHaveLength(DATABASE_ADMIN_READ_NAMES.length)
    expect(Object.keys(snapshot.adminReads.datasets)).toHaveLength(
      DATABASE_ADMIN_READ_OUTCOMES.length
    )
    expect(Object.keys(snapshot.adminCacheHits)).toHaveLength(DATABASE_ADMIN_READ_NAMES.length)
  })

  /**
   * A new object every call.
   *
   * Two snapshots are different objects, and the first is unchanged by a later record.
   */
  it('returns a new object every call that later records never touch', () => {
    // Arrange
    const tally = newTally()
    const first = tally.snapshot()

    // Act
    tally.recordAcquisition('application', 5, 'acquired')
    tally.recordPoolEvent('admin', 'idle_error')
    tally.recordAdminRead('datasets', 'ok', false)
    tally.recordAdminRead('datasets', 'ok', true)
    const second = tally.snapshot()

    // Assert
    expect(second).not.toBe(first)
    expect(second.application).not.toBe(first.application)
    expect(first).toStrictEqual(expectedSnapshot())
    expect(second).not.toStrictEqual(first)
  })

  /**
   * Frozen at every depth.
   *
   * The snapshot and every object inside it are frozen, so a consumer cannot change what it read.
   */
  it('is frozen at every depth', () => {
    // Arrange
    const tally = newTally()
    tally.recordAcquisition('admin', 1, 'error')

    // Act
    const objects = objectsOf(tally.snapshot())

    // Assert
    // The snapshot; in each pool the pool, its acquisitions, one figure per outcome and its events;
    // the admin reads and one record per read; the cache hits.
    const objectsPerPool = 3 + DATABASE_ACQUIRE_OUTCOMES.length
    expect(objects).toHaveLength(1 + 2 * objectsPerPool + 1 + DATABASE_ADMIN_READ_NAMES.length + 1)
    expect(objects.filter((object) => !Object.isFrozen(object))).toStrictEqual([])
  })

  /**
   * The attribution.
   *
   * The snapshot names the connection and the engine the tally was built with.
   */
  it('names the connection and the engine', () => {
    // Act
    const snapshot = new ConnectionTally('replica_a', 'postgres').snapshot()

    // Assert
    expect(snapshot.connection).toBe('replica_a')
    expect(snapshot.engine).toBe('postgres')
  })

  /**
   * The counts are the tally's own.
   *
   * Two tallies do not share a count.
   */
  it('keeps the counts of two tallies apart', () => {
    // Arrange
    const first = newTally()
    const second = newTally()

    // Act
    first.recordPoolEvent('application', 'connection_opened')

    // Assert
    expect(second.snapshot()).toStrictEqual(expectedSnapshot())
  })
})

describe('ConnectionTally acquisitions', () => {
  /**
   * One acquisition per pool and outcome.
   *
   * Exactly the cell named is incremented: its count by one and its total by the duration.
   */
  it.each(POOLS.flatMap((pool) => DATABASE_ACQUIRE_OUTCOMES.map((outcome) => [pool, outcome])))(
    'adds a %s acquisition that ended %s to that cell only',
    (pool, outcome) => {
      // Arrange
      const tally = newTally()
      const expected = expectedSnapshot([
        [pool, 'acquisitions', outcome],
        { count: 1, totalMs: 12.5 }
      ])

      // Act
      const isCounted = tally.recordAcquisition(pool, 12.5, outcome)

      // Assert
      expect(isCounted).toBe(true)
      expect(tally.snapshot()).toStrictEqual(expected)
    }
  )

  /**
   * Repeated acquisitions.
   *
   * The count rises by one each time and the total is the sum of the durations, fractions and
   * zero included.
   */
  it('sums the durations and counts the acquisitions', () => {
    // Arrange
    const tally = newTally()

    // Act
    tally.recordAcquisition('application', 0.25, 'acquired')
    tally.recordAcquisition('application', 0, 'acquired')
    tally.recordAcquisition('application', 10, 'acquired')

    // Assert
    expect(tally.snapshot().application.acquisitions.acquired).toStrictEqual({
      count: 3,
      totalMs: 10.25
    })
  })

  /**
   * Refused arguments.
   *
   * A pool, an outcome or a duration outside its set is refused with `false` and the tally is
   * exactly as it was.
   */
  it.each([
    ['an unknown pool', 'replica', 5, 'acquired'],
    ['a pool that is not a string', 7, 5, 'acquired'],
    ['an inherited pool name', 'constructor', 5, 'acquired'],
    ['an unknown outcome', 'application', 5, 'slow'],
    ['an outcome that is not a string', 'application', 5, null],
    ['an inherited outcome name', 'application', 5, '__proto__'],
    ['a negative duration', 'application', -1, 'acquired'],
    ['a duration of NaN', 'application', Number.NaN, 'acquired'],
    ['an infinite duration', 'application', Infinity, 'acquired'],
    ['a string duration', 'application', '1', 'acquired'],
    ['a missing duration', 'application', undefined, 'acquired']
  ])('refuses %s and changes nothing', (_, pool, durationMs, outcome) => {
    // Arrange
    const tally = newTally()

    // Act
    const isCounted = tally.recordAcquisition(pool, durationMs, outcome)

    // Assert
    expect(isCounted).toBe(false)
    expect(tally.snapshot()).toStrictEqual(expectedSnapshot())
  })

  /**
   * A total that would stop being finite.
   *
   * The acquisition that would overflow the total is refused and the total keeps its last finite
   * value.
   */
  it('refuses an acquisition that would make the total infinite', () => {
    // Arrange
    const tally = newTally()
    tally.recordAcquisition('admin', Number.MAX_VALUE, 'timeout')

    // Act
    const isCounted = tally.recordAcquisition('admin', Number.MAX_VALUE, 'timeout')

    // Assert
    expect(isCounted).toBe(false)
    expect(tally.snapshot().admin.acquisitions.timeout).toStrictEqual({
      count: 1,
      totalMs: Number.MAX_VALUE
    })
  })
})

describe('ConnectionTally pool events', () => {
  /**
   * One event per pool.
   *
   * Exactly the cell named is incremented.
   */
  it.each(POOLS.flatMap((pool) => DATABASE_POOL_EVENT_NAMES.map((event) => [pool, event])))(
    'adds a %s pool event %s to that cell only',
    (pool, event) => {
      // Arrange
      const tally = newTally()
      const expected = expectedSnapshot([[pool, 'events', event], 1])

      // Act
      const isCounted = tally.recordPoolEvent(pool, event)

      // Assert
      expect(isCounted).toBe(true)
      expect(tally.snapshot()).toStrictEqual(expected)
    }
  )

  /**
   * Repeated events.
   *
   * The count rises by one each time.
   */
  it('counts repeated events', () => {
    // Arrange
    const tally = newTally()

    // Act
    tally.recordPoolEvent('application', 'idle_error')
    tally.recordPoolEvent('application', 'idle_error')

    // Assert
    expect(tally.snapshot().application.events.idle_error).toBe(2)
  })

  /**
   * Refused arguments.
   *
   * A pool or an event outside its set is refused with `false` and nothing changes.
   */
  it.each([
    ['an unknown pool', 'replica', 'idle_error'],
    ['a pool that is not a string', null, 'idle_error'],
    ['an unknown event', 'application', 'connection_lost'],
    ['an event that is not a string', 'application', 3],
    ['an inherited event name', 'application', 'toString']
  ])('refuses %s and changes nothing', (_, pool, event) => {
    // Arrange
    const tally = newTally()

    // Act
    const isCounted = tally.recordPoolEvent(pool, event)

    // Assert
    expect(isCounted).toBe(false)
    expect(tally.snapshot()).toStrictEqual(expectedSnapshot())
  })
})

describe('ConnectionTally admin reads', () => {
  /** Every read with every outcome. */
  const CELLS = DATABASE_ADMIN_READ_NAMES.flatMap((read) =>
    DATABASE_ADMIN_READ_OUTCOMES.map((outcome) => [read, outcome])
  )

  /**
   * An uncached read.
   *
   * It adds to `adminReads[read][outcome]` and to nothing else.
   */
  it.each(CELLS)('adds an uncached %s read that ended %s to that cell only', (read, outcome) => {
    // Arrange
    const tally = newTally()
    const expected = expectedSnapshot([['adminReads', read, outcome], 1])

    // Act
    const isCounted = tally.recordAdminRead(read, outcome, false)

    // Assert
    expect(isCounted).toBe(true)
    expect(tally.snapshot()).toStrictEqual(expected)
  })

  /**
   * A cached read.
   *
   * It adds to `adminCacheHits[read]` and to nothing else, whatever the outcome.
   */
  it.each(CELLS)('adds a cached %s read that ended %s to the cache hits only', (read, outcome) => {
    // Arrange
    const tally = newTally()
    const expected = expectedSnapshot([['adminCacheHits', read], 1])

    // Act
    const isCounted = tally.recordAdminRead(read, outcome, true)

    // Assert
    expect(isCounted).toBe(true)
    expect(tally.snapshot()).toStrictEqual(expected)
  })

  /**
   * Refused arguments.
   *
   * A read or an outcome outside its set, and an `isCached` that is not a boolean, are refused with
   * `false` and nothing changes.
   */
  it.each([
    ['an unknown read', 'tables', 'ok', false],
    ['a read that is not a string', 4, 'ok', false],
    ['an inherited read name', 'constructor', 'ok', false],
    ['an unknown outcome', 'datasets', 'slow', false],
    ['an outcome that is not a string', 'datasets', undefined, false],
    ['an isCached of the string true', 'datasets', 'ok', 'true'],
    ['an isCached of the number one', 'datasets', 'ok', 1],
    ['an isCached of null', 'datasets', 'ok', null],
    ['a missing isCached', 'datasets', 'ok', undefined]
  ])('refuses %s and changes nothing', (_, read, outcome, isCached) => {
    // Arrange
    const tally = newTally()

    // Act
    const isCounted = tally.recordAdminRead(read, outcome, isCached)

    // Assert
    expect(isCounted).toBe(false)
    expect(tally.snapshot()).toStrictEqual(expectedSnapshot())
  })
})
