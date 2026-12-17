/**
 * The three lifecycle operations over a registry: open every adapter, verify the connections at
 * boot, and close them in reverse order.
 *
 * Layer: connection. The module calls them at provider construction, at `OnModuleInit` and at
 * `OnApplicationShutdown`. Shutdown never rejects and never waits past the shutdown time limit
 * plus one fixed grace for the whole shutdown, whatever an adapter does.
 */
import type { DatabaseException } from '../errors/database.exception'
import type {
  DatabaseCloseResult,
  IDatabaseAdapter
} from '../interfaces/database-adapter.interface'
import type { ConnectionEntry, ConnectionRegistry } from './connection-registry'

/**
 * How long past the shutdown time limit an adapter's `close` is awaited, in milliseconds. The grace
 * is spent once for the whole shutdown, never once per connection.
 */
export const SHUTDOWN_GRACE_MS = 1000

/** The longest delay a timer takes, in milliseconds. */
const MAX_TIMER_DELAY_MS = 2_147_483_647

/** How one connection closed, as far as the core can tell. */
interface CloseReport {
  /** Whether the adapter reported a graceful close. */
  readonly isGraceful: boolean
  /** The connections it destroyed, or `null` when the count is unknown. */
  readonly destroyedConnections: number | null
}

/** What the core reports for a close that did not settle or answered something else. */
const UNKNOWN_CLOSE: CloseReport = Object.freeze({ isGraceful: false, destroyedConnections: null })

/** How a failed ping is turned into the exception the boot stops with. */
export interface BootVerification {
  /** Pings one connection by name; rejects when it cannot be reached. */
  readonly ping: (name: string) => Promise<void>
  /**
   * Turns the error of a failed ping into the exception that stops the boot.
   *
   * @returns The exception, or `null` to stop the boot with the original error unchanged.
   */
  readonly translate: (error: unknown, name: string) => DatabaseException | null
}

/**
 * Attributes an event to a connection.
 *
 * @param entry - The connection.
 * @returns The `connection` and `engine` keys every lifecycle event carries.
 */
function originOf(entry: ConnectionEntry): { connection: string; engine: string } {
  return { connection: entry.name, engine: entry.engine }
}

/**
 * Reads what an adapter's `close` resolved.
 *
 * @param result - The resolved value, or `undefined` when the wait ran out. Reading `null` or
 *   `undefined` throws, which the caller turns into the unknown report.
 * @returns The report; an answer that is not a close result is an unknown one.
 */
function readReport(result: unknown): CloseReport {
  const { isGraceful, destroyedConnections } = result as Partial<DatabaseCloseResult>
  if (typeof isGraceful !== 'boolean') {
    return UNKNOWN_CLOSE
  }
  return {
    isGraceful,
    destroyedConnections: typeof destroyedConnections === 'number' ? destroyedConnections : null
  }
}

/**
 * Closes one adapter and waits for it no longer than a limit.
 *
 * @param adapter - The adapter to close.
 * @param deadlineMs - What the adapter is given to close gracefully.
 * @param waitMs - The longest the core waits for the adapter to answer; with none left the adapter
 *   is given only what it has already answered.
 * @returns The report; a rejection, a throw, a malformed answer and a wait that ran out are all the
 *   unknown report. The timer is always cleared.
 */
