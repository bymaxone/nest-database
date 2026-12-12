/**
 * Unit tests for `createFakeAdapter`: identity, defaults, description, capabilities and pool
 * figures.
 *
 * Layer: unit.
 * Goal: the fake reports the identity, the budgets and the capabilities it is given or the
 * documented defaults, and never leaks what it holds.
 * Mocks: none; no socket, timer or environment variable is used.
 */
import { DATABASE_ADAPTER_CONTRACT_VERSION, DATABASE_ERROR_CODES } from '@bymax-one/nest-database'
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import {
  COMMON_READS,
  OPEN_CONTEXT,
  openAdapter,
  readContext,
  thrownBy
} from '../../test/support/fake-adapter-helpers'

import type { DatabaseCloseResult, DatabasePoolSnapshot } from '@bymax-one/nest-database'

/** Pool figures with every count at zero, for scripted snapshots. */
const CLOSED_FIGURES = { limit: 1, open: 0, inUse: 0, idle: 0, waiting: 0 }

/** What a pool-figures script returns. */
type ScriptedFigures = Pick<DatabasePoolSnapshot, 'application' | 'admin'>

describe('createFakeAdapter identity and defaults', () => {
  /**
   * Default identity.
   *
   * With no options the adapter speaks the core's contract version under the engine name `fake`.
   */
  it('reports the engine "fake" and the core contract version by default', () => {
    // Arrange / Act
    const adapter = createFakeAdapter()

    // Assert
    expect(adapter.engine).toBe('fake')
    expect(adapter.contractVersion).toBe(DATABASE_ADAPTER_CONTRACT_VERSION)
  })

  /**
   * Scripted identity.
   *
   * A test can name another engine and another contract version, to test the refusal of one.
   */
  it('reports the engine and the contract version it is given', () => {
    // Arrange / Act
    const adapter = createFakeAdapter({ engine: 'mongodb', contractVersion: 99 })

    // Assert
    expect(adapter.engine).toBe('mongodb')
    expect(adapter.contractVersion).toBe(99)
    expect(adapter.describeCapabilities()).toMatchObject({ engine: 'mongodb', contractVersion: 99 })
  })

  /**
   * Default handle.
   *
   * Once open, the handle is a frozen marker object, the same on every call.
   */
  it('returns a frozen marker handle, the same object every time, by default', async () => {
    // Arrange
    const adapter = await openAdapter()

    // Act
    const first = adapter.handle()
    const second = adapter.handle()

    // Assert
    expect(first).toEqual({ kind: 'fake-handle' })
    expect(Object.isFrozen(first)).toBe(true)
    expect(second).toBe(first)
  })

  /**
   * Scripted handle.
   *
   * A handle a test supplies is returned by identity, typed as the type argument.
   */
  it('returns the handle it is given, by identity', async () => {
    // Arrange
    const pool = { query: jest.fn() }
    const adapter = createFakeAdapter({ handle: pool })
    await adapter.open(OPEN_CONTEXT)

    // Act
    const handle: { query: unknown } = adapter.handle()

    // Assert
    expect(handle).toBe(pool)
  })

  /**
   * Falsy handle.
   *
   * A scripted `null` handle is a handle: only an omitted one gets the default.
   */
  it('returns a null handle when the test scripts null', async () => {
    // Arrange
    const adapter = createFakeAdapter<null>({ handle: null })
    await adapter.open(OPEN_CONTEXT)

    // Act / Assert
    expect(adapter.handle()).toBeNull()
  })

  /**
   * Pool budget.
   *
   * The budget is resolved with the library's defaults and appears in `describe()`.
   */
  it('resolves the pool budget with the library defaults and reports it', () => {
    // Arrange / Act
    const defaults = createFakeAdapter().describe()
    const custom = createFakeAdapter({ pool: { max: 4, min: 2 } }).describe()

    // Assert
    expect(defaults.pool).toEqual({
      max: 10,
      min: 0,
      acquireTimeoutMs: 10000,
      idleTimeoutMs: 10000,
      maxLifetimeMs: 0
    })
    expect(custom.pool).toMatchObject({ max: 4, min: 2 })
  })

  /**
   * Bad budget.
   *
   * A budget outside its bounds fails where it is written, with the library's own error.
   */
  it('throws database.invalid_options when the pool budget is out of bounds', () => {
    // Arrange / Act
    const build = (): unknown => createFakeAdapter({ pool: { max: 0 } })

    // Assert
    expect(thrownBy(build)).toMatchObject({
      code: DATABASE_ERROR_CODES.INVALID_OPTIONS,
      details: { option: 'pool.max', rule: 'must be an integer from 1 to 1000' }
    })
  })

  /**
   * Admin budget.
   *
   * The admin pool holds two connections unless a test says otherwise.
   */
  it('reports two admin connections by default and the scripted number otherwise', () => {
    // Arrange / Act / Assert
    expect(createFakeAdapter().describe().adminMaxConnections).toBe(2)
    expect(createFakeAdapter({ adminMaxConnections: 4 }).describe().adminMaxConnections).toBe(4)
  })
})

