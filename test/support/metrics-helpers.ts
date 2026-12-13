/**
 * Helpers shared by the specs of the pool metrics.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). The core
 * is registered through its own module and the package specifier, as an application does, on two
 * fake connections whose pool figures and observers a test scripts.
 */
import { Test } from '@nestjs/testing'
import { Registry } from '@prometheus-io/client'

import { BymaxDatabaseModule, DatabaseService } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { DatabasePoolMetrics } from '../../src/observability/database-pool-metrics'

import type {
  DatabasePoolName,
  DatabasePoolSnapshot,
  IDatabaseAdapterObserver
} from '@bymax-one/nest-database'
import type { TestingModule } from '@nestjs/testing'

/** One rendered sample: a metric name, its labels and its value. */
export interface Sample {
  readonly name: string
  readonly labels: Readonly<Record<string, string>>
  readonly value: number
}

/** The pool figures a test scripts for one connection. */
export type Figures = Pick<DatabasePoolSnapshot, 'application' | 'admin'>

/** The contributor with the module it lives in, the registry it fills and the scripted fakes. */
export interface Rig {
  readonly moduleRef: TestingModule
  readonly database: DatabaseService
  readonly contributor: DatabasePoolMetrics
  readonly registry: Registry
  readonly observers: ReadonlyMap<string, IDatabaseAdapterObserver>
  readonly figures: Map<string, Figures>
}

/** The names and engines of the two connections every test registers. */
export const CONNECTIONS = [
  { name: 'default', engine: 'fake' },
  { name: 'replica', engine: 'replica_engine' }
] as const

/** The upper bounds of the acquisition histogram, in seconds. */
export const BUCKETS = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]

/** The pools of a connection. */
export const POOLS: readonly DatabasePoolName[] = ['application', 'admin']

/** The modules a test compiled, closed after it. */
const compiled: TestingModule[] = []

/**
 * Closes every module a test compiled.
 *
 * @returns Resolves when every module is closed.
 */
export async function closeCompiled(): Promise<void> {
  await Promise.all(compiled.splice(0).map((moduleRef) => moduleRef.close()))
}

/**
 * Builds the pool figures of one connection.
 *
 * @param application - The application pool's in-use count and waiting count.
 * @returns Figures with an idle count of two and a limit of ten, for both pools.
 */
export function figuresOf(application: { inUse: number; waiting: number | null }): Figures {
  return {
    application: { limit: 10, open: application.inUse + 2, idle: 2, ...application },
    admin: { limit: 2, open: 1, inUse: 1, idle: 0, waiting: 0 }
  }
}

/**
 * Compiles the core on two fake connections and a contributor over them.
 *
 * The `replica` connection reports no queue length on its application pool.
 *
 * @param connections - The names and engines to register. Default: the two of the specs.
 * @returns The rig; the contributor has not registered anything yet.
 */
export async function compile(
  connections: readonly { readonly name: string; readonly engine: string }[] = CONNECTIONS
): Promise<Rig> {
  const observers = new Map<string, IDatabaseAdapterObserver>()
  const figures = new Map<string, Figures>([
    ['default', figuresOf({ inUse: 3, waiting: 1 })],
    ['replica', figuresOf({ inUse: 0, waiting: null })]
  ])
  const adapter = (name: string, engine: string): ReturnType<typeof createFakeAdapter> =>
    createFakeAdapter({
      engine,
      onOpen: (context) => {
        observers.set(name, context.observer)
      },
      poolFigures: () => figures.get(name) ?? figuresOf({ inUse: 0, waiting: 0 })
    })
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxDatabaseModule.forRoot({
        connections: connections.map(({ name, engine }) => ({
          name,
          adapter: adapter(name, engine)
        }))
      })
    ],
    providers: [DatabasePoolMetrics]
  }).compile()
  compiled.push(moduleRef)
  return {
    moduleRef,
    database: moduleRef.get(DatabaseService),
    contributor: moduleRef.get(DatabasePoolMetrics),
    registry: new Registry(),
    observers,
    figures
  }
}

/**
 * Renders a registry and parses its samples.
 *
 * @param registry - The registry to render.
 * @returns Every sample line, comments excluded.
 */
export async function scrape(registry: Registry): Promise<Sample[]> {
  const text = await registry.metrics()
  return text
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const match = /^([a-z_]+)\{(.*)\} (\S+)$/.exec(line)
      if (match === null) {
        throw new Error(`unparsable sample line: ${line}`)
      }
      const labels = Object.fromEntries(
        [...(match[2] ?? '').matchAll(/([a-z_]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])
      ) as Record<string, string>
      return { name: match[1] ?? '', labels, value: Number(match[3]) }
    })
}

/**
 * Finds the samples of one metric.
 *
 * @param samples - The parsed samples.
 * @param name - The metric name.
 * @returns The samples whose name is `name`.
 */
export function named(samples: readonly Sample[], name: string): Sample[] {
  return samples.filter((sample) => sample.name === name)
}

/**
 * Reads the one sample of a metric that matches the given labels.
 *
 * @param samples - The parsed samples.
 * @param name - The metric name.
 * @param labels - The labels the sample must carry.
 * @returns Its value; the test fails when there is not exactly one such sample.
 */
export function valueOf(
  samples: readonly Sample[],
  name: string,
  labels: Readonly<Record<string, string>>
): number {
  const found = named(samples, name).filter((sample) =>
    Object.entries(labels).every(([key, value]) => sample.labels[key] === value)
  )
  expect(found).toHaveLength(1)
  return found[0]?.value ?? Number.NaN
}
