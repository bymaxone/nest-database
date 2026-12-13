/**
 * Starts a real PostgreSQL server in a container for an end-to-end suite.
 *
 * The server preloads `pg_stat_statements`, has the extension created, and has the monitoring role
 * of the setup guide. Passwords are generated for each run, so no secret is a literal in the
 * repository.
 *
 * Stopping and starting the server must keep the same host and port, because a conformance case
 * pings the same adapter after the restart. Testcontainers offers `restart()` but no separate stop
 * and start, and a random published port is not kept across a Docker stop. So the container
 * publishes a fixed host port, chosen free when the server starts, and the stop and the start go
 * through the container runtime's own client (the one Testcontainers is built on), which keeps the
 * container, its data directory and its port binding.
 */
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'

import { GenericContainer, Wait, getContainerRuntimeClient } from 'testcontainers'

import { runSetup, withSuperuserClient } from './admin-client'
import { POSTGRES_IMAGES } from './images'

import type { SetupTarget } from './admin-client'
import type { PostgresMajor } from './images'
import type { ExecResult, StartedNetwork, StartedTestContainer } from 'testcontainers'

/** The account a connection string is built for. */
export type PostgresRoleName = 'superuser' | 'monitor'

/** A role's credentials. */
export interface PostgresCredentials {
  /** The role name. */
  readonly user: string
  /** The role's password, generated for this run. */
  readonly password: string
}

/** What a suite may ask of the server beyond the defaults. */
export interface StartPostgresOptions {
  /** Extra server settings, each passed as `-c name=value`. */
  readonly settings?: Readonly<Record<string, string>>
  /** A Docker network to join, so another container can reach the server by its alias. */
  readonly network?: StartedNetwork
  /** The name other containers on the network reach the server by. Needs `network`. */
  readonly networkAlias?: string
  /**
   * Whether the server preloads `pg_stat_statements` and has the extension created. Default:
   * `true`. With `false` the server is a stock one: no preload and no extension, so a suite can
   * create the extension itself, or leave it absent.
   */
  readonly isPreloaded?: boolean
  /** The superuser's password. Default: generated for the run. */
  readonly superuserPassword?: string
  /** The monitoring role's password. Default: generated for the run. */
  readonly monitorPassword?: string
}

/** A running server and what a suite needs to reach, restart and discard it. */
export interface PostgresServer extends SetupTarget {
  /** The major version of the image. */
  readonly major: PostgresMajor
  /** The superuser's credentials. */
  readonly superuser: PostgresCredentials
  /** The monitoring role of the setup guide. */
  readonly monitor: PostgresCredentials
  /** A `postgres://` URL for a role. */
  connectionString(role: PostgresRoleName): string
  /** The settings the server was started with, for a standby that must match them. */
  readonly settings: Readonly<Record<string, string>>
  /** The name other containers on the network reach the server by, when it joined one. */
  readonly networkAlias: string | undefined
  /** Stops the PostgreSQL server (a fast shutdown) and keeps the container and its address. */
  stopServer(): Promise<void>
  /** Kills the server's process without a shutdown, as a crash or an out-of-memory kill does. */
  killServer(): Promise<void>
  /** Freezes every process of the container: sockets stay open and nothing answers. */
  pause(): Promise<void>
  /** Thaws a paused container. */
  unpause(): Promise<void>
  /** Runs a command inside the container. */
  exec(command: string[]): Promise<ExecResult>
  /** The container's id, for a suite that attaches it to a network of its own. */
  readonly containerId: string
  /** Reads everything the server has written to its log so far. */
  readLog(): Promise<string>
  /** Starts a stopped server again on the same host and port and waits until it accepts clients. */
  startServer(): Promise<void>
  /** Stops and removes the container. Safe to call more than once. */
  close(): Promise<void>
}

/** The size of the header of one frame of Docker's multiplexed log stream. */
const FRAME_HEADER_BYTES = 8

/** Where the payload length sits in that header. */
const FRAME_LENGTH_OFFSET = 4

/** The port PostgreSQL listens on inside the container. */
const POSTGRES_PORT = 5432

/** The database every suite connects to. */
const DATABASE = 'app'

/** The monitoring role's name, as in the setup guide. */
const MONITOR_ROLE = 'app_monitor'

/** How long the container may take to be ready, a first image pull included. */
const STARTUP_TIMEOUT_MS = 180_000

/** How long a restarted server may take to accept a client. */
const RESTART_TIMEOUT_MS = 60_000