describe('createFakeAdapter description', () => {
  /**
   * Driver version.
   *
   * The version is `null` until the adapter opens and `'1'` from then on.
   */
  it('reports the driver version null before open and 1 after', async () => {
    // Arrange
    const adapter = createFakeAdapter()

    // Act
    const before = adapter.describe()
    await adapter.open(OPEN_CONTEXT)
    const after = adapter.describe()

    // Assert
    expect(before.driver).toEqual({ name: 'fake', version: null })
    expect(after.driver).toEqual({ name: 'fake', version: '1' })
  })

  /**
   * Description fields.
   *
   * The description names the engine and the budgets and nothing a connection string would hold.
   */
  it('describes the engine, the budgets and no credentials', () => {
    // Arrange / Act
    const description = createFakeAdapter({ engine: 'postgres' }).describe()

    // Assert
    expect(description).toEqual({
      engine: 'postgres',
      driver: { name: 'fake', version: null },
      pool: createFakeAdapter().describe().pool,
      adminMaxConnections: 2,
      hasDedicatedAdminCredentials: false,
      isTlsEnabled: null
    })
  })

  /**
   * Secrets.
   *
   * A sentinel placed in the handle never appears in the description (nor in the capabilities).
   */
  it('never leaks the handle into the description or the capabilities', async () => {
    // Arrange
    const adapter = await openAdapter({ handle: { password: 'SENTINEL-SECRET' } })

    // Act
    const text = JSON.stringify([adapter.describe(), adapter.describeCapabilities()])

    // Assert
    expect(text).not.toContain('SENTINEL-SECRET')
  })

  /**
   * Any state.
   *
   * The description is callable before open and after close, and never throws.
   */
  it('describes in every state without throwing', async () => {
    // Arrange
    const adapter = createFakeAdapter()

    // Act / Assert
    expect(() => adapter.describe()).not.toThrow()
    await adapter.close({ deadlineMs: 10 })
    expect(() => adapter.describe()).not.toThrow()
    expect(adapter.describe().driver.version).toBe('1')
  })
})

