/**
 * A scripted server and its connection pools, for the unit tests of the conformance kit.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package). It models
 * what the cases observe of a real server: sessions that exist while a connection is open, a pool
 * with a limit, a queue and an acquire timeout, a server that stops and starts again, and a log of
 * the operations run through the application handle. Every `flaws` switch makes one rule of the
 * contract false, so a case can be shown to fail on an adapter that breaks it.
 */
import { DATABASE_OUTAGE_REASONS } from '@bymax-one/nest-database'

import type {
  DatabaseCloseResult,
  DatabaseOutageReason,
  DatabasePoolFigures,
  DatabasePoolName,
  IDatabaseAdapterObserver
} from '@bymax-one/nest-database'

/** What a scripted driver error means: an outage reason, or a cancellation that is not one. */
export type SimulatedErrorKind = DatabaseOutageReason | 'cancelled'

/** The error the scripted driver raises; the adapter's classifier recognises it by class. */
export class SimulatedDriverError extends Error {
  /** What the error means. */
  readonly kind: SimulatedErrorKind

  /**
   * @param kind - What the error means.
   */
  constructor(kind: SimulatedErrorKind) {
    super(`simulated driver error: ${kind}`)
    this.kind = kind
  }
}

/**
 * Tells whether a value is one of the closed outage reasons.
 *
 * @param value - Any value.
 * @returns `true` for a member of `DATABASE_OUTAGE_REASONS`.
 */
export function isOutageKind(value: unknown): value is DatabaseOutageReason {
  return (DATABASE_OUTAGE_REASONS as readonly unknown[]).includes(value)
}

/** The switches that break one rule of the contract inside the server or its pools. */
export interface ServerFlaws {
  /** A pool opens connections beyond its limit. */
  isLimitIgnored: boolean
  /** Closing leaves the sessions on the server. */
  isCloseLeavingSessions: boolean
  /**
   * What happens to the error of an idle connection: it is reported to the observer (`reported`),
   * escapes as an uncaught exception instead (`escaping`), is reported and also escapes (`both`)
   * or is dropped (`silent`).
   */
  idleErrors: 'reported' | 'escaping' | 'both' | 'silent'
  /** The server never serves a connection again after it stopped once. */
  isRecoveryBroken: boolean
}

/** A flaw set with every rule intact. */
export const NO_SERVER_FLAWS: ServerFlaws = Object.freeze({
  isLimitIgnored: false,
  isCloseLeavingSessions: false,
  idleErrors: 'reported',
  isRecoveryBroken: false
})

/** One connection the server holds a session for. */
export interface SimulatedSession {
  /** The pool that opened it. */
  readonly pool: SimulatedPool
  /** Whether a caller holds it. */
  state: 'idle' | 'in_use'
  /** Whether the server stopped while it was open. */
  isBroken: boolean
}

/** One operation the server recorded. */
export interface SimulatedOperation {
  /** The identifier of the operation shape. */
  readonly id: string
  /** The text the source holds, `null` when it holds none. */
  readonly text: string | null
  /** Executions recorded. */
  calls: number
  /** Total time of the executions, in milliseconds. */
  totalTimeMs: number
}

/** One dataset of the store. */
export interface SimulatedDataset {
  /** The dataset's name. */
  readonly name: string
  /** Records in the dataset. */
  readonly records: number
}

/** Where a pool reports what happens in it. */
export interface PoolReporter {
  /** Receives the observer the adapter was opened with. */
  readonly observer: IDatabaseAdapterObserver
}

/** The text of a long operation the server always holds, longer than any small cap. */
export const LONG_OPERATION_TEXT = `select ${'column_name, '.repeat(10)}1 from long_dataset where id = $1`

/** How long the work of a ping or of a read takes on the scripted server, in milliseconds. */
export const WORK_MS = 2

/**
 * Waits on a real timer.
 *
 * @param delayMs - The delay in milliseconds.
 * @returns Resolves after the delay.
 */
