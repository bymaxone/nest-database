/**
 * The exercise of the secrets test: every public method, through success and failure, with every
 * output kept for the scanner.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). The unit
 * run over the `pg` double and the end-to-end run against a real server share it, so the two
 * assert the same surface. A caller prepares the world (what the server answers, whether it is up)
 * and calls {@link exercisePublicSurface} once per phase; {@link OutputLog} keeps what every call
 * returned or threw, and scans it for sentinels afterwards.
 */
import { DatabaseException } from '@bymax-one/nest-database'

import { SENTINEL_PATTERN, findSentinels } from './sentinels'

import type { SentinelFinding } from './sentinels'
import type { DatabaseService, DatabaseCapabilities } from '@bymax-one/nest-database'
import type { DatabaseAdminService } from '@bymax-one/nest-database/admin'
import type { DatabaseHealthIndicator } from '@bymax-one/nest-database/observability'
import type { Registry } from '@prometheus-io/client'

/**
 * The keys `details` may carry, transcribed from §12.1 of the specification.
 *
 * Written out here and never read from the library, so the test fails when the library's own
 * allowlist grows without the specification.
 */
export const ALLOWED_DETAIL_KEYS: readonly string[] = Object.freeze([
  'connection',
  'engine',
  'reason',
  'option',
  'rule',
  'parameter',
  'limit',
  'maxLimit',
  'section',
  'expected',
  'received'
])

/** The two ways a call can end. */
export type CallEnd =
  | { readonly isRejected: false; readonly value: unknown }
  | { readonly isRejected: true; readonly error: unknown }

/** One output kept for the scanner. */
interface LoggedOutput {
  /** The method, the scenario and what kind of output this is. */
  readonly label: string
  /** The output. */
  readonly value: unknown
  /** Sentinels that do not apply to it. */
  readonly exempt: readonly string[]
}

/** A finding with the output it was found in. */
export interface LoggedFinding extends SentinelFinding {
  /** The label of the output. */
  readonly label: string
}

/** What a call may ask of {@link OutputLog.run}. */
export interface RunOptions {
  /**
   * Whether the output is the application's native handle, which carries the credentials by its
   * nature and is therefore recorded by type only.
   */
  readonly isTrusted?: boolean
  /**
   * Sentinels that do not apply to the output. A reader called directly answers before the core
   * applies the application's sensitive patterns (§10.5), so those patterns are not asked of it.
   */
  readonly exempt?: readonly string[]
}

/**
 * The record of a run: every output, the methods that were exercised and the keys of every
 * exception's `details`.
 */
export class OutputLog {
  /** The `Class.method` names a run has called. */
  readonly exercised = new Set<string>()
  /** The `method: status` pairs of the envelopes the run returned, so a run can prove it read. */
  readonly statuses = new Set<string>()
  /** The codes of the exceptions the library raised, so a run can prove a failure happened. */
  readonly codes = new Set<string>()
  /**
   * The driver errors the test handed to the library. One the library rethrows by identity is the
   * raw driver error of §13.1, which the application's own process is trusted with.
   */
  readonly injected = new Set<unknown>()
  /** Every output kept. */
  readonly #outputs: LoggedOutput[] = []
  /** The exceptions whose `details` held a key outside the allowlist. */
  readonly #detailViolations: string[] = []

  /**
   * Marks a method as exercised by a call the log did not make, such as a lifecycle hook that the
   * module's shutdown runs.
   *
   * @param method - The `Class.method` name.
   */
  markExercised(method: string): void {
    this.exercised.add(method)
  }

