/**
 * The protocol-level cancel of a statement a caller stopped waiting for.
 *
 * Layer: driver integration. Destroying a connection's socket does not stop the statement it was
 * running: the server finishes it and only then notices the closed socket. The PostgreSQL protocol
 * has a request for this, the cancel request, which the driver sends from a second connection with
 * the first one's process id and secret key; the driver exposes it only inside its own query
 * cancellation, so this module reproduces what that code does with the driver's own connection
 * class, taken from the client itself, so no driver is imported and none is selected by name.
 *
 * The cancel request is the protocol's own message, not a statement: no SQL is sent, nothing is
 * read from the server and nothing is written to it. It is best effort and never throws: the
 * connection is destroyed afterwards whether or not the cancel reached the server. `pg` is
 * imported as a type only.
 */
import type { PoolClient } from 'pg'

/** How long the cancel connection may live, in milliseconds: it is closed by the server at once. */
export const CANCEL_SETTLE_MS = 2000

/** What the cancel needs from a client: the driver's connection class and where to reach the server. */
interface CancelTarget {
  readonly Connection: new (config: object) => object
  readonly processID: number
  readonly secretKey: unknown
  readonly host: unknown
  readonly port: number
  readonly ssl: unknown
  readonly sslNegotiation: unknown
}

/** The members of the driver's connection that the cancel uses. */
interface CancelConnection {
  on(event: string, listener: () => void): unknown
  connect(portOrPath: number | string, host?: unknown): void
  cancel(processID: number, secretKey: unknown): void
  requestSsl(): void
}

/** A stream the cancel may destroy. */
interface Destroyable {
  destroy(): void
}

/**
 * Tells whether a value is a class the cancel may construct a connection from.
 *
 * @param value - The value to test.
 * @returns `true` for a function.
 */
function isConnectionClass(value: unknown): value is CancelTarget['Connection'] {
  return typeof value === 'function'
}

/**
 * Tells whether a value has the four members of the driver's connection the cancel calls.
 *
 * @param value - The value to test.
 * @returns `true` when `on`, `connect`, `cancel` and `requestSsl` are functions.
 */
function isCancelConnection(value: object): value is CancelConnection {
  return (
    typeof Reflect.get(value, 'on') === 'function' &&
    typeof Reflect.get(value, 'connect') === 'function' &&
    typeof Reflect.get(value, 'cancel') === 'function' &&
    typeof Reflect.get(value, 'requestSsl') === 'function'
  )
}

/**
 * Tells whether a value can be destroyed.
 *
 * @param value - The value to test.
 * @returns `true` when `destroy` is a function.
 */
function isDestroyable(value: unknown): value is Destroyable {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'destroy') === 'function'
  )
}

/**
 * Reads what a cancel needs from a client, or nothing when the client does not carry it.
 *
 * The members are read with `Reflect.get`, because the driver's typings do not declare them, and
 * each is narrowed before use.
 *
 * @param client - The connection that runs the statement.
 * @returns The target, or `null` for a client with no driver connection (a double, another driver).
 */
function targetOf(client: PoolClient): CancelTarget | null {
  const connection: object = Reflect.get(client, 'connection')
  // A client with no driver connection throws here; the caller absorbs it.
  const Connection: unknown = Reflect.get(connection, 'constructor')
  const processID: unknown = Reflect.get(client, 'processID')
  const port: unknown = Reflect.get(client, 'port')
  if (!isConnectionClass(Connection) || typeof processID !== 'number' || typeof port !== 'number') {
    return null
  }
  return {
    Connection,
    processID,
    secretKey: Reflect.get(client, 'secretKey'),
    host: Reflect.get(client, 'host'),
    port,
    ssl: Reflect.get(client, 'ssl'),
    sslNegotiation: Reflect.get(client, 'sslNegotiation')
  }
}

/**
 * Opens the cancel connection and sends the request once it is connected.
 *
 * @param target - What the cancel needs.
 * @param onNotSent - Called once when the cancel connection fails or closes before the request was
 * written.
 * @returns `false` when the connection does not have the members the cancel calls, else `true`.
 * @throws Whatever the driver throws while connecting; the caller absorbs it.
 */
function send(target: CancelTarget, onNotSent: (() => void) | undefined): boolean {
  const isSecure = Boolean(target.ssl)
  const connection = new target.Connection(
    isSecure ? { ssl: target.ssl, sslNegotiation: target.sslNegotiation } : {}
  )
  if (!isCancelConnection(connection)) {
    return false
  }
  let isSettled = false
  const reportNotSent = (): void => {
    if (!isSettled) {
      isSettled = true
      onNotSent?.()
    }
  }
  connection.on('error', reportNotSent)
  const sendCancel = (): void => {
    connection.cancel(target.processID, target.secretKey)
    isSettled = true
  }
  if (isSecure) {
    // The driver's own order: the cancel goes out only once the connection is upgraded to TLS.
    connection.on('sslconnect', sendCancel)
    connection.on('connect', (): void => {
      if (target.sslNegotiation !== 'direct') {
        connection.requestSsl()
      }
    })
  } else {
    connection.on('connect', sendCancel)
  }
  if (typeof target.host === 'string' && target.host.startsWith('/')) {
    connection.connect(`${target.host}/.s.PGSQL.${String(target.port)}`)
  } else {
    connection.connect(target.port, target.host)
  }
  // Armed once the connect did not throw: a throw is the caller's outcome, and nothing may report again.
  const settle = setTimeout(() => {
    reportNotSent()
    const stream: unknown = Reflect.get(connection, 'stream')
    if (isDestroyable(stream)) {
      stream.destroy()
    }
  }, CANCEL_SETTLE_MS)
  settle.unref()
  connection.on('end', (): void => {
    clearTimeout(settle)
    reportNotSent()
  })
  return true
}

/** What became of a cancel: it was started, the client cannot send one, or sending it threw. */
export type CancelOutcome = 'sent' | 'unsupported' | 'failed'

/**
 * Asks the server to stop the statement a connection is running.
 *
 * Call it before destroying the connection. It returns at once, never throws and leaves nothing
 * open past {@link CANCEL_SETTLE_MS}. `'sent'` means the request was started, not that the server
 * received it: a connection that then fails or closes before the request was written is reported
 * through `onNotSent`, once, when it happens.
 *
 * @param client - The connection whose statement should stop.
 * @param onNotSent - Called when a started cancel never wrote its request; it must not throw.
 * @returns `'sent'`, `'unsupported'` for a client with no driver connection class to send it
 * from, or `'failed'` when sending threw.
 */
export function cancelOnServer(client: PoolClient, onNotSent?: () => void): CancelOutcome {
  try {
    const target = targetOf(client)
    if (target === null) {
      return 'unsupported'
    }
    return send(target, onNotSent) ? 'sent' : 'unsupported'
  } catch {
    // The connection is destroyed next either way; a cancel that could not be sent changes nothing.
    return 'failed'
  }
}
