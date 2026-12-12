/**
 * Unit tests for `AcquisitionListeners`.
 *
 * Layer: unit.
 * Goal: every registered listener receives the same frozen observation synchronously and in
 * registration order, a throwing listener is absorbed, and a remover is idempotent and removes only
 * its own registration.
 * Mocks: `jest.fn` listeners.
 */
import { AcquisitionListeners } from './acquisition-listeners'

import type { DatabaseAcquireObservation } from '../../shared'

/** One acquisition that ended. */
const OBSERVATION: DatabaseAcquireObservation = {
  connection: 'main',
  engine: 'fake',
  pool: 'application',
  durationMs: 4.5,
  outcome: 'acquired'
}

describe('AcquisitionListeners', () => {
  /**
   * Delivery.
   *
   * A listener is called synchronously with the observation, and the observation it receives is
   * frozen and is not the caller's object.
   */
  it('calls a listener synchronously with a frozen observation', () => {
    // Arrange
    const listeners = new AcquisitionListeners()
    const received: DatabaseAcquireObservation[] = []
    listeners.add((observation) => received.push(observation))
    const given = { ...OBSERVATION }

    // Act
    listeners.notify(given)

    // Assert
    expect(received).toStrictEqual([OBSERVATION])
    expect(Object.isFrozen(received[0])).toBe(true)
    expect(received[0]).not.toBe(given)
  })

  /**
   * Many listeners.
   *
   * Each is called once, in registration order, with the same object.
   */
  it('calls every listener in order with the same observation', () => {
    // Arrange
    const listeners = new AcquisitionListeners()
    const order: string[] = []
    const seen: unknown[] = []
    for (const label of ['first', 'second', 'third']) {
      listeners.add((observation) => {
        order.push(label)
        seen.push(observation)
      })
    }

    // Act
    listeners.notify(OBSERVATION)

    // Assert
    expect(order).toStrictEqual(['first', 'second', 'third'])
    expect(seen[1]).toBe(seen[0])
    expect(seen[2]).toBe(seen[0])
  })

  /**
   * No listener.
   *
   * Notifying with nobody registered does nothing and does not throw.
   */
  it('does nothing when no listener is registered', () => {
    // Act / Assert
    expect(() => {
      new AcquisitionListeners().notify(OBSERVATION)
    }).not.toThrow()
  })

  /**
   * A throwing listener.
   *
   * It is absorbed: the next listener is still called and `notify` returns normally.
   */
  it('absorbs a throwing listener and still calls the next one', () => {
    // Arrange
    const listeners = new AcquisitionListeners()
    const next = jest.fn()
    listeners.add(() => {
      throw new Error('listener failed')
    })
    listeners.add(next)

    // Act / Assert
    expect(() => {
      listeners.notify(OBSERVATION)
    }).not.toThrow()
    expect(next).toHaveBeenCalledTimes(1)
  })

  /**
   * The remover.
   *
   * After it is called the listener receives nothing more; calling it again is harmless.
   */
  it('stops delivering after the remover and tolerates a second call', () => {
    // Arrange
    const listeners = new AcquisitionListeners()
    const listener = jest.fn()
    const remove = listeners.add(listener)
    listeners.notify(OBSERVATION)

    // Act
    remove()
    remove()
    listeners.notify(OBSERVATION)

    // Assert
    expect(listener).toHaveBeenCalledTimes(1)
  })

  /**
   * The same function twice.
   *
   * Each registration has its own remover: removing one leaves the other.
   */
  it('removes one registration of a function registered twice', () => {
    // Arrange
    const listeners = new AcquisitionListeners()
    const listener = jest.fn()
    const removeFirst = listeners.add(listener)
    listeners.add(listener)

    // Act
    removeFirst()
    removeFirst()
    listeners.notify(OBSERVATION)

    // Assert
    expect(listener).toHaveBeenCalledTimes(1)
  })

  /**
   * A listener that removes another.
   *
   * The listeners registered when the call began are all called, even one removed during the call.
   */
  it('calls the listeners registered when the call began', () => {
    // Arrange
    const listeners = new AcquisitionListeners()
    const second = jest.fn()
    let removeSecond = (): void => undefined
    listeners.add(() => {
      removeSecond()
    })
    removeSecond = listeners.add(second)

    // Act
    listeners.notify(OBSERVATION)
    listeners.notify(OBSERVATION)

    // Assert
    expect(second).toHaveBeenCalledTimes(1)
  })

  /**
   * A listener registered during a call.
   *
   * It receives acquisitions that end after it was registered, not the one being announced.
   */
  it('does not call a listener registered during the call', () => {
    // Arrange
    const listeners = new AcquisitionListeners()
    const late = jest.fn()
    listeners.add(() => {
      listeners.add(late)
    })

    // Act
    listeners.notify(OBSERVATION)

    // Assert
    expect(late).not.toHaveBeenCalled()
  })
})
