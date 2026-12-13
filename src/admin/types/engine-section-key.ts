/**
 * The typed key of an engine-specific section.
 *
 * Layer: types. An adapter declares its sections in `describeCapabilities().sections` and exports a
 * key for each; the key carries, at the type level only, the shape of the section's data. At run
 * time a key is the section id and nothing more.
 */

/** A section id carrying, at the type level, the shape of the section's data. */
export type EngineSectionKey<T> = string & {
  /** Carries the shape of the section's data at the type level; it has no value at run time. */
  readonly __section?: T
}

/**
 * Builds a key. Used by adapters; an application uses the keys an adapter exports.
 *
 * @typeParam T - The shape of the section's data.
 * @param id - The section id, as the adapter declares it in its capabilities.
 * @returns The id itself, typed as a key.
 */
export function engineSectionKey<T>(id: string): EngineSectionKey<T> {
  return id
}
