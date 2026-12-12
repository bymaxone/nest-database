/**
 * How the registry's boot ping decides what a failure means.
 *
 * Layer: connection. The ping itself is given by the caller, so the deadline and the validation of
 * `DatabaseService.ping` apply to the boot ping too; the translation is the outage rule, applied
 * to the connection that failed.
 */
import { toUnavailableException } from '../outage/classify'

import type { BootVerification } from './connection-lifecycle'
import type { ConnectionRegistry } from './connection-registry'

/**
 * Builds the verification the boot ping runs with.
 *
 * A failure that classifies as an outage stops the boot with `database.unavailable` naming the
 * connection, never a host. Any other failure leaves the boot unchanged, by identity: an
 * authentication failure or a missing database is a misconfiguration, not a transient condition.
 *
 * @param registry - The registry whose connections are verified.
 * @param ping - Pings one connection by name; rejects when it cannot be reached.
 * @returns The verification to hand to `verifyConnectionsAtBoot`.
 */
export function createBootVerification(
  registry: ConnectionRegistry,
  ping: BootVerification['ping']
): BootVerification {
  return {
    ping,
    translate: (error, name) =>
      toUnavailableException(error, registry.resolve(name), registry.hook.emit)
  }
}