/** The pause between two attempts to reach a server that is starting. */
const POLL_INTERVAL_MS = 150

/** The seconds Docker waits for the server to finish its shutdown before it kills it. */
const STOP_GRACE_SECONDS = 10

/** Docker's status for "already in the requested state" on stop and start. */
const NOT_MODIFIED = 304

/**
 * Generates a secret for one run.
 *
 * @returns A hexadecimal string that needs no quoting in a URL or a statement.
 */
export function generateSecret(): string {
  return randomBytes(18).toString('hex')
}

/**
 * Picks a free TCP port on the loopback interface.
 *
 * @returns A port nothing listens on when the call returns.
 */
async function pickFreePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => {
        if (address !== null && typeof address === 'object') {
          resolve(address.port)
        } else {
          reject(new Error('The probe server has no numeric address'))
        }
      })
    })
  })
}

/**
 * Waits for a time.
 *
 * @param ms - The delay in milliseconds.
 * @returns Resolves after the delay.
 */
async function delay(ms: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/**
 * Polls until a superuser connection succeeds, or the deadline passes.
 *
 * @param target - The server to reach.
 * @param timeoutMs - The deadline, from now.
 * @returns Resolves once the server answers `SELECT 1`.
 */
export async function waitUntilAccepting(target: SetupTarget, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      await withSuperuserClient(target, (client) => client.query('SELECT 1'))
      return
    } catch (error) {
      if (Date.now() >= deadline) {
        throw error
      }
      await delay(POLL_INTERVAL_MS)
    }
  }
}

/**
 * Builds the server arguments: the preload, then the settings a suite asked for.
 *
 * @param settings - Extra settings.
 * @returns The command, with `postgres` as its first element.
 */
function buildCommand(settings: Readonly<Record<string, string>>, isPreloaded: boolean): string[] {
  const command = ['postgres']
  if (isPreloaded) {
    command.push('-c', 'shared_preload_libraries=pg_stat_statements')
  }
  for (const [name, value] of Object.entries(settings)) {
    command.push('-c', `${name}=${value}`)
  }
  return command
}

/**
 * Runs a Docker call that may report "already in that state" and treats that as success.
 *
 * @param call - The Docker call.
 * @returns Resolves when the container is in the requested state.
 */
async function toleratingNotModified(call: () => Promise<unknown>): Promise<void> {
  try {
    await call()
  } catch (error) {
    const status = (error as { statusCode?: unknown }).statusCode
    if (status !== NOT_MODIFIED) {
      throw error
    }
  }
}

/**
 * Creates the extension and the monitoring role, as the superuser.
 *
 * @param target - The server to set up.
 * @param monitor - The monitoring role's credentials.
 * @returns Resolves when the setup is done.
 */