describe('createFakeAdapter capabilities', () => {
  /**
   * Stable and frozen.
   *
   * The same frozen object comes back on every call, in any state.
   */
  it('returns the same frozen capabilities object every time', async () => {
    // Arrange
    const adapter = createFakeAdapter()

    // Act
    const first = adapter.describeCapabilities()
    await adapter.open(OPEN_CONTEXT)
    const second = adapter.describeCapabilities()

    // Assert
    expect(second).toBe(first)
    expect(Object.isFrozen(first)).toBe(true)
  })

  /**
   * Default capabilities.
   *
   * Every common read is on and the figures, sort keys and states are the documented defaults.
   */
  it('declares every common read and the documented defaults', () => {
    // Arrange / Act
    const capabilities = createFakeAdapter().describeCapabilities()

    // Assert
    expect(capabilities).toEqual({
      engine: 'fake',
      contractVersion: DATABASE_ADAPTER_CONTRACT_VERSION,
      commonReads: {
        store_size: true,
        datasets: true,
        sessions: true,
        slow_operations: true,
        admin_access: true
      },
      datasetKinds: ['table'],
      datasetNamespaceKind: 'schema',
      datasetFigures: { dataBytes: true, indexBytes: true, recordEstimate: true },
      datasetSortKeys: ['total_bytes', 'record_estimate'],
      sessionStates: ['active', 'idle', 'idle_in_transaction', 'other', 'unknown'],
      hasSessionClients: true,
      slowOperations: {
        source: 'fake_statements',
        isAggregated: true,
        sortKeys: ['total_time', 'mean_time', 'calls'],
        hasRecordCount: true,
        needsServerSetup: false
      },
      sections: [
        {
          id: 'fake.summary',
          title: 'Summary',
          description: 'A fixed summary of the fake store.',
          isList: false
        },
        {
          id: 'fake.items',
          title: 'Items',
          description: 'A fixed list of the fake store.',
          isList: true
        }
      ]
    })
    expect(Object.isFrozen(capabilities.commonReads)).toBe(true)
    expect(Object.isFrozen(capabilities.sections)).toBe(true)
  })

  /**
   * Section prefix.
   *
   * Every section id is prefixed by the engine name.
   */
  it('prefixes every section id by the engine name', () => {
    // Arrange / Act
    const sections = createFakeAdapter({ engine: 'mysql' }).describeCapabilities().sections

    // Assert
    expect(sections.map((section) => section.id)).toEqual(['mysql.summary', 'mysql.items'])
  })

  /**
   * Merge.
   *
   * A scripted member replaces the default one; the others keep their defaults.
   */
  it('merges the scripted capabilities over the defaults', () => {
    // Arrange / Act
    const capabilities = createFakeAdapter({
      capabilities: { hasSessionClients: false, datasetNamespaceKind: null }
    }).describeCapabilities()

    // Assert
    expect(capabilities.hasSessionClients).toBe(false)
    expect(capabilities.datasetNamespaceKind).toBeNull()
    expect(capabilities.datasetKinds).toEqual(['table'])
  })

  /**
   * Capability gate.
   *
   * A common read whose capability is `false` resolves `not_supported` and never calls its
   * script.
   */
  it.each(COMMON_READS)(
    'resolves not_supported for %s when its capability is false',
    async (capability, script, call) => {
      // Arrange
      const scripted = jest.fn()
      const adapter = await openAdapter({
        capabilities: {
          commonReads: {
            store_size: true,
            datasets: true,
            sessions: true,
            slow_operations: true,
            admin_access: true,
            [capability]: false
          }
        },
        reads: { [script]: scripted }
      })

      // Act
      const outcome = await call(adapter.admin())

      // Assert
      expect(outcome).toEqual({ status: 'not_supported' })
      expect(scripted).not.toHaveBeenCalled()
    }
  )

  /**
   * Direct-value reads.
   *
   * `readSlowOperationSource` and `readServerVersion` are not common reads: no capability
   * switches them off.
   */
  it('answers the source state and the server version whatever the common reads say', async () => {
    // Arrange
    const adapter = await openAdapter({
      capabilities: {
        commonReads: {
          store_size: false,
          datasets: false,
          sessions: false,
          slow_operations: false,
          admin_access: false
        }
      }
    })

    // Act
    const source = await adapter.admin().readSlowOperationSource(readContext())
    const version = await adapter.admin().readServerVersion(readContext())

    // Assert
    expect(source).toEqual({
      source: 'fake_statements',
      state: 'available',
      version: null,
      remedy: null
    })
    expect(version).toBe('fake-1.0.0')
  })

  /**
   * Capabilities are the adapter's own.
   *
   * Editing the objects passed as capabilities after creation changes neither what
   * `describeCapabilities()` reports nor which reads and sections the adapter answers.
   */
  it('keeps its capabilities when the caller edits the objects it passed', async () => {
    // Arrange
    const commonReads = {
      store_size: true,
      datasets: true,
      sessions: true,
      slow_operations: false,
      admin_access: true
    }
    const sections = [{ id: 'fake.items', title: 'Items', description: 'Items.', isList: true }]
    const adapter = await openAdapter({ capabilities: { commonReads, sections } })
    const before = structuredClone(adapter.describeCapabilities())

    // Act
    commonReads.slow_operations = true
    sections.push({ id: 'fake.extra', title: 'Extra', description: 'Extra.', isList: false })
    const operations = await adapter
      .admin()
      .readSlowOperations(
        { limit: 10, sortBy: 'calls', minCalls: 0, textMaxLength: 100 },
        readContext()
      )
    const extra = await adapter
      .admin()
      .readSection('fake.extra', { limit: 10 }, readContext())
      .catch((error: unknown) => error)

    // Assert
    expect(adapter.describeCapabilities()).toEqual(before)
    expect(Object.isFrozen(adapter.describeCapabilities().commonReads)).toBe(true)
    expect(Object.isFrozen(adapter.describeCapabilities().sections)).toBe(true)
    expect(operations).toEqual({ status: 'not_supported' })
    expect(extra).toMatchObject({ code: DATABASE_ERROR_CODES.UNKNOWN_SECTION })
  })
})

