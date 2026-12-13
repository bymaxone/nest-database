/**
 * The client-address bounds of the session read, with sessions from several distinct addresses.
 *
 * The masked groups must be known in advance, so the suite does not rely on the address its own
 * process arrives from (through a published port that is a gateway address the platform chooses).
 * It creates two Docker networks with fixed IPv4 subnets in different /24s, attaches the database
 * container to both, and starts three helper containers that hold long sessions to the database
 * from their own network. The Testcontainers `Network` class takes no address-management
 * configuration, so the networks are created through the Docker client Testcontainers is built on
 * (`getContainerRuntimeClient().network.create`) and handed to Testcontainers wrapped in a
 * `StartedNetwork`. Helpers A1 and A2 sit on the first network and helper B on the second, so their
 * sessions mask to exactly two groups: `10.201.1.x` (A1 and A2 merged, because masking precedes
 * grouping) and `10.201.2.x`.
 */
import { randomBytes } from 'node:crypto'

import { GenericContainer, StartedNetwork, Wait, getContainerRuntimeClient } from 'testcontainers'

import { POSTGRES_IMAGES } from '../support/images'
import { pollUntil } from '../support/poll'
import {
  SUITE_SETUP_TIMEOUT_MS,
  TEST_TIMEOUT_MS,
  bootAdminApp,
  dataOf,
  recordFinding,
  requireFixture,
  scalarOf,
  startAdminServer
} from './admin-fixture'

import type { AdminApp, AdminServer } from './admin-fixture'
import type { StartedTestContainer } from 'testcontainers'

/** The runtime client Testcontainers uses. */
type RuntimeClient = Awaited<ReturnType<typeof getContainerRuntimeClient>>

/** A Docker network created through the runtime client. */
type DockerNetwork = Awaited<ReturnType<RuntimeClient['network']['create']>>

/** The first network's /24 and the address masks its sessions produce. */
const FIRST = { subnet: '10.201.1.0/24', gateway: '10.201.1.1', mask: '10.201.1.x' } as const

/** The second network's /24. */
const SECOND = { subnet: '10.201.2.0/24', gateway: '10.201.2.1', mask: '10.201.2.x' } as const

/** How many sessions each helper holds. */
const SESSIONS = { a1: 4, a2: 4, b: 3 } as const

/** How long a helper's sessions stay open, in seconds; far longer than the suite. */
const HOLD_SECONDS = 600

/** The pool sizes of the application under test, which bound the sessions of its own process. */
const POOL_MAX = 2
const ADMIN_MAX = 2

/** One network and what it needs to be removed. */
interface Lan {
  readonly network: DockerNetwork
  readonly started: StartedNetwork
}

/**
 * Creates a bridge network with a fixed subnet.
 *
 * @param client - The runtime client.
 * @param range - The subnet and its gateway.
 * @returns The network, as Docker and as Testcontainers see it.
 */
async function createLan(
  client: RuntimeClient,
  range: { readonly subnet: string; readonly gateway: string }
): Promise<Lan> {
  const name = `nd-e2e-${randomBytes(4).toString('hex')}`
  const network = await client.network.create({
    Name: name,
    Driver: 'bridge',
    CheckDuplicate: true,
    IPAM: { Driver: 'default', Config: [{ Subnet: range.subnet, Gateway: range.gateway }] },
    Labels: { 'org.testcontainers': 'true' }
  })
  return { network, started: new StartedNetwork(client, name, network) }
}