async function prepareServer(
  target: SetupTarget,
  monitor: PostgresCredentials,
  isPreloaded: boolean
): Promise<void> {
  if (isPreloaded) {
    await runSetup(target, 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements')
  }
  await withSuperuserClient(target, async (client) => {
    await client.query(`CREATE ROLE ${MONITOR_ROLE} LOGIN PASSWORD '${monitor.password}'`)
    await client.query(`GRANT CONNECT ON DATABASE ${DATABASE} TO ${MONITOR_ROLE}`)
    await client.query(`GRANT pg_monitor TO ${MONITOR_ROLE}`)
    await client.query(`ALTER ROLE ${MONITOR_ROLE} SET default_transaction_read_only = on`)
    await client.query(`ALTER ROLE ${MONITOR_ROLE} CONNECTION LIMIT 5`)
  })
}

/**
 * Starts a PostgreSQL container of a major version and prepares it for a suite.
 *
 * The caller closes it, in `afterAll`, inside a `try/finally` so a failing test still stops it.
 *
 * @param major - The major version, which picks the pinned image.
 * @param options - Extra server settings.
 * @returns The running server.
 */
export async function startPostgres(
  major: PostgresMajor,
  options: StartPostgresOptions = {}
): Promise<PostgresServer> {
  const superuser: PostgresCredentials = {
    user: 'e2e_admin',
    password: options.superuserPassword ?? generateSecret()
  }
  const monitor: PostgresCredentials = {
    user: MONITOR_ROLE,
    password: options.monitorPassword ?? generateSecret()
  }
  const hostPort = await pickFreePort()
  const settings = options.settings ?? {}
  let builder = new GenericContainer(POSTGRES_IMAGES[major])
    .withEnvironment({
      POSTGRES_USER: superuser.user,
      POSTGRES_PASSWORD: superuser.password,
      POSTGRES_DB: DATABASE
    })
    .withCommand(buildCommand(settings, options.isPreloaded ?? true))
    .withExposedPorts({ container: POSTGRES_PORT, host: hostPort })
    // The image's entrypoint starts a temporary server to run its initialisation, then the real
    // one: the message appears twice, and only the second one means clients are accepted.
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .withStartupTimeout(STARTUP_TIMEOUT_MS)
  if (options.network !== undefined) {
    builder = builder.withNetwork(options.network)
    if (options.networkAlias !== undefined) {
      builder = builder.withNetworkAliases(options.networkAlias)
    }
  }
  const container: StartedTestContainer = await builder.start()
  const target: SetupTarget = {
    host: container.getHost(),
    port: container.getMappedPort(POSTGRES_PORT),
    database: DATABASE,
    superuser
  }
  try {
    await prepareServer(target, monitor, options.isPreloaded ?? true)
  } catch (error) {
    await container.stop({ timeout: 0 })
    throw error
  }
  return buildServer({ major, container, target, monitor, settings, alias: options.networkAlias })
}

/** What {@link buildServer} needs. */
interface ServerParts {
  readonly major: PostgresMajor
  readonly container: StartedTestContainer
  readonly target: SetupTarget
  readonly monitor: PostgresCredentials
  readonly settings: Readonly<Record<string, string>>
  readonly alias: string | undefined
}

/**
 * Wraps a started container in the handle suites use.
 *
 * @param parts - The container and what was configured on it.
 * @returns The server handle.
 */
function buildServer(parts: ServerParts): PostgresServer {
  const { major, container, target, monitor, settings, alias } = parts
  const runtimeContainer = async (): Promise<DockerContainer> =>
    (await getContainerRuntimeClient()).container.getById(container.getId())
  let isClosed = false
  const server: PostgresServer = {
    ...target,
    major,
    monitor,
    settings,
    networkAlias: alias,
    containerId: container.getId(),
    connectionString(role: PostgresRoleName): string {
      const credentials = role === 'superuser' ? target.superuser : monitor
      return `postgres://${credentials.user}:${credentials.password}@${target.host}:${String(target.port)}/${target.database}`
    },
    async stopServer(): Promise<void> {
      const docker = await runtimeContainer()
      await toleratingNotModified(() => docker.stop({ t: STOP_GRACE_SECONDS }))
    },
    async killServer(): Promise<void> {
      const docker = await runtimeContainer()
      await docker.kill()
    },
    async pause(): Promise<void> {
      const docker = await runtimeContainer()
      const state = (await docker.inspect()).State
      if (state.Running && !state.Paused) {
        await docker.pause()
      }
    },
    async unpause(): Promise<void> {
      const docker = await runtimeContainer()
      if ((await docker.inspect()).State.Paused) {
        await docker.unpause()
      }
    },
    exec: (command) => container.exec(command),
    async readLog(): Promise<string> {
      // Testcontainers' own log stream always follows, so it never ends while the container runs;
      // a snapshot is read from the Docker API instead. Without a terminal the stream is
      // multiplexed: each frame is an 8-byte header (stream, three zero bytes, big-endian length)
      // and the payload.
      const raw = await (
        await runtimeContainer()
      ).logs({ follow: false, stdout: true, stderr: true })
      const payloads: Buffer[] = []
      for (let offset = 0; offset + FRAME_HEADER_BYTES <= raw.length;) {
        const length = raw.readUInt32BE(offset + FRAME_LENGTH_OFFSET)
        const start = offset + FRAME_HEADER_BYTES
        payloads.push(raw.subarray(start, start + length))
        offset = start + length
      }
      return Buffer.concat(payloads).toString('utf8')
    },
    async startServer(): Promise<void> {
      const docker = await runtimeContainer()
      await toleratingNotModified(() => docker.start())
      await waitUntilAccepting(target, RESTART_TIMEOUT_MS)
    },
    async close(): Promise<void> {
      if (isClosed) {
        return
      }
      isClosed = true
      try {
        // A paused container cannot be stopped; thaw it first.
        await server.unpause()
      } finally {
        await container.stop({ timeout: STOP_GRACE_SECONDS, remove: true, removeVolumes: true })
      }
    }
  }
  return server
}

/** The container object of the runtime's Docker client. */
type DockerContainer = ReturnType<
  Awaited<ReturnType<typeof getContainerRuntimeClient>>['container']['getById']
>
