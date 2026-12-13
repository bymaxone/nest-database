/**
 * Every metric label is a member of a closed set (AC-59).
 *
 * Layer: security. Eight connections, the most the core accepts, report every acquisition outcome,
 * every pool event and every admin read with every outcome, and the registry is scraped. Each
 * sample's label names must be among the seven the library defines, and each value a member of the
 * set its name belongs to, or a registered connection name; nothing a caller or a server says can
 * become a label.
 * Mocks: none; the connections are fake adapters.
 */
import 'reflect-metadata'

import { Registry } from '@prometheus-io/client'

import {
  DATABASE_ACQUIRE_OUTCOMES,
  DATABASE_ADMIN_READ_NAMES,
  DATABASE_ADMIN_READ_OUTCOMES,
  DATABASE_ENGINES,
  DATABASE_POOL_EVENT_NAMES,
  MAX_DATABASE_CONNECTIONS
} from '@bymax-one/nest-database'
import { DatabasePoolMetrics } from '@bymax-one/nest-database/observability'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { startAdapterApp, stopApp } from './threat-harness'

import type { IDatabaseAdapterObserver } from '@bymax-one/nest-database'

/** The label names the library defines. */
const LABEL_NAMES = ['connection', 'engine', 'pool', 'state', 'outcome', 'event', 'read']

/** The bucket boundaries the acquisition histogram writes as the `le` label of its samples. */
const BUCKET_BOUNDS = [
  '0.001',
  '0.005',
  '0.01',
  '0.025',
  '0.05',
  '0.1',
  '0.25',
  '0.5',
  '1',
  '2.5',
  '5',
  '10',
  '+Inf'
]

/** The two pools of a connection. */
const POOLS = ['application', 'admin'] as const

/** A scraped sample: its metric and its labels. */
interface Sample {
  readonly metric: string
  readonly labels: Readonly<Record<string, string>>
}

/**
 * Parses the samples of a text exposition.
 *
 * @param text - What `registry.metrics()` returned.
 * @returns The samples, comment lines left out.
 */
function parseSamples(text: string): Sample[] {
  return text
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const open = line.indexOf('{')
      const metric = open === -1 ? line.slice(0, line.indexOf(' ')) : line.slice(0, open)
      const body = open === -1 ? '' : line.slice(open + 1, line.lastIndexOf('}'))
      const labels = Object.fromEntries(
        [...body.matchAll(/(\w+)="([^"]*)"/g)].map(([, name, value]) => [
          String(name),
          String(value)
        ])
      )
      return { metric, labels }
    })
}

describe('metric labels', () => {
  /** Eight connections, driven through every closed set, scraped once. */
  it('draws every label of a scrape from a closed set or from a registered connection name', async () => {
    // Arrange
    const observers: IDatabaseAdapterObserver[] = []
    const engines = [...DATABASE_ENGINES, 'fake'] as const
    const adapters = Array.from({ length: MAX_DATABASE_CONNECTIONS }, (_, index) =>
      createFakeAdapter({
        engine: engines[index % engines.length] ?? 'fake',
        onOpen: ({ observer }) => {
          observers.push(observer)
        }
      })
    )
    const app = await startAdapterApp(adapters, {}, [DatabasePoolMetrics])
    const registry = new Registry()
    app.moduleRef.get(DatabasePoolMetrics).registerMetrics(registry)
    const names = app.database.connectionNames()

    // Act
    for (const observer of observers) {
      for (const pool of POOLS) {
        for (const outcome of DATABASE_ACQUIRE_OUTCOMES) {
          observer.acquire({ pool, outcome, durationMs: 3 })
        }
        for (const event of DATABASE_POOL_EVENT_NAMES) {
          observer.event({ pool, event })
        }
      }
    }
    for (const connection of names) {
      for (const read of DATABASE_ADMIN_READ_NAMES) {
        for (const outcome of DATABASE_ADMIN_READ_OUTCOMES) {
          app.database.recordAdminRead({ connection, read, outcome, isCached: false })
        }
        app.database.recordAdminRead({ connection, read, outcome: 'ok', isCached: true })
      }
    }
    const samples = parseSamples(await registry.metrics())

    // Assert
    const closed: Readonly<Record<string, readonly string[]>> = {
      connection: names,
      engine: engines,
      pool: POOLS,
      state: ['in_use', 'idle'],
      outcome: [...DATABASE_ACQUIRE_OUTCOMES, ...DATABASE_ADMIN_READ_OUTCOMES],
      event: DATABASE_POOL_EVENT_NAMES,
      read: DATABASE_ADMIN_READ_NAMES,
      le: BUCKET_BOUNDS
    }
    const strayNames = samples.flatMap(({ labels }) =>
      Object.keys(labels).filter((name) => ![...LABEL_NAMES, 'le'].includes(name))
    )
    const strayValues = samples.flatMap(({ metric, labels }) =>
      Object.entries(labels)
        .filter(([name, value]) => !(closed[name] ?? []).includes(value))
        .map(([name, value]) => `${metric}{${name}="${value}"}`)
    )
    expect(names).toHaveLength(MAX_DATABASE_CONNECTIONS)
    expect(samples.length).toBeGreaterThan(500)
    expect(strayNames).toStrictEqual([])
    expect(strayValues).toStrictEqual([])
    expect(new Set(samples.flatMap(({ labels }) => labels.connection ?? []))).toStrictEqual(
      new Set(names)
    )
    expect(new Set(samples.flatMap(({ labels }) => Object.keys(labels)))).toStrictEqual(
      new Set([...LABEL_NAMES, 'le'])
    )
    await stopApp(app)
  })

  /** A name or an outcome outside its set is refused, so it can never reach a scrape. */
  it('refuses a read name or an outcome outside its set', async () => {
    // Arrange
    const app = await startAdapterApp([createFakeAdapter()], {}, [DatabasePoolMetrics])
    const registry = new Registry()
    app.moduleRef.get(DatabasePoolMetrics).registerMetrics(registry)
    const hostile = 'x"} 1\n#'

    // Act
    const attempts = [
      (): void => {
        app.database.recordAdminRead({
          connection: 'default',
          read: hostile as never,
          outcome: 'ok',
          isCached: false
        })
      },
      (): void => {
        app.database.recordAdminRead({
          connection: 'default',
          read: 'datasets',
          outcome: hostile as never,
          isCached: false
        })
      },
      (): void => {
        app.database.recordAdminRead({
          connection: hostile,
          read: 'datasets',
          outcome: 'ok',
          isCached: false
        })
      }
    ]
    const results = attempts.map((attempt) => {
      try {
        attempt()
        return 'recorded'
      } catch {
        return 'refused'
      }
    })
    const scrape = await registry.metrics()

    // Assert
    expect(results).toStrictEqual(['refused', 'refused', 'refused'])
    expect(scrape).not.toContain('x"')
    await stopApp(app)
  })
})
