/**
 * A TCP proxy a suite puts between an adapter and a server, to hold the adapter's bytes back and to
 * drop its sockets at a chosen moment.
 *
 * A statement the server answers in a millisecond cannot be interrupted from outside; holding the
 * client's bytes at the proxy makes "a connection dropped while a read or a ping is in flight"
 * deterministic, with the real server and the real driver on either side.
 */
import { createConnection, createServer } from 'node:net'

import type { Server, Socket } from 'node:net'

/** Where the proxy forwards to. */
export interface ProxyTarget {
  /** The server's host. */
  readonly host: string
  /** The server's port. */
  readonly port: number
}

/** A running proxy. */
export interface TcpProxy {
  /** The host to connect to instead of the server. */
  readonly host: string
  /** The port to connect to instead of the server. */
  readonly port: number
  /** Stops forwarding what clients send; the bytes are kept until {@link TcpProxy.release}. */
  hold(): void
  /** Forwards everything held, and everything that follows. */
  release(): void
  /** How many bytes clients have sent that the proxy is holding. */
  heldBytes(): number
  /** Destroys every socket between clients and the server. */
  drop(): void
  /** Stops listening and destroys every socket. */
  close(): Promise<void>
}

/** One client connection and its upstream. */
interface Pairing {
  /** The socket the adapter opened. */
  readonly client: Socket
  /** The socket to the server. */
  readonly upstream: Socket
}

/**
 * Starts a proxy on the loopback interface.
 *
 * @param target - The server to forward to.
 * @returns The running proxy.
 */
export async function startTcpProxy(target: ProxyTarget): Promise<TcpProxy> {
  const pairings: Pairing[] = []
  let isHolding = false
  let held: { readonly upstream: Socket; readonly chunk: Buffer }[] = []

  const forward = (upstream: Socket, chunk: Buffer): void => {
    if (isHolding) {
      held = [...held, { upstream, chunk }]
    } else {
      upstream.write(chunk)
    }
  }

  const server: Server = createServer((client) => {
    const upstream = createConnection({ host: target.host, port: target.port })
    pairings.push({ client, upstream })
    client.on('data', (chunk: Buffer) => {
      forward(upstream, chunk)
    })
    upstream.on('data', (chunk: Buffer) => client.write(chunk))
    // A socket error is how a dropped connection looks from the other side; the proxy absorbs it.
    client.on('error', () => upstream.destroy())
    upstream.on('error', () => client.destroy())
    client.on('close', () => upstream.destroy())
    upstream.on('close', () => client.destroy())
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (address === null || typeof address !== 'object') {
    throw new Error('The proxy has no numeric address')
  }
  return {
    host: '127.0.0.1',
    port: address.port,
    hold: (): void => {
      isHolding = true
    },
    release: (): void => {
      isHolding = false
      const entries = held
      held = []
      for (const { upstream, chunk } of entries) {
        upstream.write(chunk)
      }
    },
    heldBytes: (): number => held.reduce((total, entry) => total + entry.chunk.length, 0),
    drop: (): void => {
      for (const pairing of pairings) {
        pairing.client.destroy()
        pairing.upstream.destroy()
      }
    },
    close: async (): Promise<void> => {
      for (const pairing of pairings) {
        pairing.client.destroy()
        pairing.upstream.destroy()
      }
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve()
        })
      )
    }
  }
}
