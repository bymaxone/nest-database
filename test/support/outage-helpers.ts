/**
 * Helpers shared by the specs of the outage interceptor.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package).
 */
import { Test } from '@nestjs/testing'

import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { BymaxDatabaseModule } from '../../src/server/bymax-database.module'
import { DatabaseService } from '../../src/server/services/database.service'
import { DATABASE_OUTAGE_REASONS } from '../../src/shared'

import type { BYMAX_DATABASE_OPTIONS_TYPE } from '../../src/server/bymax-database.module-definition'
import type { IDatabaseAdapter } from '../../src/server/interfaces/database-adapter.interface'
import type { BymaxDatabaseModuleOptions } from '../../src/server/interfaces/database-module-options.interface'
import type { DatabaseEventName, DatabaseOutageReason } from '../../src/shared'
import type { TestingModule } from '@nestjs/testing'

/** One event the application's hook received. */
export type OutageEvent = readonly [DatabaseEventName, Readonly<Record<string, unknown>>]

/** The error a scripted adapter recognises as an outage; nothing else is recognised. */
export class ScriptedOutageError extends Error {}

/**
 * Builds an adapter that classifies a `ScriptedOutageError` as an outage and any other value as
 * not an outage.
 *
 * @param reason - What the adapter answers for a scripted outage. Default: the first member of the
 *   closed set.
 * @returns The adapter.
 */
export function recognisingAdapter(
  reason: DatabaseOutageReason = DATABASE_OUTAGE_REASONS[0]
): IDatabaseAdapter {
  return createFakeAdapter({
    classifyError: (error) => (error instanceof ScriptedOutageError ? reason : null)
  })
}

/** A module compiled on fake adapters, with what a test needs to drive it. */
export interface OutageRig {
  /** The compiled module. */
  readonly moduleRef: TestingModule
  /** The service the interceptor under test is built on. */
  readonly service: DatabaseService
  /** Every event the hook received, in order. */
  readonly events: OutageEvent[]
}

/**
 * Compiles `BymaxDatabaseModule.forRoot` on the given adapters, recording events.
 *
 * @param connections - One entry per connection; a name is needed only with more than one.
 * @param extra - Further module options, `isGlobal` included.
 * @returns The compiled module, the service and the recorded events.
 */
export async function buildOutageRig(
  connections: BymaxDatabaseModuleOptions['connections'],
  extra: Partial<typeof BYMAX_DATABASE_OPTIONS_TYPE> = {}
): Promise<OutageRig> {
  const events: OutageEvent[] = []
  const moduleRef = await Test.createTestingModule({
    imports: [
      BymaxDatabaseModule.forRoot({
        connections,
        events: {
          onEvent: (event, data) => {
            events.push([event, data])
          }
        },
        ...extra
      })
    ]
  }).compile()
  return { moduleRef, service: moduleRef.get(DatabaseService), events }
}

/**
 * Lists the recorded `unavailable` events.
 *
 * @param events - The recording.
 * @returns The `unavailable` events, in order.
 */
export function unavailableEvents(events: readonly OutageEvent[]): OutageEvent[] {
  return events.filter(([event]) => event === 'unavailable')
}
