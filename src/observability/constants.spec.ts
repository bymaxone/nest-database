/**
 * Tests for the observability constants.
 *
 * Layer: unit.
 * Goal: each metric name is the literal the specification publishes, because dashboards and
 * alerts are written against the text.
 * Mocks: none.
 */
import {
  DATABASE_ADMIN_CACHE_HITS_METRIC,
  DATABASE_ADMIN_READS_METRIC,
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
  ])('%s is the published name %s', (actual, expected) => {
    // Arrange
    const published = expected

    // Act
    const name = actual

    // Assert
    expect(name).toBe(published)
  })
})
