/**
 * Unit tests for the protocol-level cancel.
 *
 * Layer: unit.
 * Goal: the cancel request goes out on a connection of the driver's own class, to the client's
 * address, with the client's process id and secret key; it never throws; a client that carries no
 * driver connection is left alone; and nothing it opened outlives {@link CANCEL_SETTLE_MS}.
 * Mocks: a fake connection class stands in for the driver's; time is Jest's fake clock.
 */
import { createCancelFixture } from '../../test/support/fake-cancel-connection'
import { CANCEL_SETTLE_MS, cancelOnServer } from './server-cancel'

import type { PoolClient } from 'pg'

describe('cancelOnServer', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('connects to the client address and cancels with its process id and secret key', async () => {
    // Scenario: a TCP client; the request names the backend to stop.
    const { client, connections } = createCancelFixture()

    cancelOnServer(client)
    await jest.advanceTimersByTimeAsync(0)

    expect(connections).toHaveLength(1)
    expect(connections[0]?.calls).toStrictEqual([
      { method: 'connect', args: [5432, 'db.example.test'] },
      { method: 'cancel', args: [4242, 99] }
    ])
  })

  it('upgrades to TLS before it cancels when the client uses TLS', async () => {
    // Scenario: a TLS client; the request goes out only on the upgraded connection, built with the client's TLS settings.
    const ssl = { rejectUnauthorized: true }
    const { client, connections } = createCancelFixture({}, { ssl })

    cancelOnServer(client)
    await jest.advanceTimersByTimeAsync(0)

    expect(connections[0]?.config).toStrictEqual({ ssl, sslNegotiation: undefined })
    expect(connections[0]?.calls).toStrictEqual([
      { method: 'connect', args: [5432, 'db.example.test'] },
      { method: 'requestSsl', args: [] },
      { method: 'cancel', args: [4242, 99] }
    ])
  })

  it('cancels on a direct TLS connection without an SSL request', async () => {
    // Scenario: direct negotiation upgrades at connect time; no SSLRequest packet is sent.
    const { client, connections } = createCancelFixture({}, { ssl: true, sslNegotiation: 'direct' })

    cancelOnServer(client)
    await jest.advanceTimersByTimeAsync(0)
    connections[0]?.emit('sslconnect')

    expect(connections[0]?.config).toStrictEqual({ ssl: true, sslNegotiation: 'direct' })
    expect(connections[0]?.calls.map((call) => call.method)).toStrictEqual(['connect', 'cancel'])
  })

  it('sends a plain cancel when the client does not use TLS', async () => {
    // Scenario: ssl false; the connection is built with no TLS settings and never asks for TLS.
    const { client, connections } = createCancelFixture({}, { ssl: false })

    cancelOnServer(client)
    await jest.advanceTimersByTimeAsync(0)

    expect(connections[0]?.config).toStrictEqual({})
    expect(connections[0]?.calls.map((call) => call.method)).toStrictEqual(['connect', 'cancel'])
  })

  it('connects to the socket file when the host is a directory', async () => {
    // Scenario: a unix-socket client; the path is host + /.s.PGSQL.port, as the driver builds it.
    const { client, connections } = createCancelFixture({}, { host: '/var/run/postgresql' })

    cancelOnServer(client)
    await jest.advanceTimersByTimeAsync(0)

    expect(connections[0]?.calls[0]).toStrictEqual({
      method: 'connect',
      args: ['/var/run/postgresql/.s.PGSQL.5432']
    })
  })

  it('passes a host that is not a string on, as the driver does', async () => {
    // Scenario: no host in the client's options; the driver's own cancel passes it on unchanged.
    const { client, connections } = createCancelFixture({}, { host: undefined })

    cancelOnServer(client)
    await jest.advanceTimersByTimeAsync(0)

    expect(connections[0]?.calls[0]).toStrictEqual({ method: 'connect', args: [5432, undefined] })
  })

  it('leaves nothing pending once the server closed the connection', async () => {
    // Scenario: the server closes the cancel connection at once; its timer is cleared.
    const { client, connections } = createCancelFixture()

    cancelOnServer(client)
    await jest.advanceTimersByTimeAsync(0)

    expect(jest.getTimerCount()).toBe(0)
    expect(connections[0]?.stream.isDestroyed).toBe(false)
  })

  it('destroys the connection when the server does not close it in time', async () => {
    // Scenario: a server that never answers; the settle timer fires at exactly CANCEL_SETTLE_MS.
    const { client, connections } = createCancelFixture({ isClosedByServer: false })

    cancelOnServer(client)
    await jest.advanceTimersByTimeAsync(CANCEL_SETTLE_MS - 1)
    expect(connections[0]?.stream.isDestroyed).toBe(false)
    await jest.advanceTimersByTimeAsync(1)

    expect(connections[0]?.stream.isDestroyed).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('absorbs an error event of the cancel connection', async () => {
    // Scenario: the cancel connection fails; an unhandled error event would crash the process.
    const { client, connections } = createCancelFixture({ isClosedByServer: false })

    cancelOnServer(client)
    expect(() => connections[0]?.emit('error', new Error('refused'))).not.toThrow()
    await jest.advanceTimersByTimeAsync(CANCEL_SETTLE_MS)
  })

  describe('a cancel that never wrote its request', () => {
    it('reports once when the cancel connection fails before it connected', async () => {
      // Scenario: the cancel connection is refused; the statement keeps running on the server.
      const { client, connections } = createCancelFixture()
      const onNotSent = jest.fn()

      expect(cancelOnServer(client, onNotSent)).toBe('sent')
      connections[0]?.emit('error', new Error('refused'))
      connections[0]?.emit('error', new Error('refused again'))
      await jest.advanceTimersByTimeAsync(CANCEL_SETTLE_MS)

      expect(onNotSent).toHaveBeenCalledTimes(1)
    })

    it('reports when the server closes the cancel connection before the request', () => {
      // Scenario: the connection ends with nothing written, for example a refused TLS upgrade.
      const { client, connections } = createCancelFixture({ isClosedByServer: false })
      const onNotSent = jest.fn()

      cancelOnServer(client, onNotSent)
      connections[0]?.emit('end')

      expect(onNotSent).toHaveBeenCalledTimes(1)
      expect(jest.getTimerCount()).toBe(0)
    })

    it('reports when the cancel connection never connects, at the settle time and not before', async () => {
      // Scenario: a host that does not answer; the timer destroys the connection and says so.
      const { client, connections } = createCancelFixture({ isConnectHung: true })
      const onNotSent = jest.fn()

      cancelOnServer(client, onNotSent)
      await jest.advanceTimersByTimeAsync(CANCEL_SETTLE_MS - 1)
      expect(onNotSent).not.toHaveBeenCalled()
      await jest.advanceTimersByTimeAsync(1)

      expect(onNotSent).toHaveBeenCalledTimes(1)
      expect(connections[0]?.stream.isDestroyed).toBe(true)
    })

    it('reports nothing for a request that was written, whatever happens to the connection after', async () => {
      // Scenario: the cancel went out; a late error or the close is not a cancel that was not sent.
      const { client, connections } = createCancelFixture({ isClosedByServer: false })
      const onNotSent = jest.fn()

      cancelOnServer(client, onNotSent)
      await jest.advanceTimersByTimeAsync(0)
      connections[0]?.emit('error', new Error('reset'))
      connections[0]?.emit('end')
      await jest.advanceTimersByTimeAsync(CANCEL_SETTLE_MS)

      expect(connections[0]?.calls.map((call) => call.method)).toContain('cancel')
      expect(onNotSent).not.toHaveBeenCalled()
    })

    it('does not report a second time for a connect that threw, whose outcome the caller has', async () => {
      // Scenario: the driver throws while connecting; the caller reports `failed`, the timer must not.
      const { client } = createCancelFixture({ connectError: new Error('no route') })
      const onNotSent = jest.fn()

      expect(cancelOnServer(client, onNotSent)).toBe('failed')
      await jest.advanceTimersByTimeAsync(CANCEL_SETTLE_MS)

      expect(onNotSent).not.toHaveBeenCalled()
      expect(jest.getTimerCount()).toBe(0)
    })

    it('reports nothing on the ordinary path', async () => {
      // Scenario: the server closes the connection after the request, as it always does.
      const { client } = createCancelFixture()
      const onNotSent = jest.fn()

      cancelOnServer(client, onNotSent)
      await jest.advanceTimersByTimeAsync(CANCEL_SETTLE_MS)

      expect(onNotSent).not.toHaveBeenCalled()
    })
  })

  it('never throws when the driver throws while connecting', () => {
    // Scenario: the driver cannot connect; the caller is about to destroy the connection anyway.
    const { client } = createCancelFixture({ connectError: new Error('no route') })

    expect(() => {
      cancelOnServer(client)
    }).not.toThrow()
  })

  it('leaves a stream-less connection to its timer', async () => {
    // Scenario: a connection with no stream member is not touched when the timer fires.
    const { client, connections } = createCancelFixture({ isClosedByServer: false })

    cancelOnServer(client)
    Reflect.set(connections[0] as object, 'stream', undefined)

    await expect(jest.advanceTimersByTimeAsync(CANCEL_SETTLE_MS)).resolves.toBeUndefined()
  })

  it.each([
    ['a client with no connection', { connection: undefined }],
    ['a connection that is not an object', { connection: 'x' }],
    ['a process id that is not a number', { processID: '1' }],
    ['a port that is not a number', { port: '5432' }]
  ])('does nothing for %s', async (_label, members) => {
    // Scenario: the client is a double or another driver's; no connection is built.
    const { client, connections } = createCancelFixture({}, members)

    cancelOnServer(client)
    await jest.advanceTimersByTimeAsync(0)

    expect(connections).toHaveLength(0)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('tolerates a connection whose class lacks the driver methods', () => {
    // Scenario: a connection class with no `connect` or `cancel`; the calls are skipped.
    const Bare = Object
    const client = {
      connection: new Bare(),
      processID: 1,
      secretKey: 2,
      host: 'h',
      port: 3
    } as unknown as PoolClient

    expect(() => {
      cancelOnServer(client)
    }).not.toThrow()
  })

  it.each([
    ['on', { connect: 1, cancel: 1, requestSsl: 1 }],
    ['connect', { on: 1, cancel: 1, requestSsl: 1 }],
    ['cancel', { on: 1, connect: 1, requestSsl: 1 }],
    ['requestSsl', { on: 1, connect: 1, cancel: 1 }]
  ])('builds no timer for a connection without %s', (_missing, present) => {
    // Scenario: a connection class lacking one driver method is refused before anything is armed.
    class Partial {
      readonly label = 'partial'
    }
    for (const name of Object.keys(present)) {
      Reflect.set(Partial.prototype, name, (): void => undefined)
    }
    const client = {
      connection: new Partial(),
      processID: 1,
      secretKey: 2,
      host: 'h',
      port: 3
    } as unknown as PoolClient

    const outcome = cancelOnServer(client)

    expect(outcome).toBe('unsupported')
    expect(jest.getTimerCount()).toBe(0)
  })

  it.each([
    ['an object with no destroy function', {}],
    ['null', null],
    ['a string', 'stream']
  ])('leaves a stream that is %s to its timer', async (_label, stream) => {
    // Scenario: the stream cannot be destroyed; the timer must not throw.
    const { client, connections } = createCancelFixture({ isClosedByServer: false })

    cancelOnServer(client)
    Reflect.set(connections[0] as object, 'stream', stream)

    await expect(jest.advanceTimersByTimeAsync(CANCEL_SETTLE_MS)).resolves.toBeUndefined()
  })

  it('does not keep the process alive for the timer', () => {
    // Scenario: the settle timer is unref'd, so a pending cancel never holds the process open.
    const spy = jest.spyOn(globalThis, 'setTimeout')
    const { client } = createCancelFixture({ isClosedByServer: false })

    cancelOnServer(client)

    const timer = spy.mock.results[0]?.value as { hasRef: () => boolean }
    expect(timer.hasRef()).toBe(false)
    spy.mockRestore()
  })

  describe('the outcome', () => {
    it('is sent when the request was started', () => {
      // Arrange
      const { client } = createCancelFixture()

      // Act / Assert
      expect(cancelOnServer(client)).toBe('sent')
    })

    it.each([
      ['a processID that is not a number', { processID: '1' }],
      ['a port that is not a number', { port: '5432' }],
      ['a connection whose constructor is not a class', { connection: { constructor: 5 } }],
      ['a connection of a class without the driver methods', { connection: new Date(0) }]
    ])('is unsupported for %s', (_label, members) => {
      // Arrange
      const { client } = createCancelFixture({}, members)

      // Act / Assert
      expect(cancelOnServer(client)).toBe('unsupported')
    })

    it.each([
      ['a client with no connection', { connection: undefined }],
      ['a driver that throws while connecting', null]
    ])('is failed for %s', (_label, members) => {
      // Arrange
      const { client } =
        members === null
          ? createCancelFixture({ connectError: new Error('no route') })
          : createCancelFixture({}, members)

      // Act / Assert
      expect(cancelOnServer(client)).toBe('failed')
    })
  })
})
