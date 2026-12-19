/**
 * Tests for the observability constants.
 *
 * Layer: unit.
 * Goal: each metric name is the literal the specification publishes, because dashboards and
 * alerts are written against the text.
 * Mocks: none.
 */
import { DATABASE_EVENT_NAMES } from '@bymax-one/nest-database'

import {
  DATABASE_ADMIN_CACHE_HITS_METRIC,
  DATABASE_ADMIN_READS_METRIC,
  DATABASE_LOG_EVENTS,
  DATABASE_POOL_ACQUIRE_DURATION_METRIC,
  DATABASE_POOL_CONNECTIONS_METRIC,
  DATABASE_POOL_EVENTS_METRIC,
  DATABASE_POOL_LIMIT_METRIC,
  DATABASE_POOL_WAITING_METRIC
} from './constants'

describe('metric name constants', () => {
  /**
   * Public names.
   *
   * A metric name is a public contract: each constant equals its literal, so a rename fails here.
   */
  it.each([
    [DATABASE_POOL_CONNECTIONS_METRIC, 'bymax_database_pool_connections'],
    [DATABASE_POOL_WAITING_METRIC, 'bymax_database_pool_waiting'],
    [DATABASE_POOL_ACQUIRE_DURATION_METRIC, 'bymax_database_pool_acquire_duration_seconds'],
    [DATABASE_POOL_LIMIT_METRIC, 'bymax_database_pool_limit'],
    [DATABASE_POOL_EVENTS_METRIC, 'bymax_database_pool_events_total'],
    [DATABASE_ADMIN_READS_METRIC, 'bymax_database_admin_reads_total'],
    [DATABASE_ADMIN_CACHE_HITS_METRIC, 'bymax_database_admin_cache_hits_total']
  ])('is the published name of metric %#', (actual, expected) => {
    // Arrange
    const published = expected

    // Act
    const name = actual

    // Assert
    expect(name).toBe(published)
  })
})

describe('DATABASE_LOG_EVENTS', () => {
  /**
   * One code per event.
   *
   * The keys are the members of `DATABASE_EVENT_NAMES`, in its order, and nothing else.
   */
  it('has one code for every event name, in order', () => {
    // Arrange
    const expected = [...DATABASE_EVENT_NAMES]

    // Act
    const keys = Object.keys(DATABASE_LOG_EVENTS)

    // Assert
    expect(keys).toEqual(expected)
  })

  /**
   * The rule.
   *
   * Each value is `DATABASE_` followed by the event name in upper snake case.
   */
  it.each(DATABASE_EVENT_NAMES)('derives the code of event %# from its name', (name) => {
    // Arrange
    const expected = `DATABASE_${name.toUpperCase()}`

    // Act
    const code = DATABASE_LOG_EVENTS[name]

    // Assert
    expect(code).toBe(expected)
  })

  /**
   * Stable codes.
   *
   * The four codes the specification names are exactly these, and the end members of the table are
   * written out so a renamed event fails here.
   */
  it('holds the codes the specification names', () => {
    // Arrange
    const named = ['ready', 'idle_error', 'unavailable', 'shutdown_timeout'] as const

    // Act
    const codes = named.map((name) => DATABASE_LOG_EVENTS[name])

    // Assert
    expect(codes).toEqual([
      'DATABASE_READY',
      'DATABASE_IDLE_ERROR',
      'DATABASE_UNAVAILABLE',
      'DATABASE_SHUTDOWN_TIMEOUT'
    ])
    expect(DATABASE_LOG_EVENTS.pool_opened).toBe('DATABASE_POOL_OPENED')
    expect(DATABASE_LOG_EVENTS.hook_failed).toBe('DATABASE_HOOK_FAILED')
  })

  /**
   * Uniqueness and immutability.
   *
   * No two events share a code, and the record cannot be changed at run time.
   */
  it('has unique values and is frozen', () => {
    // Arrange
    const values = Object.values(DATABASE_LOG_EVENTS)

    // Act
    const distinct = new Set(values)

    // Assert
    expect(distinct.size).toBe(values.length)
    expect(Object.isFrozen(DATABASE_LOG_EVENTS)).toBe(true)
  })
})
