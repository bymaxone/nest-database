/**
 * The identity of an admin read for the result cache.
 *
 * Layer: utility. The key is built from the parts of a read after validation and defaults, so two
 * calls that mean the same read give the same key and two that differ in any part give different
 * ones.
 */

/**
 * Builds the key of a read.
 *
 * The parts, in a fixed order per read, are the connection name, the read, the section id for a
 * section, and every parameter after validation and defaults. `signal` and `shouldBypassCache` are
 * never parts: they decide how a call is answered, not which read it is.
 *
 * @param parts - The parts of the read.
 * @returns A string that is equal for equal parts and different for any other. The serialisation
 *   quotes every string, so `['a', 'b']` and `['a,b']` do not collide.
 */
export function adminReadKey(parts: readonly (string | number | null)[]): string {
  return JSON.stringify(parts)
}