  /**
   * Keeps an output.
   *
   * @param label - What the output is.
   * @param value - The output.
   * @param exempt - Sentinels that do not apply to it.
   */
  keep(label: string, value: unknown, exempt: readonly string[] = []): void {
    this.#outputs.push({ label, value, exempt })
    if (value instanceof DatabaseException) {
      this.codes.add(value.code)
      this.#outputs.push(
        { label: `${label} (response)`, value: value.getResponse(), exempt },
        { label: `${label} (serialised)`, value: JSON.stringify(value.getResponse()), exempt }
      )
      for (const key of Object.keys(value.details ?? {})) {
        if (!ALLOWED_DETAIL_KEYS.includes(key)) {
          this.#detailViolations.push(`${label}: ${value.code} carries details.${key}`)
        }
      }
    }
  }

  /**
   * Runs a call, keeps what it returned or threw, and never rejects.
   *
   * @param method - The `Class.method` name the call exercises.
   * @param scenario - What the call does.
   * @param call - The call; it may be synchronous.
   * @param options - Whether the output is trusted with the credentials.
   * @returns How the call ended.
   */
  async run(
    method: string,
    scenario: string,
    call: () => unknown,
    options: RunOptions = {}
  ): Promise<CallEnd> {
    this.exercised.add(method)
    const label = `${method} ${scenario}`
    try {
      const value = await call()
      if (typeof value === 'object' && value !== null && 'status' in value) {
        this.statuses.add(`${method}: ${String(value.status)}`)
      }
      this.keep(
        `${label} (returned)`,
        options.isTrusted === true ? typeof value : value,
        options.exempt
      )
      return { isRejected: false, value }
    } catch (error) {
      this.keep(
        this.injected.has(error)
          ? `${label} (a raw driver error, by identity)`
          : `${label} (thrown)`,
        this.injected.has(error) ? 'raw driver error' : error
      )
      return { isRejected: true, error }
    }
  }

  /**
   * Scans every output kept.
   *
   * @param sentinels - The strings that must not occur.
   * @returns Every place a sentinel occurs; empty when the run is clean.
   */
  findings(sentinels: readonly string[]): readonly LoggedFinding[] {
    return this.#outputs.flatMap(({ label, value, exempt }) =>
      findSentinels(
        value,
        sentinels.filter((sentinel) => !exempt.includes(sentinel))
      ).map((finding) => ({ label, ...finding }))
    )
  }

  /**
   * Lists the exceptions whose `details` held a key the allowlist of §12.1 does not name.
   *
   * @returns One line per violation; empty when every exception is within the allowlist.
   */
  detailViolations(): readonly string[] {
    return [...this.#detailViolations]
  }

  /**
   * Counts the outputs kept.
   *
   * @returns The number of outputs, which a test uses to prove the run recorded something.
   */
  get size(): number {
    return this.#outputs.length
  }
}

/**
 * Removes the raw `error` from an event's data: the one field the application's own process is
 * trusted with (§13.1).
 *
 * @param data - The payload of an event.
 * @returns The payload without `error`.
 */
export function withoutRawError(data: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'error'))
}

/** The names of the public methods of a class, lifecycle hooks included. */
export function publicMethodsOf(type: { readonly prototype: object }, className: string): string[] {
  return Object.getOwnPropertyNames(type.prototype)
    .filter((name) => {
      const descriptor = Object.getOwnPropertyDescriptor(type.prototype, name)
      return name !== 'constructor' && typeof descriptor?.value === 'function'
    })
    .map((name) => `${className}.${name}`)
}

/** What the exercise needs to reach. */
export interface SecurityRig {
  /** The core service. */
  readonly database: DatabaseService
  /** The admin service. */
  readonly admin: DatabaseAdminService
  /** The readiness indicator. */
  readonly health: DatabaseHealthIndicator
  /** The registry the pool metrics filled. */
  readonly registry: Registry
  /** The registered connection names, the first being the default. */
  readonly connections: readonly string[]
  /** The section ids each connection's adapter declares. */
  readonly sections: ReadonlyMap<string, readonly string[]>
}

/** How one pass of the exercise reads. */
export interface Phase {
  /** What the pass is called in the labels. */
  readonly name: string
  /** Whether every admin read asks for a result read now, so a stored success cannot answer. */
  readonly isBypassingCache: boolean
}

/**
 * The outage error of a driver: its message names a host and a password, as a driver's does.
 *
 * @param message - The message.
 * @returns An error the PostgreSQL classifier takes for a refused connection.
 */