export function pause(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs)
  })
}

/** A caller waiting for a connection. */
interface Waiter {
  resolve: (session: SimulatedSession) => void
  reject: (error: unknown) => void
  timer: NodeJS.Timeout
}

/** One pool of connections of one adapter. */
export class SimulatedPool {
  /** The sessions this pool holds, idle and in use. */
  readonly sessions: SimulatedSession[] = []
  private readonly waiters: Waiter[] = []
  private isClosing = false
  private drained: (() => void) | undefined

  /**
   * @param server - The server the pool connects to.
   * @param name - Which pool of the adapter this is.
   * @param limit - The most connections it may open.
   * @param reporter - Where it reports acquires and events.
   * @param isUnreachable - Whether the address has nothing listening.
   */
  constructor(
    readonly server: SimulatedServer,
    readonly name: DatabasePoolName,
    readonly limit: number,
    private readonly reporter: PoolReporter,
    private readonly isUnreachable: boolean
  ) {
    server.pools.add(this)
  }

  /** The figures of the pool at this moment. */
  get figures(): DatabasePoolFigures {
    const inUse = this.sessions.filter((session) => session.state === 'in_use').length
    return {
      limit: this.limit,
      open: this.sessions.length,
      inUse,
      idle: this.sessions.length - inUse,
      waiting: this.waiters.length
    }
  }

  /**
   * Checks a connection out, reporting the attempt to the observer.
   *
   * @param waitMs - How long the caller waits for a connection.
   * @returns The session now in use.
   * @throws SimulatedDriverError `pool_exhausted` after `waitMs`, `unreachable` when nothing
   *   listens.
   */
  async acquire(waitMs: number): Promise<SimulatedSession> {
    const started = performance.now()
    try {
      const session = await this.checkout(waitMs)
      this.reporter.observer.acquire({
        pool: this.name,
        durationMs: performance.now() - started,
        outcome: 'acquired'
      })
      return session
    } catch (error) {
      const isTimeout = error instanceof SimulatedDriverError && error.kind === 'pool_exhausted'
      this.reporter.observer.acquire({
        pool: this.name,
        durationMs: performance.now() - started,
        outcome: isTimeout ? 'timeout' : 'error'
      })
      throw error
    }
  }

  /**
   * Gives a connection back.
   *
   * @param session - A session this pool handed out.
   */
  release(session: SimulatedSession): void {
    if (session.state !== 'in_use') {
      return
    }
    if (session.isBroken || this.isClosing) {
      this.discard(session)
    } else {
      session.state = 'idle'
    }
    const waiter = this.waiters.shift()
    if (waiter !== undefined) {
      clearTimeout(waiter.timer)
      this.checkout(0).then(waiter.resolve, waiter.reject)
    }
    this.notifyDrained()
  }

  /** Marks every session broken and drops the idle ones, as a stopped server does. */
  onServerStop(): void {
    for (const session of [...this.sessions]) {
      session.isBroken = true
      if (session.state === 'idle') {
        this.discard(session)
        this.reportIdleError(new SimulatedDriverError('connection_lost'))
      }
    }
  }

