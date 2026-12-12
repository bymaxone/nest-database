/**
 * Helpers shared by the specs of the fake adapter.
 *
 * Layer: test support (compiled by the specs that import it, never part of the package).
 */
import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import type {
  DatabaseAdapterContext,
  DatabaseCloseResult,
  DatabaseReadContext,
  IDatabaseAdapter,
  IDatabaseAdminReader
} from '@bymax-one/nest-database'
import type { FakeAdapterOptions } from '@bymax-one/nest-database/testing'

/** The opening context a test hands `open`. */
export const OPEN_CONTEXT: DatabaseAdapterContext = {
  connectionName: 'main',
  observer: { acquire: () => undefined, event: () => undefined }
}

/**
 * Builds the context of one read.
 *
 * @param signal - The signal the read honours; a signal never aborted by default.
 * @returns The read context.
 */
export function readContext(
  signal: AbortSignal = new AbortController().signal
): DatabaseReadContext {
  return { timeoutMs: 1000, signal }
}

/**
 * Builds an adapter that is already open.
 *
 * @param options - The scripts of the test.
 * @returns The open adapter.
 */
export async function openAdapter(options?: FakeAdapterOptions): Promise<IDatabaseAdapter> {
  const adapter = createFakeAdapter(options)
  await adapter.open(OPEN_CONTEXT)
  return adapter
}

/**
 * Builds an adapter whose `close` stays pending until the test releases it.
 *
 * @returns The open adapter and the function that finishes its close script.
 */
export async function openAdapterWithPendingClose(): Promise<{
  adapter: IDatabaseAdapter
  release: () => void
}> {
  let finish: (result: DatabaseCloseResult) => void = () => undefined
  const adapter = await openAdapter({
    close: () =>
      new Promise<DatabaseCloseResult>((resolve) => {
        finish = resolve
      })
  })
  const release = (): void => {
    finish({ isGraceful: true, destroyedConnections: 0 })
  }
  return { adapter, release }
}

/**
 * Returns what a function throws.
 *
 * @param run - The function to call.
 * @returns The thrown value, or `undefined` when nothing was thrown.
 */
export function thrownBy(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

/**
 * Returns what a promise rejects with.
 *
 * @param promise - The promise to await.
 * @returns The rejection, or `undefined` when the promise resolved.
 */
export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  return undefined
}

/** What `not_ready` carries before `open`. */
export const NOT_OPEN = { code: 'database.not_ready', details: { reason: 'not_open' } }

/** What `not_ready` carries from `close` on. */
export const CLOSED = { code: 'database.not_ready', details: { reason: 'closed' } }

/** Every reader method, called with valid arguments, for the tests that apply to all of them. */
export const READER_CALLS: readonly (readonly [
  string,
  (reader: IDatabaseAdminReader, context: DatabaseReadContext) => Promise<unknown>
])[] = [
  [
    'readStoreSize',
    (reader: IDatabaseAdminReader, context: DatabaseReadContext): Promise<unknown> =>
      reader.readStoreSize(context)
  ],
  [
    'readDatasets',
    (reader: IDatabaseAdminReader, context: DatabaseReadContext): Promise<unknown> =>
      reader.readDatasets({ limit: 5, sortBy: 'total_bytes' }, context)
  ],
  [
    'readSessions',
    (reader: IDatabaseAdminReader, context: DatabaseReadContext): Promise<unknown> =>
      reader.readSessions({ clientAddressLimit: 5 }, context)
  ],
  [
    'readAdminAccess',
    (reader: IDatabaseAdminReader, context: DatabaseReadContext): Promise<unknown> =>
      reader.readAdminAccess(context)
  ],
  [
    'readSlowOperationSource',
    (reader: IDatabaseAdminReader, context: DatabaseReadContext): Promise<unknown> =>
      reader.readSlowOperationSource(context)
  ],
  [
    'readServerVersion',
    (reader: IDatabaseAdminReader, context: DatabaseReadContext): Promise<unknown> =>
      reader.readServerVersion(context)
  ],
  [
    'readSlowOperations',
    (reader: IDatabaseAdminReader, context: DatabaseReadContext): Promise<unknown> =>
      reader.readSlowOperations(
        { limit: 5, sortBy: 'total_time', minCalls: 1, textMaxLength: 100 },
        context
      )
  ],
  [
    'readSection',
    (reader: IDatabaseAdminReader, context: DatabaseReadContext): Promise<unknown> =>
      reader.readSection('fake.summary', { limit: 5 }, context)
  ]
]

/** The five common reads: capability, the script that serves it, and a call that exercises it. */
export const COMMON_READS: readonly (readonly [
  string,
  string,
  (reader: IDatabaseAdminReader) => Promise<unknown>
])[] = [
  [
    'store_size',
    'storeSize',
    (reader: IDatabaseAdminReader): Promise<unknown> => reader.readStoreSize(readContext())
  ],
  [
    'datasets',
    'datasets',
    (reader: IDatabaseAdminReader): Promise<unknown> =>
      reader.readDatasets({ limit: 5, sortBy: 'total_bytes' }, readContext())
  ],
  [
    'sessions',
    'sessions',
    (reader: IDatabaseAdminReader): Promise<unknown> =>
      reader.readSessions({ clientAddressLimit: 5 }, readContext())
  ],
  [
    'slow_operations',
    'slowOperations',
    (reader: IDatabaseAdminReader): Promise<unknown> =>
      reader.readSlowOperations(
        { limit: 5, sortBy: 'calls', minCalls: 1, textMaxLength: 100 },
        readContext()
      )
  ],
  [
    'admin_access',
    'adminAccess',
    (reader: IDatabaseAdminReader): Promise<unknown> => reader.readAdminAccess(readContext())
  ]
]