export function outageErrorWith(message: string): Error {
  return Object.assign(new Error(message), { code: 'ECONNREFUSED' })
}

/**
 * Calls the methods of the core service.
 *
 * @param rig - The services.
 * @param log - The record of the run.
 * @param phase - The pass.
 * @param leak - A message that names every secret, for the errors the calls are given.
 */
async function exerciseCore(
  rig: SecurityRig,
  log: OutputLog,
  phase: Phase,
  leak: string
): Promise<void> {
  const { database } = rig
  const at = (scenario: string): string => `${phase.name}: ${scenario}`
  const outage = outageErrorWith(leak)
  await log.run('DatabaseService.connectionNames', at('names'), () => database.connectionNames())
  await log.run('DatabaseService.hasConnection', at('known'), () =>
    database.hasConnection(rig.connections[0] ?? '')
  )
  await log.run('DatabaseService.hasConnection', at('unknown'), () =>
    database.hasConnection('missing')
  )
  for (const name of rig.connections) {
    await log.run('DatabaseService.engineOf', at(name), () => database.engineOf(name))
    await log.run('DatabaseService.handle', at(name), () => database.handle(name), {
      isTrusted: true
    })
    await log.run('DatabaseService.adapter', at(name), () => database.adapter(name), {
      isTrusted: true
    })
    await log.run('DatabaseService.ping', at(name), () => database.ping({ connection: name }))
    await log.run('DatabaseService.isHealthy', at(name), () =>
      database.isHealthy({ connection: name })
    )
    await log.run('DatabaseService.poolSnapshot', at(name), () => database.poolSnapshot(name))
    await log.run('DatabaseService.tallySnapshot', at(name), () => database.tallySnapshot(name))
    await log.run('DatabaseService.isUnavailableError', at(name), () =>
      database.isUnavailableError(outage, name)
    )
    await log.run('DatabaseService.toUnavailable', at(name), () =>
      database.toUnavailable(outage, name)
    )
    await log.run('DatabaseService.guard', at(`${name} an outage`), () =>
      database.guard(() => Promise.reject(outage), name)
    )
    await log.run('DatabaseService.guard', at(`${name} a success`), () =>
      database.guard(() => Promise.resolve('done'), name)
    )
    await log.run('DatabaseService.recordAdminRead', at(name), () => {
      database.recordAdminRead({
        connection: name,
        read: 'store_size',
        outcome: 'ok',
        isCached: false
      })
    })
  }
  await log.run('DatabaseService.engineOf', at('unknown'), () => database.engineOf('missing'))
  await log.run('DatabaseService.handle', at('unknown'), () => database.handle('missing'))
  await log.run('DatabaseService.adapter', at('unknown'), () => database.adapter('missing'))
  await log.run('DatabaseService.ping', at('unknown'), () =>
    database.ping({ connection: 'missing' })
  )
  await log.run('DatabaseService.ping', at('a bad argument'), () => database.ping({ timeoutMs: 1 }))
  await log.run('DatabaseService.poolSnapshot', at('unknown'), () =>
    database.poolSnapshot('missing')
  )
  await log.run('DatabaseService.tallySnapshot', at('unknown'), () =>
    database.tallySnapshot('missing')
  )
  await log.run('DatabaseService.translateOutage', at('an outage'), () =>
    database.translateOutage(outage)
  )
  await log.run('DatabaseService.translateOutage', at('not an outage'), () =>
    database.translateOutage(new Error(leak))
  )
  await log.run('DatabaseService.recordAdminRead', at('an observation outside its sets'), () => {
    database.recordAdminRead({
      connection: rig.connections[0] ?? '',
      read: leak as 'store_size',
      outcome: 'ok',
      isCached: false
    })
  })
  const observed: unknown[] = []
  await log.run('DatabaseService.observeAcquisitions', at('listen and stop'), () => {
    const stop = database.observeAcquisitions((observation) => {
      observed.push(observation)
    })
    stop()
    stop()
    return observed
  })
}

/**
 * Calls the adapter's own description of itself.
 *
 * @param rig - The services.
 * @param log - The record of the run.
 * @param phase - The pass.
 */
