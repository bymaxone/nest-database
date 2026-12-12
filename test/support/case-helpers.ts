/**
 * Helpers for the specs of the conformance cases.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package).
 */
import { createScriptedHarness } from './scripted-harness'

import type { AdapterKind, ScriptedHarness, ScriptedOptions } from './scripted-harness'
import type {
  AdminReadOutcome,
  DatabaseCloseResult,
  IDatabaseAdapter,
  IDatabaseAdminReader
} from '@bymax-one/nest-database'
import type {
  AdapterConformanceCase,
  AdapterConformanceHarness
} from '@bymax-one/nest-database/testing'

/** The capabilities of an engine that answers no common read. */
export const NO_COMMON_READS = {
  commonReads: {
    store_size: false,
    datasets: false,
    sessions: false,
    slow_operations: false,
    admin_access: false
  }
} as const

/**
 * Finds a case of a group by its id.
 *
 * @param cases - A group of cases.
 * @param id - The id to find.
 * @returns The case.
 * @throws Error when the group holds no such case.
 */
export function findCase(
  cases: readonly AdapterConformanceCase[],
  id: string
): AdapterConformanceCase {
  const found = cases.find((candidate) => candidate.id === id)
  if (found === undefined) {
    throw new Error(`no case ${id}`)
  }
  return found
}

/**
 * Runs a case and returns what it rejected with, or `undefined` when it resolved.
 *
 * @param conformanceCase - The case.
 * @param harness - The harness to run it on.
 * @returns The rejection reason, if any.
 */
export async function failureOf(
  conformanceCase: AdapterConformanceCase,
  harness: AdapterConformanceHarness
): Promise<unknown> {
  try {
    await conformanceCase.run(harness)
  } catch (error) {
    return error
  }
  return undefined
}

/**
 * Runs one case of a group on a scripted harness and checks what every case must leave behind:
 * no session on the server, a server that is running, and every adapter it built closed or never
 * opened, with `close` called on each.
 *
 * @param cases - A group of cases.
 * @param id - The id of the case.
 * @param options - The defects and the capabilities of the scripted harness.
 * @param wrap - Replaces members of the harness, each given the real harness it wraps.
 * @returns What the case rejected with, or `undefined` when it resolved.
 */
export async function runCase(
  cases: readonly AdapterConformanceCase[],
  id: string,
  options: ScriptedOptions = {},
  wrap: (real: ScriptedHarness) => Partial<AdapterConformanceHarness> = () => ({})
): Promise<unknown> {
  const adapters: IDatabaseAdapter[] = []
  const closed = new Set<IDatabaseAdapter>()
  const harness = createScriptedHarness({
    ...options,
    patch: (base, kind) => {
      adapters.push(base)
      const patched = options.patch?.(base, kind) ?? {}
      return {
        ...patched,
        close: (closeOptions): Promise<DatabaseCloseResult> => {
          closed.add(base)
          return patched.close === undefined
            ? base.close(closeOptions)
            : patched.close(closeOptions)
        }
      }
    }
  })
  const failure = await failureOf(findCase(cases, id), { ...harness, ...wrap(harness) })
  expect(harness.server.isRunning).toBe(true)
  expect(harness.server.sessions.size).toBe(0)
  for (const adapter of adapters) {
    expect(['closed', 'not_open']).toContain(refusalOf(adapter))
  }
  expect(adapters.filter((adapter) => !closed.has(adapter))).toEqual([])
  return failure
}

/**
 * Tells why `handle()` of an adapter refuses.
 *
 * @param adapter - An adapter.
 * @returns The `details.reason` of the refusal, or `undefined` when `handle()` did not refuse.
 */
function refusalOf(adapter: IDatabaseAdapter): unknown {
  try {
    adapter.handle()
  } catch (error) {
    return (error as { details?: { reason?: unknown } }).details?.reason
  }
  return undefined
}

/**
 * Builds a patch that replaces members of the admin reader of the adapters of one kind.
 *
 * @param kinds - The kinds of adapter the replacement applies to.
 * @param reader - The members to replace; each receives the real reader it replaces.
 * @returns A patch for `createScriptedHarness`.
 */
export function readerPatchFor(
  kinds: readonly AdapterKind[],
  reader: (real: IDatabaseAdminReader) => Partial<IDatabaseAdminReader>
): (base: IDatabaseAdapter, kind: AdapterKind) => Partial<IDatabaseAdapter> {
  return (base, kind) =>
    kinds.includes(kind) ? { admin: () => ({ ...base.admin(), ...reader(base.admin()) }) } : {}
}

/**
 * Builds a patch that replaces members of the admin reader of every adapter.
 *
 * @param reader - The members to replace.
 * @returns A patch for `createScriptedHarness`.
 */
export function readerPatch(
  reader: Partial<IDatabaseAdminReader>
): (base: IDatabaseAdapter) => Partial<IDatabaseAdapter> {
  return (base) => ({ admin: () => ({ ...base.admin(), ...reader }) })
}

/**
 * Changes the data of an `ok` outcome and leaves any other outcome as it is.
 *
 * @param outcome - What a read resolves.
 * @param change - Builds the data a flawed adapter returns from the data a conformant one does.
 * @returns The outcome with the changed data.
 */
export async function mapOutcome<T>(
  outcome: Promise<AdminReadOutcome<T>>,
  change: (data: T) => T
): Promise<AdminReadOutcome<T>> {
  const resolved = await outcome
  return resolved.status === 'ok' ? { status: 'ok', data: change(resolved.data) } : resolved
}

/**
 * Replaces members of the admin reader of one adapter.
 *
 * @param adapter - The adapter to wrap.
 * @param reader - The members to replace.
 * @returns A copy of the adapter whose reader has those members.
 */
export function withReader(
  adapter: IDatabaseAdapter,
  reader: Partial<IDatabaseAdminReader>
): IDatabaseAdapter {
  return { ...adapter, admin: () => ({ ...adapter.admin(), ...reader }) }
}

/**
 * Builds a patch that makes one reader method resolve a value a test chooses, whatever it is
 * asked.
 *
 * @param kinds - The kinds of adapter the replacement applies to.
 * @param method - The reader method to replace.
 * @param value - What the method resolves.
 * @returns A patch for `createScriptedHarness`.
 */
export function resolvingPatch(
  kinds: readonly AdapterKind[],
  method: keyof IDatabaseAdminReader,
  value: unknown
): (base: IDatabaseAdapter, kind: AdapterKind) => Partial<IDatabaseAdapter> {
  return readerPatchFor(kinds, () => ({ [method]: (): Promise<unknown> => Promise.resolve(value) }))
}

/**
 * Builds a patch under which the adapter built at one position closes its server side and then
 * rejects, as a non-conformant `close` does.
 *
 * @param position - The zero-based position, in build order, of the adapter whose `close` rejects.
 * @returns A patch for `createScriptedHarness`; use one patch for one run.
 */
export function rejectingCloseAt(
  position: number
): (base: IDatabaseAdapter) => Partial<IDatabaseAdapter> {
  let built = 0
  return (base) => {
    const isRejecting = built === position
    built += 1
    return isRejecting
      ? {
          close: async (options): Promise<DatabaseCloseResult> => {
            await base.close(options)
            throw new Error('broken close')
          }
        }
      : {}
  }
}