describe('createFakeAdapter pool snapshot', () => {
  /**
   * Zeros outside the live states.
   *
   * Created and closed adapters report zeros, with `waiting: 0` and a zero limit.
   */
  it('reports zeros when created and when closed', async () => {
    // Arrange
    const zeros = { limit: 0, open: 0, inUse: 0, idle: 0, waiting: 0 }
    const adapter = createFakeAdapter()

    // Act
    const created = adapter.poolSnapshot()
    await adapter.open(OPEN_CONTEXT)
    await adapter.close({ deadlineMs: 10 })
    const closed = adapter.poolSnapshot()

    // Assert
    expect(created).toEqual({ engine: 'fake', application: zeros, admin: zeros })
    expect(closed).toEqual({ engine: 'fake', application: zeros, admin: zeros })
  })

  /**
   * Default live figures.
   *
   * While open the limits are the budgets and every count is zero.
   */
  it('reports the budgets as limits and zero counts while open', async () => {
    // Arrange
    const adapter = await openAdapter({ pool: { max: 7 }, adminMaxConnections: 3 })

    // Act
    const snapshot = adapter.poolSnapshot()

    // Assert
    expect(snapshot).toEqual({
      engine: 'fake',
      application: { limit: 7, open: 0, inUse: 0, idle: 0, waiting: 0 },
      admin: { limit: 3, open: 0, inUse: 0, idle: 0, waiting: 0 }
    })
  })

  /**
   * Scripted figures.
   *
   * The script's figures are reported while open and while closing, and ignored once closed.
   */
  it('reports the scripted figures while open and closing, zeros once closed', async () => {
    // Arrange
    const figures = {
      application: { limit: 10, open: 3, inUse: 1, idle: 2, waiting: 0 },
      admin: { limit: 2, open: 1, inUse: 0, idle: 1, waiting: null }
    }
    let release: (result: DatabaseCloseResult) => void = () => undefined
    const adapter = await openAdapter({
      poolFigures: () => figures,
      close: () =>
        new Promise<DatabaseCloseResult>((resolve) => {
          release = resolve
        })
    })

    // Act
    const whileOpen = adapter.poolSnapshot()
    const closing = adapter.close({ deadlineMs: 10 })
    const whileClosing = adapter.poolSnapshot()
    release({ isGraceful: true, destroyedConnections: 0 })
    await closing
    const afterClose = adapter.poolSnapshot()

    // Assert
    expect(whileOpen).toEqual({ engine: 'fake', ...figures })
    expect(whileClosing).toEqual({ engine: 'fake', ...figures })
    expect(afterClose.application.open).toBe(0)
  })

  /**
   * Faulty script.
   *
   * A figures script that throws never breaks the snapshot: the defaults answer.
   */
  it('falls back to the default figures when the script throws', async () => {
    // Arrange
    const adapter = await openAdapter({
      poolFigures: () => {
        throw new Error('broken script')
      }
    })

    // Act
    const snapshot = adapter.poolSnapshot()

    // Assert
    expect(snapshot.application).toEqual({ limit: 10, open: 0, inUse: 0, idle: 0, waiting: 0 })
    expect(snapshot.admin).toEqual({ limit: 2, open: 0, inUse: 0, idle: 0, waiting: 0 })
  })

  /**
   * Faulty figures.
   *
   * Figures whose getter throws, or a pool object whose enumeration throws, are a faulty script
   * too: the snapshot still answers with the defaults.
   */
  it.each<[string, () => ScriptedFigures]>([
    [
      'a throwing getter',
      (): ScriptedFigures =>
        Object.defineProperty({ admin: { ...CLOSED_FIGURES } }, 'application', {
          enumerable: true,
          get: (): never => {
            throw new Error('broken getter')
          }
        }) as ScriptedFigures
    ],
    [
      'a throwing enumeration trap',
      (): ScriptedFigures => ({
        application: new Proxy(
          { ...CLOSED_FIGURES },
          {
            ownKeys: (): never => {
              throw new Error('broken trap')
            }
          }
        ),
        admin: { ...CLOSED_FIGURES }
      })
    ]
  ])('falls back to the default figures when the figures have %s', async (_label, poolFigures) => {
    // Arrange
    const adapter = await openAdapter({
      poolFigures
    })

    // Act
    const snapshot = adapter.poolSnapshot()

    // Assert
    expect(snapshot.application).toEqual({ limit: 10, open: 0, inUse: 0, idle: 0, waiting: 0 })
    expect(snapshot.admin).toEqual({ limit: 2, open: 0, inUse: 0, idle: 0, waiting: 0 })
  })

  /**
   * Scripted figures are copied.
   *
   * A script that edits its figures after a snapshot does not change the snapshot already taken.
   */
  it('copies the scripted figures into the snapshot', async () => {
    // Arrange
    const figures = { application: { ...CLOSED_FIGURES, open: 3 }, admin: { ...CLOSED_FIGURES } }
    const adapter = await openAdapter({ poolFigures: () => figures })

    // Act
    const snapshot = adapter.poolSnapshot()
    figures.application.open = 9

    // Assert
    expect(snapshot.application.open).toBe(3)
  })

  /**
   * Fresh objects.
   *
   * Each snapshot is its own object, so a caller that edits one cannot change the next.
   */
  it('returns figures no later call shares', () => {
    // Arrange
    const adapter = createFakeAdapter()

    // Act
    const first = adapter.poolSnapshot()
    first.application.open = 99

    // Assert
    expect(adapter.poolSnapshot().application.open).toBe(0)
  })
})
