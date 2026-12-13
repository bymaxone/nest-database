/**
 * A poll with a deadline, for a condition that becomes true on its own: a server session that ends
 * after its client closed the socket, a statement that has reached the server.
 *
 * A poll is not a sleep: it returns as soon as the condition holds and fails with the description
 * of what it waited for when the deadline passes.
 */

/** How often the condition is checked, in milliseconds. */
const DEFAULT_INTERVAL_MS = 50

/** How long the condition may stay false, in milliseconds. */
const DEFAULT_TIMEOUT_MS = 10_000

/**
 * Checks a condition until it holds or the deadline passes.
 *
 * @param description - What is awaited, for the failure message.
 * @param condition - Returns `true` once the awaited state holds.
 * @param timeoutMs - The deadline, from now.
 * @returns Resolves once the condition holds.
 */
export async function pollUntil(
  description: string,
  condition: () => Promise<boolean> | boolean,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await condition())) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out after ${String(timeoutMs)} ms waiting for ${description}`)
    }
    await new Promise<void>((resolve) => setTimeout(resolve, DEFAULT_INTERVAL_MS))
  }
}
