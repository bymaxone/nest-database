/**
 * Unit tests for `createBootVerification`.
 *
 * Layer: unit.
 * Goal: a boot ping that fails with an outage stops the boot with `database.unavailable` naming
 * the connection; any other failure stops it with the original error, by identity.
 * Mocks: fake adapters; no timer.
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { buildRegistry, eventLabels, eventNames } from '../../../test/support/registry-helpers'
import { DATABASE_ERROR_CODES } from '../errors/database-error-codes'
import { DatabaseException } from '../errors/database.exception'
import { createBootVerification } from './boot-verification'
import { openConnections, verifyConnectionsAtBoot } from './connection-lifecycle'

import type { DatabaseOutageClassifier } from '../outage/classify'

/** The error the fake adapter recognises as an outage. */
const DRIVER_OUTAGE = Object.assign(new Error('driver says no route'), { marker: 'outage' })

/**
 * Builds a fake adapter that recognises `DRIVER_OUTAGE` only.
 *
 * @returns The adapter.
 */
function adapterRecognisingOutage(): ReturnType<typeof createFakeAdapter> {
  return createFakeAdapter({
    classifyError: (error) => (error === DRIVER_OUTAGE ? 'unreachable' : null)
  })
}

describe('createBootVerification', () => {
  /**
   * An outage at boot.
   *
   * The boot stops with `database.unavailable` naming the connection, the driver error on `cause`
   * and one `unavailable` event.
   */
  it('stops the boot with database.unavailable naming the connection when the ping is an outage', async () => {
    // Arrange
    const { registry, events } = buildRegistry([
      { name: 'a' },
      { name: 'b', adapter: adapterRecognisingOutage() }
    ])
    await openConnections(registry)
    const ping = (name: string): Promise<void> =>
      name === 'b' ? Promise.reject(DRIVER_OUTAGE) : Promise.resolve()

    // Act
    const error = await verifyConnectionsAtBoot(
      registry,
      createBootVerification(registry, ping)
    ).catch((caught: unknown) => caught)

    // Assert
    expect(error).toBeInstanceOf(DatabaseException)
    expect((error as DatabaseException).code).toBe(DATABASE_ERROR_CODES.UNAVAILABLE)
    expect((error as DatabaseException).details).toStrictEqual({
      connection: 'b',
      reason: 'unreachable'
    })
    expect((error as DatabaseException).cause).toBe(DRIVER_OUTAGE)
    expect(eventLabels(events)).toStrictEqual([
      'pool_opened:a',
      'pool_opened:b',
      'ready:a',
      'unavailable:b',
      'closing:b',
      'closed:b',
      'closing:a',
      'closed:a'
    ])
  })

  /**
   * An outage already translated by the ping.
   *
   * The same exception is thrown, by identity, and nothing is emitted a second time.
   */
  it('throws an unavailable exception from the ping as it is, emitting nothing', async () => {
    // Arrange
    const { registry, events } = buildRegistry([{ name: 'a' }])
    await openConnections(registry)
    const translated = new DatabaseException(DATABASE_ERROR_CODES.UNAVAILABLE, {
      connection: 'a',
      reason: 'timeout'
    })

    // Act
    const error = await verifyConnectionsAtBoot(
      registry,
      createBootVerification(registry, () => Promise.reject(translated))
    ).catch((caught: unknown) => caught)

    // Assert
    expect(error).toBe(translated)
    expect(eventNames(events)).not.toContain('unavailable')
    expect(eventNames(events)).toContain('closed')
  })

  /**
   * A failure that is not an outage (an authentication failure).
   *
   * The original error is thrown by identity and no event is emitted.
   */
  it('throws a non-outage failure by identity', async () => {
    // Arrange
    const { registry, events } = buildRegistry([{ name: 'a', adapter: adapterRecognisingOutage() }])
    await openConnections(registry)
    const original = new Error('password authentication failed')

    // Act
    const error = await verifyConnectionsAtBoot(
      registry,
      createBootVerification(registry, () => Promise.reject(original))
    ).catch((caught: unknown) => caught)

    // Assert
    expect(error).toBe(original)
    expect(eventNames(events)).toStrictEqual(['pool_opened', 'closing', 'closed'])
  })

  /**
   * A `DatabaseException` that is not an outage.
   *
   * It is thrown by identity, not re-created.
   */
  it('throws a not_ready exception by identity', async () => {
    // Arrange
    const { registry } = buildRegistry([{ name: 'a' }])
    await openConnections(registry)
    const notReady = new DatabaseException(DATABASE_ERROR_CODES.NOT_READY, { reason: 'closed' })

    // Act
    const error = await verifyConnectionsAtBoot(
      registry,
      createBootVerification(registry, () => Promise.reject(notReady))
    ).catch((caught: unknown) => caught)

    // Assert
    expect(error).toBe(notReady)
  })

  /**
   * A connection's own classifier.
   *
   * An ORM error the adapter does not know, recognised by the connection's classifier, stops the
   * boot with the reason the classifier gave.
   */
  it('uses the connection classifiers', async () => {
    // Arrange
    const orm = new Error('orm wrapper')
    const recognising: DatabaseOutageClassifier = (error) =>
      error === orm ? 'connection_lost' : null
    const { registry } = buildRegistry([{ name: 'a', outageClassifiers: [recognising] }])
    await openConnections(registry)

    // Act
    const error = await verifyConnectionsAtBoot(
      registry,
      createBootVerification(registry, () => Promise.reject(orm))
    ).catch((caught: unknown) => caught)

    // Assert
    expect((error as DatabaseException).details).toStrictEqual({
      connection: 'a',
      reason: 'connection_lost'
    })
  })
})