describe('PostgreSQL 19 client addresses', () => {
  let fixture: AdminServer | undefined
  const helpers: StartedTestContainer[] = []
  const lans: Lan[] = []
  let app: AdminApp | undefined
  /** The address the server saw the test process connect from, before the helpers existed. */
  let processAddress = ''

  /** The two bounds of the session read, as the application is booted with them. */
  async function bootWith(clientAddressLimit: number, clientLimit: number): Promise<AdminApp> {
    return bootAdminApp(requireFixture(fixture).server, {
      adapter: { pool: { max: POOL_MAX, acquireTimeoutMs: 10_000 } },
      adminModule: { clientAddressLimit, clientLimit, cacheTtlMs: 0 }
    })
  }

  /**
   * Starts a helper that holds `count` sessions to the database over its own network.
   *
   * @param lan - The network the helper joins.
   * @param host - The database's address on that network.
   * @param count - How many sessions to hold.
   */
  async function startHelper(lan: Lan, host: string, count: number): Promise<void> {
    const { server } = requireFixture(fixture)
    const script = [
      `for i in $(seq 1 ${String(count)}); do`,
      `  psql -X -q "host=${host} user=${server.superuser.user} dbname=${server.database} application_name=e2e-helper" -c "SELECT pg_sleep(${String(HOLD_SECONDS)})" >/dev/null 2>&1 &`,
      'done',
      'echo helper-started',
      'wait'
    ].join('\n')
    const helper = await new GenericContainer(POSTGRES_IMAGES[19])
      .withEntrypoint(['sh', '-c', script])
      .withEnvironment({ PGPASSWORD: server.superuser.password })
      .withNetwork(lan.started)
      .withWaitStrategy(Wait.forLogMessage('helper-started'))
      .start()
    helpers.push(helper)
  }

  /** Reads the address the server records for a network of the database container. */
  async function addressOn(lan: Lan): Promise<string> {
    const client = await getContainerRuntimeClient()
    const inspected = await client.container
      .getById(requireFixture(fixture).server.containerId)
      .inspect()
    const name = (await lan.network.inspect()).Name
    const address = inspected.NetworkSettings.Networks[name]?.IPAddress
    if (address === undefined || address === '') {
      throw new Error('The database container has no address on the network')
    }
    return address
  }

  beforeAll(async () => {
    const client = await getContainerRuntimeClient()
    try {
      lans.push(await createLan(client, FIRST), await createLan(client, SECOND))
      // The server starts on the default bridge, so the address a published port is reached from is
      // that bridge's gateway, which is in neither /24 of the helpers.
      fixture = await startAdminServer(19)
      const [first, second] = lans
      for (const lan of lans) {
        await lan.network.connect({ Container: fixture.server.containerId })
      }
      if (first === undefined || second === undefined) {
        throw new Error('The networks were not created')
      }
      processAddress = await scalarOf(
        fixture,
        'SELECT client_addr::text FROM pg_stat_activity WHERE pid = pg_backend_pid()'
      )
      const firstAddress = await addressOn(first)
      const secondAddress = await addressOn(second)
      await startHelper(first, firstAddress, SESSIONS.a1)
      await startHelper(first, firstAddress, SESSIONS.a2)
      await startHelper(second, secondAddress, SESSIONS.b)
      await pollUntil(
        'the helpers to hold their sessions',
        async () => {
          const held = await scalarOf(
            requireFixture(fixture),
            `SELECT count(*)::text FROM pg_stat_activity WHERE application_name = 'e2e-helper'`
          )
          return Number(held) === SESSIONS.a1 + SESSIONS.a2 + SESSIONS.b
        },
        30_000
      )
    } catch (error) {
      await releaseAll()
      throw error
    }
  }, SUITE_SETUP_TIMEOUT_MS)

  /** Stops what the suite started, in the order that lets the networks go. */
  async function releaseAll(): Promise<void> {
    await app?.close().catch(() => undefined)
    for (const helper of helpers) {
      await helper.stop({ timeout: 0, remove: true, removeVolumes: true }).catch(() => undefined)
    }
    await fixture?.close().catch(() => undefined)
    for (const lan of lans) {
      await lan.started.stop().catch(() => undefined)
    }
  }

  afterAll(releaseAll, SUITE_SETUP_TIMEOUT_MS)

  it(
    'knows which address its own process connects from, outside the two helper networks',
    () => {
      // Scenario: the groups of the other tests are exact only when the process does not share a /24
      // with a helper; the address is recorded for the pull request.
      recordFinding('address of the test process as the server sees it', {
        address: processAddress
      })

      expect(processAddress.startsWith('10.201.1.')).toBe(false)
      expect(processAddress.startsWith('10.201.2.')).toBe(false)
    },
    TEST_TIMEOUT_MS
  )

  it(
    'reports hasExactCounts false when more distinct addresses exist than clientAddressLimit',
    async () => {
      // Scenario: AC-46. Three helper addresses and the process's own exist; the limit is one.
      app = await bootWith(1, 10)

      const sessions = dataOf(await app.admin.getSessionsByState({ shouldBypassCache: true }))

      expect(sessions.byClient?.hasExactCounts).toBe(false)
      await app.close()
      app = undefined
    },
    TEST_TIMEOUT_MS
  )

  it(
    'counts each masked group exactly as many sessions as were opened from it',
    async () => {
      // Scenario: AC-46. With room for every address the counts are exact; A1 and A2 are one group
      // because masking precedes grouping, and B is the other.
      app = await bootWith(10, 10)

      const sessions = dataOf(await app.admin.getSessionsByState({ shouldBypassCache: true }))

      const groups = new Map(sessions.byClient?.groups.map((group) => [group.address, group.count]))
      expect(sessions.byClient?.hasExactCounts).toBe(true)
      expect(groups.get(FIRST.mask)).toBe(SESSIONS.a1 + SESSIONS.a2)
      expect(groups.get(SECOND.mask)).toBe(SESSIONS.b)
      expect(sessions.byClient?.groups[0]?.address).toBe(FIRST.mask)
      await app.close()
      app = undefined
    },
    TEST_TIMEOUT_MS
  )

  it(
    'truncates the groups at clientLimit, keeping the largest',
    async () => {
      // Scenario: at least two groups exist and the limit is one, so the list is cut and the one
      // group returned is the largest, 10.201.1.x.
      app = await bootWith(10, 1)

      const sessions = dataOf(await app.admin.getSessionsByState({ shouldBypassCache: true }))

      expect(sessions.byClient?.isTruncated).toBe(true)
      expect(sessions.byClient?.groups).toEqual([
        { address: FIRST.mask, count: SESSIONS.a1 + SESSIONS.a2 }
      ])
      await app.close()
      app = undefined
    },
    TEST_TIMEOUT_MS
  )

  it(
    'returns only masked addresses and no full address anywhere in the result',
    async () => {
      // Scenario: every address ends in .x, or is x, and no dotted quad of four numbers appears in
      // the serialised result.
      app = await bootWith(10, 10)

      const result = await app.admin.getSessionsByState({ shouldBypassCache: true })

      const groups = dataOf(result).byClient?.groups ?? []
      expect(groups.length).toBeGreaterThanOrEqual(2)
      for (const group of groups) {
        expect(group.address === 'x' || group.address.endsWith('.x')).toBe(true)
      }
      expect(JSON.stringify(result)).not.toMatch(/\d+\.\d+\.\d+\.\d+/)
      await app.close()
      app = undefined
    },
    TEST_TIMEOUT_MS
  )

  it('opens more helper sessions than the pools of the process can hold', () => {
    // Scenario: the group of the first network is the largest whatever the process does, because
    // its sessions outnumber pool.max + admin.maxConnections + the fixture's own client.
    expect(SESSIONS.a1 + SESSIONS.a2).toBeGreaterThan(POOL_MAX + ADMIN_MAX + 1)
    expect(SESSIONS.b).toBeGreaterThanOrEqual(2)
    expect(SESSIONS.b).toBeLessThan(SESSIONS.a1 + SESSIONS.a2)
  })
})