  /**
   * Closes the pool: idle sessions at once, held ones when released or destroyed at the deadline.
   *
   * @param deadlineMs - How long to wait for held sessions.
   * @returns How the close ended.
   */
  async close(deadlineMs: number): Promise<DatabaseCloseResult> {
    this.isClosing = true
    for (const session of this.sessions.filter((candidate) => candidate.state === 'idle')) {
      this.discard(session)
    }
    if (this.sessions.length > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, deadlineMs)
        this.drained = (): void => {
          clearTimeout(timer)
          resolve()
        }
      })
    }
    const destroyed = this.sessions.length
    for (const session of [...this.sessions]) {
      this.discard(session)
    }
    return { isGraceful: destroyed === 0, destroyedConnections: destroyed }
  }

  private notifyDrained(): void {
    if (this.sessions.length === 0) {
      this.drained?.()
    }
  }

  private discard(session: SimulatedSession): void {
    this.sessions.splice(this.sessions.indexOf(session), 1)
    if (!this.server.flaws.isCloseLeavingSessions || !this.isClosing) {
      this.server.sessions.delete(session)
    }
    this.reporter.observer.event({ pool: this.name, event: 'connection_closed' })
  }

  private reportIdleError(error: SimulatedDriverError): void {
    const mode = this.server.flaws.idleErrors
    if (mode === 'reported' || mode === 'both') {
      this.reporter.observer.event({ pool: this.name, event: 'idle_error', error })
    }
    if (mode === 'escaping' || mode === 'both') {
      process.emit('uncaughtException', error, 'uncaughtException')
    }
  }

  private checkout(waitMs: number): Promise<SimulatedSession> {
    const idle = this.sessions.find((session) => session.state === 'idle')
    if (idle !== undefined) {
      idle.state = 'in_use'
      return Promise.resolve(idle)
    }
    if (this.sessions.length < this.limit || this.server.flaws.isLimitIgnored) {
      return this.openSession()
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(waiter), 1)
        reject(new SimulatedDriverError('pool_exhausted'))
      }, waitMs)
      const waiter: Waiter = { resolve, reject, timer }
      this.waiters.push(waiter)
    })
  }

  private async openSession(): Promise<SimulatedSession> {
    const session: SimulatedSession = { pool: this, state: 'in_use', isBroken: false }
    this.sessions.push(session)
    await pause(0)
    if (this.isUnreachable || !this.server.isServing) {
      this.sessions.splice(this.sessions.indexOf(session), 1)
      throw new SimulatedDriverError('unreachable')
    }
    this.server.sessions.add(session)
    this.reporter.observer.event({ pool: this.name, event: 'connection_opened' })
    return session
  }
}

/** The scripted server: its sessions, its datasets and its log of operations. */
export class SimulatedServer {
  /** Every session open on the server, whichever adapter opened it. */
  readonly sessions = new Set<SimulatedSession>()
  /** Every pool that connects to the server. */
  readonly pools = new Set<SimulatedPool>()
  /** The datasets of the store. */
  readonly datasets: SimulatedDataset[] = [
    { name: 'alpha', records: 120 },
    { name: 'beta', records: 40 }
  ]
  /** The operations the source recorded. */
  readonly operations = new Map<string, SimulatedOperation>([
    ['long', { id: 'long', text: LONG_OPERATION_TEXT, calls: 5, totalTimeMs: 20 }],
    ['unrecorded', { id: 'unrecorded', text: null, calls: 2, totalTimeMs: 4 }]
  ])
  /** When the source started counting. */
  statisticsSince = '2026-01-01T00:00:00.000Z'
  /** Whether the server accepts connections. */
  isRunning = true
  private hasStopped = false

  /**
   * @param flaws - The rules the server breaks.
   */
  constructor(readonly flaws: ServerFlaws = NO_SERVER_FLAWS) {}

  /** Whether a new connection would be accepted. */
  get isServing(): boolean {
    return this.isRunning && !(this.hasStopped && this.flaws.isRecoveryBroken)
  }

  /** Stops the server: every open connection breaks. */
  stop(): void {
    this.isRunning = false
    this.hasStopped = true
    for (const pool of this.pools) {
      pool.onServerStop()
    }
  }

  /** Starts the server again. */
  start(): void {
    this.isRunning = true
  }

  /**
   * Records one execution of an operation.
   *
   * @param text - The text of the operation as the source holds it.
   */
  record(text: string): void {
    const existing = this.operations.get(text)
    if (existing === undefined) {
      this.operations.set(text, {
        id: `op-${String(this.operations.size)}`,
        text,
        calls: 1,
        totalTimeMs: 1
      })
    } else {
      existing.calls += 1
      existing.totalTimeMs += 1
    }
  }
}
