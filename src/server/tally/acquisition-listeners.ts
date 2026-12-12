/**
 * The set of listeners behind `observeAcquisitions`.
 *
 * Layer: tally. A listener is application code (the metrics subpath registers one): a listener
 * that throws is absorbed and never stops the next one nor the pool that reported the acquisition.
 */
import type { DatabaseAcquireObservation } from '../../shared'

/** A function called once per acquisition that ended. */
export type AcquisitionListener = (observation: DatabaseAcquireObservation) => void

/** One registration: a wrapper, so the same function registered twice is removed one at a time. */
interface Registration {
  readonly listener: AcquisitionListener
}

/** Every listener registered for acquisitions, on every connection and both pools. */
export class AcquisitionListeners {
  readonly #registrations = new Set<Registration>()

  /**
   * Registers a listener.
   *
   * @param listener - Called synchronously for every acquisition that ends from now on.
   * @returns The function that removes this registration; calling it again does nothing.
   */
  add(listener: AcquisitionListener): () => void {
    const registration: Registration = { listener }
    this.#registrations.add(registration)
    return () => {
      this.#registrations.delete(registration)
    }
  }

  /**
   * Calls every listener registered when the call began, in registration order, with the same
   * frozen observation. A listener that throws is absorbed.
   *
   * @param observation - The acquisition that ended.
   */
  notify(observation: DatabaseAcquireObservation): void {
    const frozen = Object.freeze({ ...observation })
    for (const { listener } of [...this.#registrations]) {
      try {
        listener(frozen)
      } catch {
        // A listener's failure must not reach the pool that reported the acquisition.
      }
    }
  }
}
