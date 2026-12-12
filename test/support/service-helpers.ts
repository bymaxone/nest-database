/**
 * Helpers shared by the specs that need a `DatabaseService` on registry providers.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package).
 */
import { Test } from '@nestjs/testing'

import { openConnections } from '../../src/server/connection/connection-lifecycle'
import { BYMAX_DATABASE_REGISTRY } from '../../src/server/internal-tokens'
import { DatabaseService } from '../../src/server/services/database.service'
import { buildRegistry } from './registry-helpers'

import type { ConnectionRegistry } from '../../src/server/connection/connection-registry'
import type { ConnectionSpec, RegistryRig } from './registry-helpers'

/** A service on a registry, with what a test needs to drive and inspect it. */
export interface ServiceRig extends RegistryRig {
  /** The service under test, resolved from a testing module. */
  readonly service: DatabaseService
}

/**
 * Builds the service through a testing module whose registry provider opens every adapter.
 *
 * @param connections - The connections, in declaration order.
 * @param isOpened - Whether the adapters are opened before the service is built. Default: `true`.
 * @returns The service, the registry and the recorded events.
 */
export async function buildService(
  connections: readonly ConnectionSpec[],
  isOpened = true
): Promise<ServiceRig> {
  const rig = buildRegistry(connections)
  const moduleRef = await Test.createTestingModule({
    providers: [
      {
        provide: BYMAX_DATABASE_REGISTRY,
        useFactory: async (): Promise<ConnectionRegistry> => {
          if (isOpened) {
            await openConnections(rig.registry)
          }
          return rig.registry
        }
      },
      DatabaseService
    ]
  }).compile()
  return { ...rig, service: moduleRef.get(DatabaseService) }
}
