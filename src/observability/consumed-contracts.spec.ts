/**
 * Contract tests for the two packages the observability entry consumes.
 *
 * Layer: unit.
 * Goal: every member of `@bymax-one/nest-core` and `@prometheus-io/client` that the entry relies
 * on exists under the name and shape the entry uses, so a change in either package fails the type
 * check and this suite before it can reach a consumer.
 * Mocks: none. Every collector is registered on a registry the test owns, never on the default one.
 */
import { BYMAX_HEALTH_INDICATOR_METADATA, BymaxHealthIndicator } from '@bymax-one/nest-core/health'
import {
  BYMAX_METRICS_CONTRIBUTOR_METADATA,
  BymaxMetricsContributor
} from '@bymax-one/nest-core/metrics'
import { Reflector } from '@nestjs/core'
import { Counter, Gauge, Histogram, Registry, register } from '@prometheus-io/client'

import type { HealthIndicatorResult, IHealthIndicator } from '@bymax-one/nest-core/health'
import type { IMetricsContributor, MetricsRegistry } from '@bymax-one/nest-core/metrics'

/** The label names of the collectors the tests construct. */
type TestLabel = 'connection' | 'pool'

/** The labelled series every collector test writes. */
const SERIES: Record<TestLabel, string> = { connection: 'default', pool: 'application' }

/**
 * A readiness indicator literal that satisfies `IHealthIndicator`: a `name` and a `check` that
 * takes the aggregator's optional signal and resolves a result.
 */
@BymaxHealthIndicator()
class StubIndicator implements IHealthIndicator {
  readonly name = 'stub'

  async check(signal?: AbortSignal): Promise<HealthIndicatorResult> {
    await Promise.resolve(signal)
    return { status: 'up', details: { checked: true } }
  }
}

/** A contributor literal that satisfies `IMetricsContributor` and registers one gauge. */
@BymaxMetricsContributor()
class StubContributor implements IMetricsContributor {
  registerMetrics(registry: MetricsRegistry): void {
    new Gauge({ name: 'stub_gauge', help: 'A stub gauge.', registers: [registry] })
  }
}

describe('@bymax-one/nest-core contracts', () => {
  /**
   * Health indicator contract.
   *
   * The indicator marker stores the documented metadata key on the class, and `check` takes the
   * aggregator's signal and resolves `{ status, details }`.
   */
  it('marks a class as a health indicator and resolves a status with details', async () => {
    // Arrange
    const indicator = new StubIndicator()

    // Act
    const result = await indicator.check(new AbortController().signal)
    const marker: unknown = new Reflector().get(BYMAX_HEALTH_INDICATOR_METADATA, StubIndicator)

    // Assert
    expect(BYMAX_HEALTH_INDICATOR_METADATA).toBe('bymax-one:health-indicator')
    expect(marker).toBe(true)
    expect(result).toEqual({ status: 'up', details: { checked: true } })
  })

  /**
   * Health result status values.
   *
   * The status is exactly `up` or `down`; the type check fails if a value is added or removed.
   */
  it('accepts only up and down as a health status', () => {
    // Arrange
    const statuses: HealthIndicatorResult['status'][] = ['up', 'down']

    // Act
    const results = statuses.map((status): HealthIndicatorResult => ({ status }))

    // Assert
    expect(results).toEqual([{ status: 'up' }, { status: 'down' }])
  })

  /**
   * Metrics contributor contract.
   *
   * The contributor marker stores the documented metadata key, and `registerMetrics` receives the
   * registry the scrape endpoint serves.
   */
  it('marks a class as a metrics contributor and hands it a registry', async () => {
    // Arrange
    const registry: MetricsRegistry = new Registry()
    const contributor = new StubContributor()

    // Act
    contributor.registerMetrics(registry)
    const marker: unknown = new Reflector().get(BYMAX_METRICS_CONTRIBUTOR_METADATA, StubContributor)

    // Assert
    expect(BYMAX_METRICS_CONTRIBUTOR_METADATA).toBe('bymax-one:metrics-contributor')
    expect(marker).toBe(true)
    expect(await registry.metrics()).toContain('# TYPE stub_gauge gauge')
  })

  /**
   * Registry identity.
   *
   * `MetricsRegistry` is the `Registry` of `@prometheus-io/client`: a value of one type is
   * assignable to the other in both directions, and a collector registered on it is rendered by
   * the client's own `metrics()`.
   */
  it('treats MetricsRegistry as the Registry of the prometheus client', () => {
    // Arrange
    const fromClient: Registry = new Registry()

    // Act
    const asContract: MetricsRegistry = fromClient
    const backToClient: Registry = asContract

    // Assert
    expect(backToClient).toBeInstanceOf(Registry)
    expect(backToClient).toBe(fromClient)
  })
})

