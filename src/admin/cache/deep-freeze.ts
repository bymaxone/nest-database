/**
 * The deep freeze of a cached result.
 *
 * Layer: utility. A result the admin cache holds is shared by every caller that reads it, so no
 * caller may change it: arrays and plain objects are frozen at every depth. The walk keeps its own
 * stack, so the depth of a value cannot exhaust the call stack, and a set of the objects already
 * seen, so a value that refers to itself ends the walk.
 */

/**
 * Tells whether a value is an array or a plain object, the only containers a result holds.
 *
 * @param value - Any value.
 * @returns `true` for an array, an object made by a literal and an object without a prototype.
 */
function isContainer(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  if (Array.isArray(value)) {
    return true
  }
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * Freezes a value and everything it holds.
 *
 * Primitives and objects that are neither arrays nor plain objects (a date, a typed array, a class
 * instance) are left as they are: a result is built from the first two only.
 *
 * @param value - The value to freeze.
 * @returns The same reference, frozen at every depth.
 */
export function deepFreeze<T>(value: T): Readonly<T> {
  const seen = new Set<object>()
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const current = pending.pop()
    if (isContainer(current) && !seen.has(current)) {
      seen.add(current)
      Object.freeze(current)
      const members: unknown[] = Object.values(current)
      pending.push(...members)
    }
  }
  return value
}
