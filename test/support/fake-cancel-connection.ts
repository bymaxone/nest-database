/**
 * A stand-in for the driver's connection class, for the specs of the protocol-level cancel.
 *
 * Layer: test support (never part of the package). {@link createCancelFixture} builds a class that
 * records what the cancel does with it, and a client that carries it the way the driver's client
 * does: a `connection` member, a process id, a secret key, a host and a port.
 */
import { EventEmitter } from 'node:events'

import { asPoolClient } from './casts'

import type { PoolClient } from 'pg'

/** One call the cancel made on a connection it built. */
export interface RecordedCall {
  readonly method: 'connect' | 'cancel' | 'requestSsl'
  readonly args: readonly unknown[]
}

/** What the cancel did, and the client that leads to it. */
export interface CancelFixture {
  /** Every connection the cancel built, in order. */
  readonly connections: FakeConnection[]
  /** The client, as the driver's client carries what the cancel reads. */
  readonly client: PoolClient
}

/** How the fake connection behaves when it is asked to cancel. */
export interface CancelBehavior {
  /** When true the fake closes at once after the cancel, as a server does. Default: true. */
  readonly isClosedByServer?: boolean
  /** When true the fake never connects, as a server that does not answer. Default: false. */
  readonly isConnectHung?: boolean
  /** When set, `connect` throws this. */
  readonly connectError?: Error
}

/** A connection that records its calls. */
export class FakeConnection extends EventEmitter {
  readonly calls: RecordedCall[] = []
  readonly stream = { isDestroyed: false, destroy: (): void => undefined }
  readonly config: unknown
  #behavior: CancelBehavior

  constructor(behavior: CancelBehavior, config?: unknown) {
    super()
    this.config = config
    this.#behavior = behavior
    this.stream.destroy = (): void => {
      this.stream.isDestroyed = true
    }
  }

  connect(...args: unknown[]): void {
    this.calls.push({ method: 'connect', args })
    if (this.#behavior.connectError !== undefined) {
      throw this.#behavior.connectError
    }
    if (this.#behavior.isConnectHung !== true) {
      queueMicrotask(() => this.emit('connect'))
    }
  }

  requestSsl(): void {
    this.calls.push({ method: 'requestSsl', args: [] })
    queueMicrotask(() => this.emit('sslconnect'))
  }

  cancel(...args: unknown[]): void {
    this.calls.push({ method: 'cancel', args })
    if (this.#behavior.isClosedByServer !== false) {
      queueMicrotask(() => this.emit('end'))
    }
  }
}

/**
 * Builds a client that carries a fake connection class.
 *
 * @param behavior - How the fake connections behave.
 * @param members - The client members to set over the defaults (`processID`, `secretKey`, `host`, `port`).
 * @returns The connections the cancel will build, and the client.
 */
export function createCancelFixture(
  behavior: CancelBehavior = {},
  members: Readonly<Record<string, unknown>> = {}
): CancelFixture {
  const connections: FakeConnection[] = []
  class Recording extends FakeConnection {
    constructor(config: unknown) {
      super(behavior, config)
      connections.push(this)
    }
  }
  const client = asPoolClient({
    connection: new Recording(undefined),
    processID: 4242,
    secretKey: 99,
    host: 'db.example.test',
    port: 5432,
    ...members
  })
  connections.length = 0
  return { connections, client }
}
