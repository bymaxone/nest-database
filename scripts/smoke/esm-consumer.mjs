/**
 * Smoke consumer for an ECMAScript-module application: it `import`s the packed package through
 * its public specifiers only and checks what a consumer relies on.
 *
 * Run by `run-smoke.mjs` from inside a scratch project that has the package installed. Pass
 * `SMOKE_EXPECT_NO_DRIVER=1` as an argument when `pg` is not installed: the file then also proves
 * that a missing driver is reported as `database.driver_missing`. Arguments are read from
 * `process.argv`, never from the environment, as everywhere in the library.
 *
 * The checks mirror `cjs-consumer.cjs`, which `require()`s the same files.
 */
import 'reflect-metadata'

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

import { NestFactory } from '@nestjs/core'

const isNoDriver = process.argv.includes('SMOKE_EXPECT_NO_DRIVER=1')

/** One export of each subpath that must be defined once the subpath is loaded. */
const KNOWN_EXPORTS = [
  ['@bymax-one/nest-database', 'BymaxDatabaseModule'],
  ['@bymax-one/nest-database/admin', 'DatabaseAdminService'],
  ['@bymax-one/nest-database/observability', 'DatabaseHealthIndicator'],
  ['@bymax-one/nest-database/postgres', 'postgresAdapter'],
  ['@bymax-one/nest-database/testing', 'createFakeAdapter'],
  ['@bymax-one/nest-database/shared', 'DATABASE_ERROR_CODES']
]

/** The options Nest is started with: no logger, and a boot failure rejects instead of aborting. */
const CONTEXT_OPTIONS = { logger: false, abortOnError: false }

/**
 * Loads the six subpaths and checks one export of each.
 *
 * @returns {Promise<Record<string, Record<string, unknown>>>} The loaded modules by specifier.
 */
async function loadSubpaths() {
  const modules = {}
  for (const [specifier, name] of KNOWN_EXPORTS) {
    modules[specifier] = await import(specifier)
    assert.notEqual(modules[specifier][name], undefined, `${specifier} must export ${name}`)
  }
  return modules
}

/**
 * Boots an application with the core and the admin module and lists the connection.
 *
 * @param {Record<string, Record<string, unknown>>} modules - The loaded subpaths.
 * @returns {Promise<void>}
 */
async function bootWithFakeAdapter(modules) {
  const core = modules['@bymax-one/nest-database']
  const admin = modules['@bymax-one/nest-database/admin']
  const testing = modules['@bymax-one/nest-database/testing']
  const app = await NestFactory.createApplicationContext(
    {
      module: class SmokeRoot {},
      imports: [
        core.BymaxDatabaseModule.forRoot({
          connections: [{ adapter: testing.createFakeAdapter() }]
        }),
        admin.BymaxDatabaseAdminModule.forRoot()
      ]
    },
    CONTEXT_OPTIONS
  )
  try {
    // The admin module injects the `DatabaseService` the core registered: one copy of the class.
    const service = app.get(admin.DatabaseAdminService)
    assert.equal(app.get(core.DatabaseService) instanceof core.DatabaseService, true)
    const connections = service.listConnections()
    assert.equal(connections.length, 1)
    assert.equal(connections[0].name, 'default')
  } finally {
    await app.close()
  }
}

/**
 * Proves that the driver is absent and that booting with its adapter reports it.
 *
 * @param {Record<string, Record<string, unknown>>} modules - The loaded subpaths.
 * @returns {Promise<void>}
 */
async function expectMissingDriver(modules) {
  const core = modules['@bymax-one/nest-database']
  const postgres = modules['@bymax-one/nest-database/postgres']
  assert.throws(() => createRequire(import.meta.url).resolve('pg'), { code: 'MODULE_NOT_FOUND' })
  await assert.rejects(
    NestFactory.createApplicationContext(
      {
        module: class SmokeRoot {},
        imports: [
          core.BymaxDatabaseModule.forRoot({
            connections: [
              {
                adapter: postgres.postgresAdapter({
                  connectionString: 'postgresql://localhost/none'
                })
              }
            ]
          })
        ]
      },
      CONTEXT_OPTIONS
    ),
    (error) => {
      assert.equal(error instanceof core.DatabaseException, true)
      assert.equal(error.code, 'database.driver_missing')
      assert.equal(error.details?.engine, 'postgres')
      return true
    }
  )
}

const modules = await loadSubpaths()
await bootWithFakeAdapter(modules)
if (isNoDriver) {
  await expectMissingDriver(modules)
} else {
  const adapter = modules['@bymax-one/nest-database/postgres'].postgresAdapter({
    connectionString: 'postgresql://localhost/none'
  })
  assert.equal(adapter.engine, 'postgres')
}
console.log(`esm consumer ok (${isNoDriver ? 'no driver' : 'with driver'})`)