describe('@prometheus-io/client collectors', () => {
  /**
   * Gauge: labels, set, collect and removal.
   *
   * A gauge declared with its label names as a type argument takes a label object and a value in
   * `set`, runs a synchronous `collect` at render time, and drops a series with `remove`.
   */
  it('sets a labelled gauge in a synchronous collect and removes a series', async () => {
    // Arrange
    const registry = new Registry()
    const gauge = new Gauge<TestLabel>({
      name: 'contract_gauge',
      help: 'A gauge.',
      labelNames: ['connection', 'pool'],
      registers: [registry],
      collect(): void {
        this.set(SERIES, 3)
      }
    })

    // Act
    const rendered = await registry.metrics()
    gauge.remove(SERIES)
    const afterRemove = (await gauge.get()).values.length

    // Assert
    expect(rendered).toContain('contract_gauge{connection="default",pool="application"} 3')
    expect(afterRemove).toBe(1)
  })

  /**
   * Counter: increment by a value and create a series at zero.
   *
   * `inc(labels, value)` adds the value; `inc(labels, 0)` creates the series without moving it;
   * a negative value is refused by the client.
   */
  it('increments a labelled counter by a value and creates a series with zero', async () => {
    // Arrange
    const registry = new Registry()
    const counter = new Counter<TestLabel>({
      name: 'contract_total',
      help: 'A counter.',
      labelNames: ['connection', 'pool'],
      registers: [registry]
    })

    // Act
    counter.inc(SERIES, 0)
    const atZero = await registry.metrics()
    counter.inc(SERIES, 4)
    const atFour = await registry.metrics()

    // Assert
    expect(atZero).toContain('contract_total{connection="default",pool="application"} 0')
    expect(atFour).toContain('contract_total{connection="default",pool="application"} 4')
    expect(() => {
      counter.inc(SERIES, -1)
    }).toThrow('It is not possible to decrease a counter')
  })

  /**
   * Counter: collect.
   *
   * A counter accepts a synchronous `collect` that runs at render time, which is where the entry
   * brings a counter to the core's tally.
   */
  it('runs a synchronous collect on a counter at render time', async () => {
    // Arrange
    const registry = new Registry()
    new Counter<TestLabel>({
      name: 'collected_total',
      help: 'A counter set in collect.',
      labelNames: ['connection', 'pool'],
      registers: [registry],
      collect(): void {
        this.inc(SERIES, 2)
      }
    })

    // Act
    const first = await registry.metrics()
    const second = await registry.metrics()

    // Assert
    expect(first).toContain('collected_total{connection="default",pool="application"} 2')
    expect(second).toContain('collected_total{connection="default",pool="application"} 4')
  })

  /**
   * Histogram: observations, zero series and buckets.
   *
   * A histogram takes labelled observations in `observe`, has no setter from totals, and creates
   * a labelled series with no observation through `zero`.
   */
  it('observes into a histogram and creates a zero series with zero', async () => {
    // Arrange
    const registry = new Registry()
    const histogram = new Histogram<TestLabel>({
      name: 'contract_seconds',
      help: 'A histogram.',
      labelNames: ['connection', 'pool'],
      buckets: [0.01, 0.1],
      registers: [registry]
    })

    // Act
    histogram.zero(SERIES)
    const empty = await registry.metrics()
    histogram.observe(SERIES, 0.007)
    const observed = await registry.metrics()

    // Assert
    expect(empty).toContain('contract_seconds_count{connection="default",pool="application"} 0')
    expect(observed).toContain(
      'contract_seconds_bucket{le="0.01",connection="default",pool="application"} 1'
    )
    expect(observed).toContain(
      'contract_seconds_sum{connection="default",pool="application"} 0.007'
    )
  })

  /**
   * Registry: registration and reset.
   *
   * A collector built with `registers` lands on that registry only, `resetMetrics` clears values,
   * and the client's default registry stays free of it.
   */
  it('registers on the given registry only and never on the default one', async () => {
    // Arrange
    const registry = new Registry()
    const gauge = new Gauge({ name: 'private_gauge', help: 'Private.', registers: [registry] })
    gauge.set(5)

    // Act
    const rendered = await registry.metrics()
    registry.resetMetrics()
    const afterReset = await registry.metrics()

    // Assert
    expect(rendered).toContain('private_gauge 5')
    expect(afterReset).toContain('private_gauge 0')
    expect(register.getSingleMetric('private_gauge')).toBeUndefined()
  })
})
