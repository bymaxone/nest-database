/**
 * Helpers for the specs of the conformance cases.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package).
 */
import type { IDatabaseAdapter, IDatabaseAdminReader } from '@bymax-one/nest-database'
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
