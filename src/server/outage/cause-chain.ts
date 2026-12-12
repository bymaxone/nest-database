/**
 * The walk over an error and its `cause` links.
 *
 * Layer: outage. The outage rule asks its classifiers about every link, so the walk must be
 * bounded, must stop at a cycle, and must never throw whatever the error is: an error is data the
 * application or a driver built, including objects with a throwing getter and revoked Proxies.
 */

/** The most links the walk returns, the error itself included. */
export const MAX_CAUSE_CHAIN_LINKS = 8

/**
 * Tells whether a value can carry a `cause`.
 *
 * @param value - Any value.
 * @returns `true` for an object or a function; every other value ends a walk after itself.
 */
function isLinked(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
}

/**
 * Reads the `cause` of a value without ever throwing.
 *
 * @param value - An object or a function.
 * @returns The `cause`, or `undefined` when there is none or reading it threw.
 */
function readCause(value: object): unknown {
  try {
    return (value as { cause?: unknown }).cause
  } catch {
    return undefined
  }
}

/**
 * Lists an error and its `cause` links, outermost first.
 *
 * The walk returns at most {@link MAX_CAUSE_CHAIN_LINKS} values and stops before a value it has
 * already returned, so a cycle terminates. A `cause` that is `null` or `undefined` ends the walk; a
 * `cause` that cannot be read ends it at the last value read. The function never throws.
 *
 * @param error - Any value: the error as it was caught.
 * @returns The values to ask about, in order; never empty.
 */
export function walkCauseChain(error: unknown): readonly unknown[] {
  const links: unknown[] = []
  const visited = new Set<unknown>()
  let current: unknown = error
  while (links.length < MAX_CAUSE_CHAIN_LINKS && !visited.has(current)) {
    links.push(current)
    visited.add(current)
    if (!isLinked(current)) {
      break
    }
    const cause = readCause(current)
    if (cause === undefined || cause === null) {
      break
    }
    current = cause
  }
  return links
}
