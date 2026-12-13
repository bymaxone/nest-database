/**
 * Smoke consumer for a CommonJS application: it `require()`s the packed package through its public
 * specifiers only and checks what a consumer relies on.
 *
 * The package ships ECMAScript modules and no CommonJS file; Node.js 26 loads the same
 * `index.mjs` files through `require()`, and this file proves that a CommonJS application can
 * still consume the package. Run by `run-smoke.mjs` from inside a scratch project that has the
 * package installed. Pass `SMOKE_EXPECT_NO_DRIVER=1` as an argument when `pg` is not installed.
 * Arguments are read from `process.argv`, never from the environment.
 *
 * The checks mirror `esm-consumer.mjs`, which `import`s the same files.
 */
'use strict'

require('reflect-metadata')

const assert = require('node:assert/strict')

const { NestFactory } = require('@nestjs/core')

const isNoDriver = process.argv.includes('SMOKE_EXPECT_NO_DRIVER=1')

/**
 * One export of each subpath that must be defined once the subpath is loaded, with the `require()`
 * that loads it: each specifier is a literal, as a consumer writes it.
 */
const KNOWN_EXPORTS = [
  ['@bymax-one/nest-database', 'BymaxDatabaseModule', () => require('@bymax-one/nest-database')],
  [
    '@bymax-one/nest-database/admin',
    'DatabaseAdminService',
    () => require('@bymax-one/nest-database/admin')
  ],
  [
    '@bymax-one/nest-database/observability',
    'DatabaseHealthIndicator',
    () => require('@bymax-one/nest-database/observability')
  ],
  [
    '@bymax-one/nest-database/postgres',
    'postgresAdapter',
    () => require('@bymax-one/nest-database/postgres')
  ],
  [
    '@bymax-one/nest-database/testing',
    'createFakeAdapter',
    () => require('@bymax-one/nest-database/testing')
  ],
  [
    '@bymax-one/nest-database/shared',
    'DATABASE_ERROR_CODES',
    () => require('@bymax-one/nest-database/shared')
  ]
]

/** The options Nest is started with: no logger, and a boot failure rejects instead of aborting. */
const CONTEXT_OPTIONS = { logger: false, abortOnError: false }

/**
 * Loads the six subpaths and checks one export of each.
 *
 * @returns {Record<string, Record<string, unknown>>} The loaded modules by specifier.
 */
function loadSubpaths() {
  const modules = {}
  for (const [specifier, name, load] of KNOWN_EXPORTS) {
    modules[specifier] = load()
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
  assert.throws(() => require.resolve('pg'), { code: 'MODULE_NOT_FOUND' })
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

/**
 * Runs every check.
 *
 * @returns {Promise<void>}
 */
async function main() {
  const modules = loadSubpaths()
  await bootWithFakeAdapter(modules)
  if (isNoDriver) {
    await expectMissingDriver(modules)
  } else {
    const adapter = modules['@bymax-one/nest-database/postgres'].postgresAdapter({
      connectionString: 'postgresql://localhost/none'
    })
    assert.equal(adapter.engine, 'postgres')
  }
  console.log(`cjs consumer ok (${isNoDriver ? 'no driver' : 'with driver'})`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
