/**
 * Runs every case of the adapter conformance kit against real PostgreSQL servers, on the oldest and
 * the newest supported major. No case is skipped, filtered, wrapped in a retry or edited: each one
 * gets a fresh adapter from the harness, as the kit's contract says.
 */
import { ADAPTER_CONFORMANCE_CASES } from '@bymax-one/nest-database/testing'

import { POSTGRES_MAJORS } from './support/images'
import { startPostgres } from './support/postgres-container'
import { createPostgresHarness } from './support/postgres-harness'

import type { PostgresServer } from './support/postgres-container'
import type { Pool } from '@bymax-one/nest-database/postgres'
import type { AdapterConformanceHarness } from '@bymax-one/nest-database/testing'

/** Pulling an image is slow the first time. */
const SUITE_SETUP_TIMEOUT_MS = 240_000

/** The most one case may take, a server restart included. */
const CASE_TIMEOUT_MS = 180_000

describe.each(POSTGRES_MAJORS)('PostgreSQL %i conformance', (major) => {
  let server: PostgresServer | undefined
  let harness: AdapterConformanceHarness<Pool> | undefined

  beforeAll(async () => {
    server = await startPostgres(major)
    harness = await createPostgresHarness(server)
  }, SUITE_SETUP_TIMEOUT_MS)

  afterAll(async () => {
    await server?.close()
  }, SUITE_SETUP_TIMEOUT_MS)

  for (const conformanceCase of ADAPTER_CONFORMANCE_CASES) {
    it(
      `${conformanceCase.id}: ${conformanceCase.title}`,
      async () => {
        if (harness === undefined) {
          throw new Error('The PostgreSQL harness did not start')
        }
        await conformanceCase.run(harness)
      },
      CASE_TIMEOUT_MS
    )
  }
})