function exerciseAdapters(rig: SecurityRig, log: OutputLog, phase: Phase): Promise<void> {
  return rig.connections.reduce(async (previous, name) => {
    await previous
    const adapter = rig.database.adapter(name)
    await log.run('IDatabaseAdapter.describe', `${phase.name}: ${name}`, () => adapter.describe())
    await log.run('IDatabaseAdapter.describeCapabilities', `${phase.name}: ${name}`, () =>
      adapter.describeCapabilities()
    )
    await log.run('IDatabaseAdapter.poolSnapshot', `${phase.name}: ${name}`, () =>
      adapter.poolSnapshot()
    )
    await log.run('IDatabaseAdapter.classifyError', `${phase.name}: ${name}`, () =>
      adapter.classifyError(outageErrorWith('refused'))
    )
  }, Promise.resolve())
}

/**
 * Calls the members of an adapter's reader directly, as a consumer of the contract may.
 *
 * @param rig - The services.
 * @param log - The record of the run.
 * @param phase - The pass.
 */
async function exerciseReaders(rig: SecurityRig, log: OutputLog, phase: Phase): Promise<void> {
  for (const name of rig.connections) {
    const at = `${phase.name}: ${name}`
    const call = async (member: string, read: () => Promise<unknown>): Promise<void> => {
      await log.run(
        `IDatabaseAdminReader.${member}`,
        at,
        async () => {
          try {
            return await read()
          } catch (error) {
            // An outage the adapter does not translate itself is the core's to translate.
            throw rig.database.translateOutage(error) ?? error
          }
        },
        { exempt: [SENTINEL_PATTERN] }
      )
    }
    const context = (): { timeoutMs: number; signal: AbortSignal } => ({
      timeoutMs: 5000,
      signal: new AbortController().signal
    })
    await call('readStoreSize', () => rig.database.adapter(name).admin().readStoreSize(context()))
    await call('readDatasets', () =>
      rig.database
        .adapter(name)
        .admin()
        .readDatasets({ limit: 3, sortBy: 'total_bytes' }, context())
    )
    await call('readSessions', () =>
      rig.database.adapter(name).admin().readSessions({ clientAddressLimit: 3 }, context())
    )
    await call('readAdminAccess', () =>
      rig.database.adapter(name).admin().readAdminAccess(context())
    )
    await call('readSlowOperationSource', () =>
      rig.database.adapter(name).admin().readSlowOperationSource(context())
    )
    await call('readServerVersion', () =>
      rig.database.adapter(name).admin().readServerVersion(context())
    )
    await call('readSlowOperations', () =>
      rig.database
        .adapter(name)
        .admin()
        .readSlowOperations(
          { limit: 3, sortBy: 'total_time', minCalls: 1, textMaxLength: 100 },
          context()
        )
    )
    for (const id of rig.sections.get(name) ?? []) {
      await call('readSection', () =>
        rig.database.adapter(name).admin().readSection(id, { limit: 3 }, context())
      )
    }
  }
}

/**
 * Calls the methods of the admin service.
 *
 * @param rig - The services.
 * @param log - The record of the run.
 * @param phase - The pass.
 */