async function closeAdapter(
  adapter: IDatabaseAdapter,
  deadlineMs: number,
  waitMs: number
): Promise<CloseReport> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expiry = new Promise<undefined>((resolve) => {
    // A wait longer than one timer can hold is spent in several, each re-armed with what is left.
    const wait = (remainingMs: number): void => {
      if (remainingMs <= 0) {
        resolve(undefined)
        return
      }
      const delayMs = Math.min(remainingMs, MAX_TIMER_DELAY_MS)
      timer = setTimeout(wait, delayMs, remainingMs - delayMs)
    }
    wait(waitMs)
  })
  try {
    return readReport(await Promise.race([adapter.close({ deadlineMs }), expiry]))
  } catch {
    return UNKNOWN_CLOSE
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Closes the given connections in reverse order within one deadline, and never rejects.
 *
 * @param registry - The registry; it ends `closed`.
 * @param entries - The connections to close, in declaration order.
 * @returns Resolves when every connection has been closed or given up on.
 */
async function closeInReverse(
  registry: ConnectionRegistry,
  entries: readonly ConnectionEntry[]
): Promise<void> {
  registry.setState('closing')
  const deadline = performance.now() + registry.shutdownTimeoutMs
  const hardLimit = deadline + SHUTDOWN_GRACE_MS
  for (const entry of [...entries].reverse()) {
    registry.hook.emit('closing', originOf(entry))
    const now = performance.now()
    const report = await closeAdapter(
      entry.adapter,
      Math.max(0, deadline - now),
      Math.max(0, hardLimit - now)
    )
    if (!report.isGraceful) {
      registry.hook.emit('shutdown_timeout', {
        ...originOf(entry),
        destroyedConnections: report.destroyedConnections
      })
    }
    registry.hook.emit('closed', originOf(entry))
  }
  registry.setState('closed')
}

/**
 * Opens every adapter, in declaration order.
 *
 * Each adapter is opened once with its connection name and its observer, and `pool_opened` is
 * emitted after it. When an adapter fails, the connections already opened are closed in reverse
 * order and the original error is rethrown by identity.
 *
 * @param registry - The registry; it ends `open`, or `closed` when an adapter failed.
 * @returns Resolves when every adapter is open.
 * @throws The error the failing adapter's `open` rejected with, unchanged.
 */
export async function openConnections(registry: ConnectionRegistry): Promise<void> {
  for (const [index, entry] of registry.entries.entries()) {
    try {
      await entry.adapter.open({ connectionName: entry.name, observer: entry.observer })
    } catch (error) {
      await registry.closeOnce(() => closeInReverse(registry, registry.entries.slice(0, index)))
      throw error
    }
    registry.hook.emit('pool_opened', originOf(entry))
  }
  registry.setState('open')
}

/**
 * Pings every connection that is not lazy, in declaration order.
 *
 * `ready` is emitted after each success. The first failure stops the boot: no later connection is
 * pinged, every connection is closed (the application does not start, so nothing else would close
 * them), and the error thrown is the translated exception when `translate` gives one, the original
 * error otherwise.
 *
 * @param registry - The registry, already open.
 * @param verification - How to ping a connection and how to translate a failure.
 * @returns Resolves when every eager connection answered.
 * @throws DatabaseException the translated exception; or the original error, by identity.
 */
export async function verifyConnectionsAtBoot(
  registry: ConnectionRegistry,
  verification: BootVerification
): Promise<void> {
  for (const entry of registry.entries) {
    if (entry.isLazy) {
      continue
    }
    try {
      await verification.ping(entry.name)
    } catch (error) {
      const failure = translated(verification, error, entry.name) ?? error
      await closeConnections(registry)
      throw failure
    }
    registry.hook.emit('ready', originOf(entry))
  }
}

/**
 * Translates a failed ping; a translator that throws is treated as one that has no answer.
 *
 * @param verification - The boot verification.
 * @param error - What the ping rejected with.
 * @param name - The connection.
 * @returns The exception, or `null` when there is none.
 */
function translated(
  verification: BootVerification,
  error: unknown,
  name: string
): DatabaseException | null {
  try {
    return verification.translate(error, name)
  } catch {
    return null
  }
}

/**
 * Closes every connection in reverse declaration order.
 *
 * One deadline, `shutdownTimeoutMs` from now, is shared by all connections: each close is given
 * what remains of it, and each is awaited no longer than the deadline plus one grace for the whole
 * shutdown. `closing` is emitted before and `closed` after each connection; `shutdown_timeout` is
 * emitted for one that was not graceful, with the destroyed count, or `null` when the adapter
 * rejected, never answered or answered something else. The call never rejects, and a second call
 * returns the first call's promise.
 *
 * @param registry - The registry; it ends `closed`.
 * @returns Resolves once every connection is closed or given up on.
 */
export function closeConnections(registry: ConnectionRegistry): Promise<void> {
  return registry.closeOnce(() => closeInReverse(registry, registry.entries))
}
