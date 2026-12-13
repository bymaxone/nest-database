/**
 * Starts a hot standby of a running primary, for the suites that need a server that refuses writes
 * and cancels reads that conflict with recovery.
 *
 * The standby is a second container of the same pinned image on the primary's Docker network. It
 * takes a base backup of the primary with `pg_basebackup -R` (which writes `standby.signal` and the
 * connection settings of the primary), then starts as a hot standby. The replication role is
 * created on the primary through the superuser client, and the primary's `pg_hba.conf` is told to
 * accept it from the network; neither is done through the library.
 */
import { randomBytes } from 'node:crypto'

import { GenericContainer, Wait } from 'testcontainers'

import { runSetup } from './admin-client'
import { POSTGRES_IMAGES } from './images'
import { pollUntil } from './poll'

import type { SetupTarget } from './admin-client'
import type { PostgresServer } from './postgres-container'
import type { StartedNetwork, StartedTestContainer } from 'testcontainers'

/** A running standby. */
export interface PostgresStandby extends SetupTarget {
  /** Waits until the standby has replayed everything the primary has written so far. */
  waitUntilCaughtUp(): Promise<void>
  /** Stops and removes the container. Safe to call more than once. */
  close(): Promise<void>
}

/** The replication role's name. */
const REPLICATION_ROLE = 'replicator'

/** The port PostgreSQL listens on inside the container. */
const POSTGRES_PORT = 5432

/** How long the standby may take to take its backup and start, in milliseconds. */
const STARTUP_TIMEOUT_MS = 180_000

/** How long the standby may take to catch up with the primary, in milliseconds. */
const CATCH_UP_TIMEOUT_MS = 30_000

/**
 * Builds the shell script the standby container runs: take the base backup, then start as a hot
 * standby with the same settings as the primary.
 *
 * @param settings - The primary's extra settings, which a standby must not lower.
 * @returns The script text.
 */
function standbyScript(settings: Readonly<Record<string, string>>): string {
  const flags = Object.entries(settings)
    .map(([name, value]) => `-c ${name}=${value}`)
    .join(' ')
  return [
    'set -e',
    'pg_basebackup -h "$PRIMARY_HOST" -p 5432 -U "$REPLICATION_ROLE" -D "$PGDATA" -R -X stream',
    'chmod 700 "$PGDATA"',
    `exec postgres -c shared_preload_libraries=pg_stat_statements -c hot_standby=on ${flags}`
  ].join('\n')
}

/**
 * Lets the primary accept the replication role from the network.
 *
 * @param primary - The primary server.
 * @param password - The replication role's password.
 * @returns Resolves when the role exists and the primary has reloaded its access rules.
 */
async function prepareReplication(primary: PostgresServer, password: string): Promise<void> {
  await runSetup(
    primary,
    `CREATE ROLE ${REPLICATION_ROLE} REPLICATION LOGIN PASSWORD '${password}'`
  )
  const appended = await primary.exec([
    'sh',
    '-c',
    `echo "host replication ${REPLICATION_ROLE} all scram-sha-256" >> "$PGDATA/pg_hba.conf"`
  ])
  if (appended.exitCode !== 0) {
    throw new Error(`Could not extend pg_hba.conf: ${appended.output}`)
  }
  await runSetup(primary, 'SELECT pg_reload_conf()')
}

/**
 * Starts a hot standby of a primary that joined a Docker network under an alias.
 *
 * @param primary - The primary; it must have been started with `network` and `networkAlias`.
 * @param network - The network the primary joined.
 * @param settings - Settings for the standby on top of the primary's own, such as the delay before
 *   a read that conflicts with recovery is cancelled.
 * @returns The running standby.
 */
export async function startStandby(
  primary: PostgresServer,
  network: StartedNetwork,
  settings: Readonly<Record<string, string>> = {}
): Promise<PostgresStandby> {
  if (primary.networkAlias === undefined) {
    throw new Error('The primary must be started with a network alias')
  }
  const password = randomBytes(18).toString('hex')
  await prepareReplication(primary, password)
  const container: StartedTestContainer = await new GenericContainer(POSTGRES_IMAGES[primary.major])
    .withUser('postgres')
    .withNetwork(network)
    .withEntrypoint(['bash', '-c', standbyScript({ ...primary.settings, ...settings })])
    .withEnvironment({
      PRIMARY_HOST: primary.networkAlias,
      REPLICATION_ROLE,
      PGPASSWORD: password
    })
    .withExposedPorts(POSTGRES_PORT)
    .withWaitStrategy(
      Wait.forLogMessage(/database system is ready to accept read-only connections/)
    )
    .withStartupTimeout(STARTUP_TIMEOUT_MS)
    .start()
  const target: SetupTarget = {
    host: container.getHost(),
    port: container.getMappedPort(POSTGRES_PORT),
    database: primary.database,
    superuser: primary.superuser
  }
  let isClosed = false
  const standby: PostgresStandby = {
    ...target,
    async waitUntilCaughtUp(): Promise<void> {
      const written = await runSetup<{ lsn: string }>(
        primary,
        'SELECT pg_current_wal_lsn()::text AS lsn'
      )
      const lsn = written.rows[0]?.lsn
      await pollUntil(
        'the standby to replay what the primary wrote',
        async () => {
          const replayed = await runSetup<{ isCaughtUp: boolean }>(
            target,
            'SELECT pg_last_wal_replay_lsn() >= $1::pg_lsn AS "isCaughtUp"',
            [lsn]
          )
          return replayed.rows[0]?.isCaughtUp === true
        },
        CATCH_UP_TIMEOUT_MS
      )
    },
    async close(): Promise<void> {
      if (isClosed) {
        return
      }
      isClosed = true
      await container.stop({ timeout: 5, remove: true, removeVolumes: true })
    }
  }
  try {
    const recovery = await runSetup<{ isInRecovery: boolean }>(
      target,
      'SELECT pg_is_in_recovery() AS "isInRecovery"'
    )
    if (recovery.rows[0]?.isInRecovery !== true) {
      throw new Error('The standby is not in recovery')
    }
    await standby.waitUntilCaughtUp()
  } catch (error) {
    await standby.close()
    throw error
  }
  return standby
}