async function exerciseAdmin(rig: SecurityRig, log: OutputLog, phase: Phase): Promise<void> {
  const { admin } = rig
  const at = (scenario: string): string => `${phase.name}: ${scenario}`
  const common = { shouldBypassCache: phase.isBypassingCache }
  await log.run('DatabaseAdminService.listConnections', at('all'), () => admin.listConnections())
  await log.run('DatabaseAdminService.describeCapabilities', at('unknown'), () =>
    admin.describeCapabilities('missing')
  )
  await log.run('DatabaseAdminService.getPoolFigures', at('unknown'), () =>
    admin.getPoolFigures('missing')
  )
  await log.run('DatabaseAdminService.getStoreSize', at('a free-form property'), () =>
    admin.getStoreSize({ where: '1=1' } as never)
  )
  await log.run('DatabaseAdminService.listDatasets', at('above the limit'), () =>
    admin.listDatasets({ limit: 1_000_000 })
  )
  await log.run('DatabaseAdminService.getEngineSection', at('an unknown section'), () =>
    admin.getEngineSection(admin.resolveEngineSection(undefined, 'postgres.nope'))
  )
  await log.run('DatabaseAdminService.resolveEngineSection', at('a hostile id'), () =>
    admin.resolveEngineSection(undefined, "x'; DROP TABLE t; --")
  )
  for (const connection of rig.connections) {
    const params = { connection, ...common }
    const times = phase.isBypassingCache ? 1 : 2
    for (let pass = 0; pass < times; pass += 1) {
      const scenario = at(`${connection}, read ${String(pass + 1)}`)
      await log.run('DatabaseAdminService.describeCapabilities', scenario, () =>
        admin.describeCapabilities(connection)
      )
      await log.run('DatabaseAdminService.getPoolFigures', scenario, () =>
        admin.getPoolFigures(connection)
      )
      await log.run('DatabaseAdminService.getStoreSize', scenario, () => admin.getStoreSize(params))
      await log.run('DatabaseAdminService.listDatasets', scenario, () =>
        admin.listDatasets({ ...params, limit: 3, sortBy: 'total_bytes' })
      )
      await log.run('DatabaseAdminService.listSlowOperations', scenario, () =>
        admin.listSlowOperations({ ...params, limit: 5, sortBy: 'total_time' })
      )
      await log.run('DatabaseAdminService.getSessionsByState', scenario, () =>
        admin.getSessionsByState(params)
      )
      await log.run('DatabaseAdminService.describeConfig', scenario, () =>
        admin.describeConfig(params)
      )
      for (const id of rig.sections.get(connection) ?? []) {
        await log.run('DatabaseAdminService.resolveEngineSection', at(`${connection} ${id}`), () =>
          admin.resolveEngineSection(connection, id)
        )
        await log.run('DatabaseAdminService.getEngineSection', `${scenario} ${id}`, () =>
          admin.getEngineSection(admin.resolveEngineSection(connection, id), params)
        )
      }
    }
  }
}

/**
 * Calls the readiness indicator and scrapes the metrics.
 *
 * @param rig - The services.
 * @param log - The record of the run.
 * @param phase - The pass.
 */
async function exerciseObservability(
  rig: SecurityRig,
  log: OutputLog,
  phase: Phase
): Promise<void> {
  await log.run('DatabaseHealthIndicator.check', phase.name, () => rig.health.check())
  await log.run('DatabaseHealthIndicator.check', `${phase.name}: aborted`, () => {
    const controller = new AbortController()
    controller.abort(new Error('the caller gave up'))
    return rig.health.check(controller.signal)
  })
  log.keep(`scrape ${phase.name}`, await rig.registry.metrics())
  log.keep(`scrape (JSON) ${phase.name}`, await rig.registry.getMetricsAsJSON())
}

/**
 * Runs one pass of the exercise: every public method of the core service, the admin service, the
 * readiness indicator, the adapter's description and its reader, and one scrape of the metrics.
 *
 * @param rig - The services.
 * @param log - The record of the run.
 * @param phase - The pass.
 * @param leak - A message that names every secret, for the errors the calls are given.
 * @returns Resolves when the pass is done; a call that rejects is kept in the log, never thrown.
 */
export async function exercisePublicSurface(
  rig: SecurityRig,
  log: OutputLog,
  phase: Phase,
  leak: string
): Promise<void> {
  await exerciseCore(rig, log, phase, leak)
  await exerciseAdapters(rig, log, phase)
  await exerciseReaders(rig, log, phase)
  await exerciseAdmin(rig, log, phase)
  await exerciseObservability(rig, log, phase)
}

/**
 * Reads the capabilities' section ids of a connection.
 *
 * @param capabilities - The capabilities of its adapter.
 * @returns The ids.
 */
export function sectionIdsOf(capabilities: DatabaseCapabilities): readonly string[] {
  return capabilities.sections.map((section) => section.id)
}
