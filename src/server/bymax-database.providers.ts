/**
 * The providers of the core module.
 *
 * Layer: module support. The chain is options, resolved options, events, event hook, registry:
 * each factory names what it injects with an explicit token, and the registry is the one
 * asynchronous provider, so every adapter is open before a provider that depends on it is built.
 * Validation sits at the head of the chain, which is what makes `forRootAsync` refuse malformed
 * options before any adapter's `open` runs.
 */
import { BYMAX_DATABASE_EVENTS, BYMAX_DATABASE_OPTIONS } from './bymax-database.constants'
import { validateOptions } from './config/validate-options'
import { openConnections } from './connection/connection-lifecycle'
import { ConnectionRegistry } from './connection/connection-registry'
import { createDatabaseEventHook } from './connection/database-event-hook'
import {
  BYMAX_DATABASE_EVENT_HOOK,
  BYMAX_DATABASE_REGISTRY,
  BYMAX_DATABASE_RESOLVED_OPTIONS
} from './internal-tokens'
import { DatabaseService } from './services/database.service'

import type { ResolvedDatabaseModuleOptions } from './config/resolved-options'
import type { DatabaseEventHook } from './connection/database-event-hook'
import type { IDatabaseEvents } from './interfaces/database-events.interface'
import type { Provider } from '@nestjs/common'

/**
 * Builds the providers every registration of the module carries.
 *
 * @returns The providers, in the order they depend on each other. No provider is request-scoped.
 */
export function createCoreProviders(): Provider[] {
  return [
    {
      provide: BYMAX_DATABASE_RESOLVED_OPTIONS,
      inject: [BYMAX_DATABASE_OPTIONS],
      useFactory: (options: unknown): ResolvedDatabaseModuleOptions => validateOptions(options)
    },
    {
      provide: BYMAX_DATABASE_EVENTS,
      inject: [BYMAX_DATABASE_RESOLVED_OPTIONS],
      useFactory: (resolved: ResolvedDatabaseModuleOptions): IDatabaseEvents => resolved.events
    },
    {
      provide: BYMAX_DATABASE_EVENT_HOOK,
      inject: [BYMAX_DATABASE_EVENTS],
      useFactory: (events: IDatabaseEvents): DatabaseEventHook => createDatabaseEventHook(events)
    },
    {
      provide: BYMAX_DATABASE_REGISTRY,
      inject: [BYMAX_DATABASE_RESOLVED_OPTIONS, BYMAX_DATABASE_EVENT_HOOK],
      useFactory: async (
        resolved: ResolvedDatabaseModuleOptions,
        hook: DatabaseEventHook
      ): Promise<ConnectionRegistry> => {
        const registry = new ConnectionRegistry(resolved, hook)
        await openConnections(registry)
        return registry
      }
    },
    DatabaseService
  ]
}
