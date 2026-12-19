/**
 * The protocol-level cancel over TLS, proved against the driver's own connection class.
 *
 * A small TLS endpoint speaks the part of the PostgreSQL protocol a cancel needs: it answers the
 * SSL request with `S`, upgrades the socket and reads the cancel request that follows. No
 * database is involved: the point is that the cancel reaches a TLS-only endpoint, upgraded, with
 * the client's own process id and secret key.
 */
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:net'
import { TLSSocket } from 'node:tls'

import { Client } from 'pg'

import { cancelOnServer } from '../../../src/postgres/server-cancel'
import { asPoolClient } from '../../support/casts'
import { pollUntil } from '../support/poll'
import { TEST_TIMEOUT_MS } from './admin-fixture'

import type { AddressInfo, Server, Socket } from 'node:net'

/** The protocol code of an SSL request and of a cancel request. */
const SSL_REQUEST_CODE = 80877103
const CANCEL_REQUEST_CODE = 80877102

/** How long the cancel request may take to reach the endpoint, in milliseconds. */
const ARRIVAL_TIMEOUT_MS = 8000

const KEY_BLOCK = /-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/u
const CERT_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/u

describe('the cancel over TLS', () => {
  let pem = ''
  const listeners: Server[] = []
  const received: Buffer[] = []
  const sockets: Socket[] = []

  beforeAll(() => {
    // The key and the certificate come out on stdout, one after the other: nothing touches the disk.
    // openssl cannot reopen /dev/stdout when it is a socket, which is what Node hands a child, so a
    // pipe to `cat` gives it the pipe it can open on Linux and on macOS alike.
    pem = execFileSync(
      'sh',
      [
        '-c',
        'openssl req -x509 -newkey rsa:2048 -nodes -keyout /dev/stdout -out /dev/stdout -days 1 ' +
          '-subj /CN=localhost 2>/dev/null | cat'
      ],
      { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }
    )
  })

  afterAll(() => {
    for (const socket of sockets) {
      socket.destroy()
    }
    for (const listener of listeners) {
      listener.close()
    }
  })

  it(
    'upgrades to TLS and sends the cancel request with the client process id and key',
    async () => {
      // Scenario: a TLS-only endpoint; a plain cancel would never reach the request reader.
      const key = KEY_BLOCK.exec(pem)?.[0]
      const cert = CERT_BLOCK.exec(pem)?.[0]
      const tcp = createServer((socket) => {
        sockets.push(socket)
        socket.on('error', () => undefined)
        socket.once('data', (first: Buffer) => {
          if (first.readInt32BE(4) !== SSL_REQUEST_CODE) {
            return
          }
          socket.write('S')
          const secure = new TLSSocket(socket, { isServer: true, key, cert })
          secure.on('error', () => undefined)
          secure.on('data', (chunk: Buffer) => {
            received.push(chunk)
          })
        })
      })
      listeners.push(tcp)
      await new Promise<void>((resolve) => {
        tcp.listen(0, '127.0.0.1', resolve)
      })
      const { port } = tcp.address() as AddressInfo

      const client = new Client({ host: '127.0.0.1', port, ssl: { rejectUnauthorized: false } })
      Object.assign(client, { processID: 4321, secretKey: 8765 })

      cancelOnServer(asPoolClient(client))

      await pollUntil(
        'the cancel request reaches the TLS endpoint',
        () => received.length > 0,
        ARRIVAL_TIMEOUT_MS
      )
      const request = Buffer.concat(received)
      expect(request.readInt32BE(0)).toBe(16)
      expect(request.readInt32BE(4)).toBe(CANCEL_REQUEST_CODE)
      expect(request.readInt32BE(8)).toBe(4321)
      expect(request.readInt32BE(12)).toBe(8765)
    },
    TEST_TIMEOUT_MS
  )
})
