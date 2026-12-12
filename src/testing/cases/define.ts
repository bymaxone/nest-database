/**
 * Builders of the registry entries: a frozen case and a frozen group of cases.
 *
 * Layer: test support, internal to the kit. A case is a public identifier once published, so the
 * objects are frozen: no consumer can rename a case or replace its `run` at run time.
 */
import type { AdapterConformanceCase, AdapterConformanceHarness } from '../conformance-types'

/**
 * Builds one frozen case.
 *
 * @param id - The stable id, `<group>.<kebab-name>`.
 * @param title - What the case asserts, as a sentence.
 * @param run - The assertion; it throws through `node:assert` when the contract does not hold.
 * @returns The case.
 */
export function defineCase(
  id: string,
  title: string,
  run: (harness: AdapterConformanceHarness) => Promise<void>
): AdapterConformanceCase {
  return Object.freeze({ id, title, run })
}

/**
 * Freezes the cases of one group, in the order given.
 *
 * @param cases - The cases of the group.
 * @returns The frozen array.
 */
export function defineGroup(
  cases: readonly AdapterConformanceCase[]
): readonly AdapterConformanceCase[] {
  return Object.freeze([...cases])
}
