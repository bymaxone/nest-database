/**
 * Integration test of the PostgreSQL adapter inside `BymaxDatabaseModule`.
 *
 * Layer: integration.
 * Goal: an application that imports only the package specifiers registers `postgresAdapter`, boots
 * with the ping on the application pool, injects the adapter's own pool through
 * `providePostgresPool`, reads the pool snapshot and the tally the double's counters and the
 * adapter's events feed, and at shutdown ends both pools of each connection once, in reverse order.
 * Mocks: `pg` is replaced by a module whose pool is the double; no socket is opened.
 */
import 'reflect-metadata'

import { Injectable } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BymaxDatabaseModule, DatabaseService } from '@bymax-one/nest-database'

import { PoolDouble } from '../../test/doubles/pg.double'
import { asPool } from '../../test/support/casts'
import { createMockPgModule, mockPgState, resetMockPg } from '../../test/support/pg-adapter-helpers'
import { postgresAdapter } from './postgres-adapter'
import { InjectPostgresPool, providePostgresPool } from './providers'
import { PING } from './sql/ping.sql'

import type { Pool } from 'pg'

jest.mock('pg', () => createMockPgModule())

/** A secret no output of the library may carry. */
const SENTINEL_PASSWORD = 'sentinel-password-4f9a'

/** A consumer of the default pool, as an application's repository would be. */
@Injectable()
class OrdersRepository {
  constructor(@InjectPostgresPool() readonly pool: Pool) {}
}

/** A consumer of the pool named `analytics`. */
@Injectable()
class ReportsRepository {
  constructor(@InjectPostgresPool('analytics') readonly pool: Pool) {}
}

describe('postgresAdapter inside BymaxDatabaseModule', () => {
  beforeEach(() => {
    resetMockPg()
  })

  /** Boot: the adapter opens, the ping runs on the application pool, the pool is injected. */
  it('boots, pings the application pool and injects the adapter pool', async () => {
    // Scenario: OnModuleInit pings; the admin pool stays untouched until the first admin read.
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [
            {
              adapter: postgresAdapter({
                host: 'db.invalid',
                password: SENTINEL_PASSWORD,
                pool: { max: 4 }
              })
            }
          ]
        })
      ],
      providers: [providePostgresPool(), OrdersRepository]
    }).compile()
    await moduleRef.init()
    const [application, admin] = mockPgState.pools

    expect(application?.board.statements).toStrictEqual([{ text: PING, values: undefined }])
    expect(application?.board.releases).toStrictEqual([{ isDestroyed: false }])
    expect(admin?.connectCalls).toBe(0)
    expect(moduleRef.get(OrdersRepository).pool).toBe(asPool(application))
    await moduleRef.close()
  })

  /** The pool snapshot and the tally are fed by the pools and by the adapter's observer. */
  it('reads the pool snapshot and the tally from the double', async () => {
    // Scenario: the snapshot reads the counters; the tally counts what the observer was told.
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [{ adapter: postgresAdapter({ host: 'db.invalid', pool: { max: 4 } }) }]
        })
      ],
      providers: [providePostgresPool()]
    }).compile()
    await moduleRef.init()
    const database = moduleRef.get(DatabaseService)
    const [application, admin] = mockPgState.pools as [PoolDouble, PoolDouble]
    application.setCounts({ total: 3, idle: 1, waiting: 2 })
    admin.setCounts({ total: 1, idle: 1, waiting: 0 })
    application.emitConnect()
    application.emitConnect()
    admin.emitRemove()
    application.emitIdleError(new Error('terminating connection'))

    const snapshot = database.poolSnapshot()
    const tally = database.tallySnapshot()

    expect(snapshot).toStrictEqual({
      connection: 'default',
      engine: 'postgres',
      application: { limit: 4, open: 3, inUse: 2, idle: 1, waiting: 2 },
      admin: { limit: 2, open: 1, inUse: 0, idle: 1, waiting: 0 }
    })
    expect(tally.engine).toBe('postgres')
    expect(tally.application.acquisitions.acquired.count).toBe(1)
    // The two connections the test announces, and the one the boot ping opened.
    expect(tally.application.events).toMatchObject({
      connection_opened: 3,
      idle_error: 1
    })
    expect(tally.admin.events).toMatchObject({ connection_closed: 1 })
    await moduleRef.close()
  })

  /** Shutdown ends both pools of the connection, once each. */
  it('ends both pools once at shutdown', async () => {
    // Scenario: OnApplicationShutdown closes the adapter, which ends the application pool and the
    // admin pool; nothing ends a pool twice.
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [{ adapter: postgresAdapter({ host: 'db.invalid' }) }]
        })
      ],
      providers: [providePostgresPool()]
    }).compile()
    await moduleRef.init()
    const endSpy = jest.spyOn(PoolDouble.prototype, 'end')

    await moduleRef.close()

    expect(endSpy).toHaveBeenCalledTimes(2)
    expect(mockPgState.pools.map((pool) => pool.ended)).toStrictEqual([true, true])
    expect(moduleRef.get(DatabaseService).poolSnapshot()).toMatchObject({
      application: { limit: 0 },
      admin: { limit: 0 }
    })
  })

  /** Two named connections close in reverse order of registration. */
  it('closes two named connections in reverse order', async () => {
    // Scenario: §2.3: the last connection opened is the first closed.
    const moduleRef = await Test.createTestingModule({
      imports: [
        BymaxDatabaseModule.forRoot({
          connections: [
            { name: 'default', adapter: postgresAdapter({ host: 'primary.invalid' }) },
            { name: 'analytics', adapter: postgresAdapter({ host: 'replica.invalid' }) }
          ]
        })
      ],
      providers: [
        providePostgresPool(),
        providePostgresPool('analytics'),
        OrdersRepository,
        ReportsRepository
      ]
    }).compile()
    await moduleRef.init()
    const pools = [...mockPgState.pools]
    const endSpy = jest.spyOn(PoolDouble.prototype, 'end')

    await moduleRef.close()

    expect(pools).toHaveLength(4)
    const order = endSpy.mock.contexts.map((pool) => pools.findIndex((built) => built === pool))
    expect(order).toStrictEqual([2, 3, 0, 1])
    expect(moduleRef.get(OrdersRepository).pool).toBe(asPool(pools[0]))
    expect(moduleRef.get(ReportsRepository).pool).toBe(asPool(pools[2]))
  })
})
