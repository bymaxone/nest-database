/**
 * Unit tests for `readLiveConfig`.
 *
 * Layer: unit.
 * Goal: the rules that need a runner the test controls: when the caller's abort rejects the call,
 * and which members survive a read that rejected after it had begun to answer.
 * Mocks: the runner is a stub whose `run` is scripted per read.
 */
import 'reflect-metadata'

import { createFakeAdapter } from '@bymax-one/nest-database/testing'

import { asDouble } from '../../../test/support/casts'
import { readLiveConfig } from './read-live-config'

import type { AdminReadRequest, AdminReadRunner } from './admin-read-runner'
import type { AdminReadEnvelope, SlowOperationSourceState } from '@bymax-one/nest-database/shared'

/** The members every envelope shares. */
const BASE = {
  connection: 'default',
  engine: 'fake',
  readAt: '2026-01-01T00:00:00.000Z',
  durationMs: 1,
  isCached: false
} as const

/** What a scripted read does. */
type Script = (request: AdminReadRequest<never, never>) => Promise<unknown>

/**
 * Builds a runner stub that dispatches on the read name.
 *
 * @param scripts - What each read does; a read with no script resolves `ok` with the string `'v'`.
 * @returns The stub, typed as the runner.
 */
function stub(scripts: Partial<Record<string, Script>>): AdminReadRunner {
  const run = (request: AdminReadRequest<never, never>): Promise<unknown> =>
    scripts[request.read]?.(request) ??
    Promise.resolve({ ...BASE, status: 'ok', data: 'v' } as AdminReadEnvelope<string>)
  return asDouble<AdminReadRunner>({ run })
}

/** The capabilities of the fake adapter, every optional read on. */
const CAPABILITIES = createFakeAdapter().describeCapabilities()

describe('readLiveConfig: the caller abort', () => {
  /**
   * Reads that resolved after the signal aborted.
   *
   * Nothing rejected, so nothing was withdrawn: the call resolves with what it read.
   */
  it('resolves when the signal aborted but no read rejected', async () => {
    // Arrange
    const controller = new AbortController()
    const runner = stub({
      server_version: () => {
        controller.abort(new Error('late'))
        return Promise.resolve({ ...BASE, status: 'ok', data: '18.1' })
      }
    })

    // Act
    const members = await readLiveConfig(runner, {
      connection: 'default',
      capabilities: CAPABILITIES,
      signal: controller.signal,
      shouldBypassCache: false
    })

    // Assert
    expect(members.serverVersion).toBe('18.1')
    expect(members.isReachable).toBe(true)
  })

  /**
   * One read rejected and the others resolved, after the signal aborted.
   *
   * The caller withdrew, so the call rejects with its reason even though some reads answered.
   */
  it('rejects with the reason when the signal aborted and only one read rejected', async () => {
    // Arrange
    const controller = new AbortController()
    const reason = new Error('closed')
    controller.abort(reason)
    const runner = stub({ admin_access: () => Promise.reject(reason) })

    // Act
    const outcome = readLiveConfig(runner, {
      connection: 'default',
      capabilities: CAPABILITIES,
      signal: controller.signal,
      shouldBypassCache: false
    })

    // Assert
    await expect(outcome).rejects.toBe(reason)
  })

  /** A rejection with no abort is not the caller's: the call resolves with a null member. */
  it('resolves when a read rejected and the signal never aborted', async () => {
    // Arrange
    const runner = stub({ admin_access: () => Promise.reject(new Error('down')) })

    // Act
    const members = await readLiveConfig(runner, {
      connection: 'default',
      capabilities: CAPABILITIES,
      signal: new AbortController().signal,
      shouldBypassCache: false
    })

    // Assert
    expect(members.adminAccess).toBeNull()
    expect(members.isReachable).toBe(true)
  })
})

describe('readLiveConfig: the source member', () => {
  /**
   * A source read that began to answer and then rejected.
   *
   * The state the reader gave is dropped with the rejection: the member is `null`.
   */
  it('returns a null source when the read rejected after the reader answered', async () => {
    // Arrange
    const reader = {
      readSlowOperationSource: (): Promise<SlowOperationSourceState> =>
        Promise.resolve({ source: 's', state: 'available', version: null, remedy: null })
    }
    const runner = stub({
      slow_operation_source: async (request) => {
        await request.execute(reader as never, {
          timeoutMs: 1,
          signal: new AbortController().signal
        })
        throw new Error('deadline')
      }
    })

    // Act
    const members = await readLiveConfig(runner, {
      connection: 'default',
      capabilities: CAPABILITIES,
      signal: undefined,
      shouldBypassCache: false
    })

    // Assert
    expect(members.slowOperationSource).toBeNull()
  })
})
